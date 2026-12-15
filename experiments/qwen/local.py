"""Optional, local-only Qwen3 role scorers. Do not initialize on import."""
from __future__ import annotations

from contextlib import contextmanager, closing
from pathlib import Path
from .roles import ROLES, messages


def _prompt(text, focus):
    parts = messages(text, focus)
    return "".join(f"<|im_start|>{m['role']}\n{m['content']}<|im_end|>\n" for m in parts) + (
        "<|im_start|>assistant\n<think>\n\n</think>\n\n"
    )


def _code_tokens(encode):
    tokens = [encode(k) for k in ROLES]
    if any(len(ids) != 1 for ids in tokens) or len({ids[0] for ids in tokens}) != len(ROLES):
        raise ValueError("Токенизатор несовместим с метками Qwen3.")
    return [ids[0] for ids in tokens]


@contextmanager
def local_model(path, adapter=None):
    """Return a single-label scorer for the pilot's Qwen3 GGUF or MLX directory."""
    model = Path(path).expanduser().resolve(strict=True)
    if model.suffix.lower() == ".gguf" and model.is_file():
        if adapter:
            raise ValueError("Адаптер MLX требует базовую модель в формате MLX.")
        from llama_cpp import Llama, llama_get_logits_ith
        with closing(Llama(model_path=str(model), n_gpu_layers=-1, use_mmap=True, n_ctx=512,
                           n_threads=4, n_threads_batch=4, n_batch=64, n_ubatch=64,
                           seed=42, verbose=False)) as llm:
            if llm.metadata.get("general.architecture") != "qwen3":
                raise ValueError("Для пилота требуется Qwen3.")
            def encode(s):
                return llm.tokenize(s.encode(), add_bos=False, special=True)
            codes = _code_tokens(encode)
            cached = []

            def score(text, focus):
                nonlocal cached
                tokens = encode(_prompt(text, focus))
                if len(tokens) >= llm.n_ctx():
                    raise ValueError("Фрагмент не помещается в контекст Qwen3.")
                # Retain exactly the shared prefix. Decode at least one token.
                prefix = Llama.longest_token_prefix(cached, tokens[:-1])
                llm.n_tokens = prefix
                llm.eval(tokens[prefix:])
                cached = tokens
                # With logits_all=False llama-cpp-python does not populate
                # llm.scores. Read just the final distribution, before reset.
                logits = llama_get_logits_ith(llm.ctx, -1)
                if not logits:
                    raise RuntimeError("Нет оценки последнего токена.")
                idx = max(range(len(codes)), key=lambda i: logits[codes[i]])
                return list(ROLES.values())[idx]
            score.name = model.name
            yield score
        return
    if not model.is_dir() or not (model / "model.safetensors").is_file():
        raise ValueError("Нужен локальный GGUF или каталог MLX с model.safetensors.")
    if adapter:
        adapter = Path(adapter).expanduser().resolve(strict=True)
        if (adapter / "conditions.json").is_file():
            from .conditions import classifier
            import mlx.core as mx
            scorer = classifier(model, adapter)
            try:
                yield scorer
            finally:
                del scorer
                mx.clear_cache()
            return
        if not (adapter / "adapters.safetensors").is_file():
            raise ValueError("Не найден локальный адаптер MLX.")
    import mlx.core as mx
    from mlx_lm import load
    mx.set_cache_limit(32 * 1024**2)
    net, tokenizer = load(str(model), adapter_path=str(adapter) if adapter else None)
    if net.model_type != "qwen3":
        raise ValueError("Для пилота требуется Qwen3.")
    codes = _code_tokens(lambda x: tokenizer.encode(x, add_special_tokens=False))

    def score(text, focus):
        ids = tokenizer.encode(_prompt(text, focus), add_special_tokens=False)
        if len(ids) >= 512:
            raise ValueError("Фрагмент не помещается в контекст Qwen3.")
        # Only the last position participates in the choice. Avoid the full
        # sequence-length × vocabulary matrix on machines with 8 GB of RAM.
        hidden = net.model(mx.array([ids]))[:, -1:, :]
        project = net.model.embed_tokens.as_linear if net.args.tie_word_embeddings else net.lm_head
        logits = project(hidden)[0, 0]
        return list(ROLES.values())[mx.argmax(logits[mx.array(codes)]).item()]
    score.name = model.name + (f"+{adapter.name}" if adapter else "")
    try:
        yield score
    finally:
        del net
        mx.clear_cache()

"""Local Qwen3 classifier for one or two verbatim spans. No rule publication."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from .roles import ROLES

LABELS = {"role": tuple(ROLES.values()),
          "link": ("all", "any", "exception", "replaces", "review")}
DEPTH = 4
LORA = {"keys": ["self_attn.q_proj", "self_attn.v_proj"],
        "rank": 8, "scale": 20.0, "dropout": 0.0}
FORMAT = "qwen3-1.7b-conditions-2"
LINK_FORMAT = "qwen3-1.7b-links-3"


def sha256(path):
    with Path(path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def encode(tokenizer, text, focus, other=None):
    """Keep offsets exact, including when a quote cuts a subword in two."""
    if not isinstance(text, str) or not text or len(text) > 1800 or any(
            t in text for t in ("<|", "<think>", "</think>", "[1]", "[2]", "[/1]", "[/2]")):
        raise ValueError("Нужен короткий текст без управляющих маркеров.")
    parts = []
    for i, quote in enumerate([focus] if other is None else [focus, other], 1):
        if not isinstance(quote, str) or not quote.strip() or text.find(quote) < 0 or text.find(quote) != text.rfind(quote):
            raise ValueError("Каждая цитата должна встречаться в тексте ровно один раз.")
        start = text.index(quote)
        parts.append((start, start + len(quote), i))
    parts.sort()
    if len(parts) == 2 and parts[0][1] > parts[1][0]:
        raise ValueError("Цитаты не должны пересекаться.")
    ids = []
    def add(s):
        if s:
            ids.extend(tokenizer.encode(s, add_special_tokens=False))

    spans = {}
    add("Условие. " if other is None else "Связь условий. ")
    cursor = 0
    for start, stop, i in parts:
        add(text[cursor:start])
        add(f"[{i}]")
        left = len(ids)
        add(text[start:stop])
        spans[i] = (left, len(ids))
        add(f"[/{i}]")
        cursor = stop
    add(text[cursor:])
    add("\nРоль:" if other is None else "\nСвязь:")
    if len(ids) > 256:
        raise ValueError("Разбейте пункт на фрагменты до 256 токенов. Усечение отключено.")
    a, b = spans[1]
    if other is None:
        pools = [(max(0, a-16), a), (a, b), (b, min(b+12, len(ids)))]
    else:
        first, second = sorted(spans.values())
        pools = [spans[1], (first[1], second[0]), spans[2]]
    return ids, pools + [(len(ids)-1, len(ids))]


def selectors(pools, length):
    import numpy as np
    weights = np.zeros((len(pools), 4, length), dtype=np.float32)
    for i, regions in enumerate(pools):
        for j, (left, right) in enumerate(regions):
            if not 0 <= left < right <= length:
                raise ValueError("Некорректная граница фрагмента")
            weights[i, j, left:right] = 1 / (right - left)
    return weights


def setup(model_path, initial=None):
    """Freeze the quantized backbone. Only the last four Q/V adapters and head train."""
    import mlx.core as mx
    import mlx.nn as nn
    from mlx.utils import tree_flatten
    from mlx_lm import load
    from mlx_lm.models.base import create_attention_mask
    from mlx_lm.tuner.utils import linear_to_lora_layers
    mx.set_cache_limit(32 * 1024**2)
    model_path = Path(model_path).expanduser().resolve(strict=True)
    metadata = json.loads((model_path / "config.json").read_text())
    if (metadata.get("model_type"), metadata.get("hidden_size"), metadata.get(
            "num_hidden_layers"), metadata.get("quantization", {}).get("bits")) != (
            "qwen3", 2048, 28, 4):
        raise ValueError("Нужна локальная Qwen3 1.7B MLX 4-bit.")
    net, tok = load(str(model_path))
    net.freeze()
    linear_to_lora_layers(net, DEPTH, LORA)
    if initial is not None:
        config = json.loads((initial / "adapter_config.json").read_text())
        if config["lora_parameters"] != LORA or config["num_layers"] != DEPTH:
            raise ValueError("Неверная конфигурация стартового адаптера.")
        restore(net, initial / "adapters.safetensors")

    class Tail(nn.Module):
        def __init__(self, layers, norm, size):
            super().__init__()
            self.layers = layers
            self.norm = norm
            self.head = nn.Linear(4 * size, sum(map(len, LABELS.values())))

        def features(self, x, pool):
            mask = create_attention_mask(x)
            for layer in self.layers:
                x = layer(x, mask)
            pooled = pool @ self.norm(x).astype(mx.float32)
            features = mx.fast.layer_norm(pooled, None, None, 1e-5)
            return features.reshape(x.shape[0], -1)

        def __call__(self, x, pool, link):
            logits = self.head(self.features(x, pool))
            is_link = mx.arange(logits.shape[-1]) >= len(LABELS["role"])
            return mx.where(link[:, None] == is_link[None, :], logits, -1e9)

    def prefix(tokens):
        x = net.model.embed_tokens(tokens)
        mask = create_attention_mask(x)
        for layer in net.model.layers[:-DEPTH]:
            x = layer(x, mask)
        return x

    tail = Tail(net.model.layers[-DEPTH:], net.model.norm, net.args.hidden_size)
    weights = dict(tree_flatten(tail.trainable_parameters()))
    lora = [w for k, w in weights.items() if k.endswith((".lora_a", ".lora_b"))]
    if len(weights) != 18 or sum(w.size for w in lora) != 229376:
        raise ValueError("Обучаемые параметры расходятся с конфигурацией Qwen3.")
    return tok, prefix, tail


def checked_weights(module, path):
    import mlx.core as mx
    from mlx.utils import tree_flatten
    expected = dict(tree_flatten(module.trainable_parameters()))
    weights = mx.load(str(path))
    if weights.keys() != expected.keys() or any(
            w.shape != expected[k].shape for k, w in weights.items()):
        raise ValueError("Состав или размерность весов не соответствует адаптеру.")
    return list(weights.items())


def restore(module, path):
    module.load_weights(checked_weights(module, path), strict=False)


def verify_adapter(model, adapter):
    adapter = Path(adapter)
    config = json.loads((adapter / "conditions.json").read_text())
    if (config["format"] not in (FORMAT, LINK_FORMAT)
            or config["labels"] != {k: list(v) for k,v in LABELS.items()}
            or sha256(adapter / "weights.safetensors") != config["sha256"]
            or sha256(Path(model) / "model.safetensors") != config["base_sha256"]):
        raise ValueError("Контрольная сумма или формат модели не совпадают.")
    if config["format"] == LINK_FORMAT and (
            sha256(adapter / "roles.safetensors") != config["initial_sha256"]):
        raise ValueError("Изменились веса для определения ролей.")
    return config


def classifier(model, adapter):
    import mlx.core as mx
    adapter = Path(adapter)
    config = verify_adapter(model, adapter)
    tok, prefix, tail = setup(model)
    weights = {"link": checked_weights(tail, adapter / "weights.safetensors")}
    if config["format"] == LINK_FORMAT:
        weights["role"] = checked_weights(tail, adapter / "roles.safetensors")
    current = None
    tail.eval()

    def score(text, focus, other=None):
        nonlocal current
        ids, pools = encode(tok, text, focus, other)
        # Sequential local inference. Keep one quantized backbone in memory.
        task = "role" if other is None and "role" in weights else "link"
        if current != task:
            tail.load_weights(weights[task], strict=False)
            current = task
        hidden = prefix(mx.array([ids]))
        pooling = mx.array(selectors([pools], len(ids)))
        logits = tail(hidden, pooling, mx.array([other is not None]))
        idx = mx.argmax(logits[0]).item()
        return (LABELS["role"] + LABELS["link"])[idx]
    score.name = config["format"]
    return score


def link_conflict(proposal, reverse):
    return ((proposal in ("all", "any") and reverse != proposal) or
            (proposal in ("exception", "replaces") and reverse != "review"))


def classify(score, text, focus, other=None):
    """Report a hypothesis with exact evidence. Never grant a qualification."""
    task = "link" if other is not None else "role"
    proposal = score(text, focus, other)
    if proposal not in LABELS[task]:
        raise ValueError("Неизвестный класс.")
    result = {"status": "unresolved", "changes": [], "task": task, "model": score.name,
              "text": text, "focus": focus, "prediction": proposal}
    if task == "link":
        reverse = score(text, other, focus)
        if reverse not in LABELS["link"]:
            raise ValueError("Неизвестная связь.")
        result.update(other=other, reversed_prediction=reverse)
        # Reversing an exception or a replacement has no positive label in this schema.
        if link_conflict(proposal, reverse):
            result["conflict"] = True
    result["suggestion"] = "review" if result.get("conflict") else proposal
    return result

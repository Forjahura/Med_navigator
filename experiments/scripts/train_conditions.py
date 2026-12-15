"""Continue the local Qwen3 pilot with span and relation supervision on MLX."""
from __future__ import annotations

import argparse
import gc
import hashlib
import json
import math
from pathlib import Path
import random
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))

from qwen.conditions import FORMAT, LABELS, encode, selectors, setup, sha256
from scripts.roles_bench import records

DATA = BASE / "datasets" / "conditions"
BATCH = 4
SEED = 224


def load_data(split):
    if split not in ("train", "valid"):
        raise ValueError("Можно загружать только обучение и валидацию.")
    synthetic = [json.loads(s) for s in (DATA / f"{split}.jsonl").read_text().splitlines()]
    real = [dict(r, task="role", synthetic=False) for r in records() if r["split"] == split]
    if not all(r["synthetic"] and r["split"] == split for r in synthetic):
        raise ValueError("В синтетике посторонние строки.")
    if not all(r["order"] == {"train": "206н", "valid": "83н"}[split] for r in real):
        raise ValueError("Проверьте разделение приказов.")
    return synthetic + real


def chunks(rows):
    for i in range(0, len(rows), BATCH):
        yield rows[i:i+BATCH]


def reversed_links(rows):
    """Only symmetric links survive reversal. The reverse of a directed edit
    has no affirmative label in the five-class vocabulary.
    """
    return [dict(r, id=r["id"]+"-rev", focus=r["other"], other=r["focus"],
                 label="review" if r["label"] in ("exception", "replaces") else r["label"])
            for r in rows if r["task"] == "link"]


def cache_rows(rows, tok, prefix, cache):
    """Right padding never affects earlier states under Qwen's causal mask."""
    import mlx.core as mx
    items = [(encode(tok, r["text"], r["focus"], r.get("other")), r) for r in rows]
    items.sort(key=lambda i: len(i[0][0]))
    result = []
    for start in range(0, len(items), 2):
        group = items[start:start+2]
        length = max(len(q[0]) for q, _ in group)
        padded = [ids + [0]*(length-len(ids)) for (ids, _), _ in group]
        key = hashlib.sha256(json.dumps(padded).encode()).hexdigest()
        path = cache / (key + ".safetensors")
        if not path.exists():
            hidden = prefix(mx.array(padded))
            mx.eval(hidden)
            tmp = path.with_suffix(".tmp.safetensors")
            mx.save_safetensors(str(tmp), {"x": hidden})
            tmp.replace(path)
            del hidden
        for i, ((ids, pools), r) in enumerate(group):
            link = r["task"] == "link"
            if link != (r.get("other") is not None):
                raise ValueError(r["id"])
            label = LABELS[r["task"]].index(r["label"]) + (len(LABELS["role"]) if link else 0)
            result.append(((str(path), i, len(ids)), pools, link, label))
        if len(result) % 80 == 0:
            print("prefix", len(result), "/", len(rows), flush=True)
    print("prepared", len(result), "max tokens", length, flush=True)
    return result


def pack(batch):
    import mlx.core as mx
    paths, pools, tasks, labels = zip(*batch)
    xs = [mx.load(path)["x"][i, :length] for path, i, length in paths]
    length = max(x.shape[0] for x in xs)
    hidden = mx.stack([mx.pad(x, ((0, length-x.shape[0]), (0, 0))) for x in xs])
    return hidden, mx.array(selectors(pools, length)), mx.array(tasks), mx.array(labels)


def validate(net, valid):
    import mlx.core as mx
    net.eval()
    counts = {}
    for batch in chunks(valid):
        x, weights, task, gold = pack(batch)
        guess = mx.argmax(net(x, weights, task), axis=-1).tolist()
        for a,b in zip(gold.tolist(), guess):
            group = counts.setdefault(a, [0, 0])
            group[0] += int(a == b)
            group[1] += 1
    if len(counts) != sum(map(len, LABELS.values())):
        raise ValueError("Валидация должна охватывать все классы.")
    return {"macro_recall": round(sum(c / n for c,n in counts.values()) / len(counts), 6),
            "correct": sum(c for c,n in counts.values()), "n": len(valid)}


def train(args):
    import mlx.core as mx
    import mlx.nn as nn
    import mlx.optimizers as optim
    from mlx.utils import tree_flatten

    start = time.monotonic()
    mx.random.seed(SEED)
    rng = random.Random(SEED)
    dest = args.output
    dest.mkdir(parents=True, exist_ok=False)
    tok, prefix, net = setup(args.model, args.initial)
    initial = dict(tree_flatten(net.trainable_parameters()))
    mx.eval(initial)
    train_rows, valid_rows = load_data("train"), load_data("valid")
    if set(r["family"] for r in train_rows if r["synthetic"]) & set(
            r["family"] for r in valid_rows if r["synthetic"]):
        raise ValueError("Общие семейства train и valid")
    base_sha = sha256(args.model / "model.safetensors")
    cache = args.cache / f"{FORMAT}-{base_sha}"
    cache.mkdir(parents=True, exist_ok=True)
    train_data = cache_rows(train_rows, tok, prefix, cache)
    valid = cache_rows(valid_rows, tok, prefix, cache)
    if args.reverse_pairs:
        train_data.extend(cache_rows(reversed_links(train_rows), tok, prefix, cache))
        train_data.sort(key=lambda item: item[0][2])
    del tok, prefix
    gc.collect()
    mx.clear_cache()
    head_lr, lora_lr = (0.0002, 0.00003) if args.reverse_pairs else (0.00055, 0.00005)
    optimizer = optim.MultiOptimizer([optim.AdamW(head_lr), optim.AdamW(lora_lr)],
                                     [lambda key, _: key.startswith("head.")])

    def loss(model, x, weights, link, targets):
        return nn.losses.cross_entropy(model(x, weights, link), targets, reduction="mean")

    grad = nn.value_and_grad(net, loss)
    history = []
    signal = set()
    best = -1
    weights = dest / "weights.safetensors"
    for epoch in range(1, args.epochs+1):
        net.train()
        # Shuffle short length buckets and their contents, including the last partial batch.
        groups = []
        for i in range(0, len(train_data), 48):
            bucket = train_data[i:i+48]
            rng.shuffle(bucket)
            groups.extend(chunks(bucket))
        rng.shuffle(groups)
        total = 0.
        for step, batch in enumerate(groups, 1):
            value, grads = grad(net, *pack(batch))
            if len(signal) < 16:
                norms = {k: mx.max(mx.abs(v)) for k, v in tree_flatten(grads) if "lora_" in k}
                mx.eval(norms)
                signal.update(k for k, n in norms.items() if 0 < n.item() < math.inf)
            grads, norm = optim.clip_grad_norm(grads, max_norm=1.0)
            optimizer.update(net, grads)
            mx.eval(net.trainable_parameters(), optimizer.state, value, norm)
            if not math.isfinite(value.item()) or not math.isfinite(norm.item()):
                raise ValueError("Неустойчивое обучение.")
            total += value.item() * len(batch)
            if step % 30 == 0:
                print("epoch", epoch, "step", step, "/", len(groups), flush=True)
        metrics = validate(net, valid)
        history.append(dict(epoch=epoch, train_loss=round(total/len(train_data), 5),
                            valid=metrics, seconds=round(time.monotonic()-start, 1)))
        print(history[-1], flush=True)
        if metrics["macro_recall"] > best:
            best, chosen = metrics["macro_recall"], epoch
            trained = dict(tree_flatten(net.trainable_parameters()))
            changed = sum((v != initial[k]).any().item() for k,v in trained.items() if "lora_" in k)
            if changed != 16 or len(signal) != 16:
                raise RuntimeError(f"Изменились лишь {changed} из 16 тензоров LoRA.")
            mx.save_safetensors(str(weights), trained)
    metadata = dict(format=FORMAT, labels=LABELS, best_epoch=chosen, history=history,
                    sha256=sha256(weights), base_sha256=base_sha,
                    initial_sha256=sha256(args.initial / "adapters.safetensors"),
                    dataset_sha256={p.name: sha256(p) for p in (DATA/"train.jsonl",
                        DATA/"valid.jsonl", DATA.parent/"roles"/"roles.jsonl")},
                    train=len(train_data), valid=len(valid), seed=SEED, batch=BATCH,
                    reverse_pairs=args.reverse_pairs,
                    steps_per_epoch=len(groups), lora_lr=lora_lr, head_lr=head_lr,
                    changed_lora_tensors=changed, nonzero_lora_gradients=len(signal),
                    parameters=sum(v.size for v in initial.values()),
                    peak_mlx_mib=round(mx.get_peak_memory()/1024**2, 1))
    (dest/"conditions.json").write_text(json.dumps(metadata, indent=2)+"\n")
    print("selected", chosen, "MiB", metadata["peak_mlx_mib"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("model", "initial", "output"):
        parser.add_argument("--"+key, type=Path, required=True)
    parser.add_argument("--cache", type=Path, default=BASE / "reports" / "condition-prefix")
    parser.add_argument("--reverse-pairs", action="store_true",
                        help="Also train reversed links under a lower learning rate")
    parser.add_argument("--epochs", type=int, default=6, choices=range(1, 21))
    train(parser.parse_args())

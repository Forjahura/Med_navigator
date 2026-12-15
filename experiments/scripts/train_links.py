"""Continue the actual conditions-pairs tail. Does not read the held-out answers."""
from __future__ import annotations

import argparse
from collections import Counter
import gc
import json
import math
from pathlib import Path
import random
import shutil
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from scripts.link_data import NEW, training
from scripts.link_metrics import measure, select, eligible
from scripts.train_conditions import cache_rows, pack, reversed_links
from qwen.conditions import (FORMAT, LABELS, LINK_FORMAT, encode, restore,
                               setup, sha256, verify_adapter)

TASK = LABELS["link"]
OFFSET = len(LABELS["role"])
SEED = 315
PARENT_SHA = "ec97a603f25f7b0b7cd3ce909f1440f45a11f0f55fa33c3b412e7a455f326e4b"
BATCH = 8
CONFIG = {"head":dict(batch=32, epochs=4, head_lr=0.00009),
          "lora":dict(batch=BATCH, epochs=3, head_lr=0.000055, lora_lr=0.000012)}


def batches(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i+n]


def prepare_validation(rows, tokenizer, prefix, cache):
    # cache_rows sorts stably by token length for minimal right padding.
    paired = rows + reversed_links(rows)
    order = sorted(range(len(paired)), key=lambda i: len(encode(
        tokenizer, paired[i]["text"], paired[i]["focus"], paired[i]["other"])[0]))
    cached = cache_rows(paired, tokenizer, prefix, cache)
    if any(paired[i]["label"] != TASK[example[3]-OFFSET]
           for i, example in zip(order, cached, strict=True)):
        raise ValueError("Разметка разошлась с порядком кеша.")
    return cached, order


def features(tail, cached):
    import mlx.core as mx
    outputs = []
    tail.eval()
    for i, batch in enumerate(batches(cached, BATCH)):
        x, weights, _, _ = pack(batch)
        outputs.append(tail.features(x, weights))
        mx.eval(outputs[-1])
        if i and i % 100 == 0:
            print("features", i * BATCH, "/", len(cached), flush=True)
    return mx.concatenate(outputs)


def validate(net, original, cached, order):
    import mlx.core as mx
    net.eval()
    guesses = []
    for group in batches(cached, BATCH):
        x, weights, _, _ = pack(group)
        guesses.extend(mx.argmax(net(x, weights), axis=1).tolist())
    by_question = [None] * len(order)
    for pos, index in zip(order, guesses, strict=True):
        by_question[pos] = TASK[index]
    n = len(original)
    return measure(original, by_question[:n], by_question[n:])[0]


def save_tail(path, initial, net):
    import mlx.core as mx
    from mlx.utils import tree_flatten
    trained = dict(tree_flatten(net.trunk.trainable_parameters()))
    changed = sum((v != initial[k]).any().item() for k,v in trained.items())
    for name in ("weight", "bias"):
        key = "head." + name
        trained[key] = mx.concatenate([initial[key][:OFFSET], getattr(net.project, name)])
    if trained.keys() != initial.keys():
        raise ValueError("Неполный адаптер.")
    mx.save_safetensors(str(path), trained)
    return changed


def run(args):
    import mlx.core as mx
    import mlx.nn as nn
    import mlx.optimizers as optim
    from mlx.utils import tree_flatten

    class Links(nn.Module):
        def __init__(self, base):
            super().__init__()
            self.trunk = base
            self.project = nn.Linear(base.head.weight.shape[1], len(TASK))
            self.project.weight = base.head.weight[OFFSET:]
            self.project.bias = base.head.bias[OFFSET:]

        def __call__(self, x, pool):
            return self.project(self.trunk.features(x, pool))

    start = time.monotonic()
    mx.random.seed(SEED)
    parent = verify_adapter(args.model, args.initial)
    if parent["format"] != FORMAT or parent["sha256"] != PARENT_SHA:
        raise ValueError("Требуется проверенный исходный адаптер conditions-pairs.")
    def data_hashes():
        return {s:sha256(NEW/f"{s}.jsonl") for s in ("train","valid")}
    protocol = BASE/"scripts"/"link_protocol.md"
    protocol_sha, data_sha = sha256(protocol), data_hashes()
    train, dev = training()
    out = args.output
    out.mkdir(parents=True, exist_ok=False)
    tok, prefix, tail = setup(args.model)
    init_path = args.initial/"weights.safetensors"
    restore(tail, init_path)
    initial = dict(tree_flatten(tail.trainable_parameters()))
    mx.eval(initial)
    tail.head.freeze()
    cache = args.cache / f"{FORMAT}-{parent['base_sha256']}"
    cache.mkdir(parents=True, exist_ok=True)
    cached = cache_rows(train, tok, prefix, cache)
    valid, order = prepare_validation(dev, tok, prefix, cache)
    del prefix, tok
    gc.collect()
    mx.clear_cache()
    net = Links(tail)
    history = []
    baseline = validate(net, dev, valid, order)
    history.append(dict(mode="parent", epoch=0, valid=baseline, eligible=True))
    print("parent", baseline, flush=True)
    counts = Counter(x[3]-OFFSET for x in cached)
    balance = [len(cached)/(len(TASK)*counts[i]) for i in range(len(TASK))]
    class_weights = mx.array(balance)
    labels = mx.array([r[3]-OFFSET for r in cached])
    fixed = features(tail, cached)
    mx.eval(fixed, labels)
    print("features cached", fixed.shape, flush=True)
    files = {}
    for mode, cfg in CONFIG.items():
        linear = mode == "head"
        net = Links(tail)  # Independent head, initialized from the original five outputs.
        subject = net.project if linear else net
        params = dict(tree_flatten(subject.trainable_parameters()))
        nparams = sum(w.size for w in params.values())
        if nparams != (40965 if linear else 270341):
            raise ValueError(f"Unexpected parameter count {nparams}")
        rng = random.Random(SEED)
        optimizer = optim.AdamW(cfg["head_lr"], weight_decay=0)
        if not linear:
            optimizer = optim.MultiOptimizer(
                [optimizer, optim.AdamW(cfg["lora_lr"], weight_decay=0)],
                [lambda key, _: key.startswith("project.")])
        signal = set()

        def loss(module, x, pool, y):
            logits = module(x) if linear else module(x, pool)
            return mx.mean(nn.losses.cross_entropy(logits, y, reduction="none") * class_weights[y])

        grad = nn.value_and_grad(subject, loss)
        for epoch in range(1, cfg["epochs"]+1):
            net.train()
            groups = []
            for bucket in batches(list(range(len(cached))), 96 if not linear else len(cached)):
                rng.shuffle(bucket)
                groups.extend(batches(bucket, cfg["batch"]))
            rng.shuffle(groups)
            total = 0.
            for step, indices in enumerate(groups, 1):
                if linear:
                    ids = mx.array(indices)
                    x, w, y = fixed[ids], None, labels[ids]
                else:
                    x, w, _, target = pack([cached[i] for i in indices])
                    y = target - OFFSET
                value, gradients = grad(subject, x, w, y)
                if len(signal) < len(params):
                    norms = {k: mx.max(mx.abs(v)) for k,v in tree_flatten(gradients)}
                    mx.eval(norms)
                    signal.update(k for k,n in norms.items() if 0 < n.item() < math.inf)
                gradients, norm = optim.clip_grad_norm(gradients, max_norm=1.0)
                optimizer.update(subject, gradients)
                mx.eval(subject.trainable_parameters(), optimizer.state, value, norm)
                if not (math.isfinite(value.item()) and math.isfinite(norm.item())):
                    raise ValueError("Неустойчивое обучение.")
                total += value.item() * len(indices)
                if step % 100 == 0:
                    print(mode, epoch, step, "/", len(groups), flush=True)
            metrics = validate(net, dev, valid, order)
            path = out / f"{mode}-{epoch}.safetensors"
            changed = save_tail(path, initial, net)
            if changed != (0 if linear else 16) or len(signal) != len(params):
                raise ValueError(f"Проверьте градиенты {len(signal)} или изменения LoRA {changed}")
            entry = dict(mode=mode, epoch=epoch, train_loss=round(total/len(cached), 6),
                         valid=metrics, steps=len(groups), parameters=nparams,
                         changed_lora_tensors=changed, tensors_with_gradient=len(signal),
                         eligible=eligible(baseline,metrics), sha256=sha256(path),
                         seconds=round(time.monotonic()-start,1))
            history.append(entry)
            files[mode,epoch] = path
            (out/"history.json").write_text(json.dumps(history,indent=2)+"\n")
            print(mode, epoch, entry["train_loss"], metrics, "eligible", entry["eligible"], flush=True)
        if linear:
            del fixed
            mx.clear_cache()

    chosen = select(history)
    if data_sha != data_hashes() or protocol_sha != sha256(protocol) or sha256(init_path) != PARENT_SHA:
        raise ValueError("Входные данные эксперимента изменились.")
    # The immutable parent may win. Also retain both experimental runs for inspection.
    chosen_file = files.get((chosen["mode"], chosen["epoch"]), init_path)
    shutil.copyfile(init_path, out/"roles.safetensors")
    shutil.copyfile(chosen_file, out/"weights.safetensors")
    config = dict(format=LINK_FORMAT, labels=LABELS, initial_sha256=parent["sha256"],
                  base_sha256=parent["base_sha256"], sha256=sha256(out/"weights.safetensors"),
                  protocol_sha256=protocol_sha, dataset_sha256=data_sha,
                  options=CONFIG, seed=SEED, balance=balance, training=len(cached),
                  validation=len(dev), selected=[chosen["mode"],chosen["epoch"]],
                  peak_mlx_mib=round(mx.get_peak_memory()/2**20,1), history=history)
    (out/"conditions.json").write_text(json.dumps(config,indent=2)+"\n")
    print("FROZEN", config["selected"], config["sha256"], config["peak_mlx_mib"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("model", "initial", "output"):
        parser.add_argument("--"+key, type=Path, required=True)
    parser.add_argument("--cache", type=Path, default=BASE/"reports"/"condition-prefix")
    run(parser.parse_args())

"""Specialize the v3 Q/V adapters for one complete two- or three-quote expression."""
from __future__ import annotations

import argparse
from collections import Counter
import gc
import json
import math
from pathlib import Path
import random
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from scripts.structure_data import V4, read_data
from scripts.structure_cache import DEFAULT_CACHE, PARENT
from scripts.structure_metrics import metrics
from qwen.structure import LABELS, FORMAT, new_head, logits
from qwen.conditions import selectors, setup, restore, sha256, verify_adapter

SEED = 457
PROTOCOL = BASE/"scripts/structure_protocol.md"
SCHEDULE = (dict(mode="head",epochs=5,batch=32,lr=0.00018),
            dict(mode="lora",epochs=3,batch=4,lr=0.00006,adapter_lr=0.000014))


def chunks(items,size):
    for i in range(0,len(items),size):
        yield items[i:i+size]


def cached(cache,manifest,rows,split):
    items=manifest[split]
    if items["sha256"] != sha256(V4/(split+".jsonl")):
        raise ValueError("Разметка изменилась после подготовки признаков")
    result=[]
    for r,e in zip(rows,items["entries"],strict=True):
        if r["id"]!=e["id"]:
            raise ValueError("Переставлены примеры")
        result.append((str(cache/e["file"]),e["length"],e["pools"],len(r["atoms"])==2,
                       LABELS.index(r["label"]),1. if r["synthetic"] else 3.))
    return result


def pack(items):
    import mlx.core as mx
    files, lengths, pools, pairs, labels, importance=zip(*items)
    width=max(lengths)
    xs=[mx.pad(mx.load(p)["x"], ((0,width-n),(0,0))) for p,n in zip(files,lengths)]
    return (mx.stack(xs),mx.array(selectors(pools,width)),mx.array(pairs),mx.array(labels),
            mx.array(importance))


def validate(net,rows,data):
    import mlx.core as mx
    net.eval()
    preds=[]
    for item in data:
        x,w,pair,_,_=pack([item])
        preds.append(LABELS[mx.argmax(logits(net,x,w,pair)[0]).item()])
    return metrics(rows,preds)


def run(args):
    import mlx.core as mx
    import mlx.nn as nn
    import mlx.optimizers as optim
    from mlx.utils import tree_flatten
    mx.random.seed(SEED)
    rng=random.Random(SEED)
    start=time.monotonic()
    cfg=verify_adapter(args.model,args.initial)
    cache=args.cache
    manifest=json.loads((cache/"manifest.json").read_text())
    if (cfg["sha256"]!=PARENT or cfg["base_sha256"]!=manifest["base_sha256"] or
            manifest["encoder_sha256"]!=sha256(BASE/"qwen/structure.py")):
        raise ValueError("Требуются исходные веса links-v3 и актуальный кеш")
    train_rows,dev_rows=read_data()
    train=cached(cache,manifest,train_rows,"train")
    dev=cached(cache,manifest,dev_rows,"valid")
    protocol_hash=sha256(PROTOCOL)
    args.output.mkdir(parents=True,exist_ok=False)
    tok,prefix,net=setup(args.model)
    restore(net,args.initial/"weights.safetensors")
    new_head(net)
    initial=dict(tree_flatten(net.trainable_parameters()))
    mx.eval(initial)
    del tok,prefix
    gc.collect()
    mx.clear_cache()
    if sum(w.size for w in initial.values())!=229376+8193*7:
        raise ValueError("Unexpected trainable parameters")
    counts=Counter(r[4] for r in train)
    balance=mx.array([len(train)/(len(LABELS)*counts[i]) for i in range(len(LABELS))])
    # States for the frozen-head stage are computed only once.
    net.eval()
    parts=[]
    for group in chunks(train,4):
        x,w,*_=pack(group)
        parts.append(net.features(x,w))
        mx.eval(parts[-1])
    fixed=mx.concatenate(parts)
    mx.eval(fixed)
    del parts
    print("features",fixed.shape,flush=True)
    history=[]
    best=-math.inf
    weights=args.output/"weights.safetensors"
    for phase in SCHEDULE:
        head=phase["mode"]=="head"
        if not head:
            # Continue from the best head on the same development split.
            restore(net,weights)
            del fixed
            mx.clear_cache()
        subject=net.head if head else net
        optimiz=optim.AdamW(phase["lr"],weight_decay=0)
        if not head:
            optimiz=optim.MultiOptimizer([optimiz,optim.AdamW(phase["adapter_lr"],weight_decay=0)],
                                         [lambda k,_:k.startswith("head.")])
        def objective(module,x,w,pair,labels,factor):
            if head:
                scores=mx.where(pair[:,None] & (mx.arange(7)[None,:]>=3),-1e9,module(x))
            else:
                scores=logits(module,x,w,pair)
            return mx.mean(nn.losses.cross_entropy(scores,labels,reduction="none") *
                           balance[labels]*factor)
        grad=nn.value_and_grad(subject,objective)
        signal=set()
        expected=2 if head else 18
        for epoch in range(1,phase["epochs"]+1):
            net.train()
            sequence=sorted(range(len(train)),key=lambda i:train[i][1])
            batches=[]
            for bucket in chunks(sequence,len(sequence) if head else 96):
                rng.shuffle(bucket)
                batches.extend(chunks(bucket,phase["batch"]))
            rng.shuffle(batches)
            total=0.
            for step,ids in enumerate(batches,1):
                group=[train[i] for i in ids]
                if head:
                    batch=(fixed[mx.array(ids)],None,*(mx.array([g[k] for g in group]) for k in (3,4,5)))
                else:
                    batch=pack(group)
                loss,grads=grad(subject,*batch)
                if len(signal)<expected:
                    norms={k:mx.max(mx.abs(v)) for k,v in tree_flatten(grads)}
                    mx.eval(norms)
                    signal.update(k for k,v in norms.items() if 0<v.item()<math.inf)
                grads,norm=optim.clip_grad_norm(grads,max_norm=1.)
                optimiz.update(subject,grads)
                mx.eval(subject.trainable_parameters(),optimiz.state,loss,norm)
                if not all(math.isfinite(z.item()) for z in (loss,norm)):
                    raise ValueError("Нестабильное обучение")
                total+=loss.item()*len(ids)
                if step%50==0:
                    print(phase["mode"],epoch,step,len(batches),flush=True)
            metrics_dev=validate(net,dev_rows,dev)
            trained=dict(tree_flatten(net.trainable_parameters()))
            changed=sum((v!=initial[k]).any().item() for k,v in trained.items() if "lora_" in k)
            if changed!=(0 if head else 16) or len(signal)!=expected:
                raise ValueError(f"Градиенты {len(signal)}, изменения LoRA {changed}")
            entry=dict(mode=phase["mode"],epoch=epoch,loss=round(total/len(train),6),
                       valid=metrics_dev,changed_lora=changed,nonzero_gradients=len(signal),
                       seconds=round(time.monotonic()-start,1))
            history.append(entry)
            if metrics_dev["score"]>best:
                best=metrics_dev["score"]
                mx.save_safetensors(str(weights),trained)
                selected=[phase["mode"],epoch]
            print(phase["mode"],epoch,entry["loss"],metrics_dev["correct"],
                  "false",metrics_dev["false_allow"],"macro",metrics_dev["macro_recall"],
                  "score",metrics_dev["score"],flush=True)
            (args.output/"history.json").write_text(json.dumps(history,indent=2))
        mx.save_safetensors(str(args.output/(phase["mode"]+"-last.safetensors")),trained)
    if sha256(PROTOCOL)!=protocol_hash or any(manifest[s]["sha256"]!=sha256(V4/(s+".jsonl"))
                                             for s in ("train","valid")):
        raise ValueError("Протокол либо разметка изменились после старта")
    meta=dict(format=FORMAT,labels=LABELS,seed=SEED,options=SCHEDULE,initial_sha256=PARENT,
              selected=selected,history=history,protocol_sha256=protocol_hash,
              base_sha256=cfg["base_sha256"],sha256=sha256(weights),
              training=len(train),real_train=sum(not r["synthetic"] for r in train_rows),
              dataset_sha256={s:manifest[s]["sha256"] for s in ("train","valid")},
              real_weight=3,peak_mib=round(mx.get_peak_memory()/2**20,1))
    (args.output/"structure.json").write_text(json.dumps(meta,indent=2)+"\n")
    print("FROZEN",selected,meta["sha256"],meta["peak_mib"])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("model","initial","output"):
        parser.add_argument("--"+name,type=Path,required=True)
    parser.add_argument("--cache",type=Path,default=DEFAULT_CACHE)
    run(parser.parse_args())

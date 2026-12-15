"""Diagnose batch vs single-example inference on validation only, with fixed weights."""
import argparse
import json
from pathlib import Path
import sys
BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from scripts.link_data import read
from scripts.train_links import (prepare_validation, BATCH, TASK, OFFSET, batches, pack)
from scripts.train_conditions import reversed_links
from qwen.conditions import FORMAT, encode, selectors, setup, restore, verify_adapter


def check(args):
    import mlx.core as mx
    cfg = verify_adapter(args.model,args.adapter)
    rows = read("valid")
    paired = rows + reversed_links(rows)
    tok, prefix, tail = setup(args.model)
    restore(tail, args.adapter/"weights.safetensors")
    tail.eval()
    cache = BASE/"reports"/"condition-prefix"/f"{FORMAT}-{cfg['base_sha256']}"
    valid, order = prepare_validation(rows, tok, prefix, cache)
    changes, match = [], {}
    for batch in batches(list(range(len(valid))),BATCH):
        examples = [valid[i] for i in batch]
        x, weights, tasks, _ = pack(examples)
        feat = tail.features(x, weights)
        narrow = mx.addmm(tail.head.bias[OFFSET:], feat, tail.head.weight[OFFSET:].T)
        full = tail.head(feat)[:,OFFSET:]
        mx.eval(narrow, full)
        for pos,i in enumerate(batch):
            r = paired[order[i]]
            ids, spans = encode(tok, r["text"], r["focus"],r["other"])
            pool = mx.array(selectors([spans],len(ids)))
            single = x[pos:pos+1,:len(ids)]
            stored = tail(single,pool,mx.array([True]))[0,OFFSET:]
            fresh = prefix(mx.array([ids]))
            direct = tail(fresh,pool,mx.array([True]))[0,OFFSET:]
            scores = {"train_batch":narrow[pos],"full_batch":full[pos],
                      "cached_single":stored,"live_single":direct}
            pred = {k:TASK[mx.argmax(v).item()] for k,v in scores.items()}
            if order[i] < len(rows):
                for key, label in pred.items():
                    match[key] = match.get(key,0) + int(label == r["label"])
            if len(set(pred.values())) > 1:
                changes.append(dict(id=r["id"],label=r["label"],predictions=pred,
                       peak_feature_delta=mx.max(mx.abs(single-fresh)).item(),
                       logits={k:v.tolist() for k,v in scores.items()}))
    result=dict(sha256=cfg["sha256"], n=len(rows), correct=match, differences=changes)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    print("validation", match, "changed predictions incl. reverse", len(changes))


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("model","adapter","out"):
        parser.add_argument("--"+name, type=Path,required=True)
    check(parser.parse_args())

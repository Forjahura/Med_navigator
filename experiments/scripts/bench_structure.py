"""After selection, compare the direct model, explicit logic and pair composition."""
from __future__ import annotations

import argparse
from itertools import combinations
import json
from pathlib import Path
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from scripts.structure_control import DIGESTS, SCAN_SHA, evaluation_sets
from scripts.structure_data import V4, read_data
from scripts.structure_metrics import metrics, compose
from scripts.structure_cache import PARENT
from qwen.conditions import classifier, classify, sha256, verify_adapter
from qwen.structure import load_structure, inspect_structure

CUES=BASE/"qwen/structural_cues.py"


def checkpoint(args,cfg,row,method,calculate):
    """Keep predictions across macOS memory-pressure stops, without consulting labels."""
    if not args.cache:
        return calculate()
    import hashlib
    import mlx.core as mx
    identity=json.dumps([method,cfg["sha256"],PARENT,sha256(CUES),sha256(Path(__file__)),
                         sha256(BASE/"qwen/conditions.py"),sha256(BASE/"qwen/structure.py"),
                         row["text"],row["atoms"]],ensure_ascii=False)
    key=hashlib.sha256(identity.encode()).hexdigest()
    path=args.cache/(key+".json")
    if path.exists():
        return json.loads(path.read_text())
    prediction=calculate()
    tmp=path.with_suffix(".partial")
    tmp.write_text(json.dumps(prediction,ensure_ascii=False))
    tmp.replace(path)
    mx.clear_cache()
    return prediction


def verify_selection(folder):
    config=json.loads((folder/"structure.json").read_text())
    selected=max(config["history"],key=lambda entry:entry["valid"]["score"])
    if (config["selected"] != [selected["mode"],selected["epoch"]]
            or config["initial_sha256"]!=PARENT or config["sha256"]!=sha256(folder/"weights.safetensors")
            or config["protocol_sha256"]!=sha256(BASE/"scripts/structure_protocol.md")
            or any(v!=sha256(V4/(k+".jsonl")) for k,v in config["dataset_sha256"].items())):
        raise ValueError("Разметка либо выбранные веса не совпадают с протоколом")
    return config


def baseline(args, cfg, sets):
    parent=verify_adapter(args.model,args.initial)
    if parent["sha256"]!=PARENT:
        raise ValueError("Сравнение требует исходный адаптер links-v3")
    old=classifier(args.model,args.initial)
    pairs={}
    for split,rows in sets.items():
        started=time.monotonic()
        for row in rows:
            def calculate():
                return [classify(old,row["text"],a,b)["suggestion"]
                        for a,b in combinations(row["atoms"],2)]
            pairs[row["id"]]=checkpoint(args,cfg,row,"pairs",calculate)
        print("parent",split,len(rows),round(time.monotonic()-started,1),flush=True)
    with args.pairs.open("x", encoding="utf-8") as f:
        json.dump(dict(parent=PARENT,chosen=cfg["sha256"],votes=pairs),f,indent=2)


def evaluate(args,cfg,sets,excluded):
    parent=json.loads(args.pairs.read_text())
    if parent["parent"]!=PARENT or parent["chosen"]!=cfg["sha256"]:
        raise ValueError("Сравниваются разные модели.")
    predictor=load_structure(args.model,args.adapter)
    report=dict(training=cfg,control_hashes=DIGESTS,scan_sha256=SCAN_SHA,
                cues_sha256=sha256(CUES),excluded=excluded,results={})
    dev=read_data()[1]
    report["live_validation"]=metrics(dev,[
        checkpoint(args,cfg,r,"valid",lambda:predictor(r["text"],r["atoms"])) for r in dev])
    methods=("pairs","direct","explicit","confirmed")
    for group,rows in sets.items():
        started=time.monotonic()
        results=[]
        for r in rows:
            votes=parent["votes"][r["id"]]
            if len(votes)!=(3 if len(r["atoms"])==3 else 1):
                raise ValueError(r["id"])
            direct=checkpoint(args,cfg,r,"direct",
                              lambda:inspect_structure(r["text"],r["atoms"],predictor))
            if direct["status"]!="unresolved" or direct["changes"]:
                raise AssertionError("Unexpected update")
            results.append(dict(id=r["id"],family=r["family"],size=len(r["atoms"]),
                                expected=r["label"],prior_votes=votes,pairs=compose(votes),
                                direct=direct["prediction"],explicit=direct["explicit"],
                                confirmed=direct["suggestion"]))
        scores={name:metrics(rows,[a[name] for a in results]) for name in methods}
        report["results"][group]=dict(metrics=scores,answers=results)
        print(group,round(time.monotonic()-started,1),
              [(k,v["correct"],v["concrete"],v["false_allow"]) for k,v in scores.items()],
              flush=True)
    with args.out.open("x",encoding="utf-8") as f:
        json.dump(report,f,ensure_ascii=False,indent=2)
        f.write("\n")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task",choices=["baseline","assess"])
    for name in ("model","adapter","pairs"):
        parser.add_argument("--"+name,type=Path,required=True)
    parser.add_argument("--initial",type=Path)
    parser.add_argument("--out",type=Path)
    parser.add_argument("--cache",type=Path,help="Local directory for restartable predictions")
    args=parser.parse_args()
    if args.cache:
        args.cache.mkdir(parents=True,exist_ok=True)
    cfg=verify_selection(args.adapter)
    sets,excluded=evaluation_sets()
    if args.task=="baseline" and args.initial and not args.pairs.exists():
        baseline(args,cfg,sets)
    elif args.task=="assess" and args.out and not args.out.exists():
        evaluate(args,cfg,sets,excluded)
    else:
        parser.error("Нужен новый выходной файл и --initial для baseline или --out для assess.")

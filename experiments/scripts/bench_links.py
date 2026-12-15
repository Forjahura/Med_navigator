"""One evaluation after locking the v3 weights. Never imports the optimizer."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from runpy import run_path
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from scripts.link_data import (CONTROL, DATA, NEW, generated, previous, read, separate)
from scripts.link_metrics import measure, select
from qwen.conditions import (LABELS, LINK_FORMAT, checked_weights, encode, selectors,
                               setup, sha256, verify_adapter)


def evaluation_sets():
    if sha256(DATA / "holdout_v3.py") != CONTROL:
        raise ValueError("Изменился исходник независимой разметки")
    control = read("control")
    if control != generated("holdout","v3blind"):
        raise ValueError("Не совпадают ответы закрытой выборки")
    archive = list(run_path(str(DATA/"archive_v3.py"))["cases"]())
    groups = {"valid":read("valid"), "control":control,
              "prior":[r for s in ("test","multi","mock") for r in previous(s)],
              "real":previous("real_links"), "archive":archive}
    separate({"train":read("train"), **{k:v for k,v in groups.items() if k != "archive"}})
    if {r["text"] for r in archive} & {r["text"] for r in read("train")}:
        raise ValueError("В архивной проверке есть обучающий текст")
    return groups


def acceptable(stats, roles_equal):
    before, after = stats["control"]["parent"], stats["control"]["selected"]
    return (roles_equal and after["macro_recall"] > before["macro_recall"]
            and after["specific_wrong"] <= before["specific_wrong"]
            and after["complete"] >= before["complete"]
            and all(stats[group]["selected"]["specific_wrong"] <=
                    stats[group]["parent"]["specific_wrong"] for group in ("real","archive")))


def run(args):
    import mlx.core as mx
    parent = verify_adapter(args.model, args.initial)
    dest = args.adapter
    config = verify_adapter(args.model, dest)
    best = select(config["history"])
    if (config["format"] != LINK_FORMAT or config["initial_sha256"] != parent["sha256"]
            or config["selected"] != [best["mode"],best["epoch"]]
            or config["sha256"] != best.get("sha256",parent["sha256"])
            or config["protocol_sha256"] != sha256(BASE / "scripts" / "link_protocol.md")
            or any(sha256(NEW/f"{k}.jsonl") != digest
                   for k,digest in config["dataset_sha256"].items())):
        raise ValueError("Контрольный набор можно открыть только после фиксации весов.")
    groups = evaluation_sets()
    report = {"metadata":config, "control_sha256":sha256(NEW/"control.jsonl"),
              "archive_sha256":sha256(DATA/"archive_v3.py"), "metrics":{}, "predictions":{}}
    tok, prefix, tail = setup(args.model)
    weights = {"parent":checked_weights(tail,args.initial/"weights.safetensors"),
               "selected":checked_weights(tail,dest/"weights.safetensors")}
    tail.eval()

    def compare(row, forward):
        a,b = (row["focus"],row["other"]) if forward else (row["other"],row["focus"])
        ids, spans = encode(tok, row["text"], a, b)
        x = prefix(mx.array([ids]))
        pool = mx.array(selectors([spans],len(ids)))
        # Reuse only the frozen 24-layer prefix, with no right padding.
        responses = {}
        for tag, tensors in weights.items():
            tail.load_weights(tensors, strict=False)
            output = tail(x, pool, mx.array([True]))
            responses[tag] = LABELS["link"][mx.argmax(output[0,len(LABELS["role"]):]).item()]
        return responses

    for split, rows in groups.items():
        started = time.monotonic()
        pairs = [(compare(r, True), compare(r, False)) for r in rows]
        metrics, details = {}, {}
        for tag in weights:
            metrics[tag], details[tag] = measure(
                rows, [a[tag] for a,b in pairs], [b[tag] for a,b in pairs])
        report["metrics"][split] = metrics
        report["predictions"][split] = details
        print(split, "seconds", round(time.monotonic()-started,1),
              [(k,s["correct"],s["n"],s["specific_wrong"],s["complete"])
               for k,s in metrics.items()], flush=True)

    # Role tensor identity is checked before running. A separate CLI replay tests dispatch.
    report["role_replay"] = json.loads(args.roles.read_text())
    if report["role_replay"]["sha256"] != config["sha256"]:
        raise ValueError("Роли проверены на другой версии.")
    report["recommend"] = acceptable(report["metrics"], report["role_replay"]["matches"] ==
                                     report["role_replay"]["n"] == 118)
    report["peak_mlx_mib"] = round(mx.get_peak_memory()/2**20, 1)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print("recommend", report["recommend"])


def roles(args):
    from qwen.conditions import classifier
    from scripts.conditions_bench import test_sets
    saved = json.loads((BASE/"scripts"/"conditions_results.json").read_text())
    cfg = verify_adapter(args.model,args.adapter)
    if cfg["initial_sha256"] != saved["candidates"][saved["selected"]]["training"]["sha256"]:
        raise ValueError("Сверка с другой исходной версией.")
    predict = classifier(args.model,args.adapter)
    diffs, n = [], 0
    for name,rows in test_sets().items():
        if rows[0]["task"] != "role":
            continue
        for r, old in zip(rows,saved["metrics"][name]["answers"],strict=True):
            if r["id"] != old["id"]:
                raise ValueError("Порядок примеров изменился")
            before = predict(r["text"], r["focus"])
            if n == 0:
                demo = read("valid")[0]
                predict(demo["text"], demo["focus"], demo["other"])
                if predict(r["text"], r["focus"]) != before:
                    raise ValueError("Сбой переключения весов")
            if before != old["actual"]:
                diffs.append(r["id"])
            n += 1
    result = dict(sha256=cfg["sha256"], n=n, matches=n-len(diffs), different=diffs)
    with args.roles.open("x", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print(result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=("roles", "links"))
    for name in ("model", "adapter", "roles"):
        parser.add_argument("--"+name, type=Path, required=True)
    parser.add_argument("--initial", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.task == "roles":
        roles(args)
    elif not args.initial or not args.out or args.out.exists():
        parser.error("Нужны --initial и новый --out.")
    else:
        run(args)

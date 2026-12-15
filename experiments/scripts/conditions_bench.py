"""Held-out evaluation of a frozen local adapter, without publishing any rules."""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from qwen.conditions import classify, sha256
from qwen.local import local_model
from qwen.roles import rule_role
from scripts.roles_bench import records
from scripts.train_conditions import load_data, reversed_links

DATA = BASE / "datasets" / "conditions"


def test_sets():
    groups = {}
    for split in ("test", "real_links", "multi", "mock"):
        rows = [json.loads(s) for s in (DATA / f"{split}.jsonl").read_text().splitlines()]
        for r in rows:
            if r["split"] != split or r["synthetic"] != (split != "real_links"):
                raise ValueError(f"{split} {r['id']}")
        for task in ("role", "link"):
            subset = [r for r in rows if r["task"] == task]
            if subset:
                groups[split + "_" + task] = subset
    for order in ("707н", "83н"):
        groups[order] = [dict(r, task="role") for r in records() if r["order"] == order]
    return groups


def metrics(answers):
    by_class = defaultdict(lambda: [0, 0])
    clauses = defaultdict(list)
    for a in answers:
        by_class[a["expected"]][0] += int(a["actual"] == a["expected"])
        by_class[a["expected"]][1] += 1
        clauses[a["clause_id"]].append(a["actual"] == a["expected"])
    score = {"n": len(answers), "correct": sum(c for c,n in by_class.values()),
             "by_class_correct_total": dict(sorted(by_class.items())),
             "macro_recall": round(sum(c/n for c,n in by_class.values())/len(by_class), 4),
             "complete_clauses": sum(all(v) for v in clauses.values()), "clauses": len(clauses)}
    if "reverse" in answers[0]:
        covered = [a for a in answers if a["suggestion"] != "review"]
        score.update(
            wrong_positive=sum(a["actual"] not in (a["expected"], "review") for a in answers),
            all_to_any=sum(a["expected"]=="all" and a["actual"]=="any" for a in answers),
            any_to_all=sum(a["expected"]=="any" and a["actual"]=="all" for a in answers),
            suggested=len(covered),
            wrong_suggestions=sum(a["suggestion"] != a["expected"] for a in covered),
            reverse_conflicts=sum(a["actual"] != a["suggestion"] for a in answers))
    return score


def evaluate(rows, scorer):
    started = time.monotonic()
    answers = []
    for row in rows:
        a = dict(id=row["id"], clause_id=row.get("clause_id", row["id"]), expected=row["label"])
        if "mock_id" in row:
            a["mock_id"] = row["mock_id"]
        if row["task"] == "link":
            result = classify(scorer, row["text"], row["focus"], row["other"])
            a.update(actual=result["prediction"], reverse=result["reversed_prediction"],
                     suggestion=result["suggestion"])
        else:
            a.update(actual=scorer(row["text"], row["focus"]))
        answers.append(a)
    report = metrics(answers)
    report.update(seconds=round(time.monotonic()-started, 3), answers=answers)
    return report


def run(args):
    if args.validation:
        rows = load_data("valid")
        groups = {"valid": rows, "reverse": reversed_links(rows)}
    else:
        groups = test_sets()
    files = [DATA/"train.jsonl", DATA/"valid.jsonl", DATA.parent/"roles"/"roles.jsonl"]
    if args.validation:
        if args.mode != "conditions":
            raise ValueError("Для выбора модели нужен адаптер условий.")
    else:
        files.extend(DATA / (s + ".jsonl") for s in ("test", "multi", "mock", "real_links"))
    report = {"metrics": {}, "sha256": {p.name: sha256(p) for p in files}}
    if args.mode == "conditions":
        report["adapter"] = json.loads((args.adapter / "conditions.json").read_text())
        if not all(report["sha256"][name] == digest for name,digest in
                   report["adapter"]["dataset_sha256"].items()):
            raise ValueError("Разметка изменилась после обучения.")
    else:
        groups = {k:v for k,v in groups.items() if v[0]["task"] == "role"}

    def assess(score):
        report["model"] = getattr(score, "name", args.mode)
        for key, rows in groups.items():
            if key == "valid":
                # The two tasks have separate review classes.
                answers = []
                for r in rows:
                    pred = score(r["text"], r["focus"], r.get("other"))
                    answers.append(dict(id=r["id"], clause_id=r.get("clause_id", r["id"]),
                                        expected=r["task"]+"."+r["label"],
                                        actual=r["task"]+"."+pred))
                entry = dict(metrics(answers), answers=answers, seconds=None)
            else:
                entry = evaluate(rows, score)
            report["metrics"][key] = entry
            print(key, entry["correct"], "/", entry["n"], entry["seconds"], flush=True)
    if args.mode == "rules":
        assess(rule_role)
    else:
        with local_model(args.model, args.adapter) as score:
            assess(score)
    if args.validation:
        val, reverse = report["metrics"]["valid"], report["metrics"]["reverse"]
        report["selection_score"] = round(0.8*val["macro_recall"] +
                                          0.2*reverse["correct"]/reverse["n"], 5)
        print("selection", report["selection_score"])
    elif args.mode == "conditions":
        by_order = defaultdict(list)
        for subset in ("mock_role", "mock_link"):
            for a in report["metrics"][subset]["answers"]:
                by_order[a["mock_id"]].append(a["actual"] == a["expected"])
        report["mock_orders_correct_total"] = {k: [sum(v), len(v)] for k,v in sorted(by_order.items())}
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("conditions", "pilot", "rules"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--model", type=Path)
    parser.add_argument("--adapter", type=Path)
    parser.add_argument("--validation", action="store_true", help="evaluate only dev and reversed dev links")
    args = parser.parse_args()
    if args.out.exists():
        parser.error("Нужен новый выходной файл.")
    if args.mode != "rules" and not (args.model and args.adapter):
        parser.error("Укажите --model и --adapter.")
    if args.mode != "rules" and (args.adapter / "conditions.json").exists() != (args.mode == "conditions"):
        parser.error("Тип адаптера не соответствует режиму.")
    run(args)

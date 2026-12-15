"""Consolidate predictions without placing PDF text or machine paths in the report."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.roles_bench import history


def compact(data):
    return {key: value for key, value in data.items() if key != "answers"}


def summarize(folder):
    def read(name):
        return json.loads((folder/f"{name}.json").read_text())
    current = read("frozen")
    candidates = {}
    for key in ("conditions-v2", "conditions-pairs"):
        val = read(key+"-val")
        candidates[key] = {"selection_score": val["selection_score"],
                           "valid": compact(val["metrics"]["valid"]),
                           "reverse": compact(val["metrics"]["reverse"]),
                           "training": val["adapter"]}
    best = max(candidates, key=lambda name: candidates[name]["selection_score"])
    if current["adapter"] != candidates[best]["training"]:
        raise ValueError("Проверена другая модель.")
    prior = {k: read(k) for k in ("pilot", "rules")}
    prior_answers = {}
    for name, result in prior.items():
        if result["sha256"] != current["sha256"]:
            raise ValueError("Сравнение разных наборов.")
        prior_answers[name] = {a["id"]: a for group in result["metrics"].values()
                               for a in group["answers"]}
    for group in current["metrics"].values():
        for answer in group["answers"]:
            if "reverse" in answer:
                continue
            for name in prior:
                baseline = prior_answers[name][answer["id"]]
                if baseline["expected"] != answer["expected"]:
                    raise ValueError(answer["id"])
                answer[name] = baseline["actual"]
    # Preserve the exact numbers, units, comparison signs, positions and source quotes.
    def bounds(blocks):
        for b in blocks:
            for x in b["bounds"]:
                yield (b["order"], b["block_id"], {k:v for k,v in x.items()
                       if k not in ("role", "model_role", "review")}, x)
    original = list(bounds(history(None)))
    checked = read("history")
    if checked["model"] != current["model"]:
        raise ValueError("Для проверки сроков загружена другая модель.")
    observed = list(bounds(checked["history"]))
    if [r[:3] for r in original] != [r[:3] for r in observed]:
        raise ValueError("Изменились извлечённые данные.")
    limits = defaultdict(list)
    for order, block_id, _, x in observed:
        limits[order].append([block_id, x["rule_role"], x.get("model_role"), x["role"], x["review"]])
    baseline_metrics = {name: {s:compact(group) for s,group in result["metrics"].items()}
                        for name,result in prior.items()}
    return {"selected": best, "candidates": candidates, "sha256": current["sha256"],
            "metrics": current["metrics"], "baselines": baseline_metrics,
            "mock_orders_correct_total": current["mock_orders_correct_total"],
            "history_columns": ["block_id","rule_role","model_role","role","review"],
            "history": dict(limits)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = summarize(args.folder)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
        f.write("\n")

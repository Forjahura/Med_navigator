"""Reproducible, isolated link splits for the third experiment."""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
from runpy import run_path
import sys

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from scripts.condition_data import DATA, normalized, questions
from scripts.train_conditions import reversed_links
from qwen.conditions import LABELS, sha256

NEW = DATA / "v3"
CONTROL = "2908ed400d1aa199aa67f3873ae72ce0adf5053b7be1e2cb921265cca8507867"


def generated(module, tag):
    return questions(tag, run_path(str(DATA / (module + "_v3.py")))["cases"]())


def previous(split):
    rows = [json.loads(s) for s in (DATA / f"{split}.jsonl").read_text().splitlines()]
    if any(row["split"] != split for row in rows):
        raise ValueError(f"Подмена разбиения {split}")
    return [r for r in rows if r["task"] == "link"]


def check(rows, split):
    labels = Counter()
    seen, pairs, families = set(), set(), set()
    for r in rows:
        a, b = r["focus"], r["other"]
        pair = (r["text"], *sorted([a, b]))
        if (pair in pairs or r["id"] in seen or r["task"] != "link" or not r["synthetic"]
                or r["label"] not in LABELS["link"]):
            raise ValueError(f"Неоднозначная пара {r['id']}")
        pairs.add(pair)
        seen.add(r["id"])
        families.add(r["family"])
        labels[r["label"]] += 1
    if set(labels) != set(LABELS["link"]):
        raise ValueError(f"{split} missing class")
    return {"clauses":len({r["clause_id"] for r in rows}), "families":len(families),
            "pairs":len(rows), "labels":dict(labels)}


def separate(splits):
    seen = {}
    for split, rows in splits.items():
        for r in rows:
            for field in ("text","family"):
                key = field, normalized(r[field], mask_numbers=field=="text")
                previous_split = seen.setdefault(key, split)
                if previous_split != split:
                    raise ValueError(f"{r['id']}: {field} пересекается с {previous_split}")


def build():
    if sha256(DATA / "holdout_v3.py") != CONTROL:
        raise ValueError("Закрытая проверка была изменена.")
    splits = {
        "train": previous("train") + generated("logic", "v3logic") + generated("directed", "v3dir"),
        "valid": previous("valid") + generated("dev", "v3dev"),
        "control": generated("holdout", "v3blind")}
    regressions = [r for s in ("test","multi","mock","real_links") for r in previous(s)]
    separate({**splits, "regressions": regressions})
    return splits


def read(split):
    allowed = {"train": {"train","v3logic","v3dir"}, "valid":{"valid","v3dev"},
               "control":{"v3blind"}}
    if split not in allowed:
        raise ValueError(split)
    rows = [json.loads(s) for s in (NEW / f"{split}.jsonl").read_text().splitlines()]
    if not all(r["split"] in allowed[split] for r in rows):
        raise ValueError(f"Посторонние строки в {split}")
    check(rows, split)
    return rows


def training():
    train, dev = read("train"), read("valid")
    separate({"train": train, "valid": dev})
    return train + reversed_links(train), dev


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    groups = build()
    NEW.mkdir(exist_ok=True)
    for name, entries in groups.items():
        print(name, check(entries, name))
        contents = "".join(json.dumps(r, ensure_ascii=False)+"\n" for r in entries)
        path = NEW / f"{name}.jsonl"
        if path.exists() and path.read_text()!=contents:
            raise ValueError(f"Изменились ранее сохранённые данные {name}")
        path.write_text(contents, encoding="utf-8")
    print("with reversed pairs", Counter(r["label"] for r in training()[0]))

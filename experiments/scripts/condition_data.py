"""Build the condition datasets without loading a model or its tokenizer."""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "datasets" / "conditions"
sys.path.insert(0, str(ROOT))
from qwen.conditions import LABELS


def normalized(text: str, *, mask_numbers: bool = False) -> str:
    text = unicodedata.normalize("NFKC", text).casefold().replace("ё", "е")
    if mask_numbers:
        text = re.sub(r"\d+", "0", text)
    return " ".join(re.findall(r"\w+", text))


def spans(text: str, query: dict, qid: str) -> None:
    intervals = []
    for key in ("focus", "other") if query["task"] == "link" else ("focus",):
        quote = query.get(key)
        if not isinstance(quote, str) or not quote.strip():
            raise ValueError(f"{qid}: отсутствует {key}")
        start = text.find(quote)
        if start < 0 or text.find(quote, start + 1) >= 0:
            raise ValueError(f"{qid}: цитата {key} должна встретиться ровно один раз")
        end = start + len(quote)
        if any(start < right and left < end for left, right in intervals):
            raise ValueError(f"{qid}: пересечение цитат")
        intervals.append((start, end))


def questions(split: str, clauses) -> list[dict]:
    synthetic = split != "real_links"
    rows = []
    seen = set()
    for n, clause in enumerate(clauses, 1):
        clause_id = f"{split}-{n:04d}"
        text, family = clause["text"], clause["family"]
        if not text.strip() or not family.strip() or not clause["queries"]:
            raise ValueError(f"{clause_id}: пустой текст, семейство или список заданий")
        limit = 260 if synthetic else 350
        if len(text) > limit:
            raise ValueError(f"{clause_id}: длина пункта больше {limit}")
        signature = normalized(text)
        if signature in seen:
            raise ValueError(f"{clause_id}: повтор пункта")
        seen.add(signature)
        meta = {"clause_id": clause_id, "synthetic": synthetic, "split": split,
                "family": family, "text": text}
        if not synthetic:
            meta.update(order=clause["order"], page=clause["page"])
        asked = set()
        for i, query in enumerate(clause["queries"], 1):
            qid = f"{clause_id}-{i:02d}"
            task, label = query["task"], query["label"]
            if label not in LABELS.get(task, set()) or (not synthetic and task != "link"):
                raise ValueError(f"{qid}: неизвестное задание или класс")
            if ("other" in query) != (task == "link"):
                raise ValueError(f"{qid}: поле other требуется только для link")
            spans(text, query, qid)
            key = task, query["focus"], query.get("other")
            if key in asked:
                raise ValueError(f"{qid}: повтор вопроса")
            asked.add(key)
            row = {"id": qid, **meta, "task": task, "label": label, "focus": query["focus"]}
            if task == "link":
                row["other"] = query["other"]
            rows.append(row)
    if not rows:
        raise ValueError(f"{split}: нет вопросов")
    return rows


def validate_splits(splits: dict[str, list[dict]]) -> None:
    ids = set()
    families, texts = {}, {}
    for split, rows in splits.items():
        for row in rows:
            if row["id"] in ids:
                raise ValueError(f"Повтор id {row['id']}")
            ids.add(row["id"])
            if not row["synthetic"]:
                continue
            for index, key, kind in (
                (families, normalized(row["family"]), "семейство"),
                (texts, normalized(row["text"], mask_numbers=True), "текст без чисел"),
            ):
                old = index.setdefault(key, split)
                if old != split:
                    raise ValueError(f"Совпадает {kind} между {old} и {split}")
        if split not in ("real_links", "mock"):
            minimum = 10 if split == "train" else 1
            counts = Counter((r["task"], r["label"]) for r in rows)
            for task, labels in LABELS.items():
                if split == "multi" and task == "role":
                    continue
                for label in sorted(labels):
                    if counts[task, label] < minimum:
                        raise ValueError(f"{split}: меньше {minimum} примеров {task}/{label}")


def mock_questions():
    orders = list(run_path(str(DATA / "mock_orders.py"))["orders"]())
    clauses, metadata, ids = [], [], set()
    for order in orders:
        oid = order["id"]
        if not order["synthetic"] or not oid.startswith("MOCK-") or oid in ids:
            raise ValueError(f"Некорректный учебный приказ {oid}")
        ids.add(oid)
        for n, clause in enumerate(order["clauses"], 1):
            clauses.append(clause)
            metadata.append(dict(mock_id=oid, title=order["title"], paragraph=n))
    rows = questions("mock", clauses)
    for row in rows:
        row.update(metadata[int(row["clause_id"].split("-")[-1])-1])
    return rows


def render_orders(rows):
    lines = ["# Вымышленные приказы для проверки модели", "",
             "Все номера, сроки и требования придуманы для теста. "
             "Примеры не устанавливают правил допуска к работе или учёбе.", ""]
    emitted = set()
    for row in rows:
        if row["clause_id"] in emitted:
            continue
        emitted.add(row["clause_id"])
        if row["paragraph"] == 1:
            lines.extend([f'## {row["mock_id"]} · {row["title"]}', ""])
        lines.extend([f'{row["paragraph"]}. {row["text"]}', ""])
    return "\n".join(lines)


def build(train_only: bool = False) -> dict[str, list[dict]]:
    train = run_path(str(DATA / "train_cases.py"))
    splits = {"train": questions("train", train["cases"]())}
    if not train_only:
        dev = run_path(str(DATA / "dev_cases.py"))
        blind = run_path(str(DATA / "blind_cases.py"))
        multi = run_path(str(DATA / "multi_cases.py"))
        splits["valid"] = questions("valid", dev["cases"]())
        splits["test"] = questions("test", blind["cases"]())
        splits["multi"] = questions("multi", multi["cases"]())
        splits["mock"] = mock_questions()
        splits["real_links"] = questions("real_links", dev["real_links"]())
    validate_splits(splits)
    return splits


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--train-only", action="store_true", help="Build only train.jsonl")
    args = parser.parse_args()
    for split, rows in build(args.train_only).items():
        path = DATA / f"{split}.jsonl"
        payload = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows).encode()
        if not path.exists() or path.read_bytes() != payload:
            path.write_bytes(payload)
        if split == "mock":
            (DATA / "orders.md").write_text(render_orders(rows), encoding="utf-8")
        print(f"{split}: {len({r['clause_id'] for r in rows})} clauses, "
              f"{len(rows)} questions, {dict(Counter(r['task'] for r in rows))}")


if __name__ == "__main__":
    main()

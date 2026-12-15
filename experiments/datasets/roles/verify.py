"""Offline checks for the pilot quotations. Requires requirements-pdf.txt."""

import hashlib
import json
import re
from collections import Counter
from difflib import SequenceMatcher
from itertools import combinations
from pathlib import Path

from pypdf import PdfReader

HERE = Path(__file__).resolve().parent
SOURCES = HERE.parents[2] / "sources-local"
FILES = {
    "206н": ("train", "206n-2025.pdf", "e3d906619abd1244329ce03cb1d10f2dcddb31cc2a246ee8c9f89baf7c8173c5"),
    "83н": ("valid", "83n-2016.pdf", "1c8cdb65fdedbfa4f597b8cf4a09760fdd65f66d2536bf7564dfdb1f33068980"),
    "707н": ("test", "707n-2020.pdf", "9746844bc94fff90e7dca0689e4409e88758d4fe19cd73e455c29f0fb61a3a62"),
}
LABELS = {
    "experience", "training_period", "retraining", "periodicity", "appointment_date",
    "qualification_date", "order_period", "education", "residency", "review",
}


def main():
    pages = {}
    for order, (_, filename, expected) in FILES.items():
        path = SOURCES / filename
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"{filename} не совпадает с исходной версией PDF")
        reader = PdfReader(path)
        for number, page in enumerate(reader.pages, start=1):
            pages[order, number] = " ".join(page.extract_text().split())

    quotes = {}
    counts = Counter()
    for line, raw in enumerate((HERE / "roles.jsonl").read_text(encoding="utf-8").splitlines(), 1):
        row = json.loads(raw)
        key, order, page = row["id"], row["order"], row["page"]
        text, focus = row["text"], row["focus"]
        if not key or key in quotes or row["label"] not in LABELS:
            raise ValueError(f"Строка {line}. Ошибка id или label")
        if order not in FILES or row["split"] != FILES[order][0]:
            raise ValueError(f"{key}. Ошибка распределения по приказам")
        if not 1 <= len(text) <= 230 or text not in pages.get((order, page), ""):
            raise ValueError(f"{key}. Проверьте длину и совпадение цитаты с PDF")
        if not focus.strip() or len(focus) > 55 or text.count(focus) != 1:
            raise ValueError(f"{key}. Ошибка выделения")
        quotes[key] = " ".join(re.findall(r"\w+", text.casefold()))
        counts[row["split"]] += 1

    for a, b in combinations(quotes, 2):
        match = SequenceMatcher(None, quotes[a], quotes[b], autojunk=False)
        if match.ratio() >= 0.80 or quotes[a] in quotes[b] or quotes[b] in quotes[a]:
            raise ValueError(f"Похожие цитаты {a} и {b}")
    if set(counts) != {"train", "valid", "test"}:
        raise ValueError("Отсутствует часть выборки")
    print(f"Проверено {len(quotes)} цитат", dict(counts))
    links = HERE.parent / "conditions" / "real_links.jsonl"
    if links.exists():
        rows = [json.loads(s) for s in links.read_text(encoding="utf-8").splitlines()]
        for r in rows:
            page = pages.get((r["order"], r["page"]), "")
            if (r["synthetic"] or r["order"] not in ("83н", "707н") or
                    page.count(" ".join(r["text"].split())) != 1):
                raise ValueError(f'{r["id"]}. Проверьте цитату или номер страницы.')
        print(f"Контроль связей. Подтверждено цитат по страницам PDF — {len(rows)}")


if __name__ == "__main__":
    main()

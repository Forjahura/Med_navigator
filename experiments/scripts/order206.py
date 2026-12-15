"""Reproducible, offline audit of one text-layer PDF. Not an eligibility engine."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from scripts.structure_data import SOURCE, SOURCE_SHA, sha256
from qwen.roles import annotate

OUT = BASE / "reports" / "order206"
EDU = "Уровень профессионального образования"
DPO = "Дополнительное профессиональное образование"
LABELS = {"Уровень": EDU, "Дополнительное": DPO, "Должности": "Должности",
          "Иные должности": "Иные должности"}
LEFT_WRAP = {"профессиональ", "ного", "образования", "ное образование"}


def norm(s):
    return " ".join(s.split())


def digest(text):
    return hashlib.sha256(norm(text).encode()).hexdigest()


def read(path):
    return path.read_text(encoding="utf-8")


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def parse_rows(rows):
    """Parse PDF drawing order. Keep the current row across physical pages."""
    entries, sections = [], []
    entry = field = section = None
    for page, x, text in rows:
        if x == 64 and text in LEFT_WRAP:
            continue
        heading = re.match(r"^(I{1,2})\. (Квалификационные требования .*)", text)
        if heading:
            section = dict(section=heading[1], title=heading[2], page=page)
            sections.append(section)
            entry = field = None
        elif text.startswith(('Специальность "', 'Должность "')):
            entry = dict(section=section["section"], page=page, last_page=page,
                         heading=text, fields={}, amendment_notes=[])
            entries.append(entry)
            field = None
        elif entry is None and section is not None:
            section["title"] += " " + text
        elif entry is None:
            raise ValueError(f"Unattached line on p.{page}: {text}")
        elif entry["heading"].count('"') < 2:
            entry["heading"] += " " + text
        elif x == 64 and text in LABELS:
            field = LABELS[text]
            if field in entry["fields"]:
                raise ValueError(f"Repeated field on p.{page}")
            entry["fields"][field] = []
        elif text.startswith("(в ред."):
            entry["amendment_notes"].append(dict(page=page, after=field or "heading", text=text))
        elif text.startswith("Исключено."):
            entry["exclusion_note"] = text
        elif field is None and text.startswith("("):
            entry["heading"] += " " + text
        elif field and x == 158:
            parts = entry["fields"][field]
            if parts and parts[-1]["page"] == page:
                parts[-1]["text"] += " " + text
            else:
                parts.append(dict(page=page, text=text))
        else:
            raise ValueError(f"Unparsed line on p.{page}: {text}")
        if entry:
            entry["last_page"] = page
    for e in entries:
        _, e["title"], note = e["heading"].split('"', 2)
        e["heading_note"] = note.strip()
        e["fields"] = {key: dict(parts=parts, text=" ".join(p["text"] for p in parts))
                       for key, parts in e["fields"].items()}
        e["excluded"] = "exclusion_note" in e
        if e["excluded"] == bool(e["fields"]):
            raise ValueError(f"Ambiguous block: {e['heading']}")
    return sections, entries


def extract(path):
    from pypdf import PdfReader
    if sha256(path) != SOURCE_SHA:
        raise ValueError("Разметка столбцов относится только к PDF 206н в редакции 29.08.2025.")
    pages, rows = [], []
    for i, page in enumerate(PdfReader(path).pages, 1):
        spans = []
        def visit(text, cm, tm, font, size):
            if norm(text) and 76 < tm[5] < 760:
                spans.append((round(tm[4]), round(tm[5], 1), norm(text)))
        text = page.extract_text(visitor_text=visit).strip()
        if not text:
            raise ValueError(f"No text on p.{i}")
        limits = annotate(dict(id=f"p{i}", page=i, text=text))["bounds"]
        pages.append(dict(page=i, text=text, bounds=limits))
        if i >= 3:
            # Merge hyperlink pieces, never join the two columns at the same y.
            prev_y = None
            for x, y, line in spans:
                if y == prev_y and rows[-1][2].startswith(("(в ред.", "Исключено.")):
                    rows[-1][2] += " " + line
                else:
                    rows.append([i, x, line])
                prev_y = y
    sections, entries = parse_rows(rows)
    order = norm(pages[1]["text"])
    clauses = re.search(r" (1\. Утвердить .*?) (2\. Настоящий приказ .*? г\.) (\(в ред\..*?\)) Министр", order)
    if not clauses:
        raise ValueError("Main clauses missing")
    return dict(status="unresolved", changes=[], sha256=SOURCE_SHA, pages=pages,
                clauses=list(clauses.groups()[:2]), clause_2_note=clauses[3],
                sections=sections, entries=entries)


def compare(doc, ref):
    if ref["source"]["sha256"] != doc["sha256"]:
        raise ValueError("Wrong reference")
    issues, matches, headings = [], 0, 0
    def check(actual, expected, what):
        if actual != expected:
            issues.append(what)
            return False
        return True
    check(len(doc["pages"]), ref["source"]["physical_pages"], "pages")
    for key in ["order_clauses", "clause_2_note"]:
        check(doc["clauses" if key == "order_clauses" else key], ref["source"][key], key)
    check(doc["sections"], [dict(section=k, title=v["title"], page=v["page"])
                            for k, v in ref["sections"].items()], "sections")
    check(len(doc["entries"]), len(ref["entries"]), "entry count")
    for e, target in zip(doc["entries"], ref["entries"]):
        name = target["title"]
        headings += check((e["section"], e["title"], e["page"]),
                          (target["section"], name, target["page"]), name + " heading")
        for key in ("heading_note", "exclusion_note", "last_page"):
            check(e.get(key, ""), target.get(key, ""), name + " " + key)
        notes = [dict(n, text=ref["method"]["amendment_note_text"])
                 for n in target.get("amendment_notes", [])]
        check(e["amendment_notes"], notes, name + " amendments")
        check(set(e["fields"]), set(target["fields_sha256"]), name + " keys")
        for key, value in target["fields_sha256"].items():
            matches += check(digest(e["fields"].get(key, {}).get("text", "")), value, name + " " + key)
    return dict(headings_matched=headings, headings_expected=len(ref["entries"]),
                fields_matched=matches, fields_expected=sum(len(t["fields_sha256"]) for t in ref["entries"]),
                issues=issues)


def describe(doc):
    rows = doc["entries"]
    bounds = [b for p in doc["pages"] for b in p["bounds"]]
    return dict(pages=len(doc["pages"]), chars=sum(len(p["text"]) for p in doc["pages"]),
                entries=Counter(e["section"] for e in rows), excluded=sum(e["excluded"] for e in rows),
                across_pages=sum(any(p["page"] > e["page"] for f in e["fields"].values()
                                     for p in f["parts"]) for e in rows),
                split_fields=sum(len(f["parts"]) > 1 for e in rows for f in e["fields"].values()),
                amendments=sum(len(e["amendment_notes"]) for e in rows),
                bounds=len(bounds), bounds_review=sum(b["review"] for b in bounds))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdf", type=Path, default=SOURCE)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--reference", type=Path, default=OUT / "reference.json")
    args = parser.parse_args()
    doc = extract(args.pdf)
    write(args.out / "document.json", doc)
    report = describe(doc)
    if args.reference.is_file():
        report["comparison"] = compare(doc, json.loads(read(args.reference)))
    write(args.out / "extraction.json", report)
    print(json.dumps(report, ensure_ascii=False)[:1200])


if __name__ == "__main__":
    main()

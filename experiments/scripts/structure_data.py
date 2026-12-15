"""Rebuild training and validation. Test sets are loaded only by evaluation."""
from __future__ import annotations

from collections import Counter
import json
from pathlib import Path
from runpy import run_path
import sys

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from qwen.structure import LABELS, positions, expression
from qwen.conditions import sha256
from scripts.condition_data import normalized

DATA = BASE/"datasets"/"conditions"
V4 = DATA/"v4"
SOURCE = BASE.parent/"sources-local"/"206n-2025.pdf"
SOURCE_SHA = "e3d906619abd1244329ce03cb1d10f2dcddb31cc2a246ee8c9f89baf7c8173c5"


def records(entries, group):
    rows = []
    for i, entry in enumerate(entries,1):
        row = dict(entry, id=f"{group}-{i:04d}", split=group, synthetic="order" not in entry)
        positions(row["text"],row["atoms"])
        expression(row["label"],row["atoms"])
        if not row["family"].strip():
            raise ValueError(row["id"])
        rows.append(row)
    if not rows:
        raise ValueError("Нет фрагментов")
    return rows


def keys(r):
    text = r["text"]
    spans = positions(text,r["atoms"])
    skeleton = text
    for i,(a,b) in reversed(list(enumerate(spans))):
        skeleton = skeleton[:a]+f" atom{chr(97+i)} "+skeleton[b:]
    return {("family",r["family"]), ("text",normalized(text,mask_numbers=True)),
            ("template",normalized(skeleton,mask_numbers=True))}


def index(rows):
    return {k for r in rows for k in keys(r)}


def verify_pdf(rows):
    from pypdf import PdfReader
    if sha256(SOURCE) != SOURCE_SHA:
        raise ValueError("Другая редакция исходного приказа")
    pdf=PdfReader(SOURCE)
    pages={}
    for r in rows:
        if r["synthetic"]:
            continue
        p = r["page"]
        if p not in pages:
            pages[p] = " ".join(pdf.pages[p-1].extract_text().split())
        if r["order"] != "206н" or " ".join(r["text"].split()) not in pages[p]:
            raise ValueError(r["id"])
    print("Matched PDF excerpts", sum(not r["synthetic"] for r in rows))


def generate():
    examples=run_path(str(DATA/"structure_examples.py"))["cases"]
    real=run_path(str(DATA/"table_train.py"))["cases"]()
    train=records(list(examples("train"))+real,"train")
    valid=records(examples("valid"),"valid")
    if index(train)&index(valid):
        raise ValueError("Общие фразы или шаблоны train и valid")
    return train,valid


def read_data():
    rows=[]
    for group in ("train","valid"):
        data=[json.loads(line) for line in (V4/(group+".jsonl")).read_text().splitlines()]
        if any(r["split"]!=group or (not r["synthetic"] and
                (r["order"]!="206н" or group!="train")) for r in data):
            raise ValueError(group)
        if set(r["label"] for r in data)!=set(LABELS):
            raise ValueError("Нет всех семи меток")
        rows.append(data)
    if index(rows[0])&index(rows[1]):
        raise ValueError("Обнаружена утечка в проверку")
    return rows


def write(rows,name):
    file=V4/(name+".jsonl")
    contents="".join(json.dumps(r,ensure_ascii=False)+"\n" for r in rows)
    if file.exists() and file.read_text()!=contents:
        raise ValueError(f"{name} уже существует с другим содержимым")
    file.write_text(contents,encoding="utf-8")
    print(name,len(rows),Counter(r["label"] for r in rows))


if __name__=="__main__":
    train,valid=generate()
    verify_pdf(train)
    V4.mkdir(exist_ok=True)
    write(train,"train")
    write(valid,"valid")

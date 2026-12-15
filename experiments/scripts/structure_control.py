"""Held-out inputs and historical regressions. No model predictions or selection here."""
from __future__ import annotations

from collections import Counter
import json
from pathlib import Path
from runpy import run_path
import sys
BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from scripts.structure_data import DATA, V4, index, keys, records, read_data
from qwen.conditions import sha256

DIGESTS = {
    "logic_control":"a968eb6f8a70de2e701c1b58e25c6b289a2d5fc32f73a78a9e2c9cc1d1bcca5f",
    "table_control":"2a2932ec96a0f79c37ebbfefe7c87229ea7f8984f0948c9fbb63b4d8a2d82b93",
}
SCAN_SHA = "9dfb4e971f39e9a3549d9622a4000a000d96030c8e6c0e635458872ec5cd2b40"


def historical_pairs():
    legacy = [json.loads(s) for s in (DATA/"real_links.jsonl").read_text().splitlines()]
    legacy += list(run_path(str(DATA/"archive_v3.py"))["cases"]())
    out=[]
    for r in legacy:
        if r["label"] not in ("all","any"):
            continue
        atoms = sorted((r["focus"],r["other"]),key=r["text"].index)
        out.append(dict(family=r["id"], text=r["text"],atoms=atoms,
                        order=r["order"],page=r["page"],label=r["label"]))
    return records(out,"prior")


def evaluation_sets():
    if sha256(BASE.parent/"sources-local"/"436n-2026.pdf")!=SCAN_SHA:
        raise ValueError("Неверная копия исходного скана")
    train,valid=read_data()
    known=index(train+valid)
    result,excluded={},[]
    for name,digest in DIGESTS.items():
        path=DATA/(name+".py")
        if sha256(path)!=digest:
            raise ValueError(f"{name} изменён")
        rows=records(run_path(str(path))["cases"](),name)
        keep=[]
        for r in rows:
            conflicts=sorted({key for key,v in keys(r)&known})
            if r["family"]=="real436_069_2":
                conflicts.append("ambiguous_comma")
            if conflicts:
                excluded.append(dict(id=r["id"],reason=conflicts))
            else:
                keep.append(r)
        if not keep:
            raise ValueError("Нет независимых примеров.")
        result[name]=keep
        known.update(index(keep))
    result["prior"]=historical_pairs()
    return result,excluded


if __name__=="__main__":
    sets,excluded=evaluation_sets()
    print({k:len(v) for k,v in sets.items()})
    print("Excluded",Counter(t for r in excluded for t in r["reason"]))

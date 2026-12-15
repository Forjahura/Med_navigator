"""One question per prefix to match local inference, with reusable offline cache."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from scripts.structure_data import read_data, V4
from qwen.structure import encode_structure, LABELS
from qwen.conditions import setup, sha256, verify_adapter

PARENT = "38dc651cddb25895174f1b83a2414a443a3b73e9fc08c5177bb341d79a958fb4"
DEFAULT_CACHE = BASE/"reports"/"structure-v4"/"prefix"


def prepare(model, adapter, cache):
    import mlx.core as mx
    parent = verify_adapter(model,adapter)
    if parent["sha256"] != PARENT:
        raise ValueError("Нужен links-v3")
    start = time.monotonic()
    tok,prefix,_=setup(model)
    cache.mkdir(parents=True,exist_ok=True)
    records={}
    for name,rows in zip(("train","valid"),read_data(),strict=True):
        entries=[]
        for i,row in enumerate(rows,1):
            ids,pools=encode_structure(tok,row["text"],row["atoms"])
            key = hashlib.sha256((parent["base_sha256"]+json.dumps(ids)).encode()).hexdigest()
            target=cache/(key+".safetensors")
            if not target.exists():
                hidden=prefix(mx.array([ids]))
                mx.eval(hidden)
                tmp=target.with_suffix(".tmp.safetensors")
                mx.save_safetensors(str(tmp),{"x":hidden[0]})
                tmp.replace(target)
                del hidden
            entries.append(dict(id=row["id"],file=target.name,length=len(ids),pools=pools))
            if i%100==0:
                print(name,i,len(rows),flush=True)
        records[name]=dict(entries=entries,sha256=sha256(V4/(name+".jsonl")))
        print(name,len(rows),"max",max(e["length"] for e in entries),flush=True)
    records.update(base_sha256=parent["base_sha256"],encoder_sha256=sha256(BASE/"qwen/structure.py"),
                   peak_mib=round(mx.get_peak_memory()/2**20,1),seconds=round(time.monotonic()-start,1))
    (cache/"manifest.json").write_text(json.dumps(records))
    print("CACHED",records["seconds"],records["peak_mib"])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model",type=Path,required=True)
    parser.add_argument("--initial",type=Path,required=True)
    parser.add_argument("--cache",type=Path,default=DEFAULT_CACHE)
    args=parser.parse_args()
    prepare(args.model,args.initial,args.cache)

"""Run frozen local adapters separately so the backbone stays in memory only once."""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from scripts.order206 import OUT, SOURCE_SHA, annotate, read, write
from scripts.bench_structure import checkpoint, verify_selection
from qwen.conditions import classifier, verify_adapter
from qwen.structure import load_structure, inspect_structure, positions


def roles(args, doc):
    cfg = verify_adapter(args.model, args.adapter)
    # links-v3 delegates the role task to its frozen conditions-pairs adapter.
    if "initial_sha256" not in cfg:
        raise ValueError("Expected links-v3")
    score = classifier(args.model, args.adapter)
    calls = 0
    def predict(text, focus):
        nonlocal calls
        calls += 1
        return checkpoint(args, cfg, dict(text=text, atoms=[focus]), "role-"+cfg["initial_sha256"],
                          lambda: score(text, focus))
    pages = []
    for p in doc["pages"]:
        pages.append(annotate(dict(id="p"+str(p["page"]), **p), predict))
    bounds = [b for p in pages for b in p["bounds"]]
    return dict(model=score.name, weights=cfg["initial_sha256"], pages=pages,
                summary=dict(count=len(bounds), unique_context=calls,
                    suggested=sum(not b["review"] for b in bounds),
                    review=sum(b["review"] for b in bounds),
                    different=sum(b["model_role"] != b["rule_role"] for b in bounds),
                    roles=Counter(b["model_role"] for b in bounds)))


# Set aside ambiguous spans before running inference. Keep their predictions visible.
AMBIGUOUS = {"physics-training", "therapy", "expiry", "pharmaceutical-technology",
             "embryology-prior", "chemistry-posts"}
GOLD_SHA = "9711aac0b08f73af02731377cc1d8c8743ce31a4d5dd74f9e5cb027fc4b549af"


def audit_cases(doc, train):
    from scripts.structure_data import keys, index, records, sha256
    if sha256(BASE/"datasets/conditions/audit206.py") != GOLD_SHA:
        raise ValueError("Audit questions changed")
    from datasets.conditions.audit206 import cases
    rows = records(cases(), "audit206")
    training = index(train)
    for r in rows:
        page = r["page"]
        text = " ".join(doc["pages"][page-1]["text"].split())
        if text.count(r["text"]) != 1 or not any(e["title"] == r["title"] and
                e["page"] <= page <= e["last_page"] for e in doc["entries"]):
            raise ValueError("Unverified evidence " + r["family"])
        r["overlap"] = sorted(k for k, _ in keys(r) & training)
        disputed = r["family"].removeprefix("audit206-") in AMBIGUOUS
        r["group"] = "ambiguous" if disputed else ("overlap" if r["overlap"] else "audit")
    return rows


def summary(rows, key):
    return dict(n=len(rows), model_match=sum(r["prediction"] == r[key] for r in rows),
                suggested_match=sum(r["suggestion"] == r[key] != "review" for r in rows),
                suggested_wrong=sum(r[key] != r["suggestion"] != "review" for r in rows),
                review=sum(r["suggestion"] == "review" for r in rows))


def logic(args, doc):
    from scripts.structure_data import read_data, index, keys
    from scripts.order206_questions import scan
    from mlx_lm.utils import load_tokenizer
    cfg = verify_selection(args.adapter)
    train, _ = read_data()
    known = index(train)
    auto, flags = scan(doc["entries"])
    gold = audit_cases(doc, train)
    tok = load_tokenizer(args.model)
    counts = [len(tok.encode(p["text"], add_special_tokens=False)) for p in doc["pages"]]
    full = "\n".join(p["text"] for p in doc["pages"])
    try:
        positions(full, doc["clauses"])
    except ValueError as exc:
        whole_input = str(exc)
    else:
        raise ValueError("Unexpected change to V4 input constraints")
    predict = load_structure(args.model, args.adapter)
    def run(row):
        def calculate():
            try:
                result = inspect_structure(row["text"], row["atoms"], predict)
            except ValueError as exc:
                if "256 токенов" not in str(exc):
                    raise
                return dict(prediction=None, suggestion="review", error=str(exc))
            return {k: result[k] for k in ("prediction", "explicit", "suggestion", "expression")}
        row.update(checkpoint(args, cfg, row, "order206-v4", calculate))
    for r in gold:
        run(r)
    for i, r in enumerate(auto):
        r["family"] = "auto206-" + str(i+1)
        r["overlap"] = sorted(k for k, _ in keys(r) & known)
        run(r)
    for r in gold:
        r["auto_matches"] = [q["family"] for q in auto if q["atoms"] == r["atoms"]
                             and q["title"] == r["title"]]
    stats = dict(page_tokens_total=sum(counts), pages_over_256=sum(n>256 for n in counts),
                 whole_input_rejection=whole_input,
                 auto=summary(auto, "pattern"),
                 auto_titles=len({r["title"] for r in auto}),
                 auto_inferred=sum(r["prediction"] is not None for r in auto),
                 auto_titles_inferred=len({r["title"] for r in auto if r["prediction"] is not None}),
                 auto_titles_suggested=len({r["title"] for r in auto if r["suggestion"] != "review"}),
                 auto_skips=Counter(f["kind"] for f in flags),
                 auto_by_kind={k: summary([r for r in auto if r["kind"]==k], "pattern")
                               for k in sorted({r["kind"] for r in auto})},
                 by_group={g:summary([r for r in gold if r["group"]==g], "label")
                           for g in ("audit", "overlap", "ambiguous")})
    return dict(weights=cfg["sha256"], gold_sha256=GOLD_SHA, summary=stats,
                page_tokens=counts, controls=gold, candidates=auto, flags=flags)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=["roles", "logic"])
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    args.cache = args.out / "cache"
    args.cache.mkdir(parents=True, exist_ok=True)
    doc = json.loads(read(args.out / "document.json"))
    if doc["sha256"] != SOURCE_SHA:
        raise ValueError("Unexpected PDF")
    start = time.monotonic()
    report = roles(args, doc) if args.task == "roles" else logic(args, doc)
    report.update(status="unresolved", changes=[], source_sha256=SOURCE_SHA,
                  seconds_including_cache=round(time.monotonic()-start, 2))
    write(args.out / (args.task+".json"), report)
    print(report["summary"], report["seconds_including_cache"])


if __name__ == "__main__":
    main()

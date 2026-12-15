"""Reproduce the role pilot on local files. No API, downloads or rule updates."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from qwen.roles import CODES, annotate, messages, rule_role
from nav_ai.documents import load_fragments
from qwen.local import _prompt, local_model

DATA = BASE / "datasets/roles/roles.jsonl"


def records():
    rows = [json.loads(line) for line in DATA.read_text(encoding="utf-8").splitlines()]
    seen, passages, splits = set(), set(), {}
    for row in rows:
        ident, split = row["id"], row["split"]
        norm = " ".join(row["text"].lower().split())
        if ident in seen or norm in passages or row["text"].count(row["focus"]) != 1:
            raise ValueError(f"Дубликат или неоднозначная цитата {ident}")
        if split not in ("train", "valid", "test") or row["label"] not in CODES:
            raise ValueError(ident)
        if splits.setdefault(row["order"], split) != split:
            raise ValueError("Разные части одного приказа пересекаются")
        seen.add(ident)
        passages.add(norm)
    return rows


def prepare(rows, model, directory):
    from mlx_lm.utils import load_tokenizer
    tok = load_tokenizer(model.resolve(strict=True))
    groups = {"train": [], "valid": []}
    lengths = []
    for r in rows:
        if r["split"] == "test":
            continue
        msgs = messages(r["text"], r["focus"])
        code = CODES[r["label"]]
        msgs.append({"role": "assistant", "content": code})
        prompt = _prompt(r["text"], r["focus"])
        full = tok.apply_chat_template(msgs, tokenize=False)
        if full != prompt + code + "<|im_end|>\n":
            raise ValueError("Шаблоны обучения и применения расходятся.")
        length = len(tok.encode(full, add_special_tokens=False))
        if length > 256:
            raise ValueError(f"{r['id']}: {length} токенов, произошло бы усечение.")
        lengths.append(length)
        groups[r["split"]].append(json.dumps({"messages": msgs}, ensure_ascii=False))
    directory.mkdir(parents=True, exist_ok=False)
    for name, items in groups.items():
        (directory / f"{name}.jsonl").write_text("\n".join(items)+"\n", encoding="utf-8")
    print("Подготовлено", {k: len(v) for k,v in groups.items()}, "макс. токенов", max(lengths))


def evaluate(rows, classifier):
    started = time.monotonic()
    answers = []
    for r in rows:
        if r["split"] == "train":
            continue
        pred = classifier(r["text"], r["focus"])
        answers.append({"id": r["id"], "expected": r["label"], "actual": pred,
                        "split": r["split"], "correct": r["label"] == pred})
    metrics = {}
    for split in ("valid", "test"):
        part = [r for r in answers if r["split"] == split]
        metrics[split] = {"n": len(part), "correct": sum(r["correct"] for r in part),
                          "review": sum(r["actual"] == "review" for r in part)}
    return {"metrics": metrics, "seconds": round(time.monotonic()-started, 3),
            "answers": answers, "dataset_sha256": hashlib.sha256(DATA.read_bytes()).hexdigest()}


def cpu_model(rows):
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.pipeline import make_pipeline
    from sklearn.svm import LinearSVC
    def features(text, focus):
        return text + " | " + focus
    train = [r for r in rows if r["split"] == "train"]
    model = make_pipeline(TfidfVectorizer(analyzer="char", ngram_range=(3, 5), max_features=50000),
                          LinearSVC(class_weight="balanced", random_state=0))
    model.fit([features(r["text"], r["focus"]) for r in train], [r["label"] for r in train])
    return lambda text, focus: str(model.predict([features(text, focus)])[0])


def history(classifier):
    """Run the temporal pipeline on separate historical development fixtures."""
    seen = set()
    blocks = []
    for path in sorted((BASE / "examples/history").glob("*.json")):
        source, fragments, _ = load_fragments(path)
        for block in fragments:
            identity = (source["number"], block["page"], block["text"])
            if identity not in seen:
                blocks.append({"order": source["number"], **annotate(block, classifier)})
                seen.add(identity)
    return blocks


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("mode", choices=("prepare", "rules", "cpu", "qwen"))
    ap.add_argument("--model", type=Path)
    ap.add_argument("--adapter", type=Path)
    ap.add_argument("--history", action="store_true", help="also inspect the historical fixtures")
    ap.add_argument("--out", type=Path, required=True, help="new directory for prepare, new file otherwise")
    args = ap.parse_args()
    data = records()
    if args.mode in ("prepare", "qwen") and not args.model:
        ap.error("Укажите --model")
    if args.adapter and args.mode != "qwen":
        ap.error("--adapter доступен в режиме qwen")
    if args.out.exists():
        ap.error("Укажите новое имя результата")
    if args.mode == "prepare":
        prepare(data, args.model, args.out)
    else:
        if args.mode == "qwen":
            with local_model(args.model, args.adapter) as scorer:
                report = evaluate(data, scorer)
                report["model"] = scorer.name
                if args.history:
                    report["history"] = history(scorer)
        else:
            report = evaluate(data, cpu_model(data) if args.mode == "cpu" else rule_role)
            report["model"] = args.mode
            if args.history:
                if args.mode == "cpu":
                    ap.error("--history supports rules or qwen")
                report["history"] = history(None)
        with args.out.open("x", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(report["model"], report["metrics"], report["seconds"])

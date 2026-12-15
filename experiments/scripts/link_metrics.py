"""Fixed protocol for comparing link classifiers, including abstentions."""
from __future__ import annotations

from collections import Counter, defaultdict
from qwen.conditions import LABELS, link_conflict


def measure(rows, predictions, reverse):
    classes = LABELS["link"]
    true, hits, counts = Counter(), Counter(), Counter()
    groups = defaultdict(list)
    families = defaultdict(list)
    details = []
    for r, pred, back in zip(rows, predictions, reverse, strict=True):
        gold = r["label"]
        if not all(x in classes for x in (gold, pred, back)):
            raise ValueError(f"Unknown link: {r['id']}")
        suggested = "review" if link_conflict(pred, back) else pred
        right = pred == gold
        true[gold] += 1
        hits[gold] += int(right)
        groups[r["clause_id"]].append(right)
        families[r.get("family", r["clause_id"])].append(right)
        counts["correct"] += int(right)
        counts["all_to_any"] += int(gold == "all" and pred == "any")
        counts["unsafe_any"] += int(gold == "all" and suggested == "any")
        counts["specific_correct"] += int(suggested != "review" and suggested == gold)
        counts["specific_wrong"] += int(suggested != "review" and suggested != gold)
        counts["conflicts"] += int(suggested != pred)
        if gold in ("replaces", "exception"):
            pos = "late" if r["text"].index(r["focus"]) < r["text"].index(r["other"]) else "early"
            counts[pos+"_n"] += 1
            counts[pos+"_correct"] += int(right)
            counts["reversed_direction"] += int(pred == "review" and back == gold)
        details.append(dict(id=r["id"], clause_id=r["clause_id"], expected=gold,
                            actual=pred, reverse=back, suggestion=suggested))
    macro = sum(hits[k]/n for k,n in true.items()) / len(true)
    complete = sum(all(v) for v in groups.values())
    stats = dict(counts, n=len(rows), by_class={k:[hits[k], n] for k,n in true.items()},
                 macro_recall=round(macro,6), clauses=len(groups), complete=complete,
                 abstain=len(rows)-counts["specific_wrong"]-counts["specific_correct"],
                 full_families=sum(all(v) for v in families.values()), families=len(families),
                 score=round(0.7*macro + 0.3*complete/len(groups), 7))
    return stats, details


def eligible(before, candidate):
    return (candidate["specific_wrong"] <= before["specific_wrong"] and
            candidate["unsafe_any"] <= before["unsafe_any"] and
            candidate["specific_correct"] >= before["specific_correct"])


def select(history):
    base = history[0]["valid"]
    # Iteration order resolves ties: original, then head, then LoRA, earliest first.
    return max((entry for entry in history if eligible(base, entry["valid"])),
               key=lambda e: e["valid"]["score"])

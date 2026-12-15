"""Fixed truth sets independent from the production expression evaluator."""
from collections import Counter
from itertools import product
from qwen.structure import LABELS, assess

# The first quote is the most significant bit.
GOLD = {2:{"all":{3}, "any":{1,2,3}},
        3:{"all":{7},"any":set(range(1,8)),"all_any":{5,6,7},"any_all":{3,5,7},
           "or_and":{3,4,5,6,7},"and_or":{1,3,5,6,7}}}


def metrics(rows, predictions):
    total, hits = Counter(), Counter()
    count = Counter({k:0 for k in ("correct","concrete","incorrect_concrete","unresolved",
                                   "profiles","negative","positive","answered","false_allow",
                                   "false_reject","overreach","nested","nested_correct")})
    for r,pred in zip(rows,predictions,strict=True):
        expected=r["label"]
        size=len(r["atoms"])
        if pred not in LABELS or (pred!="review" and pred not in GOLD[size]):
            raise ValueError(f"Недопустимый класс {r['id']}")
        total[expected]+=1
        right=expected==pred
        hits[expected]+=int(right)
        count["correct"]+=int(right)
        count["concrete"]+=int(pred!="review")
        count["incorrect_concrete"]+=int(pred!="review" and not right)
        if expected=="review":
            count["overreach"]+=int(pred!="review")
            continue
        if expected not in ("all","any"):
            count["nested"]+=1
            count["nested_correct"]+=int(right)
        for mask,answers in enumerate(product((False,True),repeat=size)):
            expected_ok=mask in GOLD[size][expected]
            actual=assess(pred,answers)
            count["profiles"]+=1
            count["positive" if expected_ok else "negative"]+=1
            count["answered"]+=int(actual is not None)
            count["unresolved"]+=int(actual is None)
            count["false_allow"]+=int(not expected_ok and actual is True)
            count["false_reject"]+=int(expected_ok and actual is False)
    macro=sum(hits[k]/total[k] for k in total)/len(total)
    false_rate=count["false_allow"]/max(1,count["negative"])
    count["correct_profiles"]=count["answered"]-count["false_allow"]-count["false_reject"]
    return dict(count,n=len(rows),by_class={k:[hits[k],v] for k,v in total.items()},
                macro_recall=round(macro,6),false_rate=round(false_rate,6),
                score=round(macro-false_rate,7))


def compose(pair_labels):
    """Diagnostic baseline: infer the smallest common operator for each pair."""
    if len(pair_labels) not in (1,3) or any(t not in ("all","any") for t in pair_labels):
        return "review"
    if len(set(pair_labels))==1:
        return pair_labels[0]
    # Order is AB, AC, BC. Do not silently permute non-adjacent groups.
    return {("all","all","any"):"all_any", ("any","all","all"):"any_all",
            ("any","any","all"):"or_and", ("all","any","any"):"and_or"}.get(
                tuple(pair_labels),"review")

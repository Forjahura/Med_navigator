"""One local formula over two or three supplied quotes. No access to live rules."""
from __future__ import annotations

import json
from pathlib import Path
import re
from .conditions import restore, selectors, setup, sha256

FORMAT = "qwen3-1.7b-structure-4"
LABELS = ("all","any","review","all_any","any_all","or_and","and_or")
NESTED = {
    "all_any": ("all", 0, ("any", 1, 2)),
    "any_all": ("all", ("any", 0, 1), 2),
    "or_and": ("any", 0, ("all", 1, 2)),
    "and_or": ("any", ("all", 0, 1), 2),
}


def positions(text, atoms):
    if (not isinstance(text, str) or not text.strip() or len(text)>1800 or
            re.search(r"<\||</?think>|\[/?[123]\]", text)):
        raise ValueError("Нужен короткий пункт без управляющих маркеров.")
    if not isinstance(atoms,(list,tuple)) or len(atoms) not in (2,3):
        raise ValueError("Нужны две или три точные цитаты.")
    spans = []
    for atom in atoms:
        if not isinstance(atom,str) or not atom.strip():
            raise ValueError("Пустая цитата.")
        start = text.find(atom)
        if start < 0 or start != text.rfind(atom):
            raise ValueError("Цитата должна встречаться в пункте ровно один раз.")
        if spans and start < spans[-1][1]:
            raise ValueError("Цитаты не должны пересекаться. Соблюдайте порядок в источнике.")
        spans.append((start,start+len(atom)))
    return spans


def expression(label, atoms):
    """Represent the structure without changing, splitting or duplicating evidence."""
    if label not in LABELS or len(atoms) not in (2,3) or (len(atoms)==2 and label in NESTED):
        raise ValueError("Несовместимые тип связи и число цитат.")
    if label == "review":
        return None
    tree = NESTED.get(label, (label, *range(len(atoms))))
    def make(node):
        if isinstance(node, int):
            return {"index":node, "quote":atoms[node]}
        return {"op":node[0], "items":[make(n) for n in node[1:]]}
    return make(tree)


def assess(label, values):
    """Three-valued evaluation of a fragment only. Unknown is never cast to False."""
    if any(v is not None and type(v) is not bool for v in values):
        raise ValueError("Входы должны быть bool или None.")
    tree = expression(label, list("ABC")[:len(values)])
    if len(values) not in (2,3):
        raise ValueError("Нужны два или три значения.")
    def visit(node):
        if "index" in node:
            return values[node["index"]]
        answers = [visit(n) for n in node["items"]]
        deciding = node["op"] == "any"
        return deciding if deciding in answers else (None if None in answers else not deciding)
    return None if tree is None else visit(tree)


def encode_structure(tok, text, atoms):
    spans = positions(text,atoms)
    ids, marked = [], []
    def add(s):
        if s:
            ids.extend(tok.encode(s,add_special_tokens=False))
    add("Условия в пункте. ")
    cursor = 0
    for i,(start,end) in enumerate(spans,1):
        add(text[cursor:start])
        add(f"[{i}]")
        left = len(ids)
        add(text[start:end])
        marked.append((left,len(ids)))
        add(f"[/{i}]")
        cursor = end
    add(text[cursor:])
    add("\nСвязь условий:")
    if len(ids) > 256:
        raise ValueError("Фрагмент длиннее 256 токенов. Усечение отключено.")
    # Use context BEFORE the first atom and BETWEEN atoms to distinguish scope.
    # The final region also sees all marked content via causal attention.
    regions = [(max(0,marked[0][0]-24), marked[0][0]),
               (marked[0][1],marked[1][0]),
               (marked[1][1],marked[2][0]) if len(atoms)==3 else marked[1],
               (marked[-1][1], len(ids))]
    return ids, regions


def new_head(net):
    import mlx.nn as nn
    net.head = nn.Linear(net.head.weight.shape[1], len(LABELS))


def logits(net, x, pool, two):
    import mlx.core as mx
    outputs = net.head(net.features(x,pool))
    return mx.where(two[:,None] & (mx.arange(len(LABELS))[None,:] >= 3), -1e9, outputs)


def load_structure(model, adapter):
    import mlx.core as mx
    adapter = Path(adapter).expanduser().resolve(strict=True)
    config = json.loads((adapter/"structure.json").read_text())
    path = adapter/"weights.safetensors"
    if (config["format"] != FORMAT or config["labels"] != list(LABELS)
            or config["sha256"] != sha256(path)
            or config["base_sha256"] != sha256(Path(model)/"model.safetensors")):
        raise ValueError("Несовместимые веса или базовая модель.")
    tok, prefix, net = setup(model)
    new_head(net)
    restore(net,path)
    net.eval()

    def predict(text, atoms):
        ids, regions = encode_structure(tok,text,atoms)
        hidden = prefix(mx.array([ids]))
        pool = mx.array(selectors([regions],len(ids)))
        pred = logits(net,hidden,pool,mx.array([len(atoms)==2]))
        return LABELS[mx.argmax(pred[0]).item()]
    return predict


def inspect_structure(text, atoms, predict):
    from .structural_cues import explicit_structure
    positions(text, atoms)
    cue = explicit_structure(text,atoms)
    raw = predict(text,atoms)
    if cue not in LABELS or raw not in LABELS:
        raise ValueError("Неизвестный класс структуры.")
    suggestion = cue if raw == cue else "review"
    return dict(model=FORMAT,status="unresolved",changes=[],text=text,atoms=atoms,
                prediction=raw,explicit=cue,suggestion=suggestion,
                expression=expression(suggestion,atoms))

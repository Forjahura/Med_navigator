"""Generate bounded questions from table cells, with no labels from the audit set."""
from __future__ import annotations

import re

from scripts.order206 import EDU, DPO
from qwen.structure import positions

QUOTED = r'"[^"]+"'
OPTIONS = rf"{QUOTED}(?:, {QUOTED})*"
BASE_EDU = rf'Высшее образование - (специалитет по (?:одной из специальностей: {OPTIONS}|специальности {QUOTED}))'
RESIDENCY = rf'Подготовка в (?:интернатуре/)?ординатуре по специальности {QUOTED}'
PRIOR = r'подготовки в интернатуре/ординатуре по '
RETRAINING = rf'(Профессиональная переподготовка по специальности {QUOTED}) при наличии ({PRIOR}(?:одной из специальностей: {OPTIONS}|специальности {QUOTED}))'
CHOICE = "по одной из специальностей: "
UPSKILL = "Повышение квалификации не реже одного раза в 5 лет в течение всей трудовой деятельности"


def questions(entry):
    """Treat grouped evidence as opaque. Never truncate a long list to three options."""
    items, flags = [], []
    def add(kind, text, atoms, pattern):
        try:
            positions(text, atoms)
        except ValueError as exc:
            flags.append(dict(kind=kind, reason=str(exc)))
            return
        items.append(dict(kind=kind, text=text, atoms=atoms, pattern=pattern,
                          title=entry["title"], page=entry["page"], last_page=entry["last_page"]))
    if entry["excluded"]:
        return [], [dict(kind="excluded")]
    edu, dpo = (entry["fields"][key]["text"] for key in (EDU, DPO))
    for key, cell in [(EDU, edu), (DPO, dpo)]:
        if cell.count('"') % 2 or cell.count('(') != cell.count(')'):
            flags.append(dict(kind="punctuation", field=key))
            continue
        for match in re.finditer(re.escape(CHOICE)+OPTIONS, cell):
            atoms = re.findall(QUOTED, match[0])
            tail = cell[match.end():]
            if tail and not tail.startswith((" Подготовка в ", " Повышение квалификации ", " и Подготовка в ")):
                flags.append(dict(kind="qualified_list", field=key))
            elif len(atoms) > 3:
                flags.append(dict(kind="long_list", field=key, count=len(atoms)))
            elif len(atoms) >= 2:
                add("options", match[0], atoms, "any")
    # Include the entire prerequisite, even when it contains many specialties.
    training = dpo.removesuffix(" " + UPSKILL)
    branch = re.fullmatch(RETRAINING, training)
    if branch:
        opts = re.findall(QUOTED, branch[2])
        if len(opts) == 2 and CHOICE in branch[2]:
            add("retraining", training, [branch[1], *opts], "all_any")
        residency = re.search(rf'({RESIDENCY}) или$', edu)
        if residency:
            add("alternative", residency[0]+" "+training, [residency[1], branch[1], branch[2]], "or_and")
    direct = re.fullmatch(rf'{BASE_EDU} (?:и )?({RESIDENCY})', edu)
    if direct:
        opts = re.findall(QUOTED, direct[1])
        if len(opts) == 2 and CHOICE in direct[1]:
            add("education", edu, [*opts, direct[2]], "any_all")
        if dpo == UPSKILL:
            add("training", edu+" "+dpo, [direct[1], direct[2], dpo], "all")
    if not items:
        flags.append(dict(kind="no_pattern"))
    return items, flags


def scan(entries):
    rows, flags = [], []
    for entry in entries:
        found, skipped = questions(entry)
        rows.extend(found)
        flags.extend(dict(f, title=entry["title"]) for f in skipped)
    return rows, flags

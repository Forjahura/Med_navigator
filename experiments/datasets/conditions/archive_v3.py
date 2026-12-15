"""Pairwise links in the historical order excerpts shipped in examples/history."""

import json
from pathlib import Path
import re


_HISTORY = Path(__file__).resolve().parents[2] / "examples" / "history"

# Brackets mark the two spans in reading order. The two adjacent specialties
# share a group so the cross-specialty question stays with the first amendment.
_GROUPS = (
    ("72n-amendments.json", "p2-items1-2", "72n-1-2", (
        ("replaces",
         "1. В позиции, касающейся специальности «Детская онкология», в разделе "
         "«Уровень профессионального образования» слова «[в ординатуре]» заменить "
         "словами «[в интернатуре/ординатуре]»."),
        ("review",
         "1. В позиции, касающейся специальности «Детская онкология», в разделе "
         "«Уровень профессионального образования» слова «в ординатуре» заменить "
         "словами «[в интернатуре/ординатуре]». 2. В позиции, касающейся специальности "
         "«Кардиология», в разделе «Дополнительное профессиональное образование» "
         "после слова «[Терапия]» дополнить словом «, «Гериатрия»."),
    )),
    ("72n-amendments.json", "p6-item23", "72n-23", (
        ("replaces",
         "23. В позиции, касающейся должности «Эмбриолог»: а) в разделе «Уровень "
         "профессионального образования» слова «[или высшее образование – подготовка "
         "кадров высшей квалификации по программам ординатуры и (или) интернатура)]» "
         "заменить словами «[или подготовка в интернатуре/ ординатуре]»;"),
        ("any",
         "а) в разделе «Уровень профессионального образования» слова «или высшее "
         "образование – [подготовка кадров высшей квалификации по программам ординатуры] "
         "и (или) [интернатура])» заменить словами «или подготовка в интернатуре/ ординатуре»;"),
        ("all",
         "дополнить словами «или [непрерывный стаж работы по направлению профессиональной "
         "деятельности более 5 лет] и [прохождение программ дополнительного профессионального "
         "образования в виде профессиональной переподготовки по направлению профессиональной "
         "деятельности] (для лиц, принятых на должность до 1 сентября 2023 г.)»."),
    )),
    ("515n-paragraphs.json", "p1-item1", "515n-1", (
        ("replaces",
         "слова «[до 1 сентября 2025 г.]» заменить словами «[до 1 сентября 2026 г.]»."),
    )),
    ("515n-paragraphs.json", "p1-item2", "515n-2", (
        ("replaces",
         "слова «[до 1 сентября 2025 года]» заменить словами «[до 1 сентября 2026 года]»."),
    )),
    ("716n-trainee.json", "716n-trainee-p1", "716n-1", (
        ("all",
         "[проходят промежуточную аттестацию после одного года освоения программы ординатуры] "
         "(далее – промежуточная аттестация) и [представляют в комиссию], созданную для "
         "проведения промежуточной аттестации (далее – комиссия)², заявление с приложением "
         "копии документа, удостоверяющего личность, и документы, подтверждающие соответствие "
         "условиям допуска,"),
        ("all",
         "представляют в комиссию, созданную для проведения промежуточной аттестации "
         "(далее – комиссия)², [заявление с приложением копии документа, удостоверяющего "
         "личность], и [документы, подтверждающие соответствие условиям допуска, перечисленным "
         "в подпунктах «а» и «б» пункта 2 настоящих Порядка и условий]:"),
    )),
)


def cases():
    """Validate each excerpt against exactly one source block before returning it."""
    rows = []
    for fixture, block_id, group, pairs in _GROUPS:
        source = json.loads((_HISTORY / fixture).read_text(encoding="utf-8"))
        block, = (b for b in source["blocks"] if b["id"] == block_id)
        body = " ".join(block["text"].split())
        for number, (label, marked) in enumerate(pairs, 1):
            case_id = f"arc-{group}-{number}"
            focus, other = re.findall(r"\[([^\[\]]+)\]", marked)
            text = marked.replace("[", "").replace("]", "")
            if len(text) > 350 or body.count(text) != 1:
                raise ValueError(f"{case_id}: invalid excerpt in {fixture} / {block_id}")
            if text.count(focus) != 1 or text.count(other) != 1:
                raise ValueError(f"{case_id}: ambiguous span")
            rows.append({
                "id": case_id,
                "clause_id": f"arc-{group}",
                "text": text,
                "focus": focus,
                "other": other,
                "label": label,
                "task": "link",
                "synthetic": False,
                "order": source["source"]["number"],
                "page": block["page"],
                "fixture": fixture,
                "block_id": block_id,
            })
    return rows

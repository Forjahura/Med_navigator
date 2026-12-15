"""Generate a local reading copy and evaluate consequences of raw vs filtered formulas."""
from __future__ import annotations

import argparse
from collections import defaultdict
from itertools import product
import json
from pathlib import Path
import sys

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from scripts.order206 import OUT, SOURCE_SHA, norm, read, write
from qwen.structure import assess

FORMULA = {None: "превышен лимит", "review": "нет вывода", "any": "ИЛИ", "all": "И",
           "any_all": "(A ИЛИ B) И C", "all_any": "A И (B ИЛИ C)",
           "or_and": "A ИЛИ (B И C)", "and_or": "(A И B) ИЛИ C"}
GROUP = {"audit": "Контрольные фрагменты", "overlap": "Повтор шаблона обучения",
         "ambiguous": "Неоднозначная разметка"}


def profiles(rows):
    """The expected answers here are specified independently of assess()."""
    results = []
    for r in rows:
        if r["kind"] != "education":
            continue
        for a,b,c in product([False, True], repeat=3):
            values = [a,b,c]
            results.append(dict(title=r["title"], page=r["page"], evidence=r["atoms"],
                inputs=values, expected=(a or b) and c, raw=assess(r["prediction"], values),
                filtered=assess(r["suggestion"], values)))
    return dict(status="unresolved", changes=[], rows=results, summary=dict(
        profiles=len(results), abstained=sum(r["filtered"] is None for r in results),
        **{k+"_false_positive": sum(not r["expected"] and r[k] is True for r in results)
           for k in ("raw","filtered")}))


def render(doc, logic):
    by_title = defaultdict(list)
    for r in logic["candidates"]:
        by_title[r["title"]].append(r)
    lines = ["# Приказ № 206н · проверка извлечения", "",
             "Редакция из PDF от 29.08.2025. Указаны физические страницы с учётом обложки. "
             "Это разбор документа для разработки. Ни одна запись не опубликована как правило навигатора.",
             "", "## Пункты приказа · стр. 2", "", *doc["clauses"], "", doc["clause_2_note"], "",
             "## Как читать результаты", "",
             "В каждой карточке приведён текст правых ячеек с сохранением пунктуации. "
             "Под ним показаны автоматически выделенные вопросы. Буквы A, B и C соответствуют "
             "цитатам в порядке их появления. Для каждой группы указаны ответ модели и результат "
             "проверки по явным союзам. Группа может описывать только часть одного поля.",
             "", "## Проверка на заранее выделенных фрагментах", "",
             "Разметка описывает связь выделенных цитат. Для проверки без совпадений "
             "шаблонов учитывается только первая группа.", ""]
    for key, name in GROUP.items():
        lines.extend([f"### {name}", "", "| Стр. | Позиция | Разметка | Qwen | После проверки |",
                      "| --- | --- | --- | --- | --- |"])
        for c in logic["controls"]:
            if c["group"] == key:
                lines.append(f'| {c["page"]} | {c["title"]} | {FORMULA[c["label"]]} | '
                             f'{FORMULA[c["prediction"]]} | {FORMULA[c["suggestion"]]} |')
        lines.append("")
    for sec in doc["sections"]:
        lines.extend([f'## {sec["section"]}. {sec["title"]}', ""])
        for e in doc["entries"]:
            if e["section"] != sec["section"]:
                continue
            pages = str(e["page"])
            if e["page"] != e["last_page"]:
                pages += "–" + str(e["last_page"])
            lines.extend([f'### {e["title"]} · стр. {pages}', ""])
            if e["heading_note"]:
                lines.extend([f'**{e["heading_note"]}**', ""])
            if e["excluded"]:
                lines.extend([e["exclusion_note"], ""])
                continue
            for name, field in e["fields"].items():
                nums = ", ".join(str(part["page"]) for part in field["parts"])
                lines.extend([f'**{name}** · стр. {nums}', "", field["text"], ""])
            for n in e["amendment_notes"]:
                field = "заголовок" if n["after"] == "heading" else n["after"]
                lines.extend([f'Помета · стр. {n["page"]} · {field} · {n["text"]}', ""])
            if not by_title[e["title"]]:
                lines.extend(["*Алгоритм не выделил подходящую группу цитат.*", ""])
            for i, row in enumerate(by_title[e["title"]], 1):
                lines.extend([f'**Группа {i}** · Qwen — {FORMULA[row["prediction"]]} · '
                              f'после проверки — {FORMULA[row["suggestion"]]}', ""])
                lines.extend(f"- {letter} — {quote}" for letter, quote in zip("ABC", row["atoms"]))
                lines.append("")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=OUT)
    out = parser.parse_args().out
    doc, logic, roles = [json.loads(read(out/(name+".json"))) for name in ("document","logic","roles")]
    if not (SOURCE_SHA == doc["sha256"] == logic["source_sha256"] == roles["source_sha256"]):
        raise ValueError("Mixed documents")
    scenarios = profiles(logic["candidates"])
    write(out/"profiles.json", scenarios)
    (out/"cards.md").write_text(render(doc, logic), encoding="utf-8")
    print(scenarios["summary"])
    dates = [b for page in roles["pages"] for b in page["bounds"] if b["type"]=="date"]
    print("Dates / review", len(dates), sum(b["review"] for b in dates))
    for page, scored in zip(doc["pages"], roles["pages"], strict=True):
        if page["page"] != scored["page"] or any(
                page["text"][b["start"]:b["end"]] != b["quote"] for b in scored["bounds"]):
            raise ValueError("Evidence offset mismatch")
        if "однократно" in norm(page["text"]) and not any(
                "однократно" in b["quote"] for b in scored["bounds"]):
            print("One-time requirement missing on page", page["page"])


if __name__ == "__main__":
    main()

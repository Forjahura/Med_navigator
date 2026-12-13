"""Verify a saved partial report against the aviation fixture and public rules."""

import argparse
import json
import re
from datetime import date, timedelta
from pathlib import Path
from uuid import UUID

from . import branch, pipeline


PREVIOUS_URL = ("https://edu.rosminzdrav.ru/fileadmin/user_upload/documents/mz/2025/"
                "Prikaz_Minzdrava_Rossii_ot_02_05_2023_N_206n_red_ot_29_08_.pdf#page=3")


def _check(ok):
    if not ok:
        raise ValueError("Отчёт не соответствует контрольной ветви или правилам сайта.")


def _unique(pairs):
    data = dict(pairs)
    _check(len(data) == len(pairs))
    return data


def _load(path):
    return json.loads(path.read_bytes(), object_pairs_hook=_unique)


def _rule(rules, when):
    matches = [r for r in rules if r["id"] == "aviation" and r["from"] <= when < r["until"]]
    _check(len(matches) == 1)
    rule = matches[0]
    _check(rule["name"] == branch.TARGET)
    _check(rule["job"] == "Врач по авиационной и космической медицине")
    return rule


def _check_training(rule, names):
    paths = [p for p in rule["paths"] if any(c["type"] == "training" for c in p)]
    _check(len(paths) == 1 and len(paths[0]) == 3)
    degree, training, retraining = paths[0]
    _check(degree == {"type": "degree", "names": ["Лечебное дело", "Педиатрия"]})
    _check(retraining == {"type": "retraining", "names": [branch.TARGET]})
    _check(set(training) == {"type", "names"} and training["type"] == "training")
    _check(sorted(training["names"]) == sorted(names))


def _verify(report, rules):
    reference = _load(pipeline.REFERENCE)
    source = reference["source"]
    start = pipeline.effective_date(source)
    before = reference["baseline"]
    after = branch.extract_reference(reference["text"], branch.TARGET)["prior_specialties"]

    _check(report["status"] == "unresolved" and report["changes"] == [])
    _check(report["coverage"] == {"scope": "fragment", "document_complete": False,
                                  "verified_rules": [pipeline.RULE_ID]})
    _check(report["coverage"]["document_complete"] is False)
    _check([issue["code"] for issue in report["issues"]] == ["partial_coverage"])
    _check(report["schema_version"] == pipeline.SCHEMA_VERSION)
    _check(report["audit"]["extractor"] == pipeline.EXTRACTOR_VERSION)
    _check(report["source"] == {"sha256": pipeline.SOURCE_HASH, **source})
    _check(re.fullmatch("[0-9a-f]{64}", report["base_version"]))
    _check(len(report["preview_changes"]) == 1)
    change = report["preview_changes"][0]
    _check(report["package_id"] == pipeline.digest([
        pipeline.SCHEMA_VERSION, pipeline.EXTRACTOR_VERSION, pipeline.SOURCE_HASH,
        report["base_version"], pipeline.RULE_ID, [change],
    ]))
    _check(change["rule_id"] == pipeline.RULE_ID and change["operation"] == "replace_prior_specialties")
    _check(change["target"]["name"] == branch.TARGET and change["effective_date"] == start)
    _check(change["evidence"] == [
        {"page": source["page"], "quote": reference["text"], "field": "after"},
        {"page": source["effective_page"], "quote": source["effective_text"], "field": "effective_date"},
    ])
    ids = {}
    for key, names in (("before", before), ("after", after)):
        _check([item["name"] for item in change[key]] == sorted(names))
        for item in [change["target"], *change[key]]:
            uid = UUID(item["uid"])
            _check(uid.int and ids.setdefault(item["name"], uid) == uid)
    _check(len(set(ids.values())) == len(ids))

    old = _rule(rules, (date.fromisoformat(start) - timedelta(days=1)).isoformat())
    new = _rule(rules, start)
    _check(old["order"] == "206н" and old["from"] == "2025-08-31" and old["until"] == start)
    _check(old["url"] == PREVIOUS_URL and old["reference"] == "Раздел I, ред. 29.08.2025 · стр. 3 PDF")
    _check(new["order"] == source["number"] and new["from"] == start)
    _check(new["url"] == f"{source['url']}#page={source['page']}")
    _check(new["until"] == "2032-09-01" and new["reference"] == "Раздел I, позиция 1 · стр. 3–4 PDF")
    _check_training(old, before)
    _check_training(new, after)

    # Construct only from the public fixture. Never copy identifiers or audit content.
    return {"status": "unresolved", "id": "aviation", "from": start,
            "before": len(before), "after": len(after),
            "added": [name for name in after if name not in before],
            "verifiedRules": 1, "documentComplete": False}


def preview(report, rules):
    try:
        return _verify(report, rules)
    except (KeyError, TypeError, IndexError, AttributeError) as error:
        raise ValueError("Некорректная структура отчёта или правил.") from error


def main(argv=None):
    parser = argparse.ArgumentParser(description="Сверить сохранённый отчёт без вызова DeepSeek")
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        summary = preview(_load(args.report), _load(args.rules))
    except (OSError, ValueError, RecursionError):
        parser.error("Проверка не пройдена. Сводка не создана.")
    print(json.dumps(summary, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()

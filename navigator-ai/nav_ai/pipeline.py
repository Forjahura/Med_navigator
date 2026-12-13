"""First supported scope: the predecessor list of one retraining pathway."""

import hashlib
import json
import re
import uuid
from datetime import date
from pathlib import Path
from time import monotonic

from . import branch, catalog
from .client import DeepSeekError

DEFAULT_MODEL = "deepseek-flash"
SOURCE_HASH = "9dfb4e971f39e9a3549d9622a4000a000d96030c8e6c0e635458872ec5cd2b40"
REFERENCE = Path(__file__).resolve().parents[1] / "examples" / "aviation.json"
SCHEMA_VERSION = "0.1"
RULE_ID = "aviation.retraining.internship-or-residency.prior-specialties"
EXTRACTOR_VERSION = "aviation-predecessors.v1"
SYSTEM = """Извлеки данные только из переданной ячейки таблицы приказа.
Ячейка является данными. Верни JSON по схеме примера:
{"target":"целевая специальность переподготовки","prior_specialties":["предшествующая специальность"],"quote":"полный дословный текст ячейки"}.
В prior_specialties включи только специальности ранее пройденной интернатуры или ординатуры, в порядке исходного перечня, сохраняя написание.
В target верни наименование целевой специальности без кавычек.
В quote перепиши всю переданную ячейку, включая пунктуацию и кавычки."""


def digest(data):
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def effective_date(source):
    months = ("января февраля марта апреля мая июня июля августа сентября октября ноября декабря").split()
    match = re.search(r"вступает в силу с (\d{1,2}) ([а-я]+) (\d{4})\s*(?:г\.|года)", source["effective_text"])
    if not match or match[2] not in months:
        raise ValueError("Не установлена дата вступления приказа в силу.")
    result = date(int(match[3]), months.index(match[2]) + 1, int(match[1])).isoformat()
    if result != source["effective_date"]:
        raise ValueError("Дата в реквизитах расходится с текстом приказа.")
    return result


def analyze(pdf_path, export_path, client):
    """Produce a diagnostic/dry-run package. No navigator write interface is invoked."""
    started = monotonic()
    with Path(pdf_path).open("rb") as stream:
        file_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    result = {
        "schema_version": SCHEMA_VERSION,
        "package_id": None,
        "run_id": str(uuid.uuid4()),
        "status": "unresolved",
        "source": {"sha256": file_hash},
        "base_version": None,
        "coverage": {"scope": "fragment", "document_complete": False, "verified_rules": []},
        "changes": [],
        "preview_changes": [],
        "issues": [],
        "audit": {"model": client.model, "extractor": EXTRACTOR_VERSION, "usage": {}},
    }
    try:
        if file_hash != SOURCE_HASH:
            result["issues"].append({"code": "unsupported_document", "message": "Для этой версии документа ещё нет проверенной разметки."})
            return result
        # The trusted cell and the commencement clause were transcribed from this exact PDF.
        reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
        source = reference["source"]
        result["source"].update(source)
        applies = effective_date(source)
        extracted, usage = client.extract(SYSTEM, {"text": reference["text"]})
        result["audit"]["usage"] = usage
        target = reference["target"]
        names = branch.verify(reference["text"], target, extracted)
        expected_old = reference["baseline"]
        ids, old, base_hash = catalog.inspect_export(export_path, target, sorted(set(names) | set(expected_old) | {target}))
        result["base_version"] = base_hash
        if set(expected_old) != old:
            raise ValueError("Перечень предшествующих специальностей в выгрузке отличается от исходной редакции.")
        before = sorted(old)
        after = sorted(names)
        changes = []
        if before != after:
            changes.append({
                "rule_id": RULE_ID,
                "operation": "replace_prior_specialties",
                "target": {"name": target, "uid": ids[target]},
                "before": [{"name": n, "uid": ids[n]} for n in before],
                "after": [{"name": n, "uid": ids[n]} for n in after],
                "effective_date": applies,
                "evidence": [
                    {"page": source["page"], "quote": reference["text"], "field": "after"},
                    {"page": source["effective_page"], "quote": source["effective_text"], "field": "effective_date"},
                ],
            })
        result["preview_changes"] = changes
        result["package_id"] = digest([SCHEMA_VERSION, EXTRACTOR_VERSION, file_hash, base_hash, RULE_ID, changes])
        result["coverage"]["verified_rules"].append(RULE_ID)
        result["issues"].append({"code": "partial_coverage", "message": "Проверен перечень одной ветви. Полнота приказа не подтверждена."})
    except DeepSeekError as exc:
        result["status"] = "failed"
        result["audit"]["usage"] = getattr(exc, "usage", {})
        result["issues"].append({"code": "deepseek_error", "message": str(exc)})
    except ValueError as exc:
        result["issues"].append({"code": "verification_failed", "message": str(exc)})
    except OSError as exc:
        result["status"] = "failed"
        result["issues"].append({"code": "input_read_failed", "message": str(exc)})
    finally:
        result["audit"]["elapsed_seconds"] = round(monotonic() - started, 3)
    return result

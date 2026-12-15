"""Lossless local dictionary encoding of a navigator export. No network access."""

import argparse
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

from .documents import unique_pairs


FORMAT = "nav.snapshot.v1"
_EDUCATION = re.compile(r"(?:Первый|Второй|Третий)УровеньОбразование[12](.*)")
_ROLES = {
    "Специальность": "targets",
    "Должность": "positions",
    "ГруппаДолжностей": "position_groups",
}
_EDUCATION_ROLES = {
    "": "programs",
    "Специальность": "education_specialties",
    "ВидОбразования": "education_types",
    "УровеньОбразования": "education_levels",
    "Группа": "education_groups",
}


def _role(field: str) -> str:
    if field.endswith(("ДействуетС", "ДействуетПо")):
        return "dates"
    if field.startswith("ДополнительноеТребование"):
        return "requirements"
    if match := _EDUCATION.fullmatch(field):
        return _EDUCATION_ROLES.get(match[1], "other")
    return _ROLES.get(field, "other")


def _json(value) -> str:
    # Typed JSON keys keep false, 0, 0.0, null and "" distinct in Python maps.
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False,
                      separators=(",", ":"))


def _read(raw: bytes) -> dict:
    data = json.loads(raw, object_pairs_hook=unique_pairs)
    if not isinstance(data, dict):
        raise ValueError("Ожидается объект JSON.")
    return data


def _check_header(header, count):
    if not isinstance(header, dict) or "Данные" in header:
        raise ValueError("Некорректный заголовок выгрузки.")
    if header.get("Успешно", True) is not True:
        raise ValueError("Выгрузка неуспешна.")
    expected = header.get("КоличествоСтрок", count)
    if type(expected) is not int or expected != count:
        raise ValueError("Количество строк расходится с данными.")


def _digest(payload: dict) -> str:
    return hashlib.sha256(_json(payload).encode()).hexdigest()


def read_export(raw: bytes) -> tuple[dict, list[dict]]:
    """Check export metadata and separate tabular data from the envelope."""
    header = _read(raw)
    rows = header.pop("Данные", None)
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError("Ожидается массив объектов «Данные».")
    _check_header(header, len(rows))
    return header, rows


def pack(raw: bytes) -> dict:
    """Retain envelope fields, unrecognised columns and every occurrence in order."""
    header, rows = read_export(raw)
    fields = list(dict.fromkeys(key for row in rows for key in row))
    roles = [_role(field) for field in fields]
    dictionaries = {role: [] for role in roles}
    indexes = {role: {} for role in roles}
    record_ids = {}
    records, order = [], []

    for row in rows:
        cells = []
        for field, role in zip(fields, roles):
            if field not in row:
                cells.append(None)  # A present JSON null has its own integer index.
                continue
            value = row[field]
            lookup = indexes[role]
            key = _json(value)
            if key not in lookup:
                lookup[key] = len(lookup)
                dictionaries[role].append(value)
            cells.append(lookup[key])
        record = tuple(cells)
        if record not in record_ids:
            record_ids[record] = len(records)
            records.append(cells)
        order.append(record_ids[record])

    snapshot = {
        "format": FORMAT,
        "base_version": hashlib.sha256(raw).hexdigest(),
        "header": header,
        "columns": fields,
        "dictionaries": dictionaries,
        "records": records,
        "order": order,
    }
    snapshot["checksum"] = _digest(snapshot)
    return snapshot


def _lookup(values, index):
    if type(index) is not int or not 0 <= index < len(values):
        raise ValueError("Некорректный индекс в снимке.")
    return values[index]


def restore(snapshot: dict) -> dict:
    """Reconstruct JSON data, not its original indentation or byte order mark."""
    if snapshot.get("format") != FORMAT:
        raise ValueError("Неизвестный формат снимка.")
    payload = dict(snapshot)
    if payload.pop("checksum", None) != _digest(payload):
        raise ValueError("Контрольная сумма снимка не совпадает.")
    fields = payload.get("columns")
    dictionaries = payload.get("dictionaries")
    records, order = payload.get("records"), payload.get("order")
    header = payload.get("header")
    if (not isinstance(fields, list) or not all(isinstance(f, str) for f in fields)
            or len(set(fields)) != len(fields) or not isinstance(dictionaries, dict)
            or not all(isinstance(dictionaries.get(_role(f)), list) for f in fields)
            or not isinstance(records, list) or not isinstance(order, list)
            or not re.fullmatch(r"[a-f0-9]{64}", str(payload.get("base_version")))):
        raise ValueError("Некорректная структура снимка.")
    _check_header(header, len(order))

    pools = [dictionaries[_role(field)] for field in fields]
    rows = []
    for cells in records:
        if not isinstance(cells, list) or len(cells) != len(fields):
            raise ValueError("Неверное число полей в записи снимка.")
        rows.append({field: _lookup(pool, index)
                     for field, pool, index in zip(fields, pools, cells) if index is not None})
    return {**header, "Данные": [_lookup(rows, i) for i in order]}


def verify(snapshot: dict, raw: bytes) -> None:
    """Check both byte provenance and type-sensitive JSON round trip."""
    if snapshot.get("base_version") != hashlib.sha256(raw).hexdigest():
        raise ValueError("Выгрузка отличается от исходной версии.")
    if _json(restore(snapshot)) != _json(_read(raw)):
        raise ValueError("При восстановлении изменились данные.")


def _write_new(path: Path, data: dict) -> None:
    # Link after a successful write so a failed run cannot overwrite the export.
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".nav-ai-", delete=False) as tmp:
        try:
            tmp.write(_json(data).encode())
            tmp.flush()
            os.link(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Снимок выгрузки навигатора без обращения к API")
    commands = parser.add_subparsers(dest="action", required=True)
    for action, help_text in (("pack", "создать снимок"), ("restore", "восстановить JSON"),
                              ("verify", "сверить снимок с исходной выгрузкой")):
        task = commands.add_parser(action, help=help_text)
        task.add_argument("--input", type=Path, required=True)
        task.add_argument("--export" if action == "verify" else "--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        raw = args.input.read_bytes()
        if args.action == "pack":
            snapshot = pack(raw)
            _write_new(args.out, snapshot)
        else:
            snapshot = _read(raw)
            if args.action == "restore":
                _write_new(args.out, restore(snapshot))
            else:
                verify(snapshot, args.export.read_bytes())
                print("Исходная версия и восстановленные данные совпадают.")
        print(f"Строк {len(snapshot['order'])}, уникальных записей {len(snapshot['records'])}, "
              f"полей {len(snapshot['columns'])}.")
    except FileExistsError:
        parser.error("Выходной файл уже существует. Выберите новое имя.")
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()

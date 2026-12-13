"""Read-only, role-specific lookup of specialty references in a navigator export."""

import hashlib
import json
from collections.abc import Iterable
from pathlib import Path
from typing import Literal
from uuid import UUID


Role = Literal["target", "education"]
_EDUCATION_FIELDS = tuple(
    f"{level}УровеньОбразование{slot}Специальность"
    for level in ("Первый", "Второй", "Третий")
    for slot in (1, 2)
)


def _reference(value: object) -> tuple[str, str] | None:
    if not isinstance(value, dict) or value.get("type") != "CatalogRef":
        return None
    name = value.get("name")
    uid = value.get("uid")
    if not isinstance(name, str) or not name.strip() or not isinstance(uid, str):
        return None
    try:
        parsed_uid = UUID(uid)
    except ValueError:
        return None
    return (name.strip(), str(parsed_uid)) if parsed_uid.int else None


def _read_export(path: str | Path) -> tuple[list[dict], str]:
    raw = Path(path).read_bytes()
    fingerprint = hashlib.sha256(raw).hexdigest()
    export = json.loads(raw)
    if not isinstance(export, dict) or not isinstance(export.get("Данные"), list):
        raise ValueError("Ожидается объект выгрузки с массивом «Данные».")
    if export.get("Успешно") is False:
        raise ValueError("Выгрузка помечена как неуспешная.")
    rows = export["Данные"]
    if "КоличествоСтрок" in export and export["КоличествоСтрок"] != len(rows):
        raise ValueError("Количество строк выгрузки расходится с размером «Данные».")
    return rows, fingerprint


class Catalog:
    """Keep target specialties separate from specialties recorded in education slots."""

    def __init__(self) -> None:
        self._indexes: dict[Role, dict[str, set[str]]] = {"target": {}, "education": {}}

    @classmethod
    def from_export(cls, path: str | Path) -> "Catalog":
        rows, _ = _read_export(path)
        return cls._from_rows(rows)

    @classmethod
    def _from_rows(cls, rows: list[dict]) -> "Catalog":
        catalog = cls()
        for number, row in enumerate(rows, start=1):
            if not isinstance(row, dict):
                raise ValueError(f"Строка {number} выгрузки должна быть объектом.")
            target = _reference(row.get("Специальность"))
            if target:
                catalog._indexes["target"].setdefault(target[0], set()).add(target[1])
            for field in _EDUCATION_FIELDS:
                ref = _reference(row.get(field))
                if ref:
                    catalog._indexes["education"].setdefault(ref[0], set()).add(ref[1])
        return catalog

    def resolve_specialties(
        self, names: Iterable[str], *, role: Role = "target"
    ) -> dict[str, str]:
        if role not in self._indexes:
            raise ValueError(f"Неизвестная роль специальности: {role!r}.")
        if isinstance(names, str):
            names = (names,)
        result = {}
        for name in names:
            if not isinstance(name, str) or not name.strip():
                raise ValueError("Название специальности должно быть непустой строкой.")
            matches = self._indexes[role].get(name.strip())
            if not matches:
                raise ValueError(f"Специальность «{name}» отсутствует в выгрузке для роли {role}.")
            if len(matches) != 1:
                raise ValueError(f"Специальность «{name}» имеет несколько UID для роли {role}.")
            result[name] = next(iter(matches))
        return result


def resolve_specialties(
    path: str | Path, names: Iterable[str], *, role: Role = "target"
) -> dict[str, str]:
    """Resolve names to nonempty catalogue UUIDs, failing closed on ambiguity."""
    return Catalog.from_export(path).resolve_specialties(names, role=role)


def inspect_export(
    path: str | Path, target: str, names: Iterable[str]
) -> tuple[dict[str, str], set[str], str]:
    """Inspect one byte snapshot and its first-slot retraining prerequisite slice.

    The baseline is the union of observed prior specialties across matching rows.
    It does not assert that every base diploma or every job permits that combination.
    """
    rows, fingerprint = _read_export(path)
    catalog = Catalog._from_rows(rows)
    target_uid = catalog.resolve_specialties([target])[target]
    resolved = catalog.resolve_specialties(names, role="education")
    if target in resolved and resolved[target] != target_uid:
        raise ValueError(f"Специальность «{target}» имеет разные UID в двух ролях.")
    resolved[target] = target_uid
    required_fields = {
        "ПервыйУровеньОбразование1Специальность": {"Лечебное дело", "Педиатрия"},
        "ВторойУровеньОбразование1УровеньОбразования": {"Интернатура", "Ординатура"},
        "ТретийУровеньОбразование1УровеньОбразования": {"Профессиональная переподготовка"},
        "ТретийУровеньОбразование1Специальность": {target.strip()},
    }
    baseline = set()
    for row in rows:
        if _reference(row.get("Специальность")) != (target.strip(), target_uid):
            continue
        for field, expected in required_fields.items():
            ref = _reference(row.get(field))
            if not ref or ref[0] not in expected:
                break
        else:
            previous = _reference(row.get("ВторойУровеньОбразование1Специальность"))
            if previous:
                baseline.add(previous[0])
    return resolved, baseline, fingerprint

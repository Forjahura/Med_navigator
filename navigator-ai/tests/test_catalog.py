import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from nav_ai.catalog import Catalog, inspect_export, resolve_specialties


TARGET = "fbde8fb1-5b14-4702-bfa0-86cb929926cf"
PRIOR = "50dc01c7-6902-41da-8050-e927d4593ac6"


def ref(name, uid, kind="CatalogRef"):
    return {"type": kind, "catalog": "", "name": name, "uid": uid}


class CatalogTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "выгрузка.json"

    def export(self, rows):
        data = {"Данные": rows, "КоличествоСтрок": len(rows), "Успешно": True}
        self.path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8-sig")

    def test_role_specific_lookup_with_duplicate_export_rows_and_bom(self):
        row = {
            "Специальность": ref("Терапия", TARGET),
            "ВторойУровеньОбразование2Специальность": ref("Терапия", PRIOR),
        }
        self.export([row, row])
        catalog = Catalog.from_export(self.path)
        self.assertEqual(catalog.resolve_specialties(["Терапия"]), {"Терапия": TARGET})
        self.assertEqual(catalog.resolve_specialties(["Терапия"], role="education"), {"Терапия": PRIOR})

    def test_no_fallback_to_another_role_or_invalid_references(self):
        self.export([
            {
                "ПервыйУровеньОбразование1Специальность": ref("Педиатрия", PRIOR),
                "Должность": ref("Онкология", PRIOR),
                "СпециальностьДетскаяСпециальность": True,
            },
            {"Специальность": ref("Перечисление", TARGET, "EnumRef")},
            {"Специальность": ref("Пустая ссылка", "00000000-0000-0000-0000-000000000000")},
            {"Специальность": ref("Поврежденная ссылка", "not-a-uuid")},
        ])
        for name in ("Педиатрия", "Онкология", "Перечисление", "Пустая ссылка", "Поврежденная ссылка"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                resolve_specialties(self.path, [name])

    def test_ambiguous_names_and_unambiguous_name_in_same_export(self):
        self.export([
            {"Специальность": ref("Терапия", TARGET)},
            {"Специальность": ref("Терапия", PRIOR)},
            {"Специальность": ref("Педиатрия", "86d7238f-945a-4536-81ce-0453ad93401c")},
        ])
        with self.assertRaisesRegex(ValueError, "несколько UID"):
            resolve_specialties(self.path, ["Терапия"])
        self.assertEqual(resolve_specialties(self.path, ["Педиатрия"]), {"Педиатрия": "86d7238f-945a-4536-81ce-0453ad93401c"})

    def test_baseline_requires_all_four_filters_and_uses_same_export_bytes(self):
        target = "Авиационная и космическая медицина"
        row = {
            "Специальность": ref(target, TARGET),
            "ПервыйУровеньОбразование1Специальность": ref("Педиатрия", PRIOR),
            "ВторойУровеньОбразование1УровеньОбразования": ref("Ординатура", PRIOR),
            "ВторойУровеньОбразование1Специальность": ref("Терапия", PRIOR),
            "ТретийУровеньОбразование1УровеньОбразования": ref("Профессиональная переподготовка", PRIOR),
            "ТретийУровеньОбразование1Специальность": ref(target, TARGET),
        }
        exclusions = []
        for field in row:
            if field == "ВторойУровеньОбразование1Специальность":
                continue
            other = dict(row)
            other[field] = ref("Иное значение", PRIOR)
            other["ВторойУровеньОбразование1Специальность"] = ref("Хирургия", PRIOR)
            exclusions.append(other)
        self.export([row, row, *exclusions])
        known, baseline, digest = inspect_export(self.path, target, ["Терапия", "Хирургия"])
        self.assertEqual(known[target], TARGET)
        self.assertEqual(known["Терапия"], PRIOR)
        self.assertEqual(baseline, {"Терапия"})
        self.assertEqual(digest, hashlib.sha256(self.path.read_bytes()).hexdigest())


if __name__ == "__main__":
    unittest.main()

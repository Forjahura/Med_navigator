import json
from pathlib import Path
import unittest

from nav_ai.branch import extract_reference, verify


FIXTURE = Path(__file__).resolve().parents[1] / "examples" / "aviation.json"
CASE = json.loads(FIXTURE.read_text(encoding="utf-8"))
TEXT, TARGET = CASE["text"], CASE["target"]
ADDITIONS = {
    "Неврология", "Оториноларингология", "Офтальмология",
    "Профпатология", "Скорая медицинская помощь", "Хирургия",
}


class BranchTests(unittest.TestCase):
    def setUp(self):
        self.extraction = extract_reference(TEXT, TARGET)

    def test_exact_delta_from_historical_baseline(self):
        names = verify(TEXT, TARGET, self.extraction)
        self.assertEqual(len(names), 11)
        self.assertEqual(set(names), set(CASE["baseline"]) | ADDITIONS)
        self.assertEqual(names[0], "Кардиология")
        self.assertEqual(names[-1], "Хирургия")

    def test_typographic_variants_and_reordered_model_list(self):
        quote = TEXT.replace("«", '"').replace("»", '"').replace("–", "-").replace(" ", "\n\u00a0")
        reordered = list(reversed(self.extraction["prior_specialties"]))
        model = dict(self.extraction, quote=quote, prior_specialties=reordered)
        self.assertEqual(verify(TEXT, TARGET, model), self.extraction["prior_specialties"])

    def test_does_not_ignore_modifiers_or_branch_boundaries(self):
        altered_fragments = [
            TEXT.replace("специалитет", "бакалавриат"),
            TEXT.replace("интернатуре или ординатуре", "ординатуре"),
            TEXT.replace("и профессиональная", "или профессиональная"),
            TEXT.replace("Педиатрия» и подготовка", "Педиатрия» (до 2025 года) и подготовка"),
            TEXT.replace("«Терапия»", "«Терапия» при наличии стажа"),
            TEXT.replace("«Терапия»", "«Терапия (до 1 сентября 2026 г.)»"),
            TEXT.replace("«Терапия»", "«Терaпия»"),  # Latin a from OCR
            TEXT.replace("«Терапия»", "«Терапия», «Терапия»"),
            TEXT.replace("«Терапия»", "«Терапия«"),
            TEXT + " при наличии стажа работы более трех лет",
            TEXT + "\nили\n" + TEXT,
            TEXT.replace("переподготовка по специальности", "переподготовка по направлению"),
        ]
        for altered in altered_fragments:
            with self.subTest(altered=altered), self.assertRaises(ValueError):
                verify(altered, TARGET, dict(self.extraction, quote=altered))

    def test_independent_comparison_rejects_bad_extraction(self):
        names = self.extraction["prior_specialties"]
        for change in (
            {"prior_specialties": names[:-1]},
            {"prior_specialties": names + [names[-1]]},
            {"prior_specialties": names[:-1] + ["Урология"]},
            {"prior_specialties": names[:-1] + [None]},
            {"prior_specialties": "Терапия"},
            {"quote": TEXT.replace("«Неврология», ", "")},
            {"quote": TEXT[TEXT.index("подготовка в интернатуре"):]},
            {"target": "Терапия"},
            {"months": 2.5},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                verify(TEXT, TARGET, dict(self.extraction, **change))

    def test_different_target_and_unstructured_source(self):
        with self.assertRaises(ValueError):
            verify(TEXT, "Терапия", self.extraction)
        with self.assertRaises(ValueError):
            extract_reference("Профильная ординатура", TARGET)

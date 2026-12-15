"""Public fixtures are synthetic. Optional integration test reads the exact local PDF."""
import importlib.util
import json
import unittest

from scripts.order206 import EDU, DPO, OUT, SOURCE, compare, describe, extract, parse_rows
from scripts.order206_model import audit_cases, summary
from scripts.order206_questions import questions
from scripts.order206_report import profiles
from scripts.structure_data import read_data


class Order206Tests(unittest.TestCase):
    def test_continuation_across_page_and_exclusion(self):
        sections, entries = parse_rows([
            (3, 92, "I. Квалификационные требования к специальностям"),
            (3, 140, 'Специальность "Первый'),
            (3, 172, 'пример"'),
            (3, 160, '(сохраняется до даты)'),
            (4, 64, 'Уровень'),
            (4, 64, 'профессиональ'),
            (4, 158, 'Основание или'),
            (5, 158, 'альтернатива'),
            (5, 64, '(в ред. документа)'),
            (5, 140, 'Должность "Второй пример"'),
            (5, 64, 'Исключено. - Приказ'),
        ])
        self.assertEqual(len(sections), 1)
        first, second = entries
        self.assertEqual(first["heading_note"], "(сохраняется до даты)")
        self.assertEqual(first["title"], "Первый пример")
        self.assertEqual(first["fields"][EDU]["text"], "Основание или альтернатива")
        self.assertEqual([r["page"] for r in first["fields"][EDU]["parts"]], [4, 5])
        self.assertEqual(first["amendment_notes"][0]["after"], EDU)
        self.assertTrue(second["excluded"])
        self.assertEqual(questions(second), ([], [dict(kind="excluded")]))

    def test_unattached_row_fails(self):
        with self.assertRaises(ValueError):
            parse_rows([(4, 158, "Обрывок")])

    def test_no_truncated_or_qualified_choices(self):
        def row(text):
            return dict(excluded=False, title="A", page=3, last_page=3,
                        fields={EDU: dict(text="по одной из специальностей: "+text), DPO: dict(text="")})
        for options, issue in [('"A", "B", "C", "D"', "long_list"),
                               ('"A", "B" (только до даты)', "qualified_list"),
                               ('"A", "B', "punctuation")]:
            items, flags = questions(row(options))
            self.assertEqual(items, [])
            self.assertEqual(flags[0]["kind"], issue)
        items, _ = questions(row('"A", "B"'))
        self.assertEqual(items[0]["atoms"], ['"A"', '"B"'])

    def test_review_is_not_an_issued_suggestion(self):
        scored = summary([dict(label="review", prediction="review", suggestion="review"),
                          dict(label="all", prediction="any", suggestion="any")], "label")
        self.assertEqual(scored, dict(n=2, model_match=1, review=1,
                                      suggested_match=0, suggested_wrong=1))

    def test_missing_residency_is_never_an_alternative_to_education(self):
        simulation = profiles([dict(kind="education", title="Тест", page=1,
                                    atoms=["A", "B", "C"], prediction="any", suggestion="review")])
        self.assertEqual(simulation["summary"], dict(profiles=8, abstained=8,
                         raw_false_positive=4, filtered_false_positive=0))
        single = next(r for r in simulation["rows"] if r["inputs"] == [True, False, False])
        self.assertFalse(single["expected"])
        self.assertTrue(single["raw"])
        self.assertIsNone(single["filtered"])

    @unittest.skipUnless(SOURCE.exists() and importlib.util.find_spec("pypdf"), "PDF is local only")
    def test_full_extraction_and_local_evidence(self):
        doc = extract(SOURCE)
        self.assertEqual(doc["changes"], [])
        totals = describe(doc)
        self.assertEqual((totals["pages"],totals["across_pages"],totals["split_fields"]), (61,50,32))
        self.assertEqual(sum(len(e["fields"]) for e in doc["entries"]), 336)
        self.assertEqual([e["title"] for e in doc["entries"] if e["excluded"]], ["Зоолог"])
        reference = OUT/"reference.json"
        if reference.exists():
            self.assertEqual(compare(doc, json.loads(reference.read_text()))["issues"], [])
        controls = audit_cases(doc, read_data()[0])
        self.assertEqual(len(controls), 30)
        self.assertEqual(sum(c["group"]=="audit" for c in controls), 20)

import json
from pathlib import Path
import unittest

from nav_ai.temporal import extract_bounds, uncovered_temporal


HISTORY = Path(__file__).resolve().parents[1] / "examples" / "history"


def history(name, index=0):
    path = HISTORY / f"{name}.json"
    return extract_bounds(json.loads(path.read_text(encoding="utf-8"))["blocks"][index]["text"])


class BoundTests(unittest.TestCase):
    def test_historical_thresholds_and_distinct_occurrences(self):
        self.assertEqual(history("206n-hematology")[1]["operator"], ">")
        first, second = history("206n-nursing")
        self.assertEqual(first["quote"], "до 1\nфевраля 2023 г.")
        self.assertEqual(first["quote"], second["quote"])
        self.assertLess(first["end"], second["start"])
        self.assertEqual(first["value"], "2023-02-01")
        hours, experience, appointment = history("72n-amendments", 1)
        self.assertEqual((hours["operator"], hours["value"], hours["unit"]), (">=", 144, "hour"))
        self.assertEqual((experience["operator"], experience["value"]), (">", 5))
        self.assertTrue(experience["continuous"])
        self.assertEqual(appointment["value"], "2023-09-01")
        year, = history("716n-trainee")
        self.assertEqual((year["value"], year["unit"]), (1, "year"))
        for bound in (first, second, appointment, year):
            self.assertTrue(bound["review"])
            self.assertIsNone(bound["operator"])

    def test_requisites_do_not_create_bounds(self):
        previous, new = history("515n-paragraphs")
        self.assertEqual((previous["value"], new["value"]), ("2025-09-01", "2026-09-01"))
        start, = history("515n-paragraphs", 2)
        self.assertEqual(start["quote"], "с 31 августа 2025 года")
        self.assertTrue(start["review"])
        self.assertEqual(extract_bounds("Приказ от 01.01.2020. Регистрация 3 марта 2020 г."), [])

    def test_source_offsets_and_shared_gap_detection(self):
        text = "😀\tНЕ\n менее чем трёх\u00a0месяцев, менее 10 дней и НЕ более 6 часов"
        bounds = extract_bounds(text)
        self.assertEqual([(b["operator"], b["value"], b["unit"]) for b in bounds],
                         [(">=", 3, "month"), ("<", 10, "day"), ("<=", 6, "hour")])
        for i, bound in enumerate(bounds, 1):
            self.assertFalse(bound["review"])
            self.assertEqual(bound["id"], f"t{i}")
            self.assertEqual(bound["quote"], text[bound["start"]:bound["end"]])
        issues = uncovered_temporal({"id": "p1", "page": 1, "text": text}, [])
        self.assertEqual([x["quote"] for x in issues], [b["quote"] for b in bounds])

    def test_frequency_bounds_the_interval_and_continuity_is_local(self):
        bounds = extract_bounds("Непрерывный стаж более пяти лет или стаж менее двух лет. "
                                "Не реже, чем один раз в пять лет")
        self.assertTrue(bounds[0]["continuous"])
        self.assertNotIn("continuous", bounds[1])
        freq = bounds[2]
        self.assertEqual((freq["type"], freq["operator"], freq["value"]), ("frequency", "<=", 5))

    def test_explicit_inclusion_and_impossible_values(self):
        good, bad, fraction = extract_bounds(
            "до 29.02.2024 включительно, после 29 февраля 2023 г., составляет 2/3 года")
        self.assertEqual((good["operator"], good["value"]), ("<=", "2024-02-29"))
        self.assertFalse(good["review"])
        for bound in (bad, fraction):
            self.assertIsNone(bound["value"])
            self.assertTrue(bound["review"])

    def test_partial_date_is_not_a_duration(self):
        bound, = extract_bounds("до 2025 года")
        self.assertEqual(bound["type"], "date")
        self.assertIsNone(bound["value"])
        self.assertTrue(bound["review"])

    def test_word_quantities_and_implicit_single_year(self):
        hours, freq = extract_bounds("не менее ста сорока четырёх часов не реже раза в год")
        self.assertEqual((hours["value"], hours["unit"]), (144, "hour"))
        self.assertEqual((freq["value"], freq["unit"]), (1, "year"))

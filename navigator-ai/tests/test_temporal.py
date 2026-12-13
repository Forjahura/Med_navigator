import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

from nav_ai.draft import extract_draft
from nav_ai.temporal import uncovered_temporal


def block(text):
    return {"id": "p6", "page": 6, "text": text}


def candidate(quote, *leaves):
    return {"block_id": "p6", "page": 6, "target": None, "quote": quote,
            "requirements": {"op": "all", "items": [
                {"kind": "date", "quote": text} for text in leaves]}}


class TemporalTests(unittest.TestCase):
    def test_explicit_bounds_from_omitted_embryologist_branch(self):
        source = block("ДПО не менее 144 часов или непрерывный стаж более 5 лет и "
                       "переподготовка (для лиц, принятых до 1 сентября 2023 г.).")
        notes = uncovered_temporal(source, [candidate(source["text"], "переподготовка")])
        self.assertEqual([x["quote"] for x in notes],
                         ["не менее 144 часов", "более 5 лет", "до 1 сентября 2023 г."])
        for issue in notes:
            self.assertEqual((issue["code"], issue["block_id"], issue["page"]), ("needs_context", "p6", 6))
            self.assertEqual(set(issue), {"code", "block_id", "page", "quote", "message"})

    def test_old_and_new_dates_are_distinct(self):
        source = block("Слова «до 1 сентября 2025 года» заменить словами «до 1 сентября 2026 года».")
        new = candidate(source["text"], "до 1 сентября 2026 года")
        self.assertEqual([x["quote"] for x in uncovered_temporal(source, [new])],
                         ["до 1 сентября 2025 года"])
        self.assertEqual(uncovered_temporal(source, [candidate(source["text"], source["text"])]), [])

    def test_equal_dates_need_unique_parent_and_leaf_anchors(self):
        date = "до 1 сентября 2023 г."
        first, second = f"Терапия {date}", f"Хирургия {date}"
        source = block(f"{first} и {second}")
        for evidence in (date, source["text"]):
            notes = uncovered_temporal(source, [candidate(evidence, date)])
            self.assertEqual([x["quote"] for x in notes], [date, date])
            self.assertNotEqual(notes[0]["message"], notes[1]["message"])
        notes = uncovered_temporal(source, [candidate(first, date)])
        self.assertEqual(len(notes), 1)
        self.assertIn(str(source["text"].rindex(date) + 1), notes[0]["message"])
        self.assertEqual(uncovered_temporal(source, [candidate(first, date), candidate(second, date)]), [])

    def test_whitespace_normalization_preserves_input_evidence(self):
        date = "до 1\nсентября\u00a02023 г."
        source = block(f"Приём {date}")
        self.assertEqual(uncovered_temporal(source, [])[0]["quote"], date)
        cited = candidate("Приём до 1 сентября 2023 г.", "до 1 сентября 2023 г.")
        self.assertEqual(uncovered_temporal(source, [cited]), [])

    def test_cross_page_and_partial_bound_do_not_count(self):
        source = block("Стаж не более 5 лет")
        partial = candidate(source["text"], "более 5 лет")
        foreign = dict(candidate(source["text"], source["text"]), page=7)
        other_block = dict(candidate(source["text"], source["text"]), block_id="p7")
        notes = uncovered_temporal(source, [partial, foreign, other_block])
        self.assertEqual([x["quote"] for x in notes], ["не более 5 лет"])

    def test_attestation_frequency_duration_and_ignored_requisites(self):
        terms = ["после одного года освоения", "не реже одного раза в 5 лет",
                 "составляет 2 года", "составляет 3 года", "с 31 августа 2025 года"]
        source = block("Приказ от 29 августа 2025 г. Зарегистрирован 25 марта 2024 г. "
                       + ". ".join(terms) + ".")
        self.assertEqual([x["quote"] for x in uncovered_temporal(source, [])], terms)

    def test_workflow_flags_verified_gaps_and_unreadable_envelope(self):
        source = block("Стаж более 5 лет и переподготовка.")
        book = {"source": {"url": "https://minzdrav.gov.ru/doc", "number": "72н"}, "blocks": [source]}
        client = Mock(model="test")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "blocks.json"
            path.write_text(json.dumps(book))
            for reply in ({"candidates": [], "review": [source["text"]]}, {"broken": True}):
                client.extract.return_value = (reply, {})
                out = extract_draft(path, client)
                notes = [x for x in out["issues"] if x.get("quote") == "более 5 лет"]
                self.assertEqual(len(notes), 1)
                self.assertEqual(notes[0]["code"], "needs_context")
                self.assertEqual(out["status"], "unresolved")
                self.assertEqual(out["changes"], [])

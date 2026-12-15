"""Offline regressions for the source excerpts and candidate evidence."""
import json
from pathlib import Path
import unittest

from nav_ai.draft import _quote, _verify


def historical_block(case, block_id):
    path = Path(__file__).resolve().parents[1] / "examples" / "history" / f"{case}.json"
    blocks = json.loads(path.read_text(encoding="utf-8"))["blocks"]
    return next(block for block in blocks if block["id"] == block_id)


class QuoteTests(unittest.TestCase):
    def test_pharmacist_is_not_a_target_in_order_515n(self):
        block = historical_block("515n-paragraphs", "p1-item2")
        # A saved response copied the full paragraph but inferred a position
        # from the adjective in «фармацевтическим работникам».
        item = {"target": "фармацевт", "quote": block["text"],
                "requirements": {"kind": "other", "quote": block["text"]}}
        candidates, issues = _verify({"candidates": [item], "review": []}, block)
        self.assertEqual(candidates, [])
        self.assertEqual([x["code"] for x in issues], ["verification_failed"])

    def test_pharmacist_in_order_83n_is_a_complete_word(self):
        block = historical_block("83n-pharmacy", "83n-pharmacy")
        item = {"target": "младший фармацевт", "quote": "Фармацевт, младший фармацевт",
                "requirements": {"kind": "position", "quote": "младший фармацевт"}}
        candidates, issues = _verify({"candidates": [item], "review": []}, block)
        self.assertEqual(candidates, [{"block_id": block["id"], "page": block["page"], **item}])
        self.assertEqual(issues, [])

    def test_parent_and_leaf_cannot_cut_a_word_or_borrow_another_occurrence(self):
        block = {"id": "p1", "page": 1, "text": "фармацевт. Требования к фармацевтическим работникам."}
        for parent in ("Требования к фармацевт", "Требования к фармацевтическим работникам."):
            with self.subTest(parent=parent):
                item = {"target": None, "quote": parent, "requirements": {"op": "all", "items": [
                    {"kind": "other", "quote": "Требования"},
                    {"kind": "position", "quote": "фармацевт"},
                ]}}
                candidates, issues = _verify({"candidates": [item], "review": []}, block)
                self.assertEqual(candidates, [])
                self.assertEqual([x["code"] for x in issues], ["verification_failed"])

    def test_review_checks_both_edges_after_pdf_whitespace_reconstruction(self):
        block = {"id": "p1", "page": 1, "text": "«ДПО\n 144\u00a0часа»."}
        review = ["44 часа", "ДПО 14", "«ДПО 144 часа»."]
        _, issues = _verify({"candidates": [], "review": review}, block)
        self.assertEqual([x["code"] for x in issues],
                         ["verification_failed", "verification_failed", "needs_context"])
        self.assertEqual(issues[-1]["quote"], block["text"])

    def test_later_whole_match_wins_over_exact_substring(self):
        text = "младший фармацевтический работник, (младший\n  фармацевт)."
        self.assertEqual(_quote("младший фармацевт", text), "младший\n  фармацевт")

    def test_hyphenated_positions_are_indivisible(self):
        for hyphen in ("-", "\u00ad", "\u2010", "\u2011"):
            position = f"врач{hyphen}хирург"
            source = f"Должность — «{position}»."
            self.assertEqual(_quote(position, source), position)
            for part in ("врач", "хирург", f"врач{hyphen}", f"{hyphen}хирург"):
                with self.subTest(part=part), self.assertRaises(ValueError):
                    _quote(part, source)


if __name__ == "__main__":
    unittest.main()

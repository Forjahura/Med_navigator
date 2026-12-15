import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from nav_ai.client import DeepSeekError
from nav_ai.draft import extract_draft


BOOK = {
    "source": {"url": "https://publication.pravo.gov.ru/document/123", "number": "1н"},
    "blocks": [{"id": "p1", "page": 2, "text": "Сестринское дело. Стаж более трёх лет или переподготовка."}],
}
RULE = {"target": "Сестринское дело", "quote": "Стаж более трёх лет или переподготовка.",
        "requirements": {"op": "any", "items": [
            {"kind": "experience", "quote": "Стаж более трёх лет"},
            {"kind": "training", "quote": "переподготовка"},
        ]}}
FOUND = {"candidates": [RULE], "review": []}


class DraftTests(unittest.TestCase):
    def setUp(self):
        self.tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(self.tmp) / "blocks.json"
        self.path.write_text(json.dumps(BOOK), encoding="utf-8")
        self.client = Mock(model="stub")
        self.client.extract.return_value = (FOUND, {"prompt_tokens": 10, "attempts": 1})

    def test_valid_draft_never_publishes(self):
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["status"], "unresolved")
        self.assertEqual(out["changes"], [])
        self.assertFalse(out["coverage"]["document_complete"])
        self.assertEqual(out["coverage"]["verified_rules"], [])
        self.assertEqual(out["candidates"], [{"block_id": "p1", "page": 2, **RULE}])
        self.assertEqual(out["source"]["provenance"], "user_supplied")
        self.assertEqual(out["audit"]["usage"], {"prompt_tokens": 10, "attempts": 1})
        self.assertEqual(self.client.extract.call_args.args[1], {"text": BOOK["blocks"][0]["text"]})

    def test_invalid_candidate_does_not_discard_verified_sibling(self):
        for changed in (
            {**RULE, "source": "invented"}, {**RULE, "quote": "отсутствует"},
            {**RULE, "target": "Выдуманная специальность"}, {**RULE, "target": True},
            {**RULE, "requirements": {"kind": "experience", "quote": "Сестринское дело"}},
            {**RULE, "requirements": {"op": "any", "items": []}},
            {**RULE, "requirements": {"kind": ["training"], "quote": "переподготовка"}},
            {**RULE, "requirements": {"kind": "xyz", "quote": "переподготовка"}},
        ):
            with self.subTest(changed=changed):
                self.client.extract.return_value = ({"candidates": [RULE, changed], "review": []}, {})
                out = extract_draft(self.path, self.client)
                self.assertEqual(out["candidates"], [{"block_id": "p1", "page": 2, **RULE}])
                self.assertEqual(out["issues"][0]["code"], "verification_failed")
                self.assertEqual(out["issues"][0]["block_id"], "p1")
                self.assertIn("Кандидат № 2", out["issues"][0]["message"])
                self.assertEqual(out["changes"], [])
                self.assertEqual(out["status"], "unresolved")

    def test_failed_leaf_rejects_whole_tree_and_reviews_are_independent(self):
        broken = copy.deepcopy(RULE)
        broken["requirements"]["items"][1]["quote"] = "Искажённое условие"
        self.client.extract.return_value = ({"candidates": [broken, RULE],
                                            "review": ["Искажённая цитата", "Сестринское дело."]}, {})
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["candidates"], [{"block_id": "p1", "page": 2, **RULE}])
        self.assertEqual([x["code"] for x in out["issues"]],
                         ["verification_failed", "verification_failed", "needs_context", "partial_coverage"])
        self.assertIn("Кандидат № 1", out["issues"][0]["message"])
        self.assertIn("Цитата для разбора № 1", out["issues"][1]["message"])
        self.assertEqual(out["issues"][2]["quote"], "Сестринское дело.")
        for issue in out["issues"][:2]:
            self.assertEqual(set(issue), {"block_id", "page", "code", "message"})
            self.assertEqual((issue["block_id"], issue["page"]), ("p1", 2))
        self.assertEqual(out["changes"], [])
        self.assertEqual(out["status"], "unresolved")

    def test_strict_envelope_is_not_partially_recovered(self):
        for reply in ({**FOUND, "extra": 1}, {"candidates": [RULE]}, {**FOUND, "review": {}},
                      {**FOUND, "review": ["Сестринское дело."] * 81}, {**FOUND, "candidates": [RULE] * 81}):
            with self.subTest(reply_keys=list(reply)):
                self.client.extract.return_value = (reply, {})
                out = extract_draft(self.path, self.client)
                self.assertEqual(out["candidates"], [])
                self.assertEqual([x["code"] for x in out["issues"]], ["verification_failed", "needs_context"])
                self.assertEqual(out["issues"][1]["quote"], "более трёх лет")
                self.assertEqual(out["status"], "unresolved")

    def test_evidence_from_another_page_is_rejected(self):
        doc = copy.deepcopy(BOOK)
        doc["blocks"].append({"id": "p2", "page": 3, "text": "Иная специальность."})
        self.path.write_text(json.dumps(doc))
        other = {"target": None, "quote": "Иная специальность.",
                 "requirements": {"kind": "specialty", "quote": "Иная специальность."}}
        mixed = {"candidates": [other, RULE], "review": ["Иная специальность."]}
        self.client.extract.side_effect = [(mixed, {}), (mixed, {})]
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["candidates"], [{"block_id": "p1", "page": 2, **RULE},
                                             {"block_id": "p2", "page": 3, **other}])
        failures = [(x["page"], x["block_id"]) for x in out["issues"] if x["code"] == "verification_failed"]
        self.assertEqual(failures, [(2, "p1"), (2, "p1"), (3, "p2")])

    def test_large_rejected_tree_leaves_budget_for_later_candidate(self):
        leaf = RULE["requirements"]["items"][0]
        group = {"op": "all", "items": [leaf] * 80}
        too_large = {**RULE, "requirements": {"op": "all", "items": [group] * 4}}
        self.client.extract.return_value = ({"candidates": [too_large, RULE], "review": []}, {})
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["candidates"], [{"block_id": "p1", "page": 2, **RULE}])
        self.assertEqual(out["issues"][0]["code"], "verification_failed")
        # Valid siblings still share the original ceiling of 320 accepted nodes.
        valid = {**RULE, "requirements": group}
        self.client.extract.return_value = ({"candidates": [valid] * 4, "review": []}, {})
        out = extract_draft(self.path, self.client)
        self.assertEqual(len(out["candidates"]), 3)
        self.assertIn("Кандидат № 4", out["issues"][0]["message"])

    def test_unknown_target_and_review_allowed(self):
        self.client.extract.return_value = ({"candidates": [{**RULE, "target": None}],
                                             "review": ["Сестринское дело."]}, {})
        out = extract_draft(self.path, self.client)
        self.assertIsNone(out["candidates"][0]["target"])
        self.assertEqual(out["issues"][0]["code"], "needs_context")
        self.assertEqual(out["issues"][0]["quote"], "Сестринское дело.")

    def test_empty_or_wrong_review_is_unresolved(self):
        for review in ([], ["отсутствует"], "", [3]):
            self.client.extract.return_value = ({"candidates": [], "review": review}, {})
            out = extract_draft(self.path, self.client)
            self.assertEqual(out["issues"][0]["code"], "verification_failed")
            self.assertEqual(out["status"], "unresolved")

    def test_inputs_checked_before_any_call(self):
        wrong_urls = ["http://minzdrav.gov.ru/doc", "https://minzdrav.gov.ru.evil.ru/doc",
                      "https://u@edu.rosminzdrav.ru/doc", "https://minzdrav.gov.ru:44/doc",
                      "https://evil.ru\\@minzdrav.gov.ru/doc"]
        for url in wrong_urls:
            doc = copy.deepcopy(BOOK)
            doc["source"]["url"] = url
            self.path.write_text(json.dumps(doc))
            out = extract_draft(self.path, self.client)
            self.assertEqual(out["status"], "failed")
        doc = copy.deepcopy(BOOK)
        doc["blocks"].append(doc["blocks"][0])
        self.path.write_text(json.dumps(doc))
        self.assertEqual(extract_draft(self.path, self.client)["status"], "failed")
        self.path.write_text('{"source":{},"source":{},"blocks":[]}')
        self.assertEqual(extract_draft(self.path, self.client)["status"], "failed")
        self.client.extract.assert_not_called()

    def test_size_limits_block_requests(self):
        for count, length in [(13, 1), (1, 20001), (5, 17000)]:
            with self.subTest(count=count, length=length):
                doc = {"source": BOOK["source"], "blocks": [
                    {"id": f"p{i}", "page": i + 1, "text": "а" * length}
                    for i in range(count)
                ]}
                self.path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
                self.assertEqual(extract_draft(self.path, self.client)["status"], "failed")
        self.client.extract.assert_not_called()

    def test_one_child_group_collapses_after_verification(self):
        leaf = RULE["requirements"]["items"][0]
        node = {"op": "all", "items": [{"op": "any", "items": [leaf]}]}
        self.client.extract.return_value = ({"candidates": [{**RULE, "requirements": node}],
                                             "review": []}, {})
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["candidates"][0]["requirements"], leaf)
        node["op"] = "mystery"
        self.assertEqual(extract_draft(self.path, self.client)["candidates"], [])

    def test_quote_reconstructed_from_actual_pdf_whitespace(self):
        doc = copy.deepcopy(BOOK)
        doc["blocks"][0]["text"] = "Сестринское\nдело. Стаж более\n  трёх лет или переподготовка."
        self.path.write_text(json.dumps(doc))
        self.client.extract.return_value = ({"candidates": [RULE], "review": ["Сестринское дело"]}, {})
        out = extract_draft(self.path, self.client)
        item = out["candidates"][0]
        self.assertEqual(item["target"], "Сестринское\nдело")
        self.assertIn("более\n  трёх", item["quote"])
        self.assertEqual(item["requirements"]["items"][0]["quote"], "Стаж более\n  трёх лет")
        self.assertEqual(out["issues"][0]["quote"], "Сестринское\nдело")
        for changed in ("Стаж более трех лет", "Стаж более, трёх лет", "Стажболеетрёхлет"):
            ruled = {**RULE, "requirements": {"kind": "experience", "quote": changed}}
            self.client.extract.return_value = ({"candidates": [ruled], "review": []}, {})
            self.assertEqual(extract_draft(self.path, self.client)["candidates"], [])

    def test_nested_groups_are_preserved(self):
        rule = copy.deepcopy(RULE)
        rule["quote"] = BOOK["blocks"][0]["text"]
        rule["requirements"] = {"op": "all", "items": [
            {"kind": "specialty", "quote": "Сестринское дело"}, RULE["requirements"]]}
        self.client.extract.return_value = ({"candidates": [rule], "review": []}, {})
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["candidates"][0]["requirements"], rule["requirements"])

    def test_technical_issue_keeps_earlier_draft_anchored(self):
        doc = copy.deepcopy(BOOK)
        doc["blocks"].append({"id": "p2", "page": 3, "text": "Другая строка"})
        self.path.write_text(json.dumps(doc))
        exc = DeepSeekError("HTTP 429")
        exc.usage = {"attempts": 2}
        self.client.extract.side_effect = [(FOUND, {"attempts": 1}), exc]
        out = extract_draft(self.path, self.client)
        self.assertEqual(out["status"], "failed")
        self.assertEqual(out["coverage"]["blocks_processed"], 1)
        self.assertEqual(out["coverage"]["blocks_total"], 2)
        self.assertEqual(out["issues"][-1]["page"], 3)
        self.assertEqual(out["issues"][-1]["block_id"], "p2")
        self.assertEqual(out["audit"]["usage"], {"attempts": 3})
        self.assertEqual(out["changes"], [])

    def test_example_can_be_loaded_by_draft(self):
        from nav_ai.documents import load_fragments

        sample = Path(__file__).resolve().parents[1] / "examples" / "fragments.json"
        source, blocks, _ = load_fragments(sample)
        self.assertEqual(source["number"], "436н")
        self.assertEqual(blocks[0]["page"], 3)
        self.assertIn("Авиационная и космическая медицина", blocks[0]["text"])


if __name__ == "__main__":
    unittest.main()

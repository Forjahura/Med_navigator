import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import aviation
from nav_ai.client import DeepSeekError


CASE = json.loads(aviation.REFERENCE.read_text(encoding="utf-8"))
TEXT, TARGET = CASE["text"], CASE["target"]
ADDITIONS = {
    "Неврология", "Оториноларингология", "Офтальмология",
    "Профпатология", "Скорая медицинская помощь", "Хирургия",
}


class BranchTests(unittest.TestCase):
    def setUp(self):
        self.extraction = aviation.extract_reference(TEXT, TARGET)

    def test_exact_delta_from_historical_baseline(self):
        names = aviation.verify(TEXT, TARGET, self.extraction)
        self.assertEqual(len(names), 11)
        self.assertEqual(set(names), set(CASE["baseline"]) | ADDITIONS)
        self.assertEqual(names[0], "Кардиология")
        self.assertEqual(names[-1], "Хирургия")

    def test_typographic_variants_and_reordered_model_list(self):
        quote = TEXT.replace("«", '"').replace("»", '"').replace("–", "-").replace(" ", "\n\u00a0")
        reordered = list(reversed(self.extraction["prior_specialties"]))
        model = dict(self.extraction, quote=quote, prior_specialties=reordered)
        self.assertEqual(aviation.verify(TEXT, TARGET, model), self.extraction["prior_specialties"])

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
                aviation.verify(altered, TARGET, dict(self.extraction, quote=altered))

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
                aviation.verify(TEXT, TARGET, dict(self.extraction, **change))

    def test_different_target_and_unstructured_source(self):
        with self.assertRaises(ValueError):
            aviation.verify(TEXT, "Терапия", self.extraction)
        with self.assertRaises(ValueError):
            aviation.extract_reference("Профильная ординатура", TARGET)


class FakeClient:
    model = aviation.DEFAULT_MODEL

    def __init__(self, fail=False):
        self.fail = fail
        self.calls = 0

    def extract(self, system, payload):
        self.calls += 1
        if self.fail:
            raise DeepSeekError("test error")
        return aviation.extract_reference(payload["text"], TARGET), {"attempts": 1}


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.pdf = Path(self.temp.name) / "document.pdf"
        self.pdf.write_bytes(b"fixture")

    def run_known(self, client, old=None):
        def inspect(path, target, names):
            return {name: str(i) for i, name in enumerate(names)}, set(
                old if old is not None else CASE["baseline"]
            ), "input-snapshot"
        source_hash = aviation.hashlib.sha256(b"fixture").hexdigest()
        with patch.object(aviation, "SOURCE_HASH", source_hash), patch.object(
            aviation.catalog, "inspect_export", side_effect=inspect
        ):
            return aviation.analyze(self.pdf, "export", client)

    def test_fragment_verified_but_document_cannot_publish(self):
        r = self.run_known(FakeClient())
        change, = r["preview_changes"]
        self.assertEqual(len(change["before"]), 5)
        self.assertEqual(len(change["after"]), 11)
        self.assertEqual(change["effective_date"], "2026-09-01")
        self.assertEqual([x["page"] for x in change["evidence"]], [3, 2])
        self.assertEqual(r["status"], "unresolved")
        self.assertEqual(r["changes"], [])
        self.assertFalse(r["coverage"]["document_complete"])
        self.assertEqual(r["package_id"], self.run_known(FakeClient())["package_id"])

    def test_current_export_needs_no_change(self):
        current = set(CASE["baseline"]) | ADDITIONS
        result = self.run_known(FakeClient(), old=current)
        self.assertEqual(result["preview_changes"], [])
        self.assertEqual(result["changes"], [])
        self.assertEqual(result["issues"][0]["code"], "partial_coverage")
        self.assertEqual(result["coverage"]["verified_rules"], [aviation.RULE_ID])
        self.assertIsNotNone(result["package_id"])

    def test_unrelated_pdf_skips_model(self):
        client = FakeClient()
        r = aviation.analyze(self.pdf, "missing-export", client)
        self.assertEqual(client.calls, 0)
        self.assertEqual(r["issues"][0]["code"], "unsupported_document")

    def test_mismatching_baseline_and_broken_service(self):
        r = self.run_known(FakeClient(), old=["Терапия"])
        self.assertEqual(r["status"], "unresolved")
        self.assertEqual(r["issues"][0]["code"], "verification_failed")
        self.assertFalse(r["coverage"]["verified_rules"])
        self.assertFalse(r["preview_changes"])
        r = self.run_known(FakeClient(fail=True))
        self.assertEqual(r["status"], "failed")
        self.assertFalse(r["changes"])

    def test_date_needs_support(self):
        source = CASE["source"].copy()
        source["effective_date"] = "2026-08-31"
        with self.assertRaises(ValueError):
            aviation.effective_date(source)

import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from nav_ai import branch, pipeline
from nav_ai.client import DeepSeekError


class FakeClient:
    model = pipeline.DEFAULT_MODEL

    def __init__(self, fail=False):
        self.fail = fail
        self.calls = 0

    def extract(self, system, payload):
        self.calls += 1
        if self.fail:
            raise DeepSeekError("test error")
        return branch.extract_reference(payload["text"], branch.TARGET), {"attempts": 1}


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.pdf = Path(self.temp.name) / "document.pdf"
        self.pdf.write_bytes(b"fixture")
        self.fixture = json.loads(pipeline.REFERENCE.read_text(encoding="utf-8"))

    def run_known(self, client, old=None):
        def inspect(path, target, names):
            return {name: str(i) for i, name in enumerate(names)}, set(
                old if old is not None else self.fixture["baseline"]
            ), "input-snapshot"
        source_hash = pipeline.hashlib.sha256(b"fixture").hexdigest()
        with patch.object(pipeline, "SOURCE_HASH", source_hash), patch.object(
            pipeline.catalog, "inspect_export", side_effect=inspect
        ):
            return pipeline.analyze(self.pdf, "export", client)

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

    def test_unrelated_pdf_skips_model(self):
        client = FakeClient()
        r = pipeline.analyze(self.pdf, "missing-export", client)
        self.assertEqual(client.calls, 0)
        self.assertEqual(r["issues"][0]["code"], "unsupported_document")

    def test_mismatching_baseline_and_broken_service(self):
        r = self.run_known(FakeClient(), old=["Терапия"])
        self.assertEqual(r["status"], "unresolved")
        self.assertFalse(r["preview_changes"])
        r = self.run_known(FakeClient(fail=True))
        self.assertEqual(r["status"], "failed")
        self.assertFalse(r["changes"])

    def test_date_needs_support(self):
        source = copy.deepcopy(self.fixture["source"])
        source["effective_date"] = "2026-08-31"
        with self.assertRaises(ValueError):
            pipeline.effective_date(source)

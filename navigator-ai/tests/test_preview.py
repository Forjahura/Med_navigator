import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
from uuid import UUID

from nav_ai import branch, pipeline, preview


class PreviewTests(unittest.TestCase):
    def setUp(self):
        ref = json.loads(pipeline.REFERENCE.read_bytes())
        extraction = branch.extract_reference(ref["text"], branch.TARGET)
        before, after = ref["baseline"], extraction["prior_specialties"]

        class LocalClient:
            model = "offline"

            def extract(self, system, payload):
                return extraction, {}

        ids = {name: str(UUID(int=i)) for i, name in enumerate([branch.TARGET, *after], 1)}
        with tempfile.TemporaryDirectory() as folder:
            pdf = Path(folder) / "fixture.pdf"
            pdf.write_bytes(b"synthetic pdf")
            self.enterContext(patch.object(pipeline, "SOURCE_HASH", pipeline.hashlib.sha256(pdf.read_bytes()).hexdigest()))
            with patch.object(pipeline.catalog, "inspect_export", return_value=(ids, set(before), "a" * 64)):
                self.report = pipeline.analyze(pdf, None, LocalClient())

        def rule(order, start, end, names, url, label):
            return {
                "id": "aviation", "name": branch.TARGET, "order": order, "from": start, "until": end,
                "job": "Врач по авиационной и космической медицине", "url": url, "reference": label,
                "paths": [[{"type": "degree", "names": ["Лечебное дело", "Педиатрия"]},
                           {"type": "training", "names": names},
                           {"type": "retraining", "names": [branch.TARGET]}]],
            }

        self.rules = [
            rule("206н", "2025-08-31", "2026-09-01", before, preview.PREVIOUS_URL,
                 "Раздел I, ред. 29.08.2025 · стр. 3 PDF"),
            rule("436н", "2026-09-01", "2032-09-01", after, ref["source"]["url"] + "#page=3",
                 "Раздел I, позиция 1 · стр. 3–4 PDF"),
        ]

    def test_summary_has_only_allowlisted_fields(self):
        self.report["audit"]["private"] = "must never leave the report"
        self.assertEqual(preview.preview(self.report, self.rules), {
            "status": "unresolved", "id": "aviation", "from": "2026-09-01",
            "before": 5, "after": 11, "verifiedRules": 1, "documentComplete": False,
            "added": ["Неврология", "Оториноларингология", "Офтальмология",
                      "Профпатология", "Скорая медицинская помощь", "Хирургия"],
        })

    def test_rejects_non_preview_or_tampered_package(self):
        for update in ({"status": "ready"}, {"status": "unknown"}, {"status": "failed"},
                       {"changes": [{}]}, {"package_id": "0" * 64}, {"base_version": "b" * 64},
                       {"issues": []}, {"source": {}}, {"coverage": {}}, {"preview_changes": []}):
            with self.subTest(field=next(iter(update))), self.assertRaises(ValueError):
                preview.preview({**self.report, **update}, self.rules)

    def test_even_recomputed_digest_does_not_authorize_another_cell(self):
        for field in ("before", "after", "effective_date", "evidence"):
            report = deepcopy(self.report)
            change = report["preview_changes"][0]
            if field == "effective_date":
                change[field] = "2024-01-01"
            elif field == "evidence":
                change[field][0]["quote"] = "another paragraph"
            else:
                change[field][0]["name"] = "another specialty"
            report["package_id"] = pipeline.digest([pipeline.SCHEMA_VERSION, pipeline.EXTRACTOR_VERSION,
                pipeline.SOURCE_HASH, report["base_version"], pipeline.RULE_ID, [change]])
            with self.subTest(field=field), self.assertRaises(ValueError):
                preview.preview(report, self.rules)

    def test_rejects_disagreement_in_public_rules(self):
        for idx, field in ((0, "until"), (1, "from"), (1, "reference"), (0, "url"), (1, "job"),
                           (0, "paths"), (1, "paths")):
            rules = deepcopy(self.rules)
            if field == "paths":
                rules[idx][field][0][1]["names"].pop()
            else:
                rules[idx][field] = "invalid"
            with self.subTest(index=idx, field=field), self.assertRaises(ValueError):
                preview.preview(self.report, rules)
        with self.assertRaises(ValueError):
            preview.preview(self.report, self.rules + [self.rules[0]])

    def test_cli_writes_one_object_or_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            report, rules = Path(folder) / "report.json", Path(folder) / "rules.json"
            args = ["--report", str(report), "--rules", str(rules)]
            report.write_text(json.dumps(self.report))
            rules.write_text(json.dumps(self.rules))
            with redirect_stdout(io.StringIO()) as out:
                preview.main(args)
            self.assertEqual(json.loads(out.getvalue()), preview.preview(self.report, self.rules))
            report.write_text('{"status":"private","status":"unresolved"}')
            with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
                with self.assertRaises(SystemExit) as exc:
                    preview.main(args)
            self.assertEqual(exc.exception.code, 2)
            self.assertEqual(out.getvalue(), "")
            self.assertNotIn("private", err.getvalue())

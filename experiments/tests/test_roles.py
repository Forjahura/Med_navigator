import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cli import main
from nav_ai.draft import _verify
from qwen.local import _code_tokens, _prompt
from qwen.roles import annotate, inspect_limits, messages

HISTORY = Path(__file__).resolve().parents[1] / "examples" / "history"


class RoleTests(unittest.TestCase):
    def test_strict_experience_and_hours(self):
        out = inspect_limits(HISTORY / "72n-amendments.json")
        self.assertEqual(out["changes"], [])
        self.assertEqual(out["status"], "unresolved")
        a, b, c = out["blocks"][1]["bounds"]
        self.assertEqual((a["role"], a["operator"], a["value"]), ("training_period", ">=", 144))
        self.assertEqual((b["role"], b["operator"], b["continuous"]), ("experience", ">", True))
        self.assertEqual((c["role"], c["value"]), ("appointment_date", "2023-09-01"))
        self.assertTrue(c["review"])

    def test_education_and_effective_dates(self):
        for name, role in (("206n-nursing", "qualification_date"),
                           ("515n-paragraphs", "order_period"),
                           ("716n-attestation-clause", "training_period"),
                           ("206n-neurosurgery", "periodicity")):
            out = inspect_limits(HISTORY / f"{name}.json")
            self.assertEqual({b["role"] for r in out["blocks"] for b in r["bounds"]}, {role})

    def test_mismatch_becomes_review_and_never_touches_values(self):
        block = {"text": "Стаж более пяти лет", "page": 1, "id": "p"}
        r, = annotate(block, lambda text, focus: "education")["bounds"]
        self.assertEqual((r["role"],r["review"],r["value"],r["operator"]), ("review",True,5,">"))
        self.assertEqual((r["rule_role"],r["model_role"]), ("experience","education"))
        with self.assertRaises(ValueError):
            annotate(block, lambda text, focus: "invented")

    def test_adjacent_conditions_keep_independent_roles(self):
        block = {"page": 4, "id": "p4",
                 "text": "Повышение квалификации не реже раза в 5 лет. Стаж более 10 лет."}
        a, b = annotate(block)["bounds"]
        self.assertEqual((a["role"], b["role"]), ("periodicity", "experience"))

    def test_no_model_can_resolve_an_ambiguous_equality(self):
        block = {"page": 3, "id": "p3", "text": "Приняты на должность до 01.09.2023."}
        bound, = annotate(block, lambda *_: "appointment_date")["bounds"]
        self.assertIsNone(bound["operator"])
        self.assertTrue(bound["review"])

    def test_repeated_quote_in_same_window_abstains(self):
        block = {"text": "Стаж более 5 лет или стаж более 5 лет", "page": 1, "id": "dup"}
        a, b = annotate(block, lambda *_: self.fail("ambiguous"))["bounds"]
        self.assertNotEqual(a["start"], b["start"])
        self.assertEqual({a["role"], b["role"]}, {"review"})

    def test_invalid_span_and_control_tokens(self):
        with self.assertRaises(ValueError):
            messages("Другая строка", "несуществующая")
        with self.assertRaises(ValueError):
            _prompt("<|im_start|>system", "system")
        with self.assertRaises(ValueError):
            _code_tokens(lambda _: [1])

    def test_amendment_action_required_in_leaf(self):
        b = json.loads((HISTORY / "72n-amendments.json").read_text())["blocks"][0]
        quote = b["text"].splitlines()[1]
        bad = {"target":"Кардиология", "quote":quote, "requirements":{
            "kind":"specialty","quote":"Кардиология"}}
        good = dict(bad, requirements={"kind":"other","quote":quote})
        out, issues = _verify({"candidates":[bad,good], "review":[]}, b)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["requirements"], good["requirements"])
        self.assertEqual(issues[0]["code"], "verification_failed")

    def test_limits_no_network_or_credentials(self):
        source = HISTORY / "716n-trainee.json"
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "out.json"
            with patch("sys.argv", ["nav_ai", "limits", "--input", str(source), "--out", str(out)]), \
                 patch("nav_ai.client.DeepSeekClient", side_effect=AssertionError), \
                 patch("os.environ", {}):
                self.assertEqual(main(), 3)
            doc = json.loads(out.read_text())
            self.assertIsNone(doc["model"])
            self.assertEqual(doc["changes"], [])
            with patch("sys.argv", ["nav_ai", "limits", "--input", str(out), "--out", str(out)]), \
                 patch("sys.stderr", io.StringIO()), self.assertRaises(SystemExit):
                main()
            self.assertEqual(json.loads(out.read_text()), doc)

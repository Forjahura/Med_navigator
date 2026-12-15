"""Model-free invariants, including leakage, fallback and argument direction."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.condition_data import DATA, build, questions, validate_splits
from cli import main
from qwen.conditions import classify, encode


class CharacterTokenizer:
    def encode(self, text, add_special_tokens):
        assert not add_special_tokens
        return [ord(c) for c in text]


def fake_scorer(first, second):
    def score(text, focus, other):
        return first if focus == "A" else second
    score.name = "fake"
    return score


class ConditionTests(unittest.TestCase):
    def test_build_reproduces_annotations(self):
        for split, rows in build().items():
            saved = (DATA / f"{split}.jsonl").read_text(encoding="utf-8").splitlines()
            self.assertEqual([json.loads(r) for r in saved], rows)
            self.assertTrue(all(r["synthetic"] == (split != "real_links") for r in rows))

    def test_renumbering_is_not_a_new_test(self):
        rows = build(train_only=True)["train"]
        row = dict(rows[0], id="new", family="unseen", split="valid")
        rows[0]["text"] += " 2015"
        row["text"] += " 2024"
        with self.assertRaisesRegex(ValueError, "текст без чисел"):
            validate_splits({"train":rows, "valid":[row]})

    def test_broken_spans_rejected_in_dataset_and_inference(self):
        for text, a, b in [("111", "11", None), ("A A", "A", None),
                           ("ABC","AB","BC"), ("ABC", "A", "B "), ("ABC", "", None)]:
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    encode(CharacterTokenizer(), text, a, b)
                q = {"task":"link", "focus":a, "other":b, "label":"all"} if b else {
                    "task":"role", "focus":a, "label":"review"}
                with self.assertRaises(ValueError):
                    questions("mock", [{"text":text, "family":"x", "queries":[q]}])

    def test_prompt_markers_and_truncation(self):
        for text in ["<|im_start|>A", "A[1]", "A" + "B"*300]:
            with self.assertRaises(ValueError):
                encode(CharacterTokenizer(), text, "A")

    def test_direction_preserved_in_pooling(self):
        ids, spans = encode(CharacterTokenizer(), "А заменяет Б", "Б", "А")
        text = "".join(map(chr, ids))
        self.assertIn("[2]А[/2] заменяет [1]Б[/1]", text)
        self.assertEqual([text[a:b] for a,b in spans[::2]], ["Б", "А"])
        self.assertIn("заменяет", text[slice(*spans[1])])

    def test_direction_conflicts_do_not_create_rules(self):
        for a,b,expected in [("all","any","review"), ("any","any","any"),
                             ("exception","exception","review"),
                             ("replaces","review","replaces"), ("review","all","review")]:
            result = classify(fake_scorer(a, b), "A B", "A", "B")
            self.assertEqual(result["suggestion"], expected)
            self.assertEqual(result["changes"], [])
            self.assertEqual(result["status"], "unresolved")
        with self.assertRaises(ValueError):
            classify(fake_scorer("any","any"), "A", "A")

    def test_offline_cli(self):
        with tempfile.TemporaryDirectory() as d:
            output = Path(d) / "x.json"
            args = ["nav_ai", "conditions", "--text", "A или B", "--focus", "A", "--other", "B",
                    "--model", "local", "--adapter", "trained", "--out", str(output)]
            with patch("sys.argv", args), patch("os.environ", {}), \
                 patch("qwen.conditions.classifier", return_value=fake_scorer("any","any")), \
                 patch("nav_ai.client.DeepSeekClient", side_effect=AssertionError):
                self.assertEqual(main(), 3)
            doc = json.loads(output.read_text())
            self.assertEqual((doc["suggestion"], doc["changes"]), ("any", []))
            args[-1] = "trained/weights.safetensors"
            with patch("sys.argv", args), patch("sys.stderr", io.StringIO()), \
                 patch("pathlib.Path.is_dir", return_value=True), self.assertRaises(SystemExit):
                main()


class TrainingDataTests(unittest.TestCase):
    def test_no_test_rows_enter_training(self):
        from scripts.train_conditions import load_data, reversed_links
        rows = load_data("train")
        self.assertTrue(all(r["split"] == "train" for r in rows))
        self.assertEqual({r["order"] for r in rows if not r["synthetic"]}, {"206н"})
        self.assertTrue(all(r["synthetic"] for r in reversed_links(rows)))
        for split in ("test", "mock", "multi", "real_links"):
            with self.assertRaises(ValueError):
                load_data(split)

    def test_swap_semantics(self):
        from scripts.train_conditions import reversed_links
        for label in ("all", "any", "exception", "replaces", "review"):
            q = dict(id="x", task="link", label=label, focus="A", other="B")
            rev, = reversed_links([q])
            self.assertEqual((rev["focus"], rev["other"]), ("B", "A"))
            self.assertEqual(rev["label"], label if label in ("any", "all") else "review")
            self.assertEqual(q["focus"], "A")

    def test_a_clause_fails_even_if_only_one_pair_is_wrong(self):
        from scripts.conditions_bench import metrics
        rows = [dict(clause_id="test", expected="all", actual=pred, reverse="all", suggestion=hint)
                for pred, hint in [("all","all"), ("any","review")]]
        result = metrics(rows)
        self.assertEqual((result["correct"], result["complete_clauses"]), (1, 0))
        self.assertEqual((result["all_to_any"], result["reverse_conflicts"]), (1, 1))
        self.assertEqual((result["suggested"], result["wrong_suggestions"]), (1, 0))

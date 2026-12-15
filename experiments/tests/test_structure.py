import io
from itertools import product
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cli import main
from qwen.structure import LABELS, assess, expression, inspect_structure, positions, encode_structure
from scripts.structure_data import generate, read_data, index
from scripts.structure_metrics import GOLD, compose, metrics


class Chars:
    def encode(self,text,add_special_tokens):
        assert not add_special_tokens
        return list(map(ord,text))


class StructureTests(unittest.TestCase):
    def test_exact_truth_tables(self):
        for size, formulas in GOLD.items():
            for name,expected in formulas.items():
                with self.subTest(name=name,size=size):
                    actual={i for i,x in enumerate(product((False,True),repeat=size)) if assess(name,x)}
                    self.assertEqual(expected,actual)

    def test_partial_values_respect_every_completion(self):
        for size, formulas in GOLD.items():
            for label,valid in formulas.items():
                for x in product((False,True,None),repeat=size):
                    options=[(False,True) if a is None else [a] for a in x]
                    outcomes={int(''.join('1' if b else '0' for b in y),2) in valid
                              for y in product(*options)}
                    self.assertIs(assess(label,x), next(iter(outcomes)) if len(outcomes)==1 else None)
        self.assertIsNone(assess("review",[True,True]))
        with self.assertRaises(ValueError):
            assess("any",[0,1])

    def test_inconsistent_formula_is_not_rendered(self):
        for prediction in ("or_and","any","review"):
            result=inspect_structure("Нужны А и (Б или В).",["А","Б","В"],lambda *_:prediction)
            self.assertEqual(result["suggestion"],"review")
            self.assertIsNone(result["expression"])
            self.assertEqual(result["changes"],[])
        with self.assertRaises(ValueError):
            expression("all_any",["А","Б"])

    def test_nested_tree_preserves_terms_in_source_order(self):
        r=inspect_structure("Нужны А и (Б или В).",["А","Б","В"],lambda *_:"all_any")
        self.assertEqual(r["expression"],{"op":"all","items":[{"index":0,"quote":"А"},
            {"op":"any","items":[{"index":1,"quote":"Б"},{"index":2,"quote":"В"}]}]})
        self.assertEqual(r["status"],"unresolved")

    def test_all_or_any_changes_eligibility(self):
        rows=[{"id":"x","atoms":["А","Б","В"],"label":"all_any"}]
        result=metrics(rows,["and_or"])
        self.assertEqual(result["profiles"],8)
        self.assertEqual(result["false_allow"],2)
        self.assertEqual(result["false_reject"],0)
        self.assertEqual(result["correct_profiles"],6)
        blocked=metrics(rows,["review"])
        self.assertEqual(blocked["unresolved"],8)
        self.assertEqual(blocked["correct_profiles"],0)
        self.assertEqual(blocked["false_allow"],0)
        ambiguous=metrics([dict(rows[0],label="review")],["all"])
        self.assertEqual(ambiguous["overreach"],1)
        self.assertEqual(ambiguous["profiles"],0)

    def test_control_tokens_and_overlapping_quotes(self):
        for text,atoms in [("AAA BB",["AA","BB"]),("AA CC",["CC","AA"]),
                           ("AA BB",["AA","AA B"]),("A B [3]",["A","B"]),
                           ("A B",["A"]),("A B",["A"," "]),("A B",["A","C"])]:
            with self.assertRaises(ValueError):
                positions(text,atoms)
        with self.assertRaises(ValueError):
            encode_structure(Chars(),"A"+"x"*260+"B",["A","B"])

    def test_compose_separates_adjacent_siblings(self):
        self.assertEqual(compose(["all","all","any"]),"all_any")
        self.assertEqual(compose(["all","any","any"]),"and_or")
        self.assertEqual(compose(["any","any","all"]),"or_and")
        self.assertEqual(compose(["any","all","all"]),"any_all")
        self.assertEqual(compose(["any","all","any"]),"review")
        self.assertEqual(compose(["all","exception","any"]),"review")

    def test_reproducible_training(self):
        train,valid=read_data()
        self.assertEqual([train,valid],list(generate()))
        self.assertFalse(index(train)&index(valid))
        self.assertEqual({r.get("order") for r in train if not r["synthetic"]},{"206н"})
        self.assertEqual(sum(not r["synthetic"] for r in train),38)
        self.assertEqual(set(r["label"] for r in valid),set(LABELS))

    def test_local_cli_has_no_publication_path(self):
        with tempfile.TemporaryDirectory() as d:
            output=Path(d)/"out.json"
            args=["nav_ai","structure","--text","А и (Б или В)","--atom","А",
                  "--atom","Б","--atom","В","--model","m","--adapter","v","--out",str(output)]
            with patch("sys.argv",args), patch("os.environ",{}), \
                 patch("qwen.structure.load_structure",return_value=lambda *_:"all_any"), \
                 patch("nav_ai.client.DeepSeekClient",side_effect=AssertionError):
                self.assertEqual(main(),3)
            doc=json.loads(output.read_text())
            self.assertEqual((doc["suggestion"],doc["changes"]),("all_any",[]))
            args[5]="В"
            with patch("sys.argv",args), patch("sys.stderr",io.StringIO()), \
                 patch("qwen.structure.load_structure",side_effect=AssertionError):
                self.assertEqual(main(),2)

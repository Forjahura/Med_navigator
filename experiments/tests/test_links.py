"""Offline v3 data, model selection, reproducibility and dispatch checks."""
import copy
import json
from pathlib import Path
import tempfile
import unittest

from scripts.bench_links import acceptable
from scripts.link_data import (CONTROL, DATA, NEW, generated, read, separate, training)
from scripts.link_metrics import measure, select, eligible
from qwen.conditions import LABELS, LINK_FORMAT, sha256, verify_adapter


class LinkDataTests(unittest.TestCase):
    def test_training_split(self):
        rows, dev = training()
        self.assertEqual(len(rows), 3464)
        self.assertEqual(len(dev), 80)
        self.assertEqual({r["split"] for r in rows}, {"train", "v3dir", "v3logic"})
        n = len(rows)//2
        for a,b in zip(rows[:n], rows[n:], strict=True):
            self.assertEqual(a["focus"], b["other"])
            self.assertEqual(a["other"], b["focus"])
            self.assertEqual(a["family"], b["family"])
            self.assertEqual(a["text"], b["text"])
            expected = a["label"] if a["label"] in ("any", "all") else "review"
            self.assertEqual(b["label"], expected)

    def test_no_template_or_number_only_leakage(self):
        self.assertEqual(sha256(DATA/"holdout_v3.py"), CONTROL)
        groups = {name:read(name) for name in ("train", "valid", "control")}
        separate(groups)
        self.assertEqual(groups["control"], generated("holdout","v3blind"))
        for field in ("text", "family"):
            a = dict(groups["train"][0], text="Обучение с 2019 года.", family="one")
            b = dict(groups["valid"][0], text="Курс 2024 года.", family="two")
            b[field] = a[field].replace("2019", "2024")
            with self.assertRaises(ValueError):
                separate({"train":[a], "valid":[b]})

    def test_natural_order_of_amendments(self):
        for label in ("exception", "replaces"):
            subset = [r for r in read("train") if r["split"]=="v3dir" and r["label"]==label]
            self.assertEqual(len(subset), 330)
            self.assertEqual(sum(r["text"].index(r["other"]) < r["text"].index(r["focus"])
                                 for r in subset), 165)

    def test_role_hash_must_match_parent(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for name in ("roles", "weights", "model"):
                (root/f"{name}.safetensors").write_bytes(name.encode())
            config = dict(format=LINK_FORMAT, labels=LABELS,
                          sha256=sha256(root/"weights.safetensors"),
                          base_sha256=sha256(root/"model.safetensors"),
                          initial_sha256=sha256(root/"roles.safetensors"))
            (root/"conditions.json").write_text(json.dumps(config))
            self.assertEqual(verify_adapter(root,root)["format"], LINK_FORMAT)
            (root/"roles.safetensors").write_bytes(b"other")
            with self.assertRaises(ValueError):
                verify_adapter(root,root)


class SelectionTests(unittest.TestCase):
    def test_coverage_and_conflicts(self):
        rows = [dict(id=str(i), clause_id="c", text="A B", focus="A", other="B", label=k)
                for i,k in enumerate(LABELS["link"])]
        stats, _ = measure(rows, ["any","any","exception","review","review"],
                          ["all","any","review","replaces","review"])
        self.assertEqual((stats["correct"],stats["complete"],stats["clauses"]),(3,0,1))
        self.assertEqual((stats["all_to_any"],stats["unsafe_any"]),(1,0))
        self.assertEqual((stats["specific_wrong"],stats["specific_correct"]),(0,2))
        self.assertEqual((stats["abstain"],stats["reversed_direction"]),(3,1))
        self.assertAlmostEqual(stats["score"], 0.42)

    def test_safety_gate_beats_accuracy(self):
        base = dict(score=0.5,specific_correct=12, specific_wrong=2,unsafe_any=0)
        history = [dict(mode="parent",valid=base)]
        for change in (dict(specific_wrong=3),dict(specific_correct=11),dict(unsafe_any=1)):
            candidate = dict(base,score=0.9,**change)
            self.assertFalse(eligible(base,candidate))
            history.append(dict(mode="lora",valid=candidate))
        history.append(dict(mode="head",valid=dict(base,score=0.5)))
        self.assertEqual(select(history)["mode"], "parent")
        history.extend(dict(mode=k,valid=dict(base,score=0.8)) for k in ("head", "lora"))
        self.assertEqual(select(history)["mode"],"head")

    def test_new_errors_on_real_data_veto_promotion(self):
        origin = dict(macro_recall=.5, complete=1, specific_wrong=1)
        result = {k:dict(parent=origin,selected=dict(origin,macro_recall=.8))
                  for k in ("control","real","archive")}
        self.assertTrue(acceptable(result,True))
        self.assertFalse(acceptable(result,False))
        for key in ("control", "archive", "real"):
            changed = copy.deepcopy(result)
            changed[key]["selected"]["specific_wrong"] += 1
            self.assertFalse(acceptable(changed,True))

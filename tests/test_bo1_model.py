"""BO1 pilot contracts; real fit gated by optional model dependencies."""
import copy
import os
from datetime import date, datetime, timezone
from pathlib import Path
import tempfile
import unittest

from src.bo1_model import build_rows, paired_samples, fit_model, write_tables
from src.review_web import analyze
from src.review_inference import validate_model
from test_review_web import model_fixture
from test_turn_lake import example

CUTOFF=date(2026,12,24)


def raw_fixture():
    # BO1 removes the series marker and format suffix from the BO3 fixture.
    log="\n".join(l for l in example().replace("M-D (Bo3)","M-D").splitlines() if "best-of-3" not in l)
    return {"a":[datetime(2026,12,23,tzinfo=timezone.utc).timestamp(),log],
            "b":[datetime(2026,12,25,tzinfo=timezone.utc).timestamp(),log.replace("|win|Player One","|win|Player Two")]}


class BO1Tests(unittest.TestCase):
    def test_group_temporal_split_and_no_outcome_in_features(self):
        features,labels,_=build_rows(raw_fixture(),CUTOFF)
        data=paired_samples(features,labels,CUTOFF)
        self.assertEqual({x.battle for x in data["train"]},{"a"})
        self.assertEqual({x.battle for x in data["holdout"]},{"b"})
        self.assertTrue(all("outcome" not in f for f in features))
        self.assertTrue(all(x.series==x.battle for v in data.values() for x in v))
        changed=copy.deepcopy(features)
        changed[0]["split"]="holdout"
        with self.assertRaisesRegex(ValueError,"temporal"):
            paired_samples(changed,labels,CUTOFF)
        with self.assertRaisesRegex(ValueError,"duplicate"):
            paired_samples(features+features[:1],labels,CUTOFF)

    def test_routing_and_artifact_domain(self):
        raw=raw_fixture()["a"][1]
        old=model_fixture()
        bo1=validate_model({**old,"domain":"bo1"})
        r=analyze({"format":"log","content":raw,"side":"p1"},old,bo1)
        self.assertEqual(r["probability_model"]["domain"],"bo1")
        p2=analyze({"format":"log","content":raw,"side":"p2"},old,bo1)
        for a,b in zip(r["turns"],p2["turns"],strict=True):
            self.assertAlmostEqual(a["estimated_win_probability_at_start"]+b["estimated_win_probability_at_start"],1)
        self.assertFalse(analyze({"format":"log","content":raw,"side":"p1"},old)["probability_model"]["available"])
        bo3=analyze({"format":"log","content":example(),"side":"p1"},old,bo1)
        self.assertEqual(bo3["probability_model"]["domain"],"bo3")
        with self.assertRaises(ValueError):
            validate_model({**old,"domain":"unknown"})

    @unittest.skipUnless(os.getenv("VGC_TEST_MODELS")=="1","requires optional ML dependencies")
    def test_typed_parquet_and_fit(self):
        f,l,_=build_rows(raw_fixture(),CUTOFF)
        with tempfile.TemporaryDirectory() as tmp:
            data=write_tables(Path(tmp),f,l,CUTOFF)
        scaler,est=fit_model(data["train"])
        self.assertEqual(len(scaler.mean_),len(data["train"][0].own))
        self.assertEqual(list(est.classes_),[0,1])


if __name__=="__main__":
    unittest.main()

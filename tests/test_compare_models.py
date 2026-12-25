"""Model splits, fixed features, probability metrics and optional actual estimator fit."""
import copy
from dataclasses import replace
import os
import unittest

from src.compare_models import (FEATURE_NAMES, Sample, metrics, predict, samples,
                                train_candidates, vector, paired_brier_interval)
from src.lake_features import label_split
from src.replay_parser import parse_dataset
from src.turn_lake import python_derived, source_rows
from test_turn_lake import CUTOFF, sample


def synthetic_tables():
    raw=sample()
    games,_=parse_dataset(raw,"synthetic.json")
    rows, labels,_=source_rows(raw,games)
    splits=label_split(games,CUTOFF)
    return ([{**r,**python_derived(r),"split":splits[r["battle_id"]]} for r in rows],
            [{**r,"split":splits[r["battle_id"]]} for r in labels])


class CompareContractTests(unittest.TestCase):
    def test_partition_and_no_id_features(self):
        features,labels=synthetic_tables()
        data=samples(features,labels)
        self.assertEqual(len(data["train"]),3)
        self.assertEqual(len(data["holdout"]),3)
        self.assertFalse(set(FEATURE_NAMES)&{"outcome","battle_id","series_id","side","turn","upload_day","split"})
        r=features[0]
        self.assertEqual(vector(r),vector({**r,"battle_id":"elsewhere","outcome":"win","turn":100}))

    def test_opposing_labels_and_context_guard(self):
        f,l=synthetic_tables()
        changed=copy.deepcopy(l)
        changed[0]["outcome"]=changed[1]["outcome"]
        with self.assertRaisesRegex(ValueError,"outcome"):
            samples(f,changed)
        changed=copy.deepcopy(f)
        changed[0]["own_mega_observed"]=not changed[0]["own_mega_observed"]
        with self.assertRaisesRegex(ValueError,"paired feature"):
            samples(changed,l)

    def test_series_metrics_and_tie_credit(self):
        x=(0.,)*len(FEATURE_NAMES)
        rows=[Sample("a","g",1,x,x,1),Sample("a","g",2,x,x,1),Sample("b","h",1,x,x,0)]
        r=metrics(rows,[1,1,1])
        self.assertAlmostEqual(r["accuracy"],0.5)
        self.assertAlmostEqual(r["brier"],0.5)
        self.assertAlmostEqual(metrics(rows,[0.5]*3)["accuracy"],0.5)
        self.assertAlmostEqual(metrics(rows,[0.5]*3)["brier"],0.25)


@unittest.skipUnless(os.getenv("VGC_TEST_MODELS")=="1","requires optional local ML dependencies")
class ModelIntegrationTests(unittest.TestCase):
    def test_three_estimators_and_complementarity(self):
        features,labels=synthetic_tables()
        data=samples(features,labels)
        models=train_candidates(data["train"])
        holdout=data["holdout"]
        reverse=[replace(r,own=r.other,other=r.own,outcome=1-r.outcome) for r in holdout]
        self.assertEqual(set(models),{"original_logistic","extended_logistic","random_forest","xgboost"})
        for name,model in models.items():
            p=predict(name,model,holdout)
            q=predict(name,model,reverse)
            self.assertTrue(all(0<=v<=1 for v in p))
            for a,b in zip(p,q,strict=True):
                self.assertAlmostEqual(a+b,1)
            interval=paired_brier_interval(holdout,p,p)
            self.assertEqual(interval["percentile_95"],[0.0,0.0])

"""Fixed matchup proxy contracts and optional local Champions dex parity."""
from copy import deepcopy
from datetime import date
from pathlib import Path
import shutil
import os
import unittest

from src.compare_models import FEATURE_NAMES, Sample
from src.matchup_model import (
    MATCHUP_FEATURE_NAMES, RESEARCH_FEATURE_NAMES, augment_samples, benchmark, check_time_boundary,
    load_catalog, matchup_vector,
)
from src.turn_lake import review_rows


def dex_entry(types, speed_min=90, speed_max=140, **stats):
    return {"types":types,"base_stats":{**dict(atk=90,spa=90,spd=90),"def":90,**stats},
            "speed_min":speed_min,"speed_max":speed_max}


CATALOG = {
    "species":{"Firemon":dex_entry(["Fire"],100,140,atk=150),
               "Grassmon":dex_entry(["Grass"],40,80,atk=50),
               "Watermon":dex_entry(["Water"],100,140)},
    "effectiveness":{"Fire":{"Fire":.5,"Grass":2,"Water":.5},
                     "Grass":{"Fire":.5,"Grass":.5,"Water":2},
                     "Water":{"Fire":2,"Grass":.5,"Water":.5}},
}


def mon(species,hp=1,status=None,fainted=False,stage=0):
    return {"species":species,"hp_fraction":hp,"status":status,"fainted":fainted,
            "boosts":{"spe":stage}}


def board():
    return {"battle_id":"test","side":"p1","turn":7,"split":"train","upload_day":"2026-12-18",
            "own_active":[mon("Firemon")],"opponent_active":[mon("Grassmon")],
            "own_preview":[{"species":"Firemon","disclosed":False}],
            "opponent_preview":[{"species":"Grassmon","disclosed":False}],
            "field_effects":[],"own_side_effects":[],"opponent_side_effects":[]}


def reverse(row):
    result = deepcopy(row)
    for suffix in ("active","preview","side_effects"):
        result["own_"+suffix],result["opponent_"+suffix] = row["opponent_"+suffix],row["own_"+suffix]
    result["side"]="p2"
    return result


class MatchupFeatureTests(unittest.TestCase):
    def test_type_and_speed_sign_and_complementarity(self):
        row = board()
        values = matchup_vector(row,CATALOG)
        self.assertEqual(len(values),len(MATCHUP_FEATURE_NAMES))
        self.assertEqual(values[:4],(2.,1.,2.,1.))
        self.assertAlmostEqual(values[4],.6)
        self.assertEqual(values[5],1.)
        self.assertEqual(values[9],2.)
        self.assertEqual(values,tuple(-v for v in matchup_vector(reverse(row),CATALOG)))

    def test_partial_information_missing_catalog_and_fainted(self):
        row = board()
        row["opponent_active"].extend([mon("Uncatalogued"),mon("Watermon",fainted=True)])
        row["own_active"][0]["hp_fraction"]=None
        row["own_active"][0]["boosts"]["spe"]=None
        values=matchup_vector(row,CATALOG)
        self.assertEqual(values[:5],(2.,1.,0.,0.,0.))
        # Unknown-dex Pokemon is omitted from comparison, not assumed neutral.
        self.assertEqual(values[-1],1.)
        self.assertEqual(values,tuple(-v for v in matchup_vector(reverse(row),CATALOG)))
        row["opponent_active"] = [mon("Uncatalogued")]
        self.assertEqual(matchup_vector(row,CATALOG)[:9],(0.,)*9)

    def test_trick_room_paralysis_tailwind_and_stages(self):
        row=board()
        row["field_effects"]=["Trick Room"]
        self.assertEqual(matchup_vector(row,CATALOG)[3],-1.)
        row["field_effects"]=[]
        row["own_active"][0]["status"]="par"
        self.assertEqual(matchup_vector(row,CATALOG)[3],0.)
        row["own_side_effects"]=["Tailwind"]
        self.assertEqual(matchup_vector(row,CATALOG)[3],1.)
        row["own_active"][0]["boosts"]["spe"]=-6
        self.assertEqual(matchup_vector(row,CATALOG)[3],-1.)

    def test_not_conditioned_on_replay_outcome_or_current_action(self):
        row=board()
        changed={**row,"battle_id":"other","side":"p2","turn":1,"upload_day":"2027-01-01",
                 "outcome":"loss","winner":"opponent","own_prior_moves":[{"move":"Water Gun","count":4}],
                 "events":[{"kind":"faint","side":"p1"}],"selected_move":"Surf","next_state":{1:2}}
        self.assertEqual(matchup_vector(row,CATALOG),matchup_vector(changed,CATALOG))
        self.assertEqual(RESEARCH_FEATURE_NAMES[:len(FEATURE_NAMES)],FEATURE_NAMES)

    def test_augmentation_keeps_labels_group_order_and_baseline(self):
        a=board(); b=reverse(a)
        x=(.0,)*len(FEATURE_NAMES)
        sample=Sample("series","test",7,x,x,1)
        augmented=augment_samples({"train":[sample]},[a,b],CATALOG)["train"][0]
        self.assertEqual((augmented.series,augmented.battle,augmented.turn,augmented.outcome),
                         (sample.series,sample.battle,sample.turn,sample.outcome))
        self.assertEqual(augmented.own[:len(x)],x)
        self.assertEqual(augmented.own[len(x):],matchup_vector(a,CATALOG))
        broken=deepcopy(b);broken["split"]="holdout"
        with self.assertRaisesRegex(ValueError,"partition"):
            augment_samples({"train":[sample]},[a,broken],CATALOG)
        wrong=deepcopy(b);wrong["own_active"]=[mon("Watermon")]
        with self.assertRaisesRegex(ValueError,"asymmetric"):
            augment_samples({"train":[sample]},[a,wrong],CATALOG)

    @unittest.skipUnless(os.getenv("VGC_TEST_MODELS")=="1","requires optional ML dependencies")
    def test_fit_candidate_with_same_group_denominator(self):
        a=board(); b=reverse(a)
        holdout={**a,"battle_id":"held","split":"holdout"}
        x=(0.,)*len(FEATURE_NAMES)
        partitions={"train":[Sample("series","test",7,x,x,1)],
                    "holdout":[Sample("held-series","held",7,x,x,1)]}
        result=benchmark(partitions,[a,b,holdout,reverse(holdout)],CATALOG)
        self.assertEqual(result["partitions"]["holdout"]["groups"],1)
        self.assertAlmostEqual(result["metrics"]["baseline"]["brier"],.25)
        self.assertLess(result["metrics"]["matchup_candidate"]["brier"],.25)

    def test_chronology_guard(self):
        a=board()
        check_time_boundary([a],date(2026,12,19))
        with self.assertRaisesRegex(ValueError,"nonchronological"):
            check_time_boundary([{**a,"upload_day":"2026-12-19"}],date(2026,12,19))

    @unittest.skipUnless(shutil.which("node") and
                         (Path(__file__).resolve().parents[1]/"mechanics/node_modules/@smogon/calc").exists(),
                         "requires optional pinned Node mechanics dependency")
    def test_catalog_parity(self):
        a=board();a["own_active"]=[mon("Sneasler"),mon("PokemonNotInDex")]
        a["opponent_active"]=[mon("Arcanine-Hisui")]
        catalog=load_catalog([a])
        expected=catalog["species"]["Arcanine-Hisui"]
        self.assertEqual(expected["types"],["Fire","Rock"])
        self.assertEqual(expected["speed_min"],99)
        self.assertEqual(expected["speed_max"],156)
        self.assertEqual(catalog["effectiveness"]["Fighting"]["Rock"],2)
        self.assertNotIn("PokemonNotInDex",catalog["species"])
        self.assertEqual(catalog["generation"],0)

    def test_review_rows_do_not_use_current_turn_events_for_current_snapshot(self):
        mons={"p1a":{"species":"Firemon","hp_fraction":1,"status":None,"fainted":False,"boosts":{"spe":0}},
              "p2a":{"species":"Grassmon","hp_fraction":1,"status":None,"fainted":False,"boosts":{"spe":0}}}
        ctx={"weather":None,"field_effects":[],"side_effects":{"p1":[],"p2":[]},
             "mega_observed":{"p1":False,"p2":False},"prior_move_counts":{"p1":{},"p2":{}},
             "revealed_items":{"p1":[],"p2":[]},"revealed_abilities":{"p1":[],"p2":[]}}
        report={"preview":{"p1":[{"species":"Firemon"}],"p2":[{"species":"Grassmon"}]},
                "turns":[{"start":mons,"start_context":ctx,"turn":1,"events":[]}]}
        vector=matchup_vector(next(review_rows(report)),CATALOG)
        report["turns"][0]["events"]=[{"kind":"faint","side":"p1"}]
        report["winner"]="p2"
        self.assertEqual(vector,matchup_vector(next(review_rows(report)),CATALOG))


if __name__=="__main__":
    unittest.main()

"""Synthetic, offline collection protocol tests; no replay parser or network."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock
import sys

from src.collect_replays import CollectionError, FORMATS, TITLES
from src.prospective_collect import (
    START, END, FIRST_DAY, LAST_DAY, LIMIT, MAX_PAGES, days, midnight, due,
    collect_day_domain, completed_path, check_completed, next_day, sources, status, evaluate_collected, ROOT,
    new_state, search_page, load_state, save_state, envelope, atomic_json,
)

DAY=START
NOW=datetime.combine(DAY+timedelta(days=1),datetime.min.time(),tzinfo=timezone.utc)
SEAL="synthetic-seal-digest"
DOMAIN="bo1"


def row(n,day=DAY,domain=DOMAIN,private=False):
    return {"id":FORMATS[domain]+"-"+str(n),"format":TITLES[domain],
            "private":private,"uploadtime":midnight(day)+1000-n}


def detail(r,domain=DOMAIN):
    # Invalid battle syntax deliberately: the collector never parses outcomes.
    return {**r,"formatid":FORMATS[domain],"log":"opaque replay data"}


class Fake:
    def __init__(self,pages,details=None,fail_at=None):
        self.pages=list(pages)
        self.details=details or {}
        self.fail_at=fail_at
        self.calls=[]
    def search(self,fmt,cursor):
        self.calls.append(("search",fmt,cursor))
        return self.pages.pop(0)
    def replay(self,battle):
        self.calls.append(("replay",battle))
        if battle==self.fail_at:
            raise CollectionError("temporary synthetic error")
        return self.details.get(battle)


class ProspectiveCollectionTests(unittest.TestCase):
    def test_fixed_schedule_guards(self):
        with TemporaryDirectory() as d:
            root=Path(d)/"never"
            client=Fake([])
            self.assertEqual(len(tuple(days())),17)
            self.assertEqual(FIRST_DAY,START-timedelta(days=1))
            self.assertEqual(LAST_DAY,END)
            self.assertFalse(due(FIRST_DAY,NOW-timedelta(days=2)))
            for day,now in ((FIRST_DAY,NOW-timedelta(days=2)),(DAY,NOW-timedelta(days=1)),
                            (START-timedelta(days=2),NOW)):
                with self.assertRaises(ValueError):
                    collect_day_domain(client,root,day,DOMAIN,SEAL,now)
            self.assertEqual(client.calls,[])
            self.assertFalse(root.exists())

    def test_status_read_only_and_counts(self):
        with TemporaryDirectory() as d:
            root=Path(d)/"never"
            before=status(root,SEAL,NOW-timedelta(days=2))
            self.assertEqual(before["checkpoint_counts"],{"complete":0,"due":0,"not_yet_due":34})
            self.assertFalse(root.exists())
            collect_day_domain(Fake([[]]),root,FIRST_DAY,DOMAIN,SEAL,NOW)
            after=status(root,SEAL,NOW)
            self.assertEqual(after["checkpoint_counts"],{"complete":1,"due":3,"not_yet_due":30})
            self.assertFalse(after["all_sources_ready"])
            atomic_json(completed_path(root,FIRST_DAY,DOMAIN)/"records_manifest.json",{"bad":"value"})
            with self.assertRaises(ValueError):
                status(root,SEAL,NOW)

    def test_bounded_plan_and_no_replacement_for_missing_details(self):
        rows=[row(n) for n in range(1,52)]
        details={r["id"]:detail(r) for r in rows[1:]}
        client=Fake([rows],details)
        with TemporaryDirectory() as d:
            root=Path(d)
            receipt=collect_day_domain(client,root,DAY,DOMAIN,SEAL,NOW)
            self.assertEqual((receipt["selected"],receipt["saved"],receipt["pages"]),(LIMIT,LIMIT-1,1))
            self.assertEqual(len(client.calls),LIMIT+1)
            self.assertEqual(receipt["collection_state"]["done"][rows[0]["id"]],"unavailable")
            self.assertNotIn(rows[LIMIT]["id"],receipt["collection_state"]["done"])
            same=collect_day_domain(client,root,DAY,DOMAIN,SEAL,NOW)
            self.assertEqual(receipt,same)
            self.assertEqual(len(client.calls),LIMIT+1)

    def test_resume_after_replay_failure_keeps_plan(self):
        records=[row(n) for n in range(3)]
        details={r["id"]:detail(r) for r in records}
        with TemporaryDirectory() as d:
            root=Path(d)
            client=Fake([records],details,fail_at=records[1]["id"])
            with self.assertRaises(CollectionError):
                collect_day_domain(client,root,DAY,DOMAIN,SEAL,NOW)
            pending=root/DAY.isoformat()/("."+DOMAIN+"-pending.json")
            state=load_state(pending,DAY,DOMAIN,SEAL)
            self.assertEqual(list(state["done"]),[records[0]["id"]])
            self.assertFalse(completed_path(root,DAY,DOMAIN).exists())
            resumed=Fake([],details)
            receipt=collect_day_domain(resumed,root,DAY,DOMAIN,SEAL,NOW)
            self.assertEqual(receipt["saved"],3)
            self.assertEqual(resumed.calls,[("replay",r["id"]) for r in records[1:]])
            self.assertFalse(pending.exists())

    def test_fixed_page_limit_even_if_no_public_rows(self):
        state=new_state(DAY,DOMAIN,SEAL)
        a=[row(n,private=True) for n in range(1,52)]
        b=[row(n,private=True) for n in range(52,103)]
        client=Fake([a,b])
        search_page(client,state,DAY,DOMAIN)
        self.assertFalse(state["plan_closed"])
        search_page(client,state,DAY,DOMAIN)
        self.assertTrue(state["plan_closed"])
        self.assertEqual(state["pages"],MAX_PAGES)
        self.assertEqual(state["candidates"],[])

    def test_day_boundary_not_replaced(self):
        early=row(1,day=DAY-timedelta(days=1))
        current=row(2)
        client=Fake([[current,early]],{current["id"]:detail(current)})
        with TemporaryDirectory() as d:
            receipt=collect_day_domain(client,Path(d),DAY,DOMAIN,SEAL,NOW)
            self.assertEqual(receipt["selected"],1)
            self.assertEqual(receipt["saved"],1)

    def test_detail_timestamp_mismatch_is_unavailable(self):
        r=row(1)
        changed=detail(r);changed["uploadtime"]+=1
        client=Fake([[r]],{r["id"]:changed})
        with TemporaryDirectory() as d:
            receipt=collect_day_domain(client,Path(d),DAY,DOMAIN,SEAL,NOW)
            self.assertEqual(receipt["saved"],0)
            self.assertEqual(receipt["selected"],1)

    def test_pending_checksum_and_binding(self):
        with TemporaryDirectory() as d:
            path=Path(d)/"progress.json"
            state=new_state(DAY,DOMAIN,SEAL)
            save_state(path,state,DAY,DOMAIN,SEAL)
            with self.assertRaisesRegex(ValueError,"protocol"):
                load_state(path,DAY,DOMAIN,"different seal")
            doc=envelope(state);doc["payload"]["cursor"]-=1
            atomic_json(path,doc)
            with self.assertRaisesRegex(ValueError,"checksum"):
                load_state(path,DAY,DOMAIN,SEAL)

    def test_completed_pair_tamper_fails(self):
        r=row(1)
        with TemporaryDirectory() as d:
            root=Path(d)
            collect_day_domain(Fake([[r]],{r["id"]:detail(r)}),root,DAY,DOMAIN,SEAL,NOW)
            path=completed_path(root,DAY,DOMAIN)
            atomic_json(path/"records_manifest.json",{})
            with self.assertRaisesRegex(ValueError,"checkpoint mismatch"):
                check_completed(path,DAY,DOMAIN,SEAL)

    def test_evaluate_wrapper_requires_all_receipts_and_exact_fixed_sources(self):
        with TemporaryDirectory() as d:
            root=Path(d)/"collection"
            run=Mock()
            with self.assertRaisesRegex(ValueError,"context"):
                evaluate_collected(root,SEAL,NOW,run=run)
            self.assertFalse(root.exists())
            after=datetime.combine(END+timedelta(days=1),datetime.min.time(),tzinfo=timezone.utc)
            with self.assertRaisesRegex(ValueError,"incomplete"):
                evaluate_collected(root,SEAL,after,run=run)
            run.assert_not_called()
            for day in days():
                for domain in FORMATS:
                    collect_day_domain(Fake([[]]),root,day,domain,SEAL,after)
            evaluate_collected(root,SEAL,after,run=run)
            expected=[sys.executable,"-m","src.fresh_holdout","evaluate"]
            for day in days():
                for domain in FORMATS:
                    expected.extend(("--source",str(completed_path(root,day,domain)/"records.json")))
            run.assert_called_once_with(expected,check=True,cwd=ROOT)
            # Fail closed before invoking the frozen evaluator on a tampered receipt.
            run.reset_mock()
            atomic_json(completed_path(root,LAST_DAY,DOMAIN)/"records_manifest.json",{"bad":"value"})
            with self.assertRaises(ValueError):
                evaluate_collected(root,SEAL,after,run=run)
            run.assert_not_called()

    def test_no_sources_until_every_day_and_context_closed(self):
        with TemporaryDirectory() as d:
            root=Path(d)
            self.assertEqual(next_day(root,SEAL,NOW),FIRST_DAY)
            with self.assertRaisesRegex(ValueError,"context"):
                sources(root,SEAL,NOW)
            after=datetime.combine(END+timedelta(days=1),datetime.min.time(),tzinfo=timezone.utc)
            with self.assertRaisesRegex(ValueError,"incomplete"):
                sources(root,SEAL,after)
            for day in days():
                for domain in FORMATS:
                    collect_day_domain(Fake([[]]),root,day,domain,SEAL,after)
            self.assertIsNone(next_day(root,SEAL,after))
            self.assertEqual(len(sources(root,SEAL,after)),34)


if __name__=="__main__":
    unittest.main()

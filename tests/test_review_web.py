"""Data-only inference and loopback replay upload tests."""
import copy
import json
import math
import os
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from socket import create_connection
from pathlib import Path
import threading
import tempfile
import unittest

from src.compare_models import FEATURE_NAMES, predict, samples, train_candidates, vector
from src.replay_review import decode_replay, read_log, review
from src.replay_parser import ParseError
from src.review_inference import annotate, probability, validate_model
from src.review_explanation import explain, group, GROUP_LABELS
from src.review_web import analyze, handler
from src.turn_lake import python_derived, review_rows
from test_compare_models import synthetic_tables
from test_turn_lake import example
from test_replay_review import long_example


def model_fixture():
    n=len(FEATURE_NAMES)
    return {"version":1,"model":"extended_logistic","turn_schema":1,
            "feature_names":list(FEATURE_NAMES),"mean":[0.]*n,
            "scale":[1.]*n,"coefficients":[1.]+[.04]*(n-1),
            "lake_sha256":"a"*64,"artifact_sha256":"b"*64}


def html_replay(log):
    return ('<!doctype html><title>Private title</title>'
            '<script type="text/plain" class="battle-log-data">' + log +
            '</script><script src="https://example.invalid/unsafe.js"></script>'
            '<script>throw new Error("Never execute me")</script>')


class HTMLTests(unittest.TestCase):
    def test_exact_extraction_and_cli(self):
        log = example()
        # Raw script text, including literal HTML entities, stays unchanged.
        log += "\n|c|Private name|literal &amp; &lt; text"
        html = html_replay(log)
        self.assertEqual(decode_replay(html, "html"), log)
        with tempfile.TemporaryDirectory() as tmp:
            for ext in (".html", ".htm"):
                p = Path(tmp) / ("replay" + ext)
                p.write_text(html, encoding="utf-8")
                self.assertEqual(read_log(p), log)

    def test_missing_duplicate_unclosed_and_executable_block_rejected(self):
        valid = html_replay(example())
        variants = [
            "<html><p>Not a replay</p></html>",
            valid + valid,
            '<script type="text/plain" class="battle-log-data">' + example(),
            valid.replace('type="text/plain"', 'type="text/javascript"', 1),
            valid.replace('type="text/plain"', 'type="text/plain" src="https://example.invalid/log"', 1),
            '<script type="text/plain" class="battle-log-data"></script>',
        ]
        for html in variants:
            with self.subTest(html=html[:50]), self.assertRaises(ParseError):
                decode_replay(html, "html")

    def test_html_analysis_equivalent_to_log_for_both_sides(self):
        for side in ("p1", "p2"):
            self.assertEqual(analyze({"format":"html","content":html_replay(example()),"side":side}, model_fixture()),
                             analyze({"format":"log","content":example(),"side":side}, model_fixture()))


class InferenceTests(unittest.TestCase):
    def test_feature_parity_and_symmetry(self):
        features,_=synthetic_tables()
        actual=list(review_rows(review(example(),"p1")))
        expected=[r for r in features if r["battle_id"]=="a"]
        self.assertEqual([vector({**r,**python_derived(r)}) for r in actual],
                         [vector(r) for r in expected])
        a=annotate(review(example(),"p1"),model_fixture())
        b=annotate(review(example(),"p2"),model_fixture())
        for p,q in zip(a["turns"],b["turns"],strict=True):
            self.assertAlmostEqual(p["estimated_win_probability_at_start"]+q["estimated_win_probability_at_start"],1)
        self.assertNotIn("change_to_next_turn",a["turns"][-1])
        for pre,post in zip(a["turns"],a["turns"][1:]):
            self.assertAlmostEqual(pre["change_to_next_turn"],post["estimated_win_probability_at_start"]-pre["estimated_win_probability_at_start"])

    def test_exact_explanations_for_all_turns_and_perspectives(self):
        a,b = [annotate(review(example(),side),model_fixture()) for side in ("p1","p2")]
        for i,(p,q) in enumerate(zip(a["turns"],b["turns"],strict=True)):
            for key, expected in (("before",p["estimated_win_probability_at_start"]-.5),
                                  ("change",p.get("change_to_next_turn"))):
                attr=p["probability_explanation"]
                if expected is None:
                    self.assertNotIn(key,attr)
                    continue
                factors=attr[key]
                self.assertAlmostEqual(math.fsum(f["contribution"] for f in factors),expected,places=12)
                opposite={f["group"]:f["contribution"] for f in q["probability_explanation"][key]}
                for f in factors:
                    self.assertAlmostEqual(f["contribution"],-opposite[f["group"]],places=12)
        self.assertNotIn("change", a["turns"][-1]["probability_explanation"])

    def test_neutral_and_mixed_group_explanation(self):
        model=model_fixture()
        self.assertEqual(set(map(group,FEATURE_NAMES)),set(GROUP_LABELS))
        zero=(0.,)*len(FEATURE_NAMES)
        self.assertEqual(explain(model,(zero,zero)),[])
        x=tuple(.3*(i%5-2) for i in range(len(FEATURE_NAMES)))
        y=tuple(v if n.startswith(("weather:","field:")) else -v for n,v in zip(FEATURE_NAMES,x))
        # Deliberately use nonzero means and nonunit scales to exercise the
        # paired nonlinear probability, not an unsymmetrized logit shortcut.
        model={**model,"mean":[.2]*len(x),"scale":[2.]*len(x)}
        base=(x,y)
        target=(tuple(v*2 for v in x),tuple(v*2 for v in y))
        for ref in (None,base):
            f=explain(model,target,ref)
            expected=probability(model,*target)-(probability(model,*base) if ref else .5)
            self.assertAlmostEqual(sum(v["contribution"] for v in f),expected,places=12)
        self.assertEqual(explain(model,base,base),[])

    def test_opening_attack_and_information_evidence(self):
        model=model_fixture()
        x=tuple(-2. if n=="atk_stage_advantage" else -1. if n=="revealed_ability_count_difference" else 0. for n in FEATURE_NAMES)
        f=explain(model,(x,tuple(-v for v in x)))
        self.assertEqual({r["group"] for r in f},{"stages","information"})
        stages=next(r for r in f if r["group"]=="stages")
        self.assertEqual(stages["inputs"][0]["to"],-2.)
        self.assertLess(stages["contribution"],0.)

    def test_future_independence_and_scope(self):
        original=review(example(),"p1")
        changed=copy.deepcopy(original)
        changed["result"]="loss"
        changed["turns"][-1]["events"].append({"kind":"faint","side":"p1"})
        a,b=[annotate(r,model_fixture()) for r in (original,changed)]
        self.assertEqual([t["estimated_win_probability_at_start"] for t in a["turns"]],
                         [t["estimated_win_probability_at_start"] for t in b["turns"]])
        self.assertEqual([t["probability_explanation"] for t in a["turns"]],
                         [t["probability_explanation"] for t in b["turns"]])
        for modified,m in [(example().replace("M-D (Bo3)","M-B (Bo3)"),model_fixture()),
                          (example().replace("M-D (Bo3)","M-D"),model_fixture()),(example(),None)]:
            r=annotate(review(modified,"p1"),m)
            self.assertFalse(r["probability_model"]["available"])
            self.assertTrue(all("estimated_win_probability_at_start" not in t and "probability_explanation" not in t for t in r["turns"]))

    def test_invalid_model(self):
        for key,value in [("scale",[0]*45),("mean",[float("nan")]*45),("coefficients",[]),("feature_names",[])]:
            with self.assertRaises(ValueError):
                validate_model({**model_fixture(),key:value})

    @unittest.skipUnless(os.getenv("VGC_TEST_MODELS")=="1","requires optional local ML dependencies")
    def test_portable_prediction_matches_trained_estimator(self):
        f,l=synthetic_tables()
        data=samples(f,l)
        scaler,estimator=train_candidates(data["train"])["extended_logistic"]
        model={**model_fixture(),"mean":scaler.mean_.tolist(),"scale":scaler.scale_.tolist(),"coefficients":estimator.coef_[0].tolist()}
        expected=predict("extended_logistic",(scaler,estimator),data["holdout"])
        for sample,p in zip(data["holdout"],expected,strict=True):
            self.assertAlmostEqual(probability(model,sample.own,sample.other),p,places=12)


class HTTPTests(unittest.TestCase):
    def setUp(self):
        self.server=ThreadingHTTPServer(("127.0.0.1",0),handler(model_fixture()))
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.port=self.server.server_port

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self,path="/api/review",body=None,headers=None,method="POST"):
        c=HTTPConnection("127.0.0.1",self.port,timeout=5)
        try:
            c.request(method,path,body,headers or {})
            r=c.getresponse()
            return r.status,r.read(),dict(r.getheaders())
        finally:
            c.close()

    def test_upload_and_privacy(self):
        for kind,content in [("log",example()),("json",json.dumps({"log":example()})),("html",html_replay(example()))]:
            status,body,headers=self.request(body=json.dumps({"format":kind,"content":content,"side":"p1"}),headers={"Content-Type":"application/json"})
            self.assertEqual(status,200)
            self.assertEqual(headers["Cache-Control"],"no-store")
            self.assertTrue(json.loads(body)["probability_model"]["available"])
            for s in (b"Player One",b"Private name",b"Nick"):
                self.assertNotIn(s,body)
        status,body,_=self.request(body=json.dumps({"format":"log","content":example().replace("|win|Player One",""),"side":"p1"}),headers={"Content-Type":"application/json"})
        self.assertEqual(status,400)
        self.assertNotIn(b"Player One",body)

    def test_long_html_replay_keeps_all_turns_and_portable_estimates(self):
        status, body, _ = self.request(
            body=json.dumps({"format": "html", "content": html_replay(long_example()), "side": "p1"}),
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(status, 200)
        result = json.loads(body)
        self.assertTrue(result["probability_model"]["available"])
        self.assertEqual(result["turn_count"], 15)
        turns = result["turns"]
        self.assertEqual([t["turn"] for t in turns], list(range(1, 16)))
        self.assertTrue(all(0 <= t["estimated_win_probability_at_start"] <= 1 for t in turns))
        self.assertTrue(all("change_to_next_turn" in t for t in turns[:-1]))
        self.assertNotIn("change_to_next_turn", turns[-1])
        self.assertIn("before", turns[-1]["probability_explanation"])
        self.assertAlmostEqual(turns[-1]["end"]["p2a"]["hp_fraction"], .84)

    def test_local_sprite_csp_only_relaxes_images(self):
        status,_,headers=self.request("/",method="GET")
        self.assertEqual(status,200)
        directives={part.strip().split()[0]:part.strip().split()[1:]
                    for part in headers["Content-Security-Policy"].split(";") if part.strip()}
        self.assertEqual(directives["img-src"],["'self'","blob:"])
        self.assertEqual(directives["script-src"],["'self'"])
        self.assertEqual(directives["connect-src"],["'self'"])
        self.assertEqual(directives["default-src"],["'none'"])
        self.assertEqual(self.request("/sprites/pikachu.png",method="GET")[0],404)

    def test_original_forest_asset_local_only(self):
        status, body, headers = self.request("/forest-arena.webp", method="GET")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "image/webp")
        self.assertEqual(body[:4], b"RIFF")
        self.assertEqual(body[8:12], b"WEBP")
        self.assertEqual(self.request("/forest-arena.webp", method="GET", headers={"Host": "malicious.invalid"})[0], 403)

    def test_health_rejects_hostile_host_and_hides_model_metadata(self):
        status, body, _ = self.request("/api/health", method="GET", headers={"Host": "malicious.invalid"})
        self.assertEqual(status, 403)
        status, body, _ = self.request("/api/health", method="GET")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"status": "ok"})

    def test_local_origin_and_static_allowlist(self):
        self.assertEqual(self.request("/",method="GET")[0],200)
        self.assertEqual(self.request("/demo.log",method="GET")[0],200)
        self.assertEqual(self.request("/../data/raw/reg_md.json",method="GET")[0],404)
        self.assertEqual(self.request("/",headers={"Host":"malicious.invalid"},method="GET")[0],403)
        self.assertEqual(self.request(body="{}",headers={"Content-Type":"application/json","Origin":"https://malicious.invalid"})[0],403)
        self.assertEqual(self.request(body="{}",headers={"Content-Type":"text/plain"})[0],415)
        self.assertEqual(self.request(body="",headers={"Content-Type":"application/json","Content-Length":str(9*1024*1024)})[0],413)
        self.assertEqual(self.request(body="{",headers={"Content-Type":"application/json"})[0],400)

    def test_idle_browser_connection_does_not_block_other_requests(self):
        # A speculative connection with incomplete headers must not delay
        # the page, its assets or the replay API on another connection.
        with create_connection(("127.0.0.1", self.port), timeout=2) as idle:
            idle.sendall(b"GET / HTTP/1.1\r\n")
            for path in ("/", "/style.css", "/app.js", "/demo.log"):
                self.assertEqual(self.request(path, method="GET")[0], 200)
            status, _, _ = self.request(body=json.dumps({"format":"log","content":example(),"side":"p1"}),
                                        headers={"Content-Type":"application/json"})
            self.assertEqual(status, 200)
            idle.sendall(f"Host: 127.0.0.1:{self.port}\r\n\r\n".encode())
            self.assertIn(b"200 OK", idle.recv(4096))
            while idle.recv(4096):
                pass

    def test_demo(self):
        demo=Path(__file__).resolve().parents[1]/"web/demo.log"
        r=analyze({"format":"log","content":demo.read_text(),"side":"p1"},model_fixture())
        self.assertEqual(r["turn_count"],6)
        self.assertEqual(r["result"],"loss")


if __name__=="__main__":
    unittest.main()

"""Bounded prospective M-D collection; never parses or scores battle outcomes."""
import argparse
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta, timezone
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from src.collect_replays import BASE, FORMATS, TITLES, PAGE_SIZE, CollectionError, ReplayClient, is_public
from src.fresh_holdout import (
    START, END, PROTOCOL, ROOT, SEAL_PATH, canonical, hash_bytes, read_json,
    validate_checkpoint, validate_seal,
)

COLLECTION_PROTOCOL = "prospective-daily-v1"
LIMIT = 20  # fixed selected search candidates/day/domain (not successful details)
MAX_PAGES = 2
DELAY_SECONDS = 1.0
DIRECTORY = ROOT / "data/processed/prospective-md-v1"
FIRST_DAY = START-timedelta(days=1)  # adjacent BO3 sibling context
LAST_DAY = END  # adjacent context (the end is exclusive for scoring)


def midnight(day):
    return int(datetime.combine(day,time.min,tzinfo=timezone.utc).timestamp())


def days():
    for i in range((LAST_DAY-FIRST_DAY).days+1):
        yield FIRST_DAY+timedelta(days=i)


def due(day, now):
    return now.tzinfo is not None and now.astimezone(timezone.utc).date()>=max(START,day+timedelta(days=1))


def verify_seal():
    """Read-only validation, return the hash, never use or print model parameters."""
    return validate_seal_digest(SEAL_PATH.read_bytes())


def validate_seal_digest(data):
    document=read_json(data)
    validate_seal(document)
    return hash_bytes(data)


def manifest_entry(domain,timestamp,log,now):
    return {"source":BASE,"format_id":FORMATS[domain],"format":TITLES[domain],
            "uploadtime":timestamp,"collected_at":now.astimezone(timezone.utc).isoformat(),
            "sha256":hash_bytes(log.encode())}


def atomic_json(path,value):
    with tempfile.NamedTemporaryFile(mode="wb",dir=path.parent,prefix=".pending-",delete=False) as f:
        temp=Path(f.name)
        try:
            f.write(canonical(value)+b"\n")
            f.flush()
            import os
            os.fsync(f.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def envelope(state):
    return {"payload":state,"sha256":hash_bytes(canonical(state))}


def new_state(day,domain,seal_digest):
    return {"protocol":COLLECTION_PROTOCOL,"holdout_protocol":PROTOCOL,"seal_sha256":seal_digest,
            "day":day.isoformat(),"domain":domain,"limit":LIMIT,"max_pages":MAX_PAGES,
            "cursor":midnight(day+timedelta(days=1)),"pages":0,"plan_closed":False,
            "candidates":[],"done":{},"raw":{},"manifest":{}}


def validate_state(state,day,domain,seal_digest):
    expected=new_state(day,domain,seal_digest)
    fixed=("protocol","holdout_protocol","seal_sha256","day","domain","limit","max_pages")
    if any(state.get(k)!=expected[k] for k in fixed) or set(state)!=set(expected):
        raise ValueError("checkpoint collection protocol mismatch")
    if (type(state["pages"]) is not int or not 0<=state["pages"]<=MAX_PAGES
            or type(state["cursor"]) is not int or not midnight(day)<=state["cursor"]<=expected["cursor"]
            or type(state["plan_closed"]) is not bool):
        raise ValueError("invalid checkpoint cursor")
    if not isinstance(state["candidates"],list) or len(state["candidates"])>LIMIT:
        raise ValueError("invalid candidate list")
    selected={}
    for item in state["candidates"]:
        if (not isinstance(item,dict) or set(item)!={"id","uploadtime"}
                or not valid_id(item["id"],domain) or type(item["uploadtime"]) is not int
                or not midnight(day)<=item["uploadtime"]<expected["cursor"] or item["id"] in selected):
            raise ValueError("invalid checkpoint candidate")
        selected[item["id"]]=item["uploadtime"]
    if not isinstance(state["done"],dict) or not set(state["done"])<=set(selected):
        raise ValueError("invalid completed candidate index")
    if any(v not in ("saved","unavailable") for v in state["done"].values()):
        raise ValueError("invalid candidate status")
    if state["done"] and not state["plan_closed"]:
        raise ValueError("details retrieved before search plan closed")
    validate_checkpoint(state["raw"],state["manifest"])
    if set(state["raw"])!={k for k,v in state["done"].items() if v=="saved"}:
        raise ValueError("saved candidate manifest mismatch")
    if any(r[0]!=selected[k] or state["manifest"][k].get("format_id")!=FORMATS[domain]
           or state["manifest"][k].get("format")!=TITLES[domain] for k,r in state["raw"].items()):
        raise ValueError("saved candidate domain/timestamp mismatch")
    if not state["plan_closed"] and (len(selected)==LIMIT or state["pages"]==MAX_PAGES):
        raise ValueError("bounded search plan must be closed")


def save_state(path,state,day,domain,seal_digest):
    validate_state(state,day,domain,seal_digest)
    atomic_json(path,envelope(state))


def load_state(path,day,domain,seal_digest):
    if not path.exists():
        return new_state(day,domain,seal_digest)
    data=read_json(path.read_bytes())
    if data["sha256"]!=hash_bytes(canonical(data["payload"])):
        raise ValueError("checkpoint checksum mismatch")
    state=data["payload"]
    validate_state(state,day,domain,seal_digest)
    return state


def valid_id(battle,domain):
    return isinstance(battle,str) and bool(re.fullmatch(re.escape(FORMATS[domain])+r"-\d+",battle))


def search_page(client,state,day,domain):
    """Commit bounded search metadata only; no replay logs/outcomes are inspected."""
    rows=client.search(FORMATS[domain],state["cursor"])
    if not isinstance(rows,list) or len(rows)>PAGE_SIZE+1:
        raise CollectionError("unexpected prospective search response")
    page=rows[:PAGE_SIZE]
    old_cursor=state["cursor"]
    times=[r.get("uploadtime") for r in page if isinstance(r,dict)]
    if (len(times)!=len(page) or any(type(t) is not int or t>=old_cursor for t in times)
            or times!=sorted(times,reverse=True)):
        raise CollectionError("unexpected prospective search cursor order")
    existing={r["id"]:r["uploadtime"] for r in state["candidates"]}
    lower=midnight(day)
    for row in sorted(page,key=lambda r:(-r["uploadtime"],str(r.get("id","")))):
        t=row["uploadtime"]
        if t<lower:
            continue
        battle=row.get("id")
        if not valid_id(battle,domain) or not is_public(row) or row.get("format")!=TITLES[domain]:
            continue
        if battle in existing:
            if existing[battle]!=t:
                raise CollectionError("conflicting prospective search ID")
            continue
        if len(state["candidates"])>=LIMIT:
            break
        state["candidates"].append({"id":battle,"uploadtime":t})
        existing[battle]=t
    state["pages"]+=1
    if (len(state["candidates"])>=LIMIT or state["pages"]>=MAX_PAGES or len(rows)<=PAGE_SIZE
            or any(t<=lower for t in times)):
        state["plan_closed"]=True
        return
    # Showdown's cursor is timestamp-based; equal-second records at page
    # boundaries may be omitted. Never switch to an unbounded search.
    boundary=times[-1]
    if not lower<=boundary<old_cursor:
        raise CollectionError("nonprogressing prospective search cursor")
    state["cursor"]=boundary


def fetch_candidate(client,state,candidate,domain,now):
    battle,timestamp=candidate["id"],candidate["uploadtime"]
    detail=client.replay(battle)
    if (not isinstance(detail,dict) or detail.get("id")!=battle or detail.get("formatid")!=FORMATS[domain]
            or detail.get("format")!=TITLES[domain] or not is_public(detail)
            or type(detail.get("uploadtime")) is not int or detail["uploadtime"]!=timestamp
            or not isinstance(detail.get("log"),str) or not detail["log"]):
        state["done"][battle]="unavailable"
        return
    log=detail["log"]
    state["raw"][battle]=[timestamp,log]
    state["manifest"][battle]=manifest_entry(domain,timestamp,log,now)
    state["done"][battle]="saved"


def completed_path(root,day,domain):
    return root/day.isoformat()/domain


def check_completed(path,day,domain,seal_digest):
    raw=read_json((path/"records.json").read_bytes())
    manifest=read_json((path/"records_manifest.json").read_bytes())
    receipt=read_json((path/"receipt.json").read_bytes())
    expected={"protocol":COLLECTION_PROTOCOL,"seal_sha256":seal_digest,"day":day.isoformat(),"domain":domain,
              "raw_sha256":hash_bytes(canonical(raw)),"manifest_sha256":hash_bytes(canonical(manifest))}
    if any(receipt.get(k)!=v for k,v in expected.items()):
        raise ValueError("completed prospective checkpoint mismatch")
    checkpoint={**receipt["collection_state"],"raw":raw,"manifest":manifest}
    validate_state(checkpoint,day,domain,seal_digest)
    if (receipt.get("state_sha256")!=hash_bytes(canonical(checkpoint))
            or not checkpoint["plan_closed"] or len(checkpoint["done"])!=len(checkpoint["candidates"])
            or receipt["selected"]!=len(checkpoint["candidates"]) or receipt["pages"]!=checkpoint["pages"]):
        raise ValueError("completed search plan receipt mismatch")
    if (receipt.get("saved")!=len(raw) or not isinstance(receipt.get("selected"),int)
            or not 0<=len(raw)<=receipt["selected"]<=LIMIT
            or any(not midnight(day)<=r[0]<midnight(day+timedelta(days=1))
                   or manifest[k].get("format_id")!=FORMATS[domain] or manifest[k].get("format")!=TITLES[domain]
                   for k,r in raw.items())):
        raise ValueError("completed checkpoint bounds mismatch")
    return receipt


def finish(path,state,day,domain,seal_digest):
    if len(state["done"])!=len(state["candidates"]) or not state["plan_closed"]:
        raise ValueError("incomplete collection plan")
    raw,manifest=state["raw"],state["manifest"]
    receipt={"protocol":COLLECTION_PROTOCOL,"seal_sha256":seal_digest,"day":day.isoformat(),"domain":domain,
             "raw_sha256":hash_bytes(canonical(raw)),"manifest_sha256":hash_bytes(canonical(manifest)),
             "selected":len(state["candidates"]),"saved":len(raw),"pages":state["pages"],
             "collection_state":{k:v for k,v in state.items() if k not in ("raw","manifest")},
             "state_sha256":hash_bytes(canonical(state))}
    if path.exists():
        raise ValueError("completed prospective source already exists")
    with tempfile.TemporaryDirectory(dir=path.parent,prefix=".stage-") as tmp:
        stage=Path(tmp)/"completed"
        stage.mkdir()
        for name,value in (("records.json",raw),("records_manifest.json",manifest),("receipt.json",receipt)):
            atomic_json(stage/name,value)
        check_completed(stage,day,domain,seal_digest)
        stage.rename(path)  # pair published together
    return receipt


def collect_day_domain(client,root,day,domain,seal_digest,now):
    if day not in tuple(days()) or domain not in FORMATS or not due(day,now):
        raise ValueError("prospective day is outside fixed collection schedule or still open")
    path=completed_path(root,day,domain)
    if path.exists():
        return check_completed(path,day,domain,seal_digest)
    path.parent.mkdir(parents=True,exist_ok=True)
    pending=path.parent/("."+domain+"-pending.json")
    state=load_state(pending,day,domain,seal_digest)
    while not state["plan_closed"]:
        search_page(client,state,day,domain)
        save_state(pending,state,day,domain,seal_digest)
    for candidate in state["candidates"]:
        if candidate["id"] not in state["done"]:
            fetch_candidate(client,state,candidate,domain,now)
            save_state(pending,state,day,domain,seal_digest)
    receipt=finish(path,state,day,domain,seal_digest)
    pending.unlink(missing_ok=True)
    return receipt


@contextmanager
def exclusive(root):
    import fcntl
    root.mkdir(parents=True,exist_ok=True)
    with (root/".lock").open("a") as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("prospective collector already running") from None
        yield


def next_day(root,seal_digest,now):
    for day in days():
        for domain in FORMATS:
            path=completed_path(root,day,domain)
            if path.exists():
                check_completed(path,day,domain,seal_digest)
            else:
                return day if due(day,now) else None
    return None


def sources(root,seal_digest,now):
    if not due(LAST_DAY,now):
        raise ValueError("adjacent context day not closed; do not evaluate yet")
    paths=[]
    for day in days():
        for domain in FORMATS:
            path=completed_path(root,day,domain)
            if not path.exists():
                raise ValueError("prospective collection still incomplete")
            check_completed(path,day,domain,seal_digest)
            paths.append(path/"records.json")
    return paths


def evaluate_collected(root, seal_digest, now, *, run=subprocess.run):
    """Invoke the frozen evaluator only with all 34 verified collector sources.

    The caller supplies the current UTC time and a verified seal digest.
    This orchestration layer does not score, parse or select log outcomes.
    """
    sources(root, seal_digest, now)  # fail before creating a lock/directory
    with exclusive(root):
        paths = sources(root, seal_digest, now)
        command = [sys.executable, "-m", "src.fresh_holdout", "evaluate"]
        for path in paths:
            command.extend(("--source", str(path)))
        try:
            run(command, check=True, cwd=ROOT)
        except subprocess.CalledProcessError:
            raise ValueError("frozen evaluator refused or failed; follow its audit output") from None


def status(root, seal_digest, now):
    """Report schedule and verified completion only; no writes or outcome parsing."""
    if now.tzinfo is None:
        raise ValueError("status requires timezone-aware time")
    counts = {"complete": 0, "due": 0, "not_yet_due": 0}
    next_close = None
    for day in days():
        for domain in FORMATS:
            path = completed_path(root, day, domain)
            if path.exists():
                if not due(day, now):
                    raise ValueError("completed source predates its scheduled close")
                check_completed(path, day, domain, seal_digest)
                counts["complete"] += 1
            elif due(day, now):
                counts["due"] += 1
            else:
                counts["not_yet_due"] += 1
                if next_close is None:
                    next_close = max(START, day + timedelta(days=1)).isoformat()
    return {"utc_date": now.astimezone(timezone.utc).date().isoformat(),
            "seal_verified": True, "checkpoint_counts": counts,
            "total_checkpoints": len(tuple(days())) * len(FORMATS),
            "next_unclosed_day_eligible_utc": next_close,
            "all_sources_ready": counts["complete"] == len(tuple(days())) * len(FORMATS)
                                 and due(LAST_DAY, now),
            "final_context_closes_utc": (LAST_DAY + timedelta(days=1)).isoformat()}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command",choices=("collect","sources","status","evaluate"))
    args=parser.parse_args()
    now=datetime.now(timezone.utc)
    # Collection and source listing remain gated. Explicit status only verifies local integrity.
    if args.command!="status" and now.date()<START:
        parser.exit(2,"Prospective collection has not opened; no network requests made.\n")
    try:
        seal_digest=verify_seal()
        if args.command=="status":
            print(json.dumps(status(DIRECTORY,seal_digest,now),indent=2))
            return
        if args.command=="evaluate":
            evaluate_collected(DIRECTORY,seal_digest,now)
            return
        if args.command=="sources":
            for path in sources(DIRECTORY,seal_digest,now):
                print(path)
            return
        with exclusive(DIRECTORY):
            day=next_day(DIRECTORY,seal_digest,now)
            if day is None:
                print("No closed uncollected prospective day available.")
                return
            client=ReplayClient(DELAY_SECONDS)
            summary={}
            for domain in FORMATS:
                r=collect_day_domain(client,DIRECTORY,day,domain,seal_digest,now)
                summary[domain]={k:r[k] for k in ("pages","selected","saved")}
            print(json.dumps({"utc_day":day.isoformat(),"collection_counts_only":summary},indent=2))
    except (CollectionError,ValueError,OSError,KeyError) as exc:
        parser.exit(2,f"Prospective collection stopped: {exc}. Resume the same schedule later.\n")


if __name__=="__main__":
    main()

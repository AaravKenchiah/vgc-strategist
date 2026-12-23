"""Offline PostgreSQL validation when sockets are impossible.

Use a dedicated, initialized, stopped development cluster only. This checks
the normalized data using SQL bulk staging, not the normal Psycopg loader.
No server is started, and no network connection is made.
"""
import argparse
import csv
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from src.collect_replays import load_checkpoint
from src.replay_parser import parse_dataset
from src.verify_load import COLUMNS, expected_rows
from src.analytics import REPORTS, reference, assert_parity, write_reports

def backend(exe, data_dir, commands):
    # Single-user -j reads a statement batch terminated by an empty line.
    source='\n\n'.join('\n'.join(line for line in c.splitlines() if line.strip()) for c in commands)+'\n\n'
    result=subprocess.run([str(exe), '--single', '-j', '-D', str(data_dir), 'postgres'],
                          input=source,text=True,capture_output=True)
    combined=result.stdout+'\n'+result.stderr
    if result.returncode or re.search(r'\b(?:ERROR|FATAL|PANIC):',combined):
        # Don't print SQL data/parameters; retain private log for diagnosis.
        log = data_dir / 'offline-error.log'
        with os.fdopen(os.open(log, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
            f.write(combined)
        raise RuntimeError(f'PostgreSQL offline check failed; see private diagnostic log; exit={result.returncode}')
    return combined

def lit(path):
    return "'"+str(path).replace("'","''")+"'"

def run(exe, data_dir, checkpoint, destination, already=0):
    raw,_=load_checkpoint(checkpoint,checkpoint.with_name(checkpoint.stem+'_manifest.json'))
    games,quality=parse_dataset(raw,checkpoint.name,'Pokemon Showdown')
    expected=expected_rows(games)
    if not games or any(r.regulation != 'M-D' for r in games) or already > len(games):
        raise ValueError('expected nonempty M-D input and valid existing count')
    with TemporaryDirectory(prefix='vgc-check-',dir=data_dir) as tmp:
        tmp=Path(tmp)
        commands=[]
        sentinel='__vgc_unique_null_4683de34__'
        for name,cols in COLUMNS.items():
            p=tmp/(name+'.csv')
            with p.open('w',newline='',encoding='utf-8') as f:
                w=csv.writer(f)
                for row in expected[name]:
                    assert sentinel not in row
                    w.writerow([sentinel if v is None else v for v in row])
            commands.append(f'CREATE TEMP TABLE expected_{name} AS SELECT {cols} FROM vgc.{name} WITH NO DATA;')
            commands.append(f"COPY expected_{name} FROM {lit(p)} WITH (FORMAT csv, NULL '{sentinel}');")
        base_tables=list(COLUMNS)[:6]
        def load(expected_n):
            a=['BEGIN;', 'CREATE TEMP TABLE inserted_ids AS WITH ins AS (INSERT INTO vgc.battles SELECT * FROM expected_battles ON CONFLICT DO NOTHING RETURNING battle_id) SELECT battle_id FROM ins;']
            for name in base_tables[1:]:
                a.append(f'INSERT INTO vgc.{name} SELECT e.* FROM expected_{name} e JOIN inserted_ids i USING (battle_id);')
            a += [f"DO $$ BEGIN IF (SELECT count(*) FROM inserted_ids) <> {expected_n} THEN RAISE EXCEPTION 'insert count mismatch'; END IF; END $$;",'DROP TABLE inserted_ids;', 'COMMIT;']
            return a
        def reconcile():
            a=[]
            for name,cols in COLUMNS.items():
                a.append(f"""DO $$ BEGIN IF EXISTS (
                  (SELECT {cols} FROM vgc.{name} EXCEPT ALL SELECT * FROM expected_{name})
                  UNION ALL
                  (SELECT * FROM expected_{name} EXCEPT ALL SELECT {cols} FROM vgc.{name})
                  ) THEN RAISE EXCEPTION 'reconciliation mismatch: {name}'; END IF; END $$;""")
            return a
        commands += load(len(games)-already)+reconcile()+load(0)+reconcile()
        for report in REPORTS:
            commands.append(f"COPY (SELECT row_to_json(r) FROM vgc.{report} r WHERE regulation = 'M-D') TO {lit(tmp/(report+'.json.csv'))} WITH (FORMAT csv);")
        commands.append("SELECT 'VALIDATION_OK';")
        output=backend(exe, data_dir, commands)
        if 'VALIDATION_OK' not in output:
            raise RuntimeError('validation marker missing')
        reports={}
        for report in REPORTS:
            with (tmp/(report+'.json.csv')).open() as f:
                reports[report]=[json.loads(row[0]) for row in csv.reader(f)]
        assert_parity(reference(games), reports)
        write_reports(reports, destination)
        print(json.dumps({'input_games':len(raw),'quality':dict(quality),
                          'inserted':len(games)-already,'existing':already,'repeat_inserted':0,
                          'exact_rows':{k:len(v) for k,v in expected.items()},
                          'analytics_rows':{k:len(v) for k,v in reports.items()}},indent=2))

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--postgres", type=Path, required=True, help="path to PostgreSQL server executable")
    cli.add_argument("--data-dir", type=Path, required=True, help="dedicated initialized, stopped test cluster")
    cli.add_argument("--input", type=Path, default=Path("data/raw/reg_md.json"))
    cli.add_argument("--output", type=Path, default=Path("data/processed/analytics"))
    cli.add_argument("--expected-existing", type=int, default=0)
    cli.add_argument("--initialize-schema", action="store_true", help="apply migrations and schema test first")
    args = cli.parse_args()
    exe, data_dir = args.postgres.resolve(), args.data_dir.resolve()
    if not exe.is_file() or not os.access(exe, os.X_OK):
        cli.error("PostgreSQL executable is required")
    if not (data_dir / "PG_VERSION").is_file() or (data_dir / "postmaster.pid").exists():
        cli.error("requires a dedicated initialized cluster with no active postmaster")
    if args.expected_existing < 0 or (args.initialize_schema and args.expected_existing):
        cli.error("invalid expected existing count")
    if args.initialize_schema:
        root = Path(__file__).resolve().parents[1]
        scripts = [(root / path).read_text() for path in
                   ("sql/001_replay_schema.sql", "sql/002_analytics_views.sql", "tests/test_replay_schema.sql")]
        result = backend(exe, data_dir, scripts + ["SELECT 'SCHEMA_OK';"])
        if "SCHEMA_OK" not in result:
            raise RuntimeError("schema validation marker missing")
    run(exe, data_dir, args.input.resolve(), args.output.resolve(), args.expected_existing)


if __name__ == "__main__":
    main()

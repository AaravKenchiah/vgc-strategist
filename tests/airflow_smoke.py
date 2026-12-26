"""CI smoke: actual Airflow dag.test, actual Spark, synthetic replay data only."""
from uuid import uuid4

from airflow.utils.state import DagRunState, TaskInstanceState
from dags.vgc_replay_pipeline import vgc_dag
from src.pipeline import ROOT, run_path
from test_pipeline import write_fixture


if __name__ == "__main__":
    # The runner is disposable; never overwrite the developer's real raw data.
    source = ROOT / "data/raw" / f"airflow-ci-synthetic-{uuid4().hex}.json"
    if source.exists():
        raise FileExistsError(source)
    write_fixture(ROOT, source.name)
    result = vgc_dag.test(run_conf={"source": str(source.relative_to(ROOT)), "collect_limit": 0,
                                   "cloud_publish": False, "turn_lake": True})
    assert result.state == DagRunState.SUCCESS, result.state
    for name in ("freeze_checkpoint", "audit_replays", "transform_spark", "validate_snapshot", "build_turn_lake"):
        assert result.get_task_instance(name).state == TaskInstanceState.SUCCESS, name
    for name in ("publish_snapshot", "verify_athena"):
        assert result.get_task_instance(name).state == TaskInstanceState.SKIPPED, name
    run = run_path(result.run_id)
    assert (run / "validated.json").is_file()
    assert (run / "validated-turn-lake.json").is_file()
    assert not (run / "published.json").exists()
    assert not (run / "cloud-verified.json").exists()
    print("Airflow smoke passed: five local tasks succeeded, two AWS tasks skipped.")

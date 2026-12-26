"""Manual, local VGC replay pipeline. Never schedules source or AWS calls."""
from datetime import datetime, timedelta, timezone

from airflow.sdk.exceptions import AirflowSkipException
from airflow.sdk import Param, dag, get_current_context, task

from src.pipeline import DEFAULT_CUTOFF, DEFAULT_SOURCE, RunConfig, audit, cloud_stage, freeze, run_path, transform, validate
from src.pipeline_turn_lake import transform_turn_lake


def context():
    ctx = get_current_context()
    return run_path(ctx["run_id"]), RunConfig(**{k: ctx["params"][k] for k in
                                                ("source", "cutoff", "collect_limit", "before", "cloud_publish", "turn_lake")})


@dag(dag_id="vgc_replay_pipeline", schedule=None, catchup=False, max_active_runs=1,
     start_date=datetime(2026, 12, 1, tzinfo=timezone.utc),
     default_args={"retries": 0}, tags=["vgc", "local"],
     params={
         "source": Param(DEFAULT_SOURCE, type="string", description="Private checkpoint relative to repo"),
         "cutoff": Param(DEFAULT_CUTOFF, type="string", format="date"),
         "collect_limit": Param(0, type="integer", minimum=0, maximum=25,
                                description="Optional new BO3 games; 0 uses frozen source only"),
         "before": Param(None, type=["null", "integer"], minimum=1),
         "turn_lake": Param(False, type="boolean", description="Build and independently verify a private local turn lake"),
         "cloud_publish": Param(False, type="boolean",
                                description="Enable only after per-run cost approval and local AWS login"),
     })
def replay_pipeline():
    @task(execution_timeout=timedelta(minutes=12))
    def freeze_checkpoint():
        freeze(*context())

    @task(execution_timeout=timedelta(minutes=2))
    def audit_replays():
        audit(*context())

    @task(execution_timeout=timedelta(minutes=15), retries=1, retry_delay=timedelta(seconds=30))
    def transform_spark():
        transform(*context())

    @task(execution_timeout=timedelta(minutes=3))
    def validate_snapshot():
        validate(*context())

    @task(execution_timeout=timedelta(minutes=15), retries=1, retry_delay=timedelta(seconds=30))
    def build_turn_lake():
        run, cfg = context()
        if not cfg.turn_lake:
            raise AirflowSkipException("Local turn lake not requested")
        transform_turn_lake(run, cfg)

    @task(execution_timeout=timedelta(minutes=10))
    def publish_snapshot():
        run, cfg = context()
        if not cfg.cloud_publish:
            raise AirflowSkipException("Cloud publication not approved")
        cloud_stage(run, cfg, "publish")

    @task(execution_timeout=timedelta(minutes=40))
    def verify_athena():
        cloud_stage(*context(), "verify")

    verified = validate_snapshot()
    freeze_checkpoint() >> audit_replays() >> transform_spark() >> verified
    verified >> build_turn_lake()
    verified >> publish_snapshot() >> verify_athena()


vgc_dag = replay_pipeline()

if __name__ == "__main__":
    vgc_dag.test()

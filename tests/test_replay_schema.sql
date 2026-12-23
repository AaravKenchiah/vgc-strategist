-- Run against the initialized PostgreSQL database with ON_ERROR_STOP=1.
-- Synthetic rows are rolled back; no downloaded data is required.
BEGIN;

INSERT INTO vgc.battles (
    battle_id, source_dataset, source_file, replay_sha256, uploaded_at,
    format, regulation, series_id, series_game_no, result, winner_side
) VALUES (
    '__schema_test__', 'synthetic', 'example.json', repeat('a', 64),
    '2026-01-01T00:00:00Z', 'Synthetic doubles', 'test',
    '__schema_series__', 1, 'win', 'p1'
);
INSERT INTO vgc.battle_sides VALUES ('__schema_test__', 'p1'), ('__schema_test__', 'p2');
SET CONSTRAINTS ALL IMMEDIATE;

INSERT INTO vgc.preview_members
SELECT '__schema_test__', s.side, n, 'Species ' || n
FROM (VALUES ('p1'), ('p2')) AS s(side)
CROSS JOIN generate_series(1, 6) AS slots(n);

INSERT INTO vgc.pokemon_sets (battle_id, side, preview_slot, ability)
VALUES ('__schema_test__', 'p1', 1, 'ExampleAbility');
INSERT INTO vgc.set_moves VALUES ('__schema_test__', 'p1', 1, 1, 'ExampleMove');

INSERT INTO vgc.observed_selections VALUES
    ('__schema_test__', 'p1', 1, 'lead', 1, 0),
    ('__schema_test__', 'p1', 2, 'lead', 2, 0),
    ('__schema_test__', 'p1', 3, 'reserve', NULL, 2);

DO $$
BEGIN
    IF (SELECT outcome FROM vgc.side_outcomes
        WHERE battle_id = '__schema_test__' AND side = 'p1') IS DISTINCT FROM 'win'
        OR (SELECT outcome FROM vgc.side_outcomes
            WHERE battle_id = '__schema_test__' AND side = 'p2') IS DISTINCT FROM 'loss' THEN
        RAISE EXCEPTION 'side outcomes incorrect';
    END IF;

    IF (SELECT selection_complete FROM vgc.side_selection_coverage
        WHERE battle_id = '__schema_test__' AND side = 'p1') IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'partial selection must be incomplete';
    END IF;

    IF (SELECT count(*) FROM vgc.member_selection_status
        WHERE battle_id = '__schema_test__' AND side = 'p1' AND selection_status = 'unknown') <> 3 THEN
        RAISE EXCEPTION 'unrevealed preview members must remain unknown';
    END IF;

    IF (SELECT count(*) FROM vgc.member_selection_status
        WHERE battle_id = '__schema_test__' AND side = 'p2' AND selection_status = 'unknown') <> 6 THEN
        RAISE EXCEPTION 'side without observations must remain unknown';
    END IF;

    BEGIN
        INSERT INTO vgc.observed_selections VALUES ('__schema_test__', 'p1', 4, 'lead', 1, 0);
        RAISE EXCEPTION 'duplicate lead position accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO vgc.observed_selections VALUES ('__schema_test__', 'p1', 4, 'reserve', 2, 3);
        RAISE EXCEPTION 'reserve with a lead position accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO vgc.set_moves VALUES ('__schema_test__', 'p1', 6, 1, 'ExampleMove');
        RAISE EXCEPTION 'move without a parent set accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO vgc.set_moves VALUES ('__schema_test__', 'p1', 1, 5, 'ExampleMove');
        RAISE EXCEPTION 'invalid move position accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        UPDATE vgc.battles SET result = 'tie' WHERE battle_id = '__schema_test__';
        RAISE EXCEPTION 'tie with winner accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO vgc.battles (
            battle_id, source_dataset, source_file, replay_sha256, uploaded_at, format, result
        ) VALUES ('__duplicate__', 'synthetic', 'example.json', repeat('a', 64), now(), 'Example', 'unknown');
        RAISE EXCEPTION 'duplicate replay digest accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO vgc.battles (
            battle_id, source_dataset, source_file, replay_sha256, uploaded_at, format,
            series_id, series_game_no, result
        ) VALUES ('__duplicate_series_game__', 'synthetic', 'example.json',
                  repeat('b', 64), now(), 'Example', '__schema_series__', 1, 'unknown');
        RAISE EXCEPTION 'duplicate known series game accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
END $$;

INSERT INTO vgc.observed_selections VALUES ('__schema_test__', 'p1', 4, 'reserve', NULL, 4);

DO $$
BEGIN
    IF (SELECT selection_complete FROM vgc.side_selection_coverage
        WHERE battle_id = '__schema_test__' AND side = 'p1') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'complete selection not recognized';
    END IF;

    IF (SELECT count(*) FROM vgc.member_selection_status
        WHERE battle_id = '__schema_test__' AND side = 'p1' AND selection_status = 'not_selected') <> 2 THEN
        RAISE EXCEPTION 'completed side should have exactly two unselected preview members';
    END IF;

    IF (SELECT count(*) FROM vgc.member_selection_status
        WHERE battle_id = '__schema_test__' AND side = 'p1' AND selection_status = 'unknown') <> 0 THEN
        RAISE EXCEPTION 'complete side should have no unknown members';
    END IF;

    IF (SELECT count(*) FROM vgc.member_selection_status
        WHERE battle_id = '__schema_test__' AND side = 'p1') <> 6 THEN
        RAISE EXCEPTION 'view did not preserve preview grain';
    END IF;
END $$;

ROLLBACK;
SELECT 'Replay schema checks passed' AS result;

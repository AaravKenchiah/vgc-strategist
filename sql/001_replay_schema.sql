-- PostgreSQL 16+: one game per battle, two sides, six preview members per
-- side when complete. Future parsers must load each game atomically.
BEGIN;

CREATE SCHEMA vgc;

CREATE TABLE vgc.battles (
    battle_id text PRIMARY KEY,
    source_dataset text NOT NULL,
    source_file text NOT NULL,
    replay_sha256 text NOT NULL UNIQUE CHECK (replay_sha256 ~ '^[0-9a-f]{64}$'),
    uploaded_at timestamptz NOT NULL,
    format text NOT NULL CHECK (length(trim(format)) > 0),
    regulation text,
    series_id text,
    series_game_no smallint CHECK (series_game_no > 0),
    result text NOT NULL CHECK (result IN ('win', 'tie', 'unknown')),
    winner_side text CHECK (winner_side IN ('p1', 'p2')),
    CHECK ((result = 'win') = (winner_side IS NOT NULL)),
    CHECK ((series_id IS NULL) = (series_game_no IS NULL))
);

CREATE INDEX battles_format_uploaded_idx ON vgc.battles (format, uploaded_at);
CREATE UNIQUE INDEX battles_series_game_idx ON vgc.battles (series_id, series_game_no)
    WHERE series_id IS NOT NULL;

CREATE TABLE vgc.battle_sides (
    battle_id text NOT NULL REFERENCES vgc.battles (battle_id) ON DELETE CASCADE,
    side text NOT NULL CHECK (side IN ('p1', 'p2')),
    PRIMARY KEY (battle_id, side)
);

-- Outcome is recorded once on the battle; the side view derives win/loss.
-- A deferred FK lets ingestion insert the battle before inserting its sides.
ALTER TABLE vgc.battles ADD CONSTRAINT battles_winner_fk
    FOREIGN KEY (battle_id, winner_side)
    REFERENCES vgc.battle_sides (battle_id, side)
    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE vgc.preview_members (
    battle_id text NOT NULL,
    side text NOT NULL,
    preview_slot smallint NOT NULL CHECK (preview_slot BETWEEN 1 AND 6),
    species text NOT NULL CHECK (length(trim(species)) > 0),
    PRIMARY KEY (battle_id, side, preview_slot),
    FOREIGN KEY (battle_id, side)
        REFERENCES vgc.battle_sides (battle_id, side) ON DELETE CASCADE
);

-- One observed pre-start open team sheet set per matched preview member.
-- NULL means unknown/unverified; absence of an entire row means no matched set.
-- Stats are intentionally deferred until Champions stat-point encoding is verified.
CREATE TABLE vgc.pokemon_sets (
    battle_id text NOT NULL,
    side text NOT NULL,
    preview_slot smallint NOT NULL,
    held_item text,
    ability text,
    nature text,
    level smallint CHECK (level BETWEEN 1 AND 100),
    gender text CHECK (gender IN ('M', 'F', 'N')),
    PRIMARY KEY (battle_id, side, preview_slot),
    FOREIGN KEY (battle_id, side, preview_slot)
        REFERENCES vgc.preview_members (battle_id, side, preview_slot) ON DELETE CASCADE
);

CREATE TABLE vgc.set_moves (
    battle_id text NOT NULL,
    side text NOT NULL,
    preview_slot smallint NOT NULL,
    move_slot smallint NOT NULL CHECK (move_slot BETWEEN 1 AND 4),
    move text NOT NULL CHECK (length(trim(move)) > 0),
    PRIMARY KEY (battle_id, side, preview_slot, move_slot),
    FOREIGN KEY (battle_id, side, preview_slot)
        REFERENCES vgc.pokemon_sets (battle_id, side, preview_slot) ON DELETE CASCADE
);

-- A row is positive evidence that the preview member entered the battle.
-- Reserve order is not assumed: record only its first observed turn.
CREATE TABLE vgc.observed_selections (
    battle_id text NOT NULL,
    side text NOT NULL,
    preview_slot smallint NOT NULL,
    selection_role text NOT NULL CHECK (selection_role IN ('lead', 'reserve')),
    lead_position smallint CHECK (lead_position IN (1, 2)),
    first_seen_turn integer NOT NULL CHECK (first_seen_turn >= 0),
    PRIMARY KEY (battle_id, side, preview_slot),
    FOREIGN KEY (battle_id, side, preview_slot)
        REFERENCES vgc.preview_members (battle_id, side, preview_slot) ON DELETE CASCADE,
    CHECK (
        (selection_role = 'lead' AND lead_position IS NOT NULL AND first_seen_turn = 0)
        OR
        (selection_role = 'reserve' AND lead_position IS NULL AND first_seen_turn > 0)
    )
);

CREATE UNIQUE INDEX observed_lead_position_idx
    ON vgc.observed_selections (battle_id, side, lead_position)
    WHERE selection_role = 'lead';

CREATE VIEW vgc.side_outcomes AS
SELECT s.battle_id, s.side,
    CASE
        WHEN b.result = 'win' AND b.winner_side = s.side THEN 'win'
        WHEN b.result = 'win' THEN 'loss'
        ELSE b.result
    END AS outcome
FROM vgc.battle_sides s JOIN vgc.battles b USING (battle_id);

-- VGC bring-six/select-four coverage. These totals are computed, not stored.
-- Cross-row cardinality and parser ambiguity must also be checked during ingestion.
CREATE VIEW vgc.side_selection_coverage AS
WITH counts AS (
    SELECT s.battle_id, s.side,
        count(p.preview_slot) AS preview_count,
        count(o.preview_slot) AS observed_count,
        count(*) FILTER (WHERE o.selection_role = 'lead') AS lead_count,
        count(*) FILTER (WHERE o.selection_role = 'reserve') AS reserve_count
    FROM vgc.battle_sides s
    LEFT JOIN vgc.preview_members p USING (battle_id, side)
    LEFT JOIN vgc.observed_selections o USING (battle_id, side, preview_slot)
    GROUP BY s.battle_id, s.side
)
SELECT *, (preview_count = 6 AND observed_count = 4
           AND lead_count = 2 AND reserve_count = 2) AS selection_complete
FROM counts;

CREATE VIEW vgc.member_selection_status AS
SELECT p.battle_id, p.side, p.preview_slot, p.species,
    CASE
        WHEN o.selection_role IS NOT NULL THEN o.selection_role
        WHEN c.selection_complete THEN 'not_selected'
        ELSE 'unknown'
    END AS selection_status,
    o.first_seen_turn
FROM vgc.preview_members p
JOIN vgc.side_selection_coverage c USING (battle_id, side)
LEFT JOIN vgc.observed_selections o USING (battle_id, side, preview_slot);

COMMIT;

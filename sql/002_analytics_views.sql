-- Read-only analytics at game-side grain. Apply after 001_replay_schema.sql.
-- Keep regulation/format separate; repeated BO3 games are not independent.
BEGIN;

CREATE OR REPLACE VIEW vgc.analytics_sides AS
SELECT b.battle_id, s.side, b.regulation, b.format, b.series_id, b.uploaded_at,
       o.outcome, c.selection_complete, c.lead_count,
       array_agg(p.species ORDER BY p.species COLLATE "C") AS team,
       array_agg(p.species ORDER BY p.species COLLATE "C")
           FILTER (WHERE m.selection_status = 'lead') AS lead_pair
FROM vgc.battle_sides s
JOIN vgc.battles b USING (battle_id)
JOIN vgc.side_outcomes o USING (battle_id, side)
JOIN vgc.side_selection_coverage c USING (battle_id, side)
JOIN vgc.preview_members p USING (battle_id, side)
JOIN vgc.member_selection_status m USING (battle_id, side, preview_slot)
GROUP BY b.battle_id, s.side, b.regulation, b.format, b.series_id, b.uploaded_at,
         o.outcome, c.selection_complete, c.lead_count
HAVING count(*) = 6 AND count(DISTINCT p.species) = 6;

-- Preview usage denominator: all eligible six-member sides in that format.
-- Bring rate denominator: species appearances with all four selections known.
-- Lead rate denominator: appearances with two verified leads.
CREATE OR REPLACE VIEW vgc.species_usage AS
WITH totals AS (
    SELECT regulation, format, count(*) AS total_sides
    FROM vgc.analytics_sides GROUP BY regulation, format
), appearances AS (
    SELECT a.regulation, a.format, p.species, t.total_sides,
           count(*) AS preview_appearances,
           count(*) FILTER (WHERE a.outcome IN ('win','loss')) AS resolved_appearances,
           count(*) FILTER (WHERE a.outcome = 'win') AS preview_wins,
           count(*) FILTER (WHERE a.lead_count = 2) AS lead_eligible_appearances,
           count(*) FILTER (WHERE a.lead_count = 2 AND p.selection_status = 'lead') AS lead_appearances,
           count(*) FILTER (WHERE a.selection_complete) AS bring_eligible_appearances,
           count(*) FILTER (WHERE a.selection_complete AND p.selection_status IN ('lead','reserve')) AS bring_appearances
    FROM vgc.analytics_sides a
    JOIN vgc.member_selection_status p USING (battle_id, side)
    JOIN totals t ON t.regulation IS NOT DISTINCT FROM a.regulation AND t.format = a.format
    GROUP BY a.regulation, a.format, p.species, t.total_sides
)
SELECT *, preview_appearances::numeric / NULLIF(total_sides, 0) AS preview_usage_rate,
       preview_wins::numeric / NULLIF(resolved_appearances, 0) AS preview_win_rate,
       lead_appearances::numeric / NULLIF(lead_eligible_appearances, 0) AS lead_rate,
       bring_appearances::numeric / NULLIF(bring_eligible_appearances, 0) AS bring_rate
FROM appearances;

-- Unordered two-species lead pair; only sides with both leads observed.
CREATE OR REPLACE VIEW vgc.lead_pair_performance AS
WITH totals AS (
    SELECT regulation, format, count(*) AS eligible_sides
    FROM vgc.analytics_sides WHERE lead_count = 2 GROUP BY regulation, format
), pairs AS (
    SELECT a.regulation, a.format, a.lead_pair, t.eligible_sides,
           count(*) AS appearances,
           count(*) FILTER (WHERE a.outcome IN ('win','loss')) AS resolved_appearances,
           count(*) FILTER (WHERE a.outcome = 'win') AS wins
    FROM vgc.analytics_sides a
    JOIN totals t ON t.regulation IS NOT DISTINCT FROM a.regulation AND t.format = a.format
    WHERE a.lead_count = 2
    GROUP BY a.regulation, a.format, a.lead_pair, t.eligible_sides
)
SELECT *, appearances::numeric / NULLIF(eligible_sides,0) AS usage_rate,
       wins::numeric / NULLIF(resolved_appearances,0) AS win_rate
FROM pairs;

-- Six-species composition, independent of preview slot order.
CREATE OR REPLACE VIEW vgc.team_compositions AS
WITH totals AS (
    SELECT regulation, format, count(*) AS eligible_sides
    FROM vgc.analytics_sides GROUP BY regulation, format
), teams AS (
    SELECT a.regulation, a.format, a.team, t.eligible_sides,
           count(*) AS appearances,
           count(*) FILTER (WHERE a.outcome IN ('win','loss')) AS resolved_appearances,
           count(*) FILTER (WHERE a.outcome = 'win') AS wins
    FROM vgc.analytics_sides a
    JOIN totals t ON t.regulation IS NOT DISTINCT FROM a.regulation AND t.format = a.format
    GROUP BY a.regulation, a.format, a.team, t.eligible_sides
)
SELECT *, appearances::numeric / NULLIF(eligible_sides,0) AS usage_rate,
       wins::numeric / NULLIF(resolved_appearances,0) AS win_rate
FROM teams;

-- Directed preview-vs-preview species matchup. A side contributes once to
-- each of its 36 ordered species pairs; both sides must have valid previews.
-- This describes team co-occurrence outcomes, NOT attacks or 1v1 advantages.
CREATE OR REPLACE VIEW vgc.species_matchups AS
WITH pairs AS (
    SELECT a.regulation, a.format, p.species AS own_species, q.species AS opponent_species,
           count(*) AS appearances,
           count(*) FILTER (WHERE a.outcome IN ('win','loss')) AS resolved_appearances,
           count(*) FILTER (WHERE a.outcome = 'win') AS wins
    FROM vgc.analytics_sides a
    JOIN vgc.analytics_sides b ON a.battle_id = b.battle_id AND a.side <> b.side
    CROSS JOIN LATERAL unnest(a.team) AS p(species)
    CROSS JOIN LATERAL unnest(b.team) AS q(species)
    GROUP BY a.regulation, a.format, p.species, q.species
)
SELECT *, wins::numeric / NULLIF(resolved_appearances,0) AS win_rate
FROM pairs;

COMMIT;

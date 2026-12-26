# Showdown team profiles

## User workflow

1. In Showdown Teambuilder, open the Regulation M-D team and copy the single team's Import/Export text. Paste the six sets in the review page's Your team editor or upload a plain text file.
2. Preview team to validate and see the six Pokémon, item, ability, moves and calculated stats when a nature and SP allocation are supplied.
3. Give it a name and Save / update profile if desired. Saved profiles can be loaded, edited, updated or deleted. Clear team clears the editor without deleting the saved profile.
4. Upload the completed Showdown JSON replay (existing HTML and plain logs still work), choose the matching player, and analyze. The example replay intentionally ignores the imported team.

Profiles are stored in localStorage, at most 20 named profiles in the current browser/origin. No account or server persistence is necessary. The team export is sent only to the local HTTP server for parsing and analysis. Profile names are not sent. No uploaded replay or team is saved to the repository, AWS or the model datasets. Clearing browser storage, changing browser or port, or private browsing can make saved profiles disappear; keep an original Showdown backup.

## Supported format

Single-team text export, six unique species separated by blank lines (extra intra-set blank lines before metadata are tolerated) with four moves and an Ability line each. Optional nickname, gender, held item, level 50, nature and allocation. Champions exports may label their allocation EVs or SPs; both are interpreted as Champions Stat Points (0–32 per stat, maximum 66 sum), not Scarlet/Violet EVs. Non-31 IVs are rejected. Omitted nature/allocation stays unknown rather than silently claiming an exact build. Cosmetic and unsupported format metadata are ignored; the pinned calculator validates recognized names, not complete learnset, item clause or tournament legality. A narrow verified M-D supplement covers the newly added held items and Heatran entries; see [[Mechanics Review]] for its limits. Packed team strings, a URL and a multi-team export are not supported.

## Integration

- Local POST /api/team validates a bounded text export and returns canonical team data without nicknames. POST /api/review optionally accepts the same raw team and internally validates it again. Input scripts are never executed.
- Match by normalized six-species preview against the selected player independent of order, plus recognized disclosed open-team-sheet move, item and ability consistency. The roster match cannot certify an exact closed-sheet set version; observed moves outside the imported team are flagged without assuming a contradiction (copied/called moves are possible).
- Imported move options are available from the opening. Known sets with nature and SP provide calculated stats, conditional speed and damage against the original neutral opponent. Incomplete allocations retain the supplied nature and use zero SP for missing allocations in explicitly labeled scenarios. A compatible Mega stone allows the same nature/SP to be projected to the Mega form, with the Mega base stats and ability, both for observed forms and conditional pre-turn previews. Other forms are not inferred.
- The initial exported held item/ability are scenario assumptions; explicit item loss, reveal, acquisition and ability events from the optional mechanics timeline override them. Item evidence persists through switching, but conditional Unburden resets on reentry. Other dynamic effects remain uncertain. Outgoing damage scenarios use full-HP calculator Pokémon and no critical hit. Incoming damage scenarios compare normal and critical damage using explicitly assumed offensive stat builds; observed opponent item and ability evidence can be used, but hidden sets remain unknown. No claim of exact observed damage, legal move selection or an optimal play. Existing probability models and their feature schema are unchanged.
- Missing calculator dependency or wrong replay roster fails explicitly instead of silently applying another team. Replay-only review continues to work without the optional team.

Setup and local run: [[Mechanics Review]]. Tests: calculator team import/roster validation, model parity, loopback JSON validation, browser storage lifecycle via frontend regression tests.

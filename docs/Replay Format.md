---
title: Replay Format
tags:
  - vgc
  - parsing
updated: 2026-12-22
---

# Replay Format

VGC-Bench JSON maps unique battle IDs to an array containing an epoch timestamp and a replay-log string.

```json
{
  "example-battle-id": [1781970919, "|start\n|turn|1"]
}
```

The example above is synthetic, showing the structure only.

## Observed events

| Event | Interpretation |
|---|---|
| `player` | Maps a player slot to a display name; may also occur at the end of a battle. |
| `poke` | Team preview entries for a side. |
| `showteam` | Open team sheet in packed format, containing set fields separated by pipe characters. |
| `start` | Beginning of play. |
| `switch` | Pokémon entering an active slot. |
| `turn` | Turn boundary; initial leads are switches after start and before turn 1 in the first inspected replay. |
| `detailschange` / `-mega` | In-battle form changes; preserve identity rather than treating the form as a new selected Pokémon. |
| `win` / `tie` | Outcome if present. |

Do not assume every event line has the same number of fields. Packed team sheets contain embedded delimiters. Parse by event type and test on real examples.

## Example observation from the first battle

Player 1 preview: Blaziken, Metagross, Garchomp, Sinistcha, Floette-Eternal, Gyarados.

Confirmed leads: Blaziken and Metagross.

Other revealed selections: Sinistcha and Garchomp.

Player 1 won. This is an observation, not evidence that these leads are universally optimal.

## Parser design and unresolved implementation checks

- Table grain and unique keys are specified in [[Replay Schema]].
- Separate original preview identity from battle-time forms and nicknames.
- Track observed selections separately from unknown reserves using the schema coverage and status views.
- Distinguish known information at preview from later reveals to prevent leakage.
- Avoid storing chat text or player display names unless necessary for the task.

Reference: [Showdown simulator protocol](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIM-PROTOCOL.md).

## Additional local observations

All 648 sides in the sample have six preview entries and one distinct OTS payload. There are 664 OTS events (16 identical repeated side payloads), all before battle start. The packed payloads contain six entries each, separated by `]`; entries have 12 pipe-delimited fields in this sample. The mapping and semantics of these fields still need parser tests, especially Champions stat allocations.

Known BO3 markers appear in 62 of 324 games, identifying 35 series. Do not treat absence of a marker as proof of a best-of-one.

Related: [[Data Sources]], [[engineering-decisions]], [[Replay Schema]].

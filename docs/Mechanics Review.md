# Local Champions mechanics review

The replay interface has a separate, optional mechanics panel. It does not alter trained win probabilities. It is an analytical bridge from public battle state to later decision review, not a full simulator.

## Setup

From the repository root, with Node.js/npm installed:

```sh
npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund
python3 -m src.review_web --model ~/Downloads/review-model-extended-v1.json --bo1-model ~/Downloads/review-model-bo1-v1.json --mechanics
```

Omit model flags for mechanics-only review, or omit `--mechanics` for the original interface. No AWS or network calls are made during replay analysis. Node runs once per replay with a 12-second timeout and a 100-turn limit. Only Regulation M-D is currently supported.

## Provenance and scope

- Pinned MIT-licensed [@smogon/calc](https://github.com/smogon/damage-calc) 0.12.0, Champions generation 0. The repository contains the adapter and lockfile, not copied game assets or the dependency itself.
- M-D supplement v1 adds the eight December held items, Heatran/Mega Heatran, Heatranite, Water Compaction and Magma Storm from the pinned reference catalog after verifying Champions data. It keeps generation 0; Mega Heatran's ability is corrected to Water Compaction. This is a targeted supplement, not a complete updated M-D dex. Sources: [Nintendo 1.3.0 update](https://www.nintendo.com/en-gb/Support/Purchases-Subscriptions/Games/How-to-Update-Pokemon-Champions-3079895.html), [December item list](https://champteams.gg/reg-m-d), [Smogon Magma Storm and Heatran data](https://www.smogon.com/dex/champions/moves/magma-storm/), [Mega Heatran data](https://www.pokemon-zone.com/champions/pokemon/heatran-mega-heatran/).
- The new items are recognized by import, not fully simulated. A narrow adapter supplies the Choice Band/Specs attack-stat modifiers for explicitly assumed or observed items under tested conditions. Assault Vest defense is supported for allowlisted incoming special attacks under tested conditions, including independent composition with a supported Choice Specs attacker; full item activation/consumption mechanics and move locks remain unsupported (explicit item events are tracked). Magma Storm covers direct on-hit damage only, not trapping or residual damage.
- Active species base stats and base type chart (dual-type multipliers, including immunities), conditional speed ranges at level 50, 0–32 Stat Points, hindering/boosting nature, observed speed stage, Tailwind and paralysis. Same-priority comparisons account for Trick Room, and conditional Unburden doubles speed on logged item loss during the current entry (reset on switching, acquisition or ability change). Known nature is retained even when SP are missing. See the conditional speed supplement below for supported speed items and Quick Feet. Other speed abilities and item effects remain unmodeled. See [Champions Unburden](https://www.smogon.com/dex/champions/abilities/unburden/) and [version 1.3.0 behavior](https://bulbapedia.bulbagarden.net/wiki/Unburden_(ability)).
- Available move names come from imported player sets, pre-start team sheets or earlier public moves. Current-turn observed choices are labeled retrospective; no future reveals, no invented learnset options. Availability and target legality are not established.
- For an allowlist of fixed-power moves, compute non-critical damage conditional on a hit, neutral nature, zero SP, no items or abilities, supported weather/terrain/screens and observed stages/status. Percentage of full target HP, not actual damage or KO chance. Unsupported conditions or moves return unavailable. Spread scenarios require multiple potential targets; damage to allies, secondary effects, accuracy, protection, redirection and special type rules are not modeled.
- Optional imported sets supply the player’s nature, Stat Points, moves, ability and item. Missing SP use a labeled zero-SP scenario; missing nature uses neutral nature. A separate opt-in timeline preserves observed held items across entries, resets Unburden after switching, and captures explicit ability or Mega-stone reveals. Evidence overrides the imported starting state; unknown or changed ability states are not silently considered confirmed. Other hidden changes, ability suppression and dynamic effects are still incomplete. Opponents use neutral-stat damage scenarios; known conditional item/ability evidence is described in the supplement below. Compatible observed Mega forms inherit the imported nature/SP and use the Mega ability; pre-turn available Mega stones also support individual Mega previews (not a joint action). Hyper Voice is supported; single remaining spread targets omit the spread reduction while retaining doubles screens. Observed move order and base-priority comparisons against actually logged opponent moves are retrospective; priority-changing effects, legal actions and counterfactual responses are not reconstructed. Assault Vest status restriction is shown while held, and its defensive damage modifier is supported in the narrow incoming scenarios described below. See [[Team Profiles]].

## Tests

```sh
node --test mechanics/*.test.cjs tests/test_review_frontend.js
VGC_TEST_MECHANICS=1 python -m unittest discover -s tests -p test_review_mechanics.py -v
```

First-action Aura Sphere and Dragon Pulse verification is documented in
[[Stage Special Damage]]. It is not part of the replay mechanics panel.

Next: validate more mechanics, against known results, including changing item/ability state and opponent-set uncertainty; add pre-turn matchup features and independent calibration; then compare legal paired actions across plausible opponent sets and responses. Keep outcome leakage out of features. No automatic misplay rankings yet.


## Incoming damage review

For explicitly targeted observed attacks, an opt-in action-time snapshot records the observed board just before the move. Compare normal and critical damage against the selected player's imported set, using two hypothetical opposing offensive builds (neutral zero SP and boosting 32 SP). Missing defender SP uses zero SP; unknown offensive item/ability modifiers are not assumed. Ranges compare with rounded observed HP rather than claiming KO odds, and do not establish whether a critical hit changed the result. The Assault Vest defense adapter is cross-tested against the pinned Gen 9 modifier rounding and stage behavior; this is not live Champions validation. Simultaneous supported Choice Specs offense and Assault Vest defense now apply independently to the attacker’s effective SpA and defender’s effective SpD, each with its own stage/critical rules and rounding; they are not treated as cancelling multipliers. Unsupported combinations such as Sand/Rock special defense and Wonder Room interactions are withheld. Dynamic mechanics remain incomplete. Opening entrants are flagged for late Fake Out attempts. Existing win-model inputs are unchanged.


## Conditional Choice item offense

The pinned Champions engine omitted the Choice Band and Choice Specs attack-stat modifiers. The narrow adapter applies the relevant 1.5 multiplier once to stage-adjusted Attack or Special Attack, with matching reference-engine rounding, critical and Unaware behavior for covered fixed-power attacks. The selected item/ability state is conditional on available team-sheet, import or observed evidence. Magic Room, Klutz and logged item loss disable the modifier. An unknown or uncertain ability prevents a Choice modifier scenario; stacked attack modifiers and Wonder Room interactions remain withheld. Simultaneous active Choice Specs and Assault Vest are now supported for the ordinary allowlisted special attacks that meet both adapters’ independent guards. Each effective stat is prepared separately before cloning and both adjustments are applied once; tests compare 200 stage/critical/ability combinations against the pinned reference attack and defense calculations and every resulting Champions damage roll. Active Vest with Sand/Rock special defense, unverified offensive modifier interactions, and unsupported move/state combinations are still withheld. A known Choice item adds a conditional lock warning, not a reconstruction of the currently locked move. Cross-calculator tests are not live-game validation. See the Champions item documentation: [Choice Band](https://www.smogon.com/dex/champions/items/choice-band/) and [Choice Specs](https://www.smogon.com/dex/champions/items/choice-specs/).

## Conditional effective priority and speed context

The optional mechanics response adds per-move base/effective bracket details,
with source and state basis, and per-directed-target prevention status. Supported
conditional modifiers include Prankster, Gale Wings on reported full HP and
grounded Grassy Glide in recorded Grassy Terrain. Recorded Psychic Terrain,
opposing listed Dark typing for Prankster status moves and known opposing
Armor Tail/Queenly Majesty can conditionally prevent supported direct
opposing-target actions. Unknown grounding or suppression, potential alternate
typing, and unverified move data are explicitly unresolved; prevention can
withhold a scenario damage estimate. No priority legality is certified.
Trick Room's base priority is corrected to -7; omitted unverified negative
priorities remain unavailable. Triage is not in the pinned Champions data.

Weather/terrain speed is conditional on supported known abilities
(Chlorophyll, Swift Swim, Sand Rush, Slush Rush, Surge Surfer), with known
weather suppressors considered. Turn-start and action-time observations are
separate, and compatible Mega scenarios have separate priority assessments.
Other speed/ordering effects, ability/type changes, field duration, exact
HP, switches and legal move availability remain incomplete. Reference and
synthetic parity tests are not live Champions validation. No model feature
or serving artifact changes.

## Unresolved recorded battle effects

The optional mechanics timeline additionally flags unresolved recorded effects
that the frozen review/model parser does not represent. An unrecognized weather
event, unsupported field or side start, or unmodeled active Pokémon effect
(including `-start`, `-singleturn` and `-singlemove`) temporarily withholds
conditional damage, effective-priority, speed, alternative move and joint-action
comparisons. Base move facts and observed replay damage/events remain available.
The guard is conservative across the entire board rather than claiming an
unsupported effect is irrelevant to a particular move. It can reduce calculation
coverage even when that effect would have been harmless in the actual game.

Only public observations already present at the evaluated turn start or immediately
before an observed action contribute to the guard. Exact matching field/side ends,
recognized weather replacements, explicit volatile ends, normal occupant exits and
turn/action boundaries allow calculations to resume when recorded unresolved effects
are no longer active. Slot swaps carry the effects with the occupant; Baton Pass
conservatively keeps them. The optional context transmits generic gap categories,
not arbitrary effect labels. No model features or predictions change.

This guard is not evidence that all battle mechanics are reconstructed: hidden
information, unlogged effects, effect-specific expiration/replacement rules and
non-start/end protocol changes may remain unmodeled. A clear guard means only that
none of the tracked unresolved event categories is currently outstanding. Synthetic
regressions cover strict prefix boundaries and matching/nonmatching end events;
they do not establish live-game completeness.

## Conditional speed items, status and observed damage builds

Speed ranges now account for Choice Scarf (1.5×), Iron Ball (0.5×), and
Quick Feet (1.5× under a recorded non-volatile status; no paralysis speed
penalty). These combine with known stage, Tailwind, Unburden and weather or
terrain modifiers using the pinned reference's fixed-point modifier chain;
paralysis is applied after that chain. Known Klutz or Magic Room suppresses
the speed item. If a reported speed item has uncertain activation or the
recorded effect guard is incomplete, the range is withheld. An extreme
calculated speed above 999 is also withheld pending evidence about the
Champions speed cap. Unknown ability/item generally has a neutral conditional
assumption, not a claim of exact speed. The 0–32 SP range remains when exact
allocation is unavailable. Any non-speed priority and within-bracket effects
are not included. Sources: [Quick Feet](https://www.smogon.com/dex/champions/abilities/quick-feet/),
[Choice Scarf](https://www.smogon.com/dex/champions/items/choice-scarf/),
[Iron Ball](https://www.serebii.net/pokemonchampions/items.shtml).

Outgoing direct-hit scenarios use recognized, already reported item and ability
evidence from both participants, even without an imported team. For example,
reported Liquid Voice alters the effective type, a reported Life Orb affects
attack damage, known Assault Vest alters special defense within the existing
independent adapter guard, and a known Water Absorb can show an immunity.
Unknown item/ability is treated as neutral, missing stats use neutral nature
and zero SP, and both calculator Pokémon use full HP for HP-sensitive mechanics.
Observed/assumed item loss and Magic Room are respected under the existing
calculator scope. Reported Cloud Nine suppresses weather for these conditional
scenarios even when on another active partner. Recorded ability uncertainty or
unsupported effects withhold comparisons; actual activation, exact HP, hidden
items and alternate opponent sets remain unresolved. Choice Scarf lock and
Assault Vest status restrictions are labeled conditionally and not applied
when known Klutz or Magic Room disables the item. No legal action, redirection,
accuracy, protection, HP-sensitive actual damage or outcome prediction is certified.
The new calculations do not alter the probability model. Reference-parity and
synthetic regression tests are not live-game validation.

## Review-only catalog expansion (December 28)

The frozen Champions and matchup-model catalogs remain unchanged. A finite
local overlay adds Latias, Latios, both Mega forms, Latiasite, Latiosite,
Mist Ball and Luster Purge from the pinned reference, checked against
Champions-specific metadata. Generation 0 Stat Point calculations and
mechanics are preserved. Levitate, compatible Mega-form imports and static
signature move damage ranges are tested. The signature moves still have
unmodeled stat-drop secondaries and are not added to the paired fixed-hit
allowlist. Soul Dew and other unverified or unsupported entries remain
unknown. No blanket fallback to another generation.

Sources: [M-D Pokédex](https://gamewith.ai/pokemon-champions/en/pokemon?reg=md),
[Latias Mega](https://championsbattledata.com/pokemon/latias-mega/),
[Latios Mega](https://championsbattledata.com/pokemon/latios-mega/),
[Mist Ball](https://www.serebii.net/attackdex-champions/mistball.shtml) and
[Luster Purge](https://www.serebii.net/attackdex-champions/lusterpurge.shtml).

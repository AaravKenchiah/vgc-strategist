# Paired-action scenario sandbox

`mechanics/joint_actions.cjs` extends the standalone fixed-damage pilot to explicit paired doubles choices. It does **not** generate legal actions from a replay, recover hidden information, run a battle engine, or evaluate choices using the win model. The current replay interface continues using the separate same-target conditional comparisons. This module provides a future integration contract for verified or deliberately hypothetical states.

## Example (synthetic input)

Run the following locally from the repository root. All IDs, HP and damage outcomes below are invented for a hypothetical scenario.

```sh
node mechanics/joint_actions.cjs <<'JSON'
{
  "mode": "explicit-paired-actions-v1",
  "fixed_effects_confirmed": true,
  "perspective": "p1",
  "trick_room": false,
  "roster": [
    {"id":"a","side":"p1","slot":"p1a","hp":55,"max_hp":100,"speed":{"min":180,"max":180}},
    {"id":"b","side":"p1","slot":"p1b","hp":100,"max_hp":100,"speed":{"min":150,"max":150}},
    {"id":"c","side":"p2","slot":"p2a","hp":90,"max_hp":100,"speed":{"min":110,"max":110}},
    {"id":"d","side":"p2","slot":"p2b","hp":100,"max_hp":100,"speed":{"min":90,"max":90}},
    {"id":"e","side":"p1","slot":null,"hp":100,"max_hp":100}
  ],
  "own_choices": [
    {"id":"attack","actions":[
      {"slot":"p1a","kind":"attack","eligible":true,"move":"Dragon Claw","effective_priority":0,"target_slot":"p2a","damage_by_target":{"c":[75]}},
      {"slot":"p1b","kind":"attack","eligible":true,"move":"Power Gem","effective_priority":0,"target_slot":"p2a","damage_by_target":{"c":[40,50]}}
    ]},
    {"id":"protect","actions":[
      {"slot":"p1a","kind":"protect","eligible":true,"effective_priority":4,"success_outcomes":[true,false]},
      {"slot":"p1b","kind":"attack","eligible":true,"move":"Power Gem","effective_priority":0,"target_slot":"p2a","damage_by_target":{"c":[40,50]}}
    ]},
    {"id":"switch","actions":[
      {"slot":"p1a","kind":"switch","eligible":true,"entrant_id":"e"},
      {"slot":"p1b","kind":"attack","eligible":true,"move":"Power Gem","effective_priority":0,"target_slot":"p2a","damage_by_target":{"c":[40,50]}}
    ]}
  ],
  "opponent_choices": [
    {"id":"target-a","actions":[
      {"slot":"p2a","kind":"attack","eligible":true,"move":"Extreme Speed","effective_priority":2,"target_slot":"p1a","damage_by_target":{"a":[55],"e":[15,20]}},
      {"slot":"p2b","kind":"protect","eligible":true,"effective_priority":4,"success_outcomes":[true]}
    ]}
  ]
}
JSON
```

This evaluates three own paired choices against the same one supplied opponent profile. Under these assumptions the first active Pokémon is knocked out in the direct-attack line before it can act, may be preserved by successful Protect, and preserves its current HP in reserve when switched. The new active occupant instead receives 15–20 HP of conditional damage. The user must supply a separate damage calculation for each potential recipient; the sandbox never assumes an attack against the outgoing Pokémon deals the same damage to the replacement.

## Interface and semantics

Node callers use `compareJointActions(scenario)`. Inputs must be explicitly hypothetical, including a confirmation that fixed effects are appropriate, the perspective, board roster and Trick Room state. Supply one ID per living Pokémon, exact current/max HP, one or two active slots per side and optional living reserves. Active members need positive integer effective speed intervals. For each side supply explicit joint profiles with exactly one eligible action per active slot:

- **Attack:** one supported fixed-damage single-target attack, exact opposing target slot, caller-supplied fixed effective priority and a discrete array of possible nonnegative damage outcomes for each possible target identity. Zero may represent a supplied miss/no-damage branch. Critical and ordinary outcomes may be included together by the caller, but the sandbox does not derive their values or probabilities, nor distinguish their causes after damage is applied.
- **Protect:** caller-supplied fixed effective priority and a nonempty set of possible success outcomes; `[true,false]` branches rather than assigning success probability. Successful Protect shields only that actor from the supported directed attacks after protection is active.
- **Switch:** explicit own living reserve ID. Both allies cannot choose the same entrant. All voluntary switches occur before other moves, treated as simultaneous under the restricted assumptions. No switch interception, entry hazard, entry ability, trapping, replacement or retargeting is modeled.

Only the preexisting narrow nine-attack allowlist is accepted. Effective priority is a **supplied scenario input**, not a claim that the module verified the priority-modifying mechanics. If a switch makes a damage scenario unavailable, or an action is unsupported/ineligible, the entire input fails closed without partial comparisons. Set-based damage outcomes preserve gaps between possible values; they are not an integer interval or a probability distribution. All outcomes are possible under the supplied assumptions, not necessarily equally likely. Independent outcomes and speed intervals can over-approximate actual combinations.

### Output

`available`, `mode`, `perspective`, `trick_room`, `assumptions`, `profile_count`, `transitions`, and `choices`. Each own choice retains a separate result for every supplied response (no probability pooling):

- IDs and actions for both choices, active-slot recipient identities after switches, recipient-specific resolved damage input arrays, and possible move orders.
- Remaining HP envelope and max HP for every roster member, including switched-out members.
- Per-side HP lost, KOs and active-alive ranges.
- HP exchange = enemy absolute HP lost minus own absolute HP lost; KO exchange = enemy KOs minus own KOs. These extrema are computed from individual joint outcomes (not subtracting separately minimized marginals), then enveloped across the supplied response profiles. Positive favors the selected perspective under this particular metric; different max HP values can make raw HP exchange a poor board-quality measure.
- Number of distinct ending roster HP vectors. This is **not** an outcome frequency or likelihood.

The across-supplied-response HP/KO envelopes do not rank choices or measure win probability. The outcomes exclude dynamic item and ability effects, weather/terrain effects, switching interactions, redirection, friendly-fire and non-allowlisted spread attacks, changing damage, recoil, status, secondary effects and end-of-turn effects. A fainted actor cannot act; an attack that targets an already fainted occupant is ignored in this hypothetical model rather than retargeted. Therefore these scenarios are not complete legal Champions turn simulations, even though supported isolated effects can be compared.

Bounds are 16 choices per side, 64 joint profile pairs, six living members per side, 128 supplied damage outcomes per recipient, 250,000 transitions and 20,000 states. Exceeding a bound returns an unavailable result without partial evidence.

## Validation and next integration gate

```sh
node --test mechanics/joint_actions.test.cjs
```

Synthetic regression tests cover paired response comparison, switch recipients and outgoing HP preservation, missing damage preflight, discrete branches/knockout cancellation, conditional Protect, supplied effective priority and Trick Room/tie ordering, no retarget, all-switch turns, perspective sign, invalid eligibility/roster/actions and work limits.

Before connecting these scenarios to a real replay, independently verify legal actions and exact/conditional state inputs, establish supported outcome sets from the damage engine and enumerate plausible opponent responses without hindsight-only knowledge. If those inputs cannot be established, keep comparison in the explicit-scenario sandbox. No replay probabilities, private assets or deployed artifacts change.


A separate neutral replay adapter now provides limited conditional comparisons with strictly pre-turn evidence, not verified legal options or real-build simulations. See [[Replay Decision Scenarios]]. Both the explicit engine and the neutral replay adapter support narrowly scoped switches and opponent-only spread attacks. Neither reconstructs all selectable actions.

## Opponent-only spread extension

For an allowlisted spread move, provide `target_slots` containing every occupied
opponent slot, `damage_by_target` for two living recipients and
`single_damage_by_target` for one. Both maps must cover every possible
switch recipient for the paired profile. The recipient count is determined
when the attack starts (Protect does not reduce it); damage rolls branch
independently per living unprotected recipient. A prior KO can leave one
recipient, selecting the full-power array. No friendly fire, redirection,
secondary-proc outcomes or likelihoods are modeled.

## Snarl (bounded same-turn SpA drop)

**Snarl** is allowlisted separately from optional-secondary spreads. Each
positive hit on an unprotected opposing recipient applies a guaranteed −1 Sp. Atk
stage (up to two cumulative Snarl drops per recipient this turn). The joint engine
tracks drops in its transition state and re-selects pinned **special** damage
rolls by attacker Sp. Atk stage via caller-supplied `damage_by_attacker_spa`
tables. Physical attacks ignore in-turn Sp. Atk changes. Electroweb, mixed-build
Helping Hand + Snarl on the same special attacker, and other guaranteed
non-SpA effects remain outside this engine.

## Opening Fake Out extension

Explicit Fake Out input requires confirmed opening-entry eligibility and
neutral priority 3. The fixed-damage engine tracks a per-turn flinch flag
when a positive hit lands; a later action by that target is skipped. Switch
recipients, Protect, immunity/zero damage and already executed actions retain
their ordinary conditional behavior. No flinch-preventing item/ability or
later re-entry inference is supported. Tailwind-setting, Helping Hand and
general status application remain outside this engine.

## December 28: expanded neutral engine

The prior opening-only Fake Out limitation is superseded by the strict
earlier-entry proof in the replay adapter. Helping Hand is a priority +5
ally support action; the adapter independently calculates ordinary and
boosted recipient-specific direct/spread damage rolls. The engine uses
boosted rolls only when support executes and the same living ally later
attacks. Protect, missed/zero damage, fainting and switches do not turn
the modifier into an unconditional effect. Recorded paralysis halves
neutral effective speed; each attempted move has interrupted/proceed
outcomes with no assigned odds. Switches stay available. Both extensions
are bounded by the existing deterministic response sampling and transition
limits. New Tailwind activation, which changes in-turn ordering, remains
withheld. No action quality or legal-choice claim is made.

## December 28 — bounded dynamic Tailwind follow-up

Supersedes the earlier omission of new Tailwind actions only in the neutral
exact-speed variant. Tailwind is an ordinary-priority own-side support move.
For profiles that contain this action, enumerate orders satisfying descending
priority, then check each next scheduled slot against the remaining actors'
current effective exact speeds as the hypothetical state changes. Successful
setup changes the side bitmask, does not stack, and respects Trick Room.
Speeds with Tailwind are calculated before paralysis rounding. Fainting,
conditional Fake Out flinch and paralysis interruption prevent activation.
Schedules may include skipped action placeholders; no branch odds, duration
or subsequent-turn field state is inferred. The original interval-order
solver stays in use for static profiles. A conservative factorial bound by
priority group and branch products retains the 20,000-transition cap; expensive
profiles can be omitted. Mixed imported builds do not gain dynamic Tailwind.

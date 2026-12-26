# Bounded alternative-action pilot

The standalone local `mechanics/alternatives.cjs` module is a one-turn fixed-damage scenario sandbox, not a complete battle simulator or move-ranking model. It is intentionally separate from live replay analysis until we can establish candidate legality, plausible responses and action-specific damage conditions from available evidence.

## Run the synthetic example

```sh
node mechanics/alternatives.cjs < mechanics/examples/alternatives.json
```

All numbers in the example are invented inputs, not reconstructed from a player replay. The first candidate attacks while the opposing Extreme Speed can knock out the actor before it moves. The second candidate Protects successfully in the supplied scenario, preserving 55 HP; the partner deals 40–50 HP of damage, leaving the opponent with 40–50 HP under either candidate. This is an example of comparing two simultaneous decisions against the same supplied response, not a recommendation for an actual replay.

## Contract and limits

- Explicitly supply exact integer current and maximum HP, effective speed intervals, perspective, Trick Room state and one eligible action list per living active slot. Base priorities are read from the pinned Champions catalog.
- Each eligible direct attack also requires a specific opposing target and an externally calculated fixed integer damage range. The pilot supports nine fixed-power single-target attacks without damage-induced stat changes or secondary effects and conditional successful Protect. No arbitrary replay action list is considered legal automatically.
- Enumerate one action per active slot and retain opponent responses separately. Enumerate feasible speed/priority execution orders, including ties and reversed Trick Room speed ordering. Branch on every integer in each supplied damage interval; this deliberately over-approximates possible rolls and does not assign odds.
- Deduplicate resulting HP vectors, return HP envelope and possible/certain KO under the stated assumptions. Do not report a learned win probability or grade.
- Unsupported switches, replacement entries, redirection, spread, flinch, status, multi-hit, priority modifications, accuracy, protection bypass, dynamic item/ability effects, recoil, after-turn effects and changing damage calculations require further work. Already-fainted targets are not retargeted in this hypothetical model.
- Fail closed on invalid or oversized scenarios: 128 joint profiles, 250,000 transitions, 20,000 states. No partial results.

Regression tests in `mechanics/alternatives.test.cjs` cover synthetic doubles, competing responses, interval-based KO, correlated execution order, priority/Trick Room, invalid inputs and work limits. Next connect supported scenarios to validated state/effect/legality data, preserve uncertainty and compare across plausible responses rather than assuming the one actually observed.

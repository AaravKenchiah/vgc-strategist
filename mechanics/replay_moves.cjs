"use strict";
// Explicit, replay-only fixed-hit scenario extensions. The older standalone
// interval sandbox keeps its own stricter allowlist. Optional secondary
// effects are conditioned on *not* triggering, not silently simulated.
const {DIRECT}=require("./alternatives.cjs");
// Champions fixed-hit direct moves; +1 priority Ice Shard/Shadow Sneak/Vacuum
// Wave use the existing priority and prevention paths, not a new simulator.
const FIXED=new Set(["kowtowcleave","dragonpulse","sacredsword","smartstrike","highhorsepower","stoneedge","aurasphere",
  "iceshard","shadowsneak","vacuumwave","grassyglide"]);
const NO_SECONDARY=new Set(["moonblast","earthpower","shadowball","psychic","thunderbolt","icebeam","flamethrower",
  "energyball","sludgebomb","playrough","liquidation","icepunch","firepunch","thunderpunch",
  "flashcannon","scald","poisonjab","ironhead","darkpulse","focusblast","thunder","hurricane"]);
// Spread is restricted to fixed-hit opponent-only moves; do not include
// moves with guaranteed stat changes, allied targets, or HP-dependent power.
const JOINT_SPREAD=new Set(["dazzlinggleam","hypervoice","rockslide","heatwave","muddywater","blizzard","aircutter"]);
// Guaranteed same-turn SpA drop on positive hit; spread targeting only. Electroweb
// and other stat/speed guarantees stay excluded until their propagations are bounded.
const JOINT_SPREAD_SPA_DROP=new Set(["snarl"]);
const MAX_SNARL_SPA_DROPS_PER_TURN=2;
const SPREAD_NO_SECONDARY=new Set(["rockslide","heatwave","muddywater","blizzard"]);
const SPREAD_MISS=new Set(["rockslide","heatwave","muddywater","blizzard","aircutter"]);
// Thunder and Hurricane have an accuracy-dependent miss branch outside rain.
const RAIN_ACCURATE=new Set(["thunder","hurricane"]);
const MISS=new Set(["hydropump","highhorsepower","stoneedge","playrough","focusblast",...RAIN_ACCURATE]);
// Body Press uses the attacker Defense stage; neutral-only until imported/static
// build effects and separate sensitivity variants are explicitly verified.
const NEUTRAL_DIRECT=new Set(["bodypress"]);
const JOINT_DIRECT=new Set([...DIRECT,...FIXED,...NO_SECONDARY]);
module.exports={JOINT_DIRECT,NEUTRAL_DIRECT,JOINT_SPREAD,JOINT_SPREAD_SPA_DROP,MAX_SNARL_SPA_DROPS_PER_TURN,
  NO_SECONDARY,SPREAD_NO_SECONDARY,MISS,SPREAD_MISS,RAIN_ACCURATE};

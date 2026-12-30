"use strict";
// Explicit, replay-only fixed-hit scenario extensions. The older standalone
// interval sandbox keeps its own stricter allowlist. Optional secondary
// effects are conditioned on *not* triggering, not silently simulated.
const {DIRECT}=require("./alternatives.cjs");
// Champions fixed-hit direct moves; +1 priority Ice Shard/Shadow Sneak/Vacuum
// Wave use the existing priority and prevention paths, not a new simulator.
const FIXED=new Set(["kowtowcleave","dragonpulse","sacredsword","smartstrike","highhorsepower","stoneedge","aurasphere",
  "iceshard","shadowsneak","vacuumwave"]);
const NO_SECONDARY=new Set(["moonblast","earthpower","shadowball","psychic","thunderbolt","icebeam","flamethrower",
  "energyball","sludgebomb","playrough","liquidation","icepunch","firepunch","thunderpunch",
  "flashcannon","scald","poisonjab","ironhead","darkpulse","focusblast"]);
// Spread is restricted to fixed-hit opponent-only moves; do not include
// moves with guaranteed stat changes, allied targets, or HP-dependent power.
const JOINT_SPREAD=new Set(["dazzlinggleam","hypervoice","rockslide","heatwave","muddywater","blizzard","aircutter"]);
const SPREAD_NO_SECONDARY=new Set(["rockslide","heatwave","muddywater","blizzard"]);
const SPREAD_MISS=new Set(["rockslide","heatwave","muddywater","blizzard","aircutter"]);
const MISS=new Set(["hydropump","highhorsepower","stoneedge","playrough","focusblast"]);
const JOINT_DIRECT=new Set([...DIRECT,...FIXED,...NO_SECONDARY]);
module.exports={JOINT_DIRECT,JOINT_SPREAD,NO_SECONDARY,SPREAD_NO_SECONDARY,MISS,SPREAD_MISS};

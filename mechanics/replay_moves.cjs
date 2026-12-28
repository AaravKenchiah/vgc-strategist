"use strict";
// Explicit, replay-only fixed-hit scenario extensions. The older standalone
// interval sandbox keeps its own stricter allowlist. Optional secondary
// effects are conditioned on *not* triggering, not silently simulated.
const {DIRECT}=require("./alternatives.cjs");
const FIXED=new Set(["kowtowcleave","dragonpulse","sacredsword","smartstrike","highhorsepower","stoneedge"]);
const NO_SECONDARY=new Set(["moonblast","earthpower","shadowball","psychic","thunderbolt","icebeam","flamethrower",
  "energyball","sludgebomb","playrough","liquidation","icepunch","firepunch","thunderpunch",
  "flashcannon","scald","poisonjab","ironhead","darkpulse","focusblast"]);
const MISS=new Set(["hydropump","highhorsepower","stoneedge","playrough","focusblast"]);
const JOINT_DIRECT=new Set([...DIRECT,...FIXED,...NO_SECONDARY]);
module.exports={JOINT_DIRECT,NO_SECONDARY,MISS};

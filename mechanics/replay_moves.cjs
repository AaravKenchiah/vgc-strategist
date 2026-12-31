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
// Separate neutral dynamic Speed-only spread branch. Never add known guaranteed
// stat drops to the optional no-secondary-proc allowlist or the shared
// imported-build spread allowlist. Icy Wind is Ice/wind; Electroweb is Electric
// and is not a wind move.
const NEUTRAL_SPEED_SPREAD=new Set(["icywind","electroweb"]);
// Separate neutral single-target Speed-drop attacks. Never add guaranteed
// Speed drops to the optional no-secondary-proc allowlist or mixed builds.
const NEUTRAL_SPEED_DIRECT=new Set(["rocktomb","mudshot"]);
// https://www.smogon.com/dex/champions/moves/icy-wind/
// https://www.smogon.com/dex/champions/moves/electroweb/
// https://www.smogon.com/dex/champions/moves/rock-tomb/
// https://www.smogon.com/dex/champions/moves/mud-shot/
// Pinned calculator metadata confirms damage/targeting, not accuracy or the
// exact guaranteed drop; those two rules are verified separately.
const verifiedNeutralSpeedSpread=move=>!!move&&(move.priority??0)===0&&move.category==="Special"&&
  move.basePower===55&&move.target==="allAdjacentFoes"&&move.secondaries===true&&
  (move.id==="icywind"&&move.type==="Ice"&&move.flags?.wind===1||
   move.id==="electroweb"&&move.type==="Electric"&&move.flags?.wind!==1);
const verifiedNeutralSpeedDirect=move=>!!move&&(move.priority??0)===0&&move.secondaries===true&&
  (move.target==null||move.target==="any"||move.target==="normal")&&move.flags?.contact!==1&&move.flags?.wind!==1&&
  (move.id==="rocktomb"&&move.category==="Physical"&&move.basePower===60&&move.type==="Rock"||
   move.id==="mudshot"&&move.category==="Special"&&move.basePower===55&&move.type==="Ground");
const SPREAD_NO_SECONDARY=new Set(["rockslide","heatwave","muddywater","blizzard"]);
const SPREAD_MISS=new Set(["rockslide","heatwave","muddywater","blizzard","aircutter","icywind","electroweb"]);
// Thunder and Hurricane have an accuracy-dependent miss branch outside rain.
const RAIN_ACCURATE=new Set(["thunder","hurricane"]);
const MISS=new Set(["hydropump","highhorsepower","stoneedge","playrough","focusblast","rocktomb","mudshot",...RAIN_ACCURATE]);
// Verified Champions accuracy >=60% with zero accuracy/evasion stages:
// Gravity multiplies evasion by 0.6. Thunder/Hurricane in sun instead use 50%.
// Keep this separate from MISS so newly added moves cannot inherit a guarantee.
const GRAVITY_ACCURATE=new Set(["hydropump","highhorsepower","stoneedge","playrough","focusblast",
  "thunder","hurricane","rockslide","heatwave","muddywater","blizzard","aircutter","icywind","electroweb","rocktomb","mudshot"]);
// Body Press borrows user Defense; Foul Play borrows target Attack; Psyshock
// targets Defense rather than Sp. Def; Weather Ball uses fixed weather.
// Remain neutral-only until imported/
// static build effects and separate sensitivity are explicitly verified.
const NEUTRAL_DIRECT=new Set(["bodypress","foulplay","psyshock","weatherball","freezedry","seedbomb"]);
// Only published Champions ordinary weather: no Hail/Heavy Rain/Strong
// Winds fallback and no item/ability suppression in this neutral scenario.
const WEATHER_BALL_TYPES=Object.freeze({SunnyDay:"Fire",RainDance:"Water",Sandstorm:"Rock",Snowscape:"Ice"});
function neutralWeatherBall(weather){
  if(weather===null||weather===""||weather===" ")return {type:"Normal",power:50};
  return typeof weather==="string"&&Object.hasOwn(WEATHER_BALL_TYPES,weather)?{type:WEATHER_BALL_TYPES[weather],power:100}:null;
}
function verifiedNeutralDirect(move){
  return !!move&&(move.priority??0)===0&&
    (move.category==="Physical"&&(
     // Champions accuracy 100, selected target, blocked by Protect:
     // https://www.serebii.net/attackdex-champions/seedbomb.shtml
     move.id==="seedbomb"&&move.name==="Seed Bomb"&&move.type==="Grass"&&move.basePower===80&&
       move.flags?.bullet===1&&!move.flags.contact&&move.target==null&&!move.secondaries&&
       !move.multihit&&!move.recoil&&!move.drain&&!move.breaksProtect||
     move.id==="bodypress"&&move.basePower===80&&move.type==="Fighting"&&move.overrideOffensiveStat==="def"||
     move.id==="foulplay"&&move.basePower===95&&move.type==="Dark"&&move.overrideOffensivePokemon==="target")||
     move.category==="Special"&&(move.id==="psyshock"&&move.basePower===80&&move.type==="Psychic"&&move.overrideDefensiveStat==="def"||
     move.id==="weatherball"&&move.basePower===50&&move.type==="Normal"&&move.flags?.bullet===1||
     move.id==="freezedry"&&move.basePower===70&&move.type==="Ice"&&(move.secondaries==null||move.secondaries===false)&&move.target==null));
}
const JOINT_DIRECT=new Set([...DIRECT,...FIXED,...NO_SECONDARY]);
module.exports={JOINT_DIRECT,NEUTRAL_DIRECT,verifiedNeutralDirect,neutralWeatherBall,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,verifiedNeutralSpeedSpread,NEUTRAL_SPEED_DIRECT,verifiedNeutralSpeedDirect,NO_SECONDARY,SPREAD_NO_SECONDARY,MISS,SPREAD_MISS,RAIN_ACCURATE,GRAVITY_ACCURATE};

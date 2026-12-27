"use strict";
// Narrow Assault Vest adapter for the pinned Champions damage engine.
// Champions AV = 1.5x SpD: https://www.smogon.com/dex/champions/items/assault-vest/
// The 0.12.0 Champions calculateDfModsChampions omits AV. Gen 9's equivalent
// applies 6144/4096 to stage-adjusted special defense with pokeRound. Avoid
// patching installed dependencies or pretending the unmodified engine has AV.
const {calculate}=require("@smogon/calc");
const {calculateChampions}=require("@smogon/calc/dist/mechanics/champions");
const {getModifiedStat,pokeRound}=require("@smogon/calc/dist/mechanics/util");

// Compute the supported independent stat adjustment before either adapter
// clones its inputs. null means withhold; an empty adjustment means ordinary
// defense (including disabled items and physical hits).
function defenseItemAdjustment(a,d,move,field) {
  // A disabled item is already handled by the ordinary calculator.
  const vest=d.hasItem("Assault Vest")&&!d.hasAbility("Klutz")&&!field.isMagicRoom;
  if(!vest)return {stat:null};
  // Wonder Room swaps raw stats; interaction is not verified here, even for physical attacks.
  if(field.isWonderRoom)return null;
  if(move.category!=="Special"||move.overrideDefensiveStat==="def")return {stat:null};
  if(move.hits!==1||move.timesUsed!==1||move.isZ||move.isMax)return null;
  // Sand/Rock and Mega Sol alter SpD at a different rounding step. Do not
  // redistribute modifiers between the engine's rounding stages.
  if(field.hasWeather("Sand")&&d.hasType("Rock"))return null;
  // Weather/typing can change before the engine's defense step. Restrict that
  // interaction too rather than applying AV to an unverifiable intermediate.
  if(d.hasAbility("Forecast","Neutralizing Gas")||a.hasAbility("Neutralizing Gas"))return null;
  // This function accepts only callers' explicitly allowlisted fixed-power
  // attacks (not boost-sensitive or multi-hit moves). The engine has no
  // other special-defense modifiers in its Champions defense-modifier table.
  // Integrate the observed stage, crit/Unaware bypass and AV once, then pass
  // that effective SpD to the direct engine since calculate() would clone
  // and recalculate raw stats. Other stats, HP, weather and final modifiers
  // continue to use the pinned engine.
  const critical=!d.hasAbility("Shell Armor","Battle Armor")&&
    (move.isCrit||(a.hasAbility("Merciless")&&d.hasStatus("psn","tox")));
  // Mold Breaker may change crit immunity mid-call; withhold this combination.
  if(d.hasAbility("Shell Armor","Battle Armor")&&a.hasAbility("Mold Breaker"))return null;
  const stage=d.boosts.spd;
  if(!Number.isInteger(stage)||stage< -6||stage>6)return null;
  const effective=stage===0||(critical&&stage>0)||a.hasAbility("Unaware")||move.ignoreDefensive?
    d.rawStats.spd:getModifiedStat(d.rawStats.spd,stage);
  const adjusted=pokeRound(effective*6144/4096);
  if(!Number.isInteger(adjusted)||adjusted<1)return null;
  return {stat:"spd",value:adjusted};
}
function applyDefenseItemAdjustment(defender,adjustment){
  if(!adjustment.stat)return;
  const {stat,value}=adjustment;
  defender.rawStats[stat]=value;
  defender.stats[stat]=value;
  defender.boosts[stat]=0;
}
function calculateWithDefenseItem(gen,a,d,move,field) {
  const adjustment=defenseItemAdjustment(a,d,move,field);
  if(!adjustment)return null;
  if(!adjustment.stat)return calculate(gen,a,d,move,field);
  a=a.clone();d=d.clone();move=move.clone();field=field.clone();
  applyDefenseItemAdjustment(d,adjustment);
  return calculateChampions(gen,a,d,move,field);
}
module.exports={calculateWithDefenseItem,defenseItemAdjustment,applyDefenseItemAdjustment};

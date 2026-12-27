"use strict";
// Narrow Choice Band/Specs adapter for pinned calc 0.12.0 Champions.
// https://www.smogon.com/dex/champions/items/choice-band/
// https://www.smogon.com/dex/champions/items/choice-specs/
// Both items modify the relevant attack stat by 1.5, not final damage.
// Stage-adjustment and pokeRound match the Gen 9 reference attack formula
// in supported single-stat-modifier cases; this is not live-game validation.
const {calculateChampions}=require("@smogon/calc/dist/mechanics/champions");
const {getModifiedStat,pokeRound}=require("@smogon/calc/dist/mechanics/util");
const {calculateWithDefenseItem,defenseItemAdjustment,applyDefenseItemAdjustment}=require("./defense.cjs");

const CHOICE_ITEMS=new Set(["Choice Band","Choice Specs"]);
function activeChoice(a,field){
  return CHOICE_ITEMS.has(a.item)&&!a.hasAbility("Klutz")&&!field.isMagicRoom;
}
function calculateWithOffenseItem(gen,a,d,move,field){
  const active=activeChoice(a,field);
  const applies=active&&(a.hasItem("Choice Band")&&move.category==="Physical"||
    a.hasItem("Choice Specs")&&move.category==="Special");
  if(!applies)return calculateWithDefenseItem(gen,a,d,move,field);
  // Only ordinary fixed-power attacks supplied by review.cjs. Do not combine
  // offensive modifiers with other attack-stat modifiers, stage changes
  // inside the calculator or altered attack-stat sources. An independent
  // supported defense-stat adjustment may be safely composed below.
  if(field.isWonderRoom||field.attackerSide.isPowerTrick||move.hits!==1||move.timesUsed!==1||
    move.named("Foul Play","Body Press","Shell Side Arm")||move.isZ||move.isMax)return null;
  if(a.hasAbility("Neutralizing Gas","Mold Breaker","Forecast","Hustle","Solar Power","Guts","Overgrow","Blaze","Torrent",
    "Swarm","Plus","Minus","Flash Fire","Fire Mane","Water Bubble","Huge Power","Pure Power",
    "Stakeout","Slow Start","Defeatist","Gorilla Tactics","Flower Gift","Steelworker","Dragon's Maw",
    "Rocky Payload","Transistor")||d.hasAbility("Neutralizing Gas","Forecast","Thick Fat","Water Bubble","Purifying Salt","Heatproof"))return null;
  if(a.abilityOn||d.abilityOn)return null;
  // Independent offensive/defensive stat modifiers do not generally cancel
  // exactly: calculate each using its own stage/crit rules and rounding.
  // Preparing both before cloning prevents a second calculator clone from
  // silently dropping either modified raw stat.
  const defense=defenseItemAdjustment(a,d,move,field);
  if(!defense)return null;
  const stat=move.category==="Special"?"spa":"atk";
  const stage=a.boosts[stat];
  if(!Number.isInteger(stage)||stage < -6||stage > 6)return null;
  const critical=!d.hasAbility("Shell Armor","Battle Armor")&&
    (move.isCrit||(a.hasAbility("Merciless")&&d.hasStatus("psn","tox")));
  const effective=stage===0||(critical&&stage<0)||d.hasAbility("Unaware")?
    a.rawStats[stat]:getModifiedStat(a.rawStats[stat],stage);
  const adjusted=pokeRound(effective*6144/4096);
  if(!Number.isInteger(adjusted)||adjusted<1)return null;
  a=a.clone();d=d.clone();move=move.clone();field=field.clone();
  a.rawStats[stat]=adjusted;
  a.stats[stat]=adjusted;
  a.boosts[stat]=0;
  applyDefenseItemAdjustment(d,defense);
  // calculate() would re-clone and discard the explicitly adjusted raw stat.
  // Burn, screens, type effectiveness and final modifiers still use Champions.
  return calculateChampions(gen,a,d,move,field);
}
module.exports={calculateWithOffenseItem,CHOICE_ITEMS,activeChoice};

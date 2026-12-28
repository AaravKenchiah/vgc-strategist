"use strict";
// Narrow optional imported-vs-neutral joint-build arithmetic. Never a live
// reconstruction: use complete supplied Stat Points/nature only. The neutral
// replay scenario remains a separate baseline. No own reserve/entry effects,
// new Mega turns, flinch, activation/consumption, HP-dependent effects or
// dynamically changing damage modifiers are certified by this helper.
const {Pokemon,toID}=require("@smogon/calc");
const {getModifiedStat,chainMods,pokeRound}=require("@smogon/calc/dist/mechanics/util");
const {gen}=require("./review_catalog.cjs");
const {conditionalSpeedModifiers}=require("./priority.cjs");
const {calculateWithDefenseItem}=require("./defense.cjs");
const {JOINT_DIRECT,JOINT_SPREAD}=require("./replay_moves.cjs");
const STATS=["hp","atk","def","spa","spd","spe"];
const ZERO=Object.freeze(Object.fromEntries(STATS.map(s=>[s,0])));
// These abilities have no unsupported in-turn triggers in the fixed-hit,
// no-secondary, no-own-switch, no-flinch branch, or produce static modifiers
// in the pinned calculation. Entry effects are already recorded at turn start.
const SAFE_ABILITIES=new Set([
  "Intimidate","Grassy Surge","Psychic Surge","Electric Surge","Misty Surge",
  "Sand Stream","Drizzle","Drought","Snow Warning","Clear Body","White Smoke",
  "Hyper Cutter","Big Pecks","Inner Focus","Pressure","Adaptability","Aerilate",
  "Liquid Voice","Refrigerate","Pixilate","Dragonize","Levitate","Eelevate",
  "Thick Fat","Heatproof","Purifying Salt","Klutz","Infiltrator","Unaware",
  "Unburden","Chlorophyll","Swift Swim","Sand Rush","Slush Rush","Surge Surfer",
  "Quick Feet","Speed Boost","Guts","Huge Power","Pure Power"
]);
// No recoil, survival/HP-trigger, lock or speed-changing item. Leftovers is
// inert before omitted end-of-turn effects; White Herb is allowed only when
// observed stages do not indicate an unresolved trigger, since the fixed-hit
// branch has no new stat drops. Assault Vest uses its separate adapter. Mega
// Stones are inert in the already-observed form, not new action options.
const SAFE_ITEMS=new Set(["","Assault Vest","Expert Belt","Charcoal","Mystic Water",
  "Magnet","Miracle Seed","Never-Melt Ice","Black Belt","Poison Barb","Soft Sand",
  "Sharp Beak","Twisted Spoon","Silver Powder","Hard Stone","Spell Tag",
  "Dragon Fang","Black Glasses","Metal Coat","Silk Scarf","Leftovers","White Herb"]);
const id=x=>typeof x==="string"?toID(x):"";
const fail=reason=>({ok:false,reason});
const completeSP=s=>s&&typeof s==="object"&&STATS.every(k=>Number.isInteger(s[k])&&s[k]>=0&&s[k]<=32)&&STATS.reduce((n,k)=>n+s[k],0)<=66;
function safeItem(item){
  if(item==="")return true;
  const dex=gen.items.get(id(item));
  return !!dex&&(SAFE_ITEMS.has(dex.name)||!!dex.megaStone);
}
function safeAbility(ability){return ability==="No Ability"||SAFE_ABILITIES.has(ability)&&!!gen.abilities.get(id(ability));}
function jointBuildFor(actor,mon,perspective,imported,context){
  if(!["p1","p2"].includes(perspective)||!["p1","p2"].includes(actor?.side)||!context||context.mechanics_context_complete===false)
    return fail("Incomplete recorded or unsupported build context.");
  const dex=gen.species.get(id(actor.species));
  if(!dex)return fail("Current species is absent from the pinned Champions catalog.");
  if(actor.side!==perspective)return {ok:true,build:{nature:"Serious",sp:{...ZERO},ability:"No Ability",item:"",gender:null,unburden:false,source:"neutral opponent"}};
  if(!mon||id(mon.species)!==dex.id||!(imported instanceof Map))
    return fail("A current matched imported active set is required; own reserve builds are not inferred.");
  let set=imported.get(dex.id),mega=false;
  if(!set&&dex.baseSpecies&&dex.name.includes("-Mega")){
    const base=imported.get(id(dex.baseSpecies));
    if(base&&id(base.species)===id(dex.baseSpecies)&&gen.items.get(id(base.item))?.megaStone?.[base.species]===dex.name){set=base;mega=true;}
  }
  if(!set||(!mega&&id(set.species)!==dex.id)||set.level!==50&&set.level!==undefined||!completeSP(set.sp)||!gen.natures.get(id(set.nature)))
    return fail("Every selected-side active set needs complete supplied level-50 nature and Stat Points, and an exact or compatible observed Mega form.");
  const observed=mon.observed||{};
  if(observed.ability_uncertain||observed.item_uncertain)return fail("Reported current item or ability is uncertain; mixed-build scenarios withheld.");
  const expectedAbility=mega?dex.abilities?.["0"]:set.ability;
  const ability=observed.ability||expectedAbility;
  const item=observed.item??set.item;
  // Never silently treat missing imported item or ability as absent, or accept
  // arbitrary labels. No Ability is a synthetic neutral opponent only.
  if(!ability||ability==="No Ability"||!safeAbility(ability)||typeof item!=="string"||!safeItem(item))
    return fail("A reported/imported item or ability is outside the safe mixed-build subset.");
  if(observed.item_lost_this_entry&&item!=="")return fail("Reported item-loss state conflicts with the assumed held item.");
  if(item==="White Herb"&&Object.values(actor.boosts||{}).some(stage=>stage<0)&&ability!=="Klutz")
    return fail("White Herb with a negative stage indicates an unresolved activation state.");
  const unburden=ability==="Unburden"&&item===""&&observed.item_lost_this_entry===true;
  return {ok:true,build:{nature:gen.natures.get(id(set.nature)).name,sp:Object.fromEntries(STATS.map(s=>[s,set.sp[s]])),
    ability,item,gender:set.gender??null,unburden,source:mega?"imported stats in observed compatible Mega form":"imported active stats",
    ability_source:observed.ability?"observed":mega?"observed form assumption":"imported assumption",
    item_source:observed.item!=null?"observed":"imported assumption"}};
}
function jointBuildPokemon(actor){
  const b=actor?.build;
  if(!b||!completeSP(b.sp)||!gen.natures.get(id(b.nature))||!safeAbility(b.ability)||!safeItem(b.item))return null;
  const dex=gen.species.get(id(actor.species));if(!dex)return null;
  return new Pokemon(gen,dex.name,{level:50,nature:b.nature,evs:{...b.sp},ability:b.ability,item:b.item,
    ...(b.gender?{gender:b.gender}:{}),boosts:{...actor.boosts},status:actor.status||"",abilityOn:b.unburden===true});
}
function jointBuildSpeed(actor,context){
  try{
    const p=jointBuildPokemon(actor),b=actor?.build;if(!p||!context||context.mechanics_context_complete===false)return null;
    const stage=actor.boosts?.spe;if(!Number.isInteger(stage)||stage< -6||stage>6)return null;
    const state=b.source==="neutral opponent"?null:{ability:b.ability,item:b.item,ability_source:b.ability_source,item_source:b.item_source,unburden:b.unburden};
    const modifiers=conditionalSpeedModifiers(actor,state,context,actor.side);
    if(!modifiers.available)return null;
    const fixed=chainMods(modifiers.modifiers.filter(m=>m.name!=="Paralysis").map(m=>m.multiplier*4096),410,131172);
    const speed=Math.floor(pokeRound(getModifiedStat(p.rawStats.spe,stage,gen)*fixed/4096)*modifiers.paralysis);
    // Generation-0 reference's clipping at high values is unverified in-game.
    return Number.isSafeInteger(speed)&&speed>=1&&speed<=999?speed:null;
  }catch{return null;}
}
function jointBuildDamage(a,d,move,field){
  try{
    if(a?.gen?.num!==0||d?.gen?.num!==0||!safeAbility(a.ability)||!safeAbility(d.ability)||!safeItem(a.item??"")||!safeItem(d.item??"")||
       !move||move.named("Fake Out")||!(JOINT_DIRECT.has(id(move.name))||JOINT_SPREAD.has(id(move.name)))||!field||field.isMagicRoom||field.isWonderRoom||field.isGravity)return null;
    // The caller already restricts the move allowlist, supported field effects,
    // and current form. AV has an additional independent defensive guard.
    return calculateWithDefenseItem(gen,a,d,move,field);
  }catch{return null;}
}
module.exports={jointBuildFor,jointBuildPokemon,jointBuildSpeed,jointBuildDamage,SAFE_ABILITIES,SAFE_ITEMS};

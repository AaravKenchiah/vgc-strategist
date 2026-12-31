"use strict";
// Isolated stage-indexed special-damage table. Not wired into replay
// decisions, joint scenarios, mixed builds, Snarl, or public ranking.
const {Pokemon,Move,Field,calculate,toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");

const MODE="stage-indexed-neutral-special-v1";
const SUPPORTED_MOVE="Aura Sphere";
const STAGE_MIN=-6,STAGE_MAX=6;
const TABLE_SHAPE=Object.freeze({spa_stages:13,spd_stages:13,cells:169,stage_min:STAGE_MIN,stage_max:STAGE_MAX});
const ZERO=Object.freeze({hp:0,atk:0,def:0,spa:0,spd:0,spe:0});
const LIMITS=Object.freeze({hp:1000,damage:10000,rolls:32});
const ASSUMPTIONS=Object.freeze([
  "Internal neutral table only: level 50, Serious nature, zero Stat Points, no held items or abilities, empty doubles field.",
  "Each cell is the exact pinned Champions calculator roll set for one attacker Sp. Atk stage and one recipient Sp. Def stage, including ordinary and critical hits. Lookup selects that row; it does not interpolate.",
  "This adapter is not wired into the replay decision path, joint-action engine, mixed imported builds, Snarl, or public ranking. Existing pre-turn damage rolls stay unchanged.",
  "Results are conditional damage rolls under the stated assumptions, not legal-action reconstruction or a ranking of moves."
]);
const isInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const unavailable=reason=>({available:false,mode:MODE,reason,wired_into_replay_decision_path:false});
const emptyList=x=>Array.isArray(x)&&x.length===0;
function verifiedAuraSphere(move){
  return !!move&&move.id==="aurasphere"&&move.name==="Aura Sphere"&&move.category==="Special"&&
    move.type==="Fighting"&&move.basePower===80&&(move.priority??0)===0&&
    (move.target==null||move.target==="any"||move.target==="normal")&&
    (move.secondaries==null||move.secondaries===false);
}
function neutralSpecies(entry){
  if(!object(entry)||typeof entry.species!=="string"||!entry.species)return null;
  const extra=Object.keys(entry).filter(k=>k!=="species");
  if(extra.length)return null;
  const id=toID(entry.species),dex=gen.species.get(id);
  return dex?dex.name:null;
}
function emptyContext(context){
  if(!object(context)||context.mechanics_context_complete===false)return false;
  if(!(context.weather===null||context.weather===""||context.weather===" "))return false;
  if(!emptyList(context.field_effects))return false;
  const sides=context.side_effects;
  return object(sides)&&emptyList(sides.p1)&&emptyList(sides.p2)&&
    Object.keys(context).every(k=>["weather","field_effects","side_effects","mechanics_context_complete"].includes(k));
}
function makeMon(species,spa,spd){
  return new Pokemon(gen,species,{level:50,nature:"Serious",ability:"No Ability",item:"",evs:{...ZERO},
    boosts:{atk:0,def:0,spa,spd,spe:0}});
}
function rollsFor(attacker,defender,spa,spd){
  const field=new Field({gameType:"Doubles"});
  const rolls=[];
  for(const critical of [false,true]){
    const result=calculate(gen,makeMon(attacker,spa,0),makeMon(defender,0,spd),
      new Move(gen,SUPPORTED_MOVE,{isCrit:critical}),field);
    if(!result)return null;
    const values=Array.isArray(result.damage)?result.damage:[result.damage];
    if(!values.length||!values.every(v=>isInt(v,0,LIMITS.damage)))return null;
    if(values.some(x=>x>0)&&!!result.rawDesc?.isCritical!==critical)return null;
    rolls.push(...values);
  }
  const distinct=[...new Set(rolls)].sort((a,b)=>a-b);
  return distinct.length<=LIMITS.rolls?distinct:null;
}
function validTable(table){
  return object(table)&&table.available===true&&table.mode===MODE&&Array.isArray(table.cells)&&
    table.cells.length===TABLE_SHAPE.spa_stages;
}
function buildStageSpecialDamageTable(input){
  if(!object(input)||input.mode!==MODE)return unavailable("Use stage-indexed-neutral-special-v1 mode.");
  if(input.neutral_confirmed!==true)return unavailable("Confirm the neutral no-item/no-ability assumptions.");
  if(input.fixed_field_confirmed!==true)return unavailable("Confirm the empty fixed field; field changes are unsupported.");
  if(input.move!==SUPPORTED_MOVE||!verifiedAuraSphere(gen.moves.get("aurasphere")))
    return unavailable("Only verified neutral Aura Sphere is supported.");
  const attacker=neutralSpecies(input.attacker),defender=neutralSpecies(input.defender);
  if(!attacker||!defender)return unavailable("Supply catalog species only; mixed builds, items and abilities are unsupported.");
  if(!emptyContext(input.context))return unavailable("Unsupported or incomplete field context.");
  const cells=[];
  try{
    for(let spa=STAGE_MIN;spa<=STAGE_MAX;spa++){
      const row=[];
      for(let spd=STAGE_MIN;spd<=STAGE_MAX;spd++){
        const rolls=rollsFor(attacker,defender,spa,spd);
        if(!rolls)return unavailable("Pinned calculator rolls were unavailable for a stage pair.");
        row.push(Object.freeze({attacker_spa:spa,recipient_spd:spd,rolls:Object.freeze(rolls),
          immune:rolls.length===1&&rolls[0]===0}));
      }
      cells.push(Object.freeze(row));
    }
  }catch{
    return unavailable("Pinned calculator rejected a stage pair.");
  }
  return Object.freeze({
    available:true,mode:MODE,move:SUPPORTED_MOVE,attacker,defender,
    table_shape:TABLE_SHAPE,cells:Object.freeze(cells),
    wired_into_replay_decision_path:false,assumptions:ASSUMPTIONS
  });
}
function lookupStageSpecialDamage(table,attackerSpa,recipientSpd){
  if(!validTable(table))return unavailable("Supply a completed stage-indexed damage table.");
  if(!isInt(attackerSpa,STAGE_MIN,STAGE_MAX)||!isInt(recipientSpd,STAGE_MIN,STAGE_MAX))
    return unavailable("Lookup requires exact integer Sp. Atk and Sp. Def stages from -6 to +6.");
  const cell=table.cells[attackerSpa-STAGE_MIN]?.[recipientSpd-STAGE_MIN];
  if(!cell||cell.attacker_spa!==attackerSpa||cell.recipient_spd!==recipientSpd)
    return unavailable("Stage row is missing from the bounded table.");
  return Object.freeze({
    available:true,mode:MODE,attacker_spa:attackerSpa,recipient_spd:recipientSpd,
    rolls:cell.rolls,immune:cell.immune,interpolated:false,
    wired_into_replay_decision_path:false
  });
}
function remainingHpOutcomes(hp,rolls){
  if(!isInt(hp,1,LIMITS.hp))return unavailable("Current HP must be an exact positive integer.");
  if(!Array.isArray(rolls)||!rolls.length||!rolls.every(v=>isInt(v,0,LIMITS.damage)))
    return unavailable("Remaining HP requires exact integer damage rolls.");
  return Object.freeze({
    available:true,mode:MODE,
    remaining_hp:Object.freeze([...new Set(rolls.map(d=>Math.max(0,hp-d)))].sort((a,b)=>a-b))
  });
}
function currentStagesFromPrefix(prefix){
  if(!object(prefix))return unavailable("Supply a current-stage prefix snapshot.");
  if(prefix.scope!=="current")return unavailable("Only the current prefix may supply lookup stages.");
  if(["later_turn","future","events","end","winner","post_turn"].some(k=>Object.hasOwn(prefix,k)))
    return unavailable("Future or later-turn prefix fields are refused.");
  if(!Object.keys(prefix).every(k=>["scope","turn","attacker_spa","recipient_spd"].includes(k)))
    return unavailable("Current prefix contains unsupported fields.");
  if(!isInt(prefix.turn,1,1000))return unavailable("Current prefix needs an exact turn number.");
  if(!isInt(prefix.attacker_spa,STAGE_MIN,STAGE_MAX)||!isInt(prefix.recipient_spd,STAGE_MIN,STAGE_MAX))
    return unavailable("Current prefix stages must be exact integers from -6 to +6.");
  return Object.freeze({
    available:true,mode:MODE,scope:"current",turn:prefix.turn,
    attacker_spa:prefix.attacker_spa,recipient_spd:prefix.recipient_spd
  });
}
function compareStaleAndCurrent(table,prior,current){
  if(!object(prior)||!object(current))return unavailable("Supply prior and current stage pairs.");
  const stale=lookupStageSpecialDamage(table,prior.attacker_spa,prior.recipient_spd);
  const now=lookupStageSpecialDamage(table,current.attacker_spa,current.recipient_spd);
  if(!stale.available)return stale;
  if(!now.available)return now;
  return Object.freeze({
    available:true,mode:MODE,stale,current:now,
    stale_matches_current:JSON.stringify(stale.rolls)===JSON.stringify(now.rolls),
    wired_into_replay_decision_path:false
  });
}
module.exports={
  MODE,TABLE_SHAPE,STAGE_MIN,STAGE_MAX,SUPPORTED_MOVE,ASSUMPTIONS,
  buildStageSpecialDamageTable,lookupStageSpecialDamage,remainingHpOutcomes,
  currentStagesFromPrefix,compareStaleAndCurrent
};

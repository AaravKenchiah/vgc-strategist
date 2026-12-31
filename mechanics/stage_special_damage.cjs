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
const BUILD_KEYS=Object.freeze(["mode","scope","turn","neutral_confirmed","fixed_field_confirmed","attacker","defender","move","context"]);
const CONTEXT_KEYS=Object.freeze(["weather","field_effects","side_effects"]);
const SIDE_KEYS=Object.freeze(["p1","p2"]);
const TRUSTED_TABLES=new WeakSet();
const ASSUMPTIONS=Object.freeze([
  "Internal neutral table only: level 50, Serious nature, zero Stat Points, no held items or abilities, empty doubles field.",
  "Each cell is the exact pinned Champions calculator roll set for one attacker Sp. Atk stage and one recipient Sp. Def stage, including ordinary and critical hits. Lookup selects that row; it does not interpolate.",
  "Lookup accepts only a table branded by this builder. Cloned, forged or mutated tables are refused.",
  "This adapter is not wired into the replay decision path, joint-action engine, mixed imported builds, Snarl, or public ranking. Existing pre-turn damage rolls stay unchanged.",
  "compareStaleAndCurrent is a diagnostic roll comparison, not a ranking. currentStagesFromPrefix validates a caller-marked snapshot only; it is not proof of an observed replay prefix.",
  "Results are conditional damage rolls under the stated assumptions, not legal-action reconstruction or a ranking of moves."
]);
const isInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const unavailable=reason=>({available:false,mode:MODE,reason,wired_into_replay_decision_path:false});
function ownKeysExact(value,allowed,required=allowed){
  if(!object(value)||Object.getPrototypeOf(value)!==Object.prototype)return false;
  const keys=Reflect.ownKeys(value);
  if(keys.some(k=>typeof k!=="string"||!allowed.includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,k),"value")))return false;
  return required.every(k=>Object.hasOwn(value,k));
}
function denseArray(value,min,max){
  if(!Array.isArray(value)||value.length<min||value.length>max)return false;
  for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i))return false;
  return Reflect.ownKeys(value).every(k=>k==="length"||(typeof k==="string"&&/^(0|[1-9]\d*)$/.test(k)&&Number(k)<value.length));
}
function denseRolls(rolls){
  if(!denseArray(rolls,1,LIMITS.rolls)||Object.getPrototypeOf(rolls)!==Array.prototype)return null;
  if(!rolls.every(v=>isInt(v,0,LIMITS.damage)))return null;
  return rolls;
}
function verifiedMove(name){
  if(name!==SUPPORTED_MOVE&&name!=="Dragon Pulse")return false;
  const [id,type,power]=name===SUPPORTED_MOVE?["aurasphere","Fighting",80]:["dragonpulse","Dragon",85];
  const move=gen.moves.get(id);
  return !!move&&move.id===id&&move.name===name&&move.category==="Special"&&
    move.type===type&&move.basePower===power&&(move.priority??0)===0&&
    (move.target==null||move.target==="any"||move.target==="normal")&&
    (move.secondaries==null||move.secondaries===false);
}
function neutralSpecies(entry){
  if(!ownKeysExact(entry,["id","slot","species"])||
    typeof entry.id!=="string"||!/^[A-Za-z0-9_-]{1,48}$/.test(entry.id)||
    typeof entry.slot!=="string"||!/^p[12][ab]$/.test(entry.slot)||
    typeof entry.species!=="string"||!entry.species)return null;
  const dex=gen.species.get(toID(entry.species));
  return dex?.name===entry.species?dex.name:null;
}
function emptyContext(context){
  if(!ownKeysExact(context,[...CONTEXT_KEYS,"mechanics_context_complete"],CONTEXT_KEYS))return false;
  if(Object.hasOwn(context,"mechanics_context_complete")&&context.mechanics_context_complete!==true)return false;
  if(!(context.weather===null||context.weather===""||context.weather===" "))return false;
  if(!denseArray(context.field_effects,0,0))return false;
  const sides=context.side_effects;
  return ownKeysExact(sides,SIDE_KEYS)&&denseArray(sides.p1,0,0)&&denseArray(sides.p2,0,0);
}
function makeMon(species,spa,spd){
  return new Pokemon(gen,species,{level:50,nature:"Serious",ability:"No Ability",item:"",evs:{...ZERO},
    boosts:{atk:0,def:0,spa,spd,spe:0}});
}
function rollsFor(attacker,defender,move,spa,spd){
  const field=new Field({gameType:"Doubles"});
  const rolls=[];
  for(const critical of [false,true]){
    const result=calculate(gen,makeMon(attacker,spa,0),makeMon(defender,0,spd),
      new Move(gen,move,{isCrit:critical}),field);
    if(!result)return null;
    const values=Array.isArray(result.damage)?result.damage:[result.damage];
    if(!denseRolls(values))return null;
    if(values.some(x=>x>0)&&!!result.rawDesc?.isCritical!==critical)return null;
    rolls.push(...values);
  }
  const distinct=[...new Set(rolls)].sort((a,b)=>a-b);
  return denseRolls(distinct);
}
function validTable(table){
  return object(table)&&TRUSTED_TABLES.has(table);
}
function validateAction(input){
  if(!ownKeysExact(input,BUILD_KEYS)||input.mode!==MODE)return unavailable("Use stage-indexed-neutral-special-v1 mode with exact supported fields.");
  if(input.scope!=="current"||!isInt(input.turn,1,1000))return unavailable("Supply the exact current turn.");
  if(input.neutral_confirmed!==true)return unavailable("Confirm the neutral no-item/no-ability assumptions.");
  if(input.fixed_field_confirmed!==true)return unavailable("Confirm the empty fixed field; field changes are unsupported.");
  const move=input.move;
  if(!verifiedMove(move))
    return unavailable("Only verified neutral Aura Sphere and Dragon Pulse are supported.");
  const attacker=neutralSpecies(input.attacker),defender=neutralSpecies(input.defender);
  if(!attacker||!defender)return unavailable("Supply catalog species only; mixed builds, items and abilities are unsupported.");
  if(!emptyContext(input.context))return unavailable("Unsupported or incomplete field context.");
  if(input.attacker.id===input.defender.id||input.attacker.slot.slice(0,2)===input.defender.slot.slice(0,2))
    return unavailable("Supply distinct actors in opposing active slots.");
  return {available:true,move,attacker,defender,turn:input.turn,
    attacker_id:input.attacker.id,attacker_slot:input.attacker.slot,
    defender_id:input.defender.id,defender_slot:input.defender.slot};
}
function buildStageSpecialDamageTable(input){
  const action=validateAction(input);
  if(!action.available)return action;
  const {move,attacker,defender}=action;
  const cells=[];
  try{
    for(let spa=STAGE_MIN;spa<=STAGE_MAX;spa++){
      const row=[];
      for(let spd=STAGE_MIN;spd<=STAGE_MAX;spd++){
        const rolls=rollsFor(attacker,defender,move,spa,spd);
        if(!rolls)return unavailable("Pinned calculator rolls were unavailable for a stage pair.");
        row.push(Object.freeze({attacker_spa:spa,recipient_spd:spd,rolls:Object.freeze([...rolls]),
          immune:rolls.length===1&&rolls[0]===0}));
      }
      cells.push(Object.freeze(row));
    }
  }catch{
    return unavailable("Pinned calculator rejected a stage pair.");
  }
  const table=Object.freeze({
    ...action,mode:MODE,
    table_shape:TABLE_SHAPE,cells:Object.freeze(cells),
    wired_into_replay_decision_path:false,assumptions:ASSUMPTIONS
  });
  TRUSTED_TABLES.add(table);
  return table;
}
function lookupStageSpecialDamage(table,attackerSpa,recipientSpd,expected){
  if(!validTable(table))return unavailable("Supply a builder-generated stage-indexed damage table.");
  const action=validateAction(expected);
  if(!action.available)return action;
  if(Object.keys(action).some(key=>table[key]!==action[key]))
    return unavailable("Table does not match the expected current action.");
  if(!isInt(attackerSpa,STAGE_MIN,STAGE_MAX)||!isInt(recipientSpd,STAGE_MIN,STAGE_MAX))
    return unavailable("Lookup requires exact integer Sp. Atk and Sp. Def stages from -6 to +6.");
  const cell=table.cells[attackerSpa-STAGE_MIN][recipientSpd-STAGE_MIN];
  return Object.freeze({
    available:true,mode:MODE,attacker_spa:attackerSpa,recipient_spd:recipientSpd,
    rolls:cell.rolls,immune:cell.immune===true,interpolated:false,
    wired_into_replay_decision_path:false
  });
}
function remainingHpOutcomes(hp,rolls){
  if(!isInt(hp,1,LIMITS.hp))return unavailable("Current HP must be an exact positive integer.");
  const verified=denseRolls(rolls);
  if(!verified)return unavailable("Remaining HP requires 1 to 32 dense nonnegative integer damage rolls.");
  return Object.freeze({
    available:true,mode:MODE,
    remaining_hp:Object.freeze([...new Set(verified.map(d=>Math.max(0,hp-d)))].sort((a,b)=>a-b))
  });
}
function currentStagesFromPrefix(prefix){
  if(!object(prefix))return unavailable("Supply a current-stage prefix snapshot.");
  if(["later_turn","future","events","end","winner","post_turn"].some(k=>Object.hasOwn(prefix,k)))
    return unavailable("Future or later-turn prefix fields are refused.");
  if(!ownKeysExact(prefix,["scope","turn","attacker_spa","recipient_spd"]))
    return unavailable("Current prefix contains unsupported fields.");
  if(prefix.scope!=="current")return unavailable("Only the current prefix may supply lookup stages.");
  if(!isInt(prefix.turn,1,1000))return unavailable("Current prefix needs an exact turn number.");
  if(!isInt(prefix.attacker_spa,STAGE_MIN,STAGE_MAX)||!isInt(prefix.recipient_spd,STAGE_MIN,STAGE_MAX))
    return unavailable("Current prefix stages must be exact integers from -6 to +6.");
  return Object.freeze({
    available:true,mode:MODE,scope:"current",turn:prefix.turn,
    attacker_spa:prefix.attacker_spa,recipient_spd:prefix.recipient_spd,
    caller_marked_snapshot:true,observed_replay_prefix:false
  });
}
function compareStaleAndCurrent(table,prior,current,expected){
  if(![prior,current].every(pair=>ownKeysExact(pair,["attacker_spa","recipient_spd"])))return unavailable("Supply prior and current stage pairs.");
  const stale=lookupStageSpecialDamage(table,prior.attacker_spa,prior.recipient_spd,expected);
  const now=lookupStageSpecialDamage(table,current.attacker_spa,current.recipient_spd,expected);
  if(!stale.available)return stale;
  if(!now.available)return now;
  return Object.freeze({
    available:true,mode:MODE,stale,current:now,diagnostic:true,
    stale_matches_current:JSON.stringify(stale.rolls)===JSON.stringify(now.rolls),
    wired_into_replay_decision_path:false
  });
}
module.exports={
  MODE,TABLE_SHAPE,STAGE_MIN,STAGE_MAX,SUPPORTED_MOVE,ASSUMPTIONS,
  buildStageSpecialDamageTable,lookupStageSpecialDamage,remainingHpOutcomes,
  currentStagesFromPrefix,compareStaleAndCurrent
};

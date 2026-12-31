"use strict";
// A slot is an occurrence only within one uninterrupted opening. Never use
// these records as persistent roster IDs or as post-switch battle state.
const {gen}=require("./review_catalog.cjs");
const {toID}=require("@smogon/calc");
const openingTables=new WeakMap();
const bindings=new WeakMap(),pending=new WeakMap();
const slots=["p1a","p1b","p2a","p2b"];
const stage=n=>Number.isInteger(n)&&n>=-6&&n<=6;

function captureOpening(turn,evidence,sheets){
  if(turn.turn!==1||turn.start_context.uninterrupted_opening!==true||
    turn.start_context.mechanics_context_complete!==true||Object.keys(turn.start).length!==4)return;
  const snapshot={},occupants={};
  for(const slot of slots){
    const mon=turn.start[slot],species=mon?.species,team=sheets?.[slot.slice(0,2)];
    occupants[slot]=mon;
    if(typeof species!=="string"||gen.species.get(toID(species))?.name!==species||
      mon.fainted!==false||mon.observed?.entry_turn!==1||!Array.isArray(team)||team.length!==6||
      team.some(m=>typeof m?.species!=="string"||gen.species.get(toID(m.species))?.name!==m.species||
        /^(zoroark|zorua)/.test(toID(m.species))||(m.ability!=null&&(typeof m.ability!=="string"||toID(m.ability)==="illusion")))||
      new Set(team.map(m=>toID(m.species))).size!==6||
      !team.some(m=>m.species===species))return;
    const {spa,spd}=mon.boosts??{};
    if(!Object.hasOwn(mon.boosts??{},"spa")||!Object.hasOwn(mon.boosts??{},"spd")||
      !stage(spa)||!stage(spd)||Object.values(snapshot).some(a=>
      a.slot.slice(0,2)===slot.slice(0,2)&&a.species===species))return;
    const preview_index=team.findIndex(m=>m.species===species);
    snapshot[slot]=Object.freeze({slot,preview_index,species,spa,spd});
  }
  bindings.set(evidence,{turn,occupants,snapshot:Object.freeze(snapshot)});
  return true;
}

// Only the replay adapter hands off an opening. A JSON scenario cannot
// request one, and a repeated comparison must produce fresh evidence.
function bindOpening(input,turn,evidence){
  const binding=bindings.get(evidence);
  if(!binding||binding.turn!==turn)return;
  bindings.delete(evidence);
  pending.set(input,{turn,evidence,binding});
}

function normalizeOpening(actors,input){
  const prefix=pending.get(input);
  if(!prefix)return null;
  pending.delete(input);
  const {turn,evidence,binding}=prefix;
  if(turn.turn!==1||turn.start_context?.uninterrupted_opening!==true||
    turn.start_context.mechanics_context_complete!==true||actors.length!==4||evidence.actors.length!==4)return null;
  for(const slot of slots){
    const a=binding.snapshot[slot],mon=turn.start[slot];
    if(mon!==binding.occupants[slot]||mon?.species!==a.species||mon.observed?.entry_turn!==1||mon.fainted!==false||
      mon.boosts?.spa!==a.spa||mon.boosts?.spd!==a.spd||
      !input.roster.some(x=>x.id===slot&&x.slot===slot&&x.species===a.species)||
      !actors.some(x=>x.id===slot&&x.slot===slot&&x.side===slot.slice(0,2))||
      !evidence.actors.some(x=>x.slot===slot&&x.species===a.species))return null;
  }
  if(cleanOpening(turn,evidence.actors))openingTables.set(binding.snapshot,new Map());
  return binding.snapshot;
}

function cleanOpening(turn,actors){
  // Restrict execution to the neutral adapter's empty-field, no-status
  // hypothesis. Never interpret an unknown item or ability as a reveal.
  const c=turn.start_context;
  return c.weather===null&&Array.isArray(c.field_effects)&&c.field_effects.length===0&&
    Array.isArray(c.mechanics_context_gaps)&&c.mechanics_context_gaps.length===0&&Object.keys(c.side_effects??{}).length===2&&
    ["p1","p2"].every(side=>Array.isArray(c.side_effects[side])&&c.side_effects[side].length===0)&&
    actors.every(a=>a.item_source==="unknown"&&a.ability_source==="unknown")&&
    slots.every(slot=>{
      const m=turn.start[slot];
      return m.status===null&&m.observed.item===null&&m.observed.ability===null&&
        m.observed.ability_uncertain===false&&!m.observed.item_uncertain&&m.observed.item_lost_this_entry===false&&
        ["atk","def","spe","accuracy","evasion"].every(k=>m.boosts[k]===0);
    });
}

// Undefined means this opening is outside the consumer's scope. Null
// means an eligible action failed verification and must stop the scenario.
function firstSpecialRolls(opening,actors,action){
  const tables=openingTables.get(opening);
  if(!tables)return undefined;
  const a=opening[action.slot],d=opening[action.target_slot];
  if(!a||!d||actors[action.actor].slot!==a.slot||actors[action.target].slot!==d.slot)return null;
  const stage=require("./stage_special_damage.cjs");
  const member=m=>({id:m.slot.slice(0,2)+"_"+m.preview_index,slot:m.slot,species:m.species});
  const expected={mode:stage.MODE,scope:"current",turn:1,move:action.move,
    neutral_confirmed:true,fixed_field_confirmed:true,attacker:member(a),defender:member(d),
    context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}};
  const key=action.move+":"+a.slot+":"+d.slot;
  if(!tables.has(key))tables.set(key,stage.buildStageSpecialDamageTable(expected));
  const row=stage.lookupStageSpecialDamage(tables.get(key),a.spa,d.spd,expected);
  return row.available?row.rolls:null;
}
module.exports={cleanOpening,isCleanOpening:opening=>openingTables.has(opening),captureOpening,bindOpening,normalizeOpening,firstSpecialRolls};

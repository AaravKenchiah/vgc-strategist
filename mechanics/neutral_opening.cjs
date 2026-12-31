"use strict";
// A slot is an occurrence only within one uninterrupted opening. Never use
// these records as persistent roster IDs or as post-switch battle state.
const {gen}=require("./review_catalog.cjs");
const {toID}=require("@smogon/calc");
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
  return binding.snapshot;
}
module.exports={captureOpening,bindOpening,normalizeOpening};

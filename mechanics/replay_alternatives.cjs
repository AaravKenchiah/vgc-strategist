"use strict";
// Original, deliberately limited post-battle decision review. This module
// compares conditional hit ranges; it does not infer action legality or simulate
// either player's joint turn from incomplete public information.
const {toID}=require("@smogon/calc");
const {DIRECT}=require("./alternatives.cjs");

const MODE="conditional-same-target";
const KNOWN=new Set(["imported team","team sheet","earlier observed"]);
const CHOICE=new Set(["choiceband","choicespecs","choicescarf"]);
const ASSUMPTIONS=Object.freeze([
  "Only moves known from the imported roster, team sheet or earlier replay observations are treated as candidate options. Current-turn revelations are excluded.",
  "Ranges compare a single direct hit on the same target under the same assumed starting build and form. They are not move rankings or probabilities of winning.",
  "Known restrictions and reported Choice-held actors are excluded where eligibility or lock state is uncertain.",
  "Unknown opposing stats, items, abilities and replay HP precision can change damage. Displayed HP is compared to conditional percentages, not an exact knockout threshold.",
  "All damage comparisons assume the move executes and hits, with the state and target held fixed. Accuracy, retaliation, secondary effects, recoil, switches, retargeting, eligibility and end-of-turn effects are not evaluated.",
  "Mega scenarios are separate stone-conditioned previews, not a claim that Mega Evolution is available. Spread comparisons describe only the named target, not combined or ally damage.",
  "Protection checks use recorded incoming attacks retrospectively. They do not predict that the opponent would choose the same action in a different line; they assume legal, successful protection before the hit and no bypass."
]);
const validSlot=s=>typeof s==="string"&&/^p[12][ab]$/.test(s);
const id=s=>typeof s==="string"?toID(s):"";
const validHp=x=>typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=1;
const opposite=s=>s==="p1"?"p2":"p1";
const alive=(m)=>m&&m.fainted!==true&&m.hp_fraction!==0&&id(m.species);
const validRange=r=>r&&Number.isSafeInteger(r.min_hp)&&Number.isSafeInteger(r.max_hp)&&
   Number.isSafeInteger(r.target_max_hp)&&r.target_max_hp>0&&r.min_hp>=0&&r.max_hp>=r.min_hp;
const known=o=>o&&KNOWN.has(o.source)&&!o.restriction&&!o.unavailable;
const rangeView=r=>({min:r.min_hp/r.target_max_hp*100,max:r.max_hp/r.target_max_hp*100,
   min_hp:r.min_hp,max_hp:r.max_hp,effective_type:r.effective_type??null});
const threshold=(r,hp)=>!validHp(hp)?"unknown":
   r.max<hp*100?"below":r.min>=hp*100?"at_or_above":"overlap";
const speedView=s=>Number.isSafeInteger(s?.min)&&Number.isSafeInteger(s?.max)&&s.min>0&&s.max>=s.min
  ?{min:s.min,max:s.max}:null;

function resolveTarget(row,start,opp){
  if(row.slot!=null){
    if(!validSlot(row.slot)||!row.slot.startsWith(opp)||!alive(start[row.slot])||
      id(start[row.slot].species)!==id(row.species))return null;
    return row.slot;
  }
  // Older rows omitted slot. Do not guess from species when there are two matches.
  const matches=Object.keys(start).filter(slot=>validSlot(slot)&&slot.startsWith(opp)&&
    alive(start[slot])&&id(start[slot].species)===id(row.species));
  return matches.length===1?matches[0]:null;
}
function buildReplayAlternatives(turn,mechanicsRow,perspective){
  const unavailable=reason=>({available:false,mode:MODE,assumptions:ASSUMPTIONS,groups:[],protection_checks:[],reason});
  if(!["p1","p2"].includes(perspective)||!turn?.start||turn.turn!==mechanicsRow?.turn||
    !Array.isArray(mechanicsRow?.choices))return unavailable("No aligned turn-start mechanics evidence.");
  if(turn.start_context?.mechanics_context_complete===false)
    return unavailable("An unresolved recorded battle effect is present at turn start; conditional comparisons are withheld.");
  const opp=opposite(perspective),start=turn.start,groups=new Map(),protectors=new Map();
  const boards=new Map((mechanicsRow.boards||[]).map(b=>[b.slot,b]));
  for(const actor of mechanicsRow.choices){
    if(!validSlot(actor.slot)||!actor.slot.startsWith(perspective)||!alive(start[actor.slot])||
      id(actor.species)!==id(start[actor.slot].species))continue;
    const board=boards.get(actor.slot);
    // A held Choice item may mean a different action is unavailable. Even if
    // mechanics rows omit a restriction, do not compare such actors.
    if(CHOICE.has(id(board?.battle_state?.item)))continue;
    const actorSpeed=speedView(board?.speed);
    for(const o of actor.options||[]){
      if(!known(o)||!id(o.name))continue;
      if(id(o.name)==="protect"&&o.category==="Status")protectors.set(actor.slot,actor.species);
      if(!["Physical","Special"].includes(o.category))continue;
      for(const t of o.targets||[]){
        const targetSlot=resolveTarget(t,start,opp);
        if(!targetSlot)continue;
        const hp=validHp(start[targetSlot].hp_fraction)?start[targetSlot].hp_fraction:null;
        for(const [form,damage,formSpecies,speed] of [
          ["current",t.damage,actor.species,actorSpeed],
          ["mega",t.mega_damage,t.mega_species,speedView(board?.mega_preview?.speed)]
        ]){
          if(!id(formSpecies)||!validRange(damage))continue;
          if(form==="mega"&&id(board?.mega_preview?.species)!==id(formSpecies))continue;
          const scenario=damage.scenario??"Neutral zero-SP scenario";
          const key=JSON.stringify([actor.slot,targetSlot,form,id(formSpecies),damage.target_max_hp,scenario]);
          if(!groups.has(key))groups.set(key,{actor_slot:actor.slot,actor:formSpecies,target_slot:targetSlot,
            target:start[targetSlot].species,form,target_hp_fraction:hp,target_scenario_max_hp:damage.target_max_hp,
            scenario,actor_speed:speed,target_speed:speedView(boards.get(targetSlot)?.speed),candidates:[]});
          const g=groups.get(key);
          if(g.candidates.some(c=>id(c.move)===id(o.name)))continue;
          const view=rangeView(damage);
          g.candidates.push({move:o.name,source:o.source,base_priority:Number.isInteger(o.priority)?o.priority:null,
            spread:o.spread===true,ally_risk:o.ally_risk===true,damage:view,threshold:threshold(view,hp)});
        }
      }
    }
  }
  const comparable=[...groups.values()].filter(g=>g.candidates.length>=2);
  for(const g of comparable){
    g.separated_damage=[];
    for(const a of g.candidates)for(const b of g.candidates){
      if(a.damage.min_hp>b.damage.max_hp)g.separated_damage.push({higher:a.move,lower:b.move});
    }
  }
  const checks=[];
  for(const row of mechanicsRow.incoming||[]){
    if(!validSlot(row.attacker_slot)||!row.attacker_slot.startsWith(opp)||
      !protectors.has(row.defender_slot)||id(row.defender)!==id(protectors.get(row.defender_slot))||
      !DIRECT.has(id(row.move))||row.unavailable||!Array.isArray(row.scenarios))continue;
    // This does not imply the action was legally selectable, nor that the same
    // opponent action would occur. Require a specifically observed incoming hit.
    if(row.observed_critical!==true&&row.observed_critical!==false)continue;
    const scenarios=row.scenarios.flatMap(s=>{
      const normal=validRange(s.normal)?rangeView(s.normal):null;
      const critical=validRange(s.critical)?rangeView(s.critical):null;
      return normal||critical?[{label:s.label,normal,critical}]:[];
    });
    if(!scenarios.length)continue;
    checks.push({actor_slot:row.defender_slot,actor:row.defender,attacker_slot:row.attacker_slot,
      attacker:row.attacker,move:row.move,observed_critical:row.observed_critical,
      state_basis:row.state_basis,scenarios,
      assumption:"If this Pokémon could legally select Protect, successfully activated it before this directed hit, and no bypass applied, that supported direct hit would be blocked. This is not an asserted better move."});
  }
  if(!comparable.length&&!checks.length)
    return unavailable("No two supported pre-turn known damage scenarios share the same target/build, and no supported observed hit has a pre-turn known Protect option.");
  return {available:true,mode:MODE,assumptions:ASSUMPTIONS,groups:comparable,protection_checks:checks};
}
module.exports={buildReplayAlternatives,MODE};

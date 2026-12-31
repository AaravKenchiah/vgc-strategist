"use strict";
// Pure post-processing of one exact conditional scenario result. This does not
// simulate, rank actions, align random draws, or aggregate opponent responses.
const {toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {JOINT_DIRECT,NEUTRAL_DIRECT,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,NEUTRAL_SPEED_DIRECT}=require("./replay_moves.cjs");
const MAX=Object.freeze({choices:16,profiles:64,hp:6000,ko:6});
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const opaqueId=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,48}$/.test(x);
const slot=x=>typeof x==="string"&&/^p[12][ab]$/.test(x);
const side=x=>x==="p1"||x==="p2";
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const common=["kind","slot","actor_id"],moveFields=[...common,"move","effective_priority"];
const exactKeys=(a,keys)=>Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
const distinct=xs=>new Set(xs).size===xs.length;
function profileKey(actions,own){
  if(!side(own)||!Array.isArray(actions)||actions.length<1||actions.length>2||
    !actions.every(a=>object(a)&&slot(a.slot)&&a.slot.startsWith(own)&&opaqueId(a.actor_id))||
    !distinct(actions.map(a=>a.slot))||!distinct(actions.map(a=>a.actor_id)))return null;
  const entrants=actions.filter(a=>a.kind==="switch").map(a=>a.entrant_id);
  if(!distinct(entrants)||entrants.some(id=>actions.some(a=>a.actor_id===id)))return null;
  // Public actions already have engine-verified moves/targets. Revalidate only
  // the emitted shape and normalize set-like arrays and slot/object key order
  // for identity; do not reconstruct eligibility or compare raw damage maps.
  const sorted=[...actions].sort((a,b)=>a.slot.localeCompare(b.slot)),keys=[],decisions=[];
  for(const a of sorted){
    const enemy=s=>slot(s)&&!s.startsWith(own);
    let fields,normalized={...a};
    if(a.kind==="switch"){
      fields=[...common,"entrant_id"];
      if(!opaqueId(a.entrant_id)||a.entrant_id===a.actor_id)return null;
    }else{
      if(typeof a.move!=="string"||!a.move.length||a.move.length>64||
         !integer(a.effective_priority,-7,7))return null;
      if(a.kind==="protect"){
        fields=[...moveFields,"success_outcomes"];
        if(a.move!=="Protect"||!Array.isArray(a.success_outcomes)||a.success_outcomes.length<1||
          a.success_outcomes.length>2||!a.success_outcomes.every(v=>typeof v==="boolean")||
          !distinct(a.success_outcomes))return null;
        normalized.success_outcomes=[...a.success_outcomes].sort();
      }else if(a.kind==="support"){
        if(["Tailwind","Wide Guard","Quick Guard"].includes(a.move)){
          fields=[...moveFields,"target_side"];if(a.target_side!==own||a.effective_priority!==(a.move==="Tailwind"?0:3))return null;
        }else if(a.move==="Helping Hand"||a.move==="Scary Face"){
          fields=[...moveFields,"target_slot"];
          if(!slot(a.target_slot)||a.target_slot===a.slot||a.effective_priority!==(a.move==="Helping Hand"?5:0)||
            (a.move==="Helping Hand"? !a.target_slot.startsWith(own): !enemy(a.target_slot)))return null;
        }else return null;
      }else if(a.kind==="attack"){
        const mid=toID(a.move),isSpread=JOINT_SPREAD.has(mid)||NEUTRAL_SPEED_SPREAD.has(mid);
        if(gen.moves.get(mid)?.name!==a.move||!isSpread&&!JOINT_DIRECT.has(mid)&&!NEUTRAL_DIRECT.has(mid)&&!NEUTRAL_SPEED_DIRECT.has(mid)&&!["fakeout","feint"].includes(mid)||(NEUTRAL_DIRECT.has(mid)||NEUTRAL_SPEED_DIRECT.has(mid))&&a.effective_priority!==0)return null;
        if(isSpread){
          fields=[...moveFields,"target_slots"];
          if(!Array.isArray(a.target_slots)||a.target_slots.length<1||a.target_slots.length>2||
            !a.target_slots.every(enemy)||!distinct(a.target_slots))return null;
          normalized.target_slots=[...a.target_slots].sort();
          if(a.move==="Icy Wind"||a.move==="Electroweb"){
            fields.push("conditional_speed_drop_on_positive_hit");
            if(a.conditional_speed_drop_on_positive_hit!==1||a.effective_priority!==0)return null;
          }
        }else{
          fields=[...moveFields,"target_slot"];if(!enemy(a.target_slot))return null;
          if(a.move==="Fake Out"){
            fields.push("conditional_flinch","entry_scope");
            if(a.conditional_flinch!==true||a.effective_priority!==3||!["opening","recorded replacement"].includes(a.entry_scope))return null;
          }else if(a.move==="Feint"){
            fields.push("conditional_protection_break");if(a.conditional_protection_break!==true||a.effective_priority!==2)return null;
          }else if(a.move==="Rock Tomb"||a.move==="Mud Shot"){
            fields.push("conditional_speed_drop_on_positive_hit");
            if(a.conditional_speed_drop_on_positive_hit!==1||a.effective_priority!==0)return null;
          }
        }
      }else return null;
    }
    if(!exactKeys(a,fields))return null;
    const canonical=fields.slice().sort();
    keys.push(JSON.stringify(Object.fromEntries(canonical.map(k=>[k,normalized[k]]))));
    // Two identical action selections with different branch assumptions or
    // priorities are not two decisions. Exact alignment still includes those
    // assumptions for opposing response identity.
    const decisionFields=canonical.filter(k=>[...common,"move","target_slot","target_slots","target_side","entrant_id"].includes(k));
    decisions.push(JSON.stringify(Object.fromEntries(decisionFields.map(k=>[k,normalized[k]]))));
  }
  return {exact:JSON.stringify(keys),decision:JSON.stringify(decisions),board:JSON.stringify(sorted.map(a=>[a.slot,a.actor_id]))};
}
function uniqueProfiles(rows,own,idField,actionsField){
  const ids=new Map(),profiles=new Map(),records=[];
  for(const row of rows){
    if(!object(row)||!opaqueId(row[idField]))continue;
    const id=row[idField],key=profileKey(row[actionsField],own);
    ids.set(id,(ids.get(id)||0)+1);
    if(key!==null)profiles.set(key.decision,(profiles.get(key.decision)||0)+1);
    records.push({row,id,key});
  }
  return records.filter(r=>r.key!==null&&ids.get(r.id)===1&&profiles.get(r.key.decision)===1);
}
function compareBounds(first,second,limit){
  const valid=r=>object(r)&&exactKeys(r,["min","max"])&&integer(r.min,-limit,limit)&&integer(r.max,r.min,limit);
  if(!valid(first)||!valid(second))return {relation:"unavailable"};
  if(first.min>second.max)return {relation:"first_strictly_higher",minimum_gap:first.min-second.max};
  if(second.min>first.max)return {relation:"second_strictly_higher",minimum_gap:second.min-first.max};
  return {relation:"overlap_or_touch"};
}
function sameResponseComparisons(choices,perspective){
  if(!side(perspective)||!Array.isArray(choices)||choices.length<2||choices.length>MAX.choices||
    choices.some(c=>!object(c)||!Array.isArray(c.responses)||c.responses.length>MAX.choices)||
    choices.reduce((n,c)=>n+c.responses.length,0)>MAX.profiles)return [];
  const other=perspective==="p1"?"p2":"p1";
  const own=uniqueProfiles(choices,perspective,"choice_id","your_actions")
    .map(p=>({...p,responses:uniqueProfiles(p.row.responses,other,"opponent_choice_id","opponent_actions")}));
  // A row set describes one starting board. A switch changes the hypothetical
  // entrant, not the identity of the actor making that supplied choice.
  const ownBoards=choices.map(c=>profileKey(c.your_actions,perspective)).filter(Boolean).map(k=>k.board);
  const oppBoards=choices.flatMap(c=>c.responses.map(r=>profileKey(r?.opponent_actions,other))).filter(Boolean).map(k=>k.board);
  if(new Set(ownBoards).size!==1||new Set(oppBoards).size!==1)return [];
  const startingBoard=[...JSON.parse(ownBoards[0]),...JSON.parse(oppBoards[0])];
  const slots=new Set(startingBoard.map(([slot])=>slot)),activeIds=new Set(startingBoard.map(([,id])=>id));
  if(slots.size!==startingBoard.length||activeIds.size!==startingBoard.length)return [];
  // Closed public-action shape alone cannot establish that a target slot is
  // occupied. Check the one common starting board, not hypothetical entrants.
  const validTargets=(actions,own)=>actions.every(a=>{
    if(a.kind==="switch")return !activeIds.has(a.entrant_id);
    if(Object.hasOwn(a,"target_slot"))return slots.has(a.target_slot);
    if(Object.hasOwn(a,"target_slots")){
      const enemy=[...slots].filter(s=>!s.startsWith(own));
      return a.target_slots.length===enemy.length&&a.target_slots.every(s=>enemy.includes(s));
    }
    return true;
  });
  if(choices.some(c=>profileKey(c.your_actions,perspective)&&!validTargets(c.your_actions,perspective)||
    c.responses.some(r=>profileKey(r?.opponent_actions,other)&&!validTargets(r.opponent_actions,other))))return [];
  const rows=[];
  for(let i=0;i<own.length;i++)for(let j=i+1;j<own.length;j++){
    const first=own[i],second=own[j],right=new Map(second.responses.map(r=>[r.id,r]));
    for(const l of first.responses){
      const r=right.get(l.id);if(!r||r.key.exact!==l.key.exact)continue;
      rows.push({first_choice_id:first.id,second_choice_id:second.id,opponent_choice_id:l.id,
        hp_exchange:compareBounds(l.row.hp_exchange,r.row.hp_exchange,MAX.hp),
        ko_exchange:compareBounds(l.row.ko_exchange,r.row.ko_exchange,MAX.ko)});
    }
  }
  return rows;
}
module.exports={sameResponseComparisons,compareBounds,profileKey,MAX};

"use strict";
// Conditional bracket and direct-target prevention review, not a legal-action
// or complete turn-order simulator. Champions-specific evidence:
// https://www.smogon.com/dex/champions/abilities/prankster/
// https://www.smogon.com/dex/champions/abilities/gale-wings/
// https://www.smogon.com/dex/champions/moves/grassy-glide/
// https://www.smogon.com/dex/champions/moves/psychic-terrain/
// https://www.smogon.com/dex/champions/abilities/queenly-majesty/
// https://www.smogon.com/dex/champions/moves/trick-room/
const {toID}=require("@smogon/calc");
const {gen}=require("./champions.cjs");
const DIRECT_STATUS=new Set("taunt encore thunderwave willowisp spore sleeppowder toxic charm scaryface glare hypnosis disable yawn sandattack".split(" "));
// Calc 0.12.0 does not reliably encode status and negative priorities.
// Trick Room is source-verified; other known omissions are left unresolved.
const NEGATIVE_UNVERIFIED=new Set("roar whirlwind dragontail circlethrow teleport counter mirrorcoat focuspunch avalanche revenge vitalthrow shelltrap".split(" "));
const INDIRECT=new Set("metronome copycat assist mefirst naturepower sleeptalk instruct afteryou quash".split(" "));
const DYNAMIC_TYPE=new Set(["Forecast","Protean","Libero","Color Change"]);
const BLOCK_ABILITIES=new Set(["Armor Tail","Queenly Majesty"]);
const WEATHER_SPEED={
  Chlorophyll:["SunnyDay","DesolateLand"], SwiftSwim:["RainDance","PrimordialSea"],
  SandRush:["Sandstorm"], SlushRush:["Snowscape","Hail"]
};
function fields(ctx){return ctx?.field_effects||[];}
function abilityKnown(state){return typeof state?.ability==="string"&&!!gen.abilities.get(toID(state.ability))&&state.ability_source!=="uncertain";}
function basePriority(move){
  if(!move)return null;
  if(move.id==="trickroom")return -7;
  if(Number.isInteger(move.priority))return move.priority;
  if(NEGATIVE_UNVERIFIED.has(move.id)||INDIRECT.has(move.id))return null;
  return 0;
}
function category(move){return move?.category||(move?.basePower===0?"Status":null);}
function gas(evidence){return (evidence||[]).some(x=>x.state?.ability==="Neutralizing Gas");}
function grounded(mon,dex,state,ctx,evidence=[]){
  if(fields(ctx).includes("Gravity"))return "grounded";
  if(!dex?.types||!abilityKnown(state)||gas(evidence)||DYNAMIC_TYPE.has(state.ability))return "unknown";
  const disabled=state.ability==="Klutz"||fields(ctx).includes("Magic Room");
  if(!disabled&&(state.item==null||state.item_source==="uncertain"||
     (state.item&&!gen.items.get(toID(state.item)))))return "unknown";
  if(!disabled&&state.item==="Iron Ball")return "grounded";
  if(dex.types.includes("Flying")||["Levitate","Eelevate"].includes(state.ability)||
     (!disabled&&state.item==="Air Balloon"))return "ungrounded";
  return "grounded";
}
function priorityDetail(move,mon,dex,state,ctx,evidence=[],basis="turn start"){
  const base=basePriority(move),mods=[],notes=[];
  const detail=effective=>({base,effective,modifiers:mods,notes,basis,
    ability_source:state?.ability_source||"unknown",
    assumption:"Conditional priority bracket at the supplied state; not guaranteed action order or legality."});
  if(base===null||!category(move)){notes.push("Base priority/category is not verified for this move.");return detail(null);}
  if(gas(evidence)||state?.ability_source==="uncertain"){notes.push("Ability suppression or uncertainty prevents a reliable modifier.");return detail(null);}
  const known=abilityKnown(state);
  if(!known&&(category(move)==="Status"||move.type==="Flying"||state?.ability)){
    notes.push("Unknown or unsupported ability could change this bracket.");return detail(null);
  }
  if(state?.ability==="Prankster"&&category(move)==="Status")mods.push({name:"Prankster",delta:1});
  if(state?.ability==="Gale Wings"&&move.type==="Flying"){
    const hp=mon?.hp_fraction;
    if(typeof hp!=="number"||!Number.isFinite(hp)||hp<0||hp>1){notes.push("Gale Wings requires full HP; observed HP is unknown.");return detail(null);}
    if(hp===1){mods.push({name:"Gale Wings",delta:1});notes.push("Conditional on reported full HP; public HP may be rounded.");}
  }
  if(move.id==="grassyglide"&&fields(ctx).includes("Grassy Terrain")){
    const g=grounded(mon,dex,state,ctx,evidence);
    if(g==="unknown"){notes.push("Grassy Glide needs grounded user; grounding is uncertain.");return detail(null);}
    if(g==="grounded")mods.push({name:"Grassy Terrain (grounded user)",delta:1});
  }
  if(state?.ability==="Stall"||state?.ability==="Quick Draw"||state?.item==="Quick Claw")
    notes.push("An additional move-order effect may apply within this bracket; not simulated.");
  return detail(base+mods.reduce((n,m)=>n+m.delta,0));
}
function directTarget(move,knownFixed){
  // Only explicitly eligible directed attacks/status moves; field, ally, self,
  // spread and indirect moves must never be labeled blocked by these rules.
  return !!move&&(DIRECT_STATUS.has(move.id)||knownFixed===true);
}
function priorityPrevention(move,detail,actor,target,ctx,evidence,knownFixed=false){
  const make=(status,reasons=[])=>({status,reasons,
    assumption:"Conditional direct opposing-target interaction only; not a legality check."});
  if(!directTarget(move,knownFixed)||!actor?.slot||!target?.slot||
     actor.slot.slice(0,2)===target.slot.slice(0,2))return make("not_applicable");
  const terrain=fields(ctx).includes("Psychic Terrain");
  const protectors=(evidence||[]).filter(x=>x.slot?.startsWith(target.slot.slice(0,2))&&BLOCK_ABILITIES.has(x.state?.ability));
  const prank=actor.state?.ability==="Prankster"&&category(move)==="Status";
  const dark=target.dex?.types?.includes("Dark");
  const unknownType=!target.dex?.types||DYNAMIC_TYPE.has(target.state?.ability);
  if(detail.effective===null){
    return make(terrain||protectors.length||prank&&dark?"uncertain":"not_identified",
      ["Effective priority is unresolved."]);
  }
  if(detail.effective<=0&&!prank)return make("not_applicable");
  const reasons=[],uncertain=[];
  if(gas(evidence)){return make("uncertain",["Ability suppression may affect prevention."]);}
  if(prank&&dark){if(unknownType)uncertain.push("Target current typing may differ from its listed Dark type.");
    else reasons.push("Prankster-boosted directed status move against opposing listed Dark type.");}
  if(detail.effective>0&&terrain){
    const g=grounded(target.mon,target.dex,target.state,ctx,evidence);
    if(g==="grounded")reasons.push("Psychic Terrain protects grounded opposing targets from positive-priority moves.");
    else if(g==="unknown")uncertain.push("Psychic Terrain prevention depends on uncertain target grounding.");
  }
  if(detail.effective>0&&protectors.length){
    if(!abilityKnown(actor.state)||actor.state.ability==="Mold Breaker"||
       protectors.some(p=>!abilityKnown(p.state)))
      uncertain.push("Priority-blocking ability is indicated; possible ability bypass or suppression is not resolved.");
    else reasons.push("Active opposing "+protectors.map(x=>x.state.ability).join(" / ")+" protects that side conditionally.");
  }
  return reasons.length?make("blocked",reasons.concat(uncertain)):uncertain.length?make("uncertain",uncertain):make("not_identified");
}
function weatherSpeedDetail(state,ctx,evidence=[]){
  const name=state?.ability;
  if(!abilityKnown(state)||gas(evidence))return {multiplier:1,reason:"Uncertain ability; unmodeled speed modifiers may apply."};
  if(name==="Surge Surfer"&&fields(ctx).includes("Electric Terrain"))
    return {multiplier:2,reason:"Conditional Surge Surfer with recorded Electric Terrain."};
  const supported=WEATHER_SPEED[name?.replace(/ /g,"")];
  if(supported?.includes(ctx?.weather)){
    if((evidence||[]).some(x=>x.state?.ability==="Cloud Nine"||x.state?.ability==="Air Lock"))
      return {multiplier:1,reason:"Known weather-suppressing ability; weather speed boost not applied."};
    return {multiplier:2,reason:"Conditional "+name+" with recorded weather; hidden suppression is not inferred."};
  }
  return {multiplier:1,reason:null};
}
module.exports={basePriority,category,grounded,priorityDetail,priorityPrevention,weatherSpeedDetail,DIRECT_STATUS};

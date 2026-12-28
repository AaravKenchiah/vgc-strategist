"use strict";
// Local analytical adapter, not a battle simulator. Champions generation 0.
const {Pokemon, Move, Field, toID, Stats} = require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {chainMods,pokeRound,getModifiedStat}=require("@smogon/calc/dist/mechanics/util");
const {parseTeam,matchTeam,TeamError}=require("./team.cjs");
const {calculateWithOffenseItem,CHOICE_ITEMS}=require("./offense.cjs");
const {buildReplayAlternatives}=require("./replay_alternatives.cjs");
const {buildActionEvidence}=require("./action_evidence.cjs");
const {buildReplayJoint}=require("./replay_joint.cjs");
const {buildOpponentSensitivity}=require("./opponent_sensitivity.cjs");
const {basePriority,category,priorityDetail:knownPriorityDetail,priorityPrevention:knownPriorityPrevention,
  weatherSpeedDetail:knownWeatherSpeedDetail,conditionalSpeedModifiers,DIRECT_STATUS}=require("./priority.cjs");
const WEATHER = {SunnyDay:"Sun",RainDance:"Rain",Sandstorm:"Sand",Snowscape:"Snow",Hail:"Hail",
  DesolateLand:"Harsh Sunshine",PrimordialSea:"Heavy Rain",DeltaStream:"Strong Winds"};
const TERRAIN = {"Electric Terrain":"Electric","Grassy Terrain":"Grassy","Psychic Terrain":"Psychic","Misty Terrain":"Misty"};
// Conservative subset of fixed-power, single-target, ordinary direct attacks.
// Unsupported moves still get a type/category label, not a fabricated damage estimate.
const FIXED = new Set("moonblast headsmash closecombat drainpunch icebeam flamethrower thunderbolt shadowball playrough gigadrain flashcannon earthpower psychic crunch dracometeor dragonclaw woodhammer grassyglide bravebird airslash energyball sludgebomb ironhead poisonjab direclaw waterfall liquidation leafblade focusblast wildcharge thunderpunch icepunch firepunch darkpulse dazzlinggleam rockslide earthquake fakeout flareblitz hydropump uturn voltswitch extremespeed magmastorm hypervoice mistball lusterpurge".split(" "));
const LOCKING_CHOICE_ITEMS=new Set([...CHOICE_ITEMS,"Choice Scarf"]);
const SPREAD = new Set(["rockslide","earthquake","dazzlinggleam","hypervoice"]);
const species = name => gen.species.get(toID(name));
const moveData = name => gen.moves.get(toID(name));

// Only the optional mechanics timeline annotates unresolved recorded effects.
// Legacy explicit hypothetical fixtures have no such flag. No raw effect names
// are exposed here, nor are factual species/move metadata suppressed.
const contextIncomplete=ctx=>ctx?.mechanics_context_complete===false;
const CONTEXT_WARNING="An unresolved recorded battle effect is present; conditional calculations are withheld.";
function priorityDetail(move,mon,dex,state,ctx,evidence=[],basis="turn start"){
  if(contextIncomplete(ctx))return {base:basePriority(move),effective:null,modifiers:[],notes:[CONTEXT_WARNING],
    basis,ability_source:state?.ability_source||"unknown",
    assumption:"Conditional priority bracket at the supplied state; not guaranteed action order or legality."};
  return knownPriorityDetail(move,mon,dex,state,ctx,evidence,basis);
}
function priorityPrevention(move,detail,actor,target,ctx,evidence,knownFixed=false){
  if(contextIncomplete(ctx)&&(knownFixed||DIRECT_STATUS.has(move?.id))&&actor?.slot&&target?.slot&&
     actor.slot.slice(0,2)!==target.slot.slice(0,2))
    return {status:"uncertain",reasons:[CONTEXT_WARNING],
      assumption:"Conditional direct opposing-target interaction only; not a legality check."};
  return knownPriorityPrevention(move,detail,actor,target,ctx,evidence,knownFixed);
}
function weatherSpeedDetail(state,ctx,evidence=[]){
  if(contextIncomplete(ctx))return {multiplier:null,reason:CONTEXT_WARNING};
  return knownWeatherSpeedDetail(state,ctx,evidence);
}

function effectiveness(type, types) {
  const data=gen.types.get(toID(type));
  if(!data || types.some(t=>typeof data.effectiveness[t]!=="number")) return null;
  return types.reduce((a,t)=>a*data.effectiveness[t],1);
}
function stages(m, stat){
  const v=m.boosts?.[stat];
  return Number.isInteger(v)&&v>=-6&&v<=6?v:null;
}
function battleSet(mon,dex,imported){
  const direct=imported.get(dex.id);
  let set=direct;
  // An observed Mega form can carry the supplied SP/nature only when its stone
  // explicitly matches this form. Never reuse the pre-Mega ability.
  if(!set&&dex.baseSpecies&&dex.name.includes("-Mega")){
    const base=imported.get(toID(dex.baseSpecies));
    if(base&&gen.items.get(toID(base.item))?.megaStone?.[base.species]===dex.name){
      const ability=dex.abilities?.["0"];
      if(ability)set={...base,species:dex.name,ability,stats:base.sp&&base.nature?
        new Pokemon(gen,dex.name,{level:50,nature:base.nature,evs:base.sp,ability,item:base.item}).rawStats:null};
    }
  }
  const observed=mon.observed||{};
  const ability=observed.ability_uncertain?null:observed.ability||set?.ability||null;
  const item=observed.item??set?.item??null;
  return {set,ability,item,unburden:ability==="Unburden"&&item===""&&!!observed.item_lost_this_entry,
    item_source:observed.item!=null?"observed":set?"imported assumption":"unknown",
    ability_source:observed.ability_uncertain?"uncertain":observed.ability?"observed":set?"imported/form assumption":"unknown"};
}
function megaPreview(mon,dex,context,side,imported,state){
  if(!state.set||context.mega_observed?.[side]!==false||!state.item)return null;
  const form=gen.items.get(toID(state.item))?.megaStone?.[dex.name];
  const mega=form&&species(form);
  if(!mega)return null;
  const projected={...mon,species:mega.name,observed:{item:state.item}};
  const resolved=battleSet(projected,mega,imported);
  if(!resolved.set)return null;
  return {mon:projected,dex:mega,state:resolved};
}
function speedRange(mon, dex, context, side, set=null, state=null, evidence=[]) {
  if(contextIncomplete(context))return null;
  const stage=stages(mon,"spe");
  if(stage===null)return null;
  const conditional=conditionalSpeedModifiers(mon,state,context,side,evidence);
  if(!conditional.available)return null;
  // Same fixed-point modifier chain and final paralysis step as the pinned
  // reference. Rounding each modifier separately can shift a speed tier.
  const chain=chainMods(conditional.modifiers.filter(m=>m.name!=="Paralysis").map(m=>m.multiplier*4096),410,131172);
  const speed=(sp,nature)=>{
    if(!Number.isInteger(sp)||sp<0||sp>32)return null;
    let s=getModifiedStat(Stats.calcStat(gen,"spe",dex.baseStats.spe,31,sp,50,nature),stage,gen);
    s=pokeRound(s*chain/4096);
    s=Math.floor(s*conditional.paralysis);
    // The generation-0 reference clips at 999; the true extreme Champions
    // cap is not independently verified. Withhold rather than invent it.
    return s>999?null:Math.max(1,s);
  };
  if(set?.sp&&set.nature){const exact=speed(set.sp.spe,set.nature);return exact===null?null:{min:exact,max:exact};}
  const min=speed(0,set?.nature||"Brave"),max=speed(32,set?.nature||"Timid");
  return min===null||max===null?null:{min,max};
}
function speedOrder(a,b,trickRoom){
  if(!a||!b)return "unknown";
  if(a.min>b.max)return trickRoom?"opponent acts first in Trick Room":"your Pokémon acts first";
  if(a.max<b.min)return trickRoom?"your Pokémon acts first in Trick Room":"opponent acts first";
  return "overlap; order depends on set";
}
function sideField(effects){
  return {isReflect:effects.includes("Reflect"),isLightScreen:effects.includes("Light Screen"),
    isAuroraVeil:effects.includes("Aurora Veil"),isTailwind:effects.includes("Tailwind")};
}
function scenarioMon(mon,dex,set=null,state=null){
  // Use a complete imported starting set or an explicitly artificial neutral scenario.
  const boosts={};
  for(const s of ["atk","def","spa","spd","spe"]){
    const n=stages(mon,s);if(n===null)return null;boosts[s]=n;
  }
  return new Pokemon(gen,dex.name,{level:50,nature:set?.nature||"Serious",evs:set?.sp||{hp:0,atk:0,def:0,spa:0,spd:0,spe:0},
    ability:set?(state?state.ability||"No Ability":set.ability):"No Ability",item:set?(state?state.item||"":set.item):"",gender:set?.gender||undefined,boosts,status:mon.status||""});
}
function damageScenario(attacker,defender,move,ctx,attackerSide,defenderSide,active,set=null,state=null,options={}) {
  if(contextIncomplete(ctx))return null;
  let {defenderSet=null}=options;
  const {defenderState=null,critical=false}=options;
  const uncertain=s=>s?.ability_source==="uncertain"||s?.item_source==="uncertain"||
    s?.ability&&!gen.abilities.get(toID(s.ability))||s?.item&&!gen.items.get(toID(s.item));
  if(uncertain(state)||uncertain(defenderState))return null;
  if(active.some(([,m])=>m.observed?.ability==="Neutralizing Gas")||
     options.evidence?.some(x=>x.state?.ability==="Neutralizing Gas"||x.state?.ability_source==="uncertain"))return null;
  if(!FIXED.has(move.id)||!move.basePower||!["Physical","Special"].includes(move.category))return null;
  const item=state?state.item:set?.item;
  const ability=state?state.ability:set?.ability;
  const choice=CHOICE_ITEMS.has(item);
  // Unknown ability can hide Klutz or other unsupported offensive interactions.
  // Unknown/uncertain item state must never be promoted to a known held item.
  if(choice&&(!ability||!gen.abilities.get(toID(ability))||state?.ability_source==="uncertain"))return null;
  // Previously a known non-Choice sheet/observed item and ability were
  // dropped unless the user uploaded their full team. Use conditional
  // evidence with neutral missing stats, without inventing unseen sets.
  const knownState=s=>s&&(s.item!=null||s.ability!=null);
  const assumedSet=s=>({item:s.item||"",ability:s.ability||"No Ability",nature:null,sp:null});
  const conditionalAttacker=!set&&knownState(state);
  if(conditionalAttacker)set=assumedSet(state);
  const conditionalDefender=!defenderSet&&knownState(defenderState);
  if(conditionalDefender)defenderSet=assumedSet(defenderState);
  // Explicitly avoid calculating spread when target count or its reduction is uncertain.
  let singleTarget=false;
  if(SPREAD.has(move.id)){
    const foeCount=active.filter(([s])=>s.startsWith(defenderSide)).length;
    const ownCount=active.filter(([s])=>s.startsWith(attackerSide)).length;
    if(foeCount===0)return null;
    singleTarget=foeCount===1 && (move.id!=="earthquake"||ownCount<2);
  }
  if(ctx.weather&&!WEATHER[ctx.weather])return null;
  if(ctx.field_effects.includes("Gravity"))return null; // affects some ordinary type immunities
  const ad=species(attacker.species),dd=species(defender.species);
  if(!ad||!dd)return null;
  const a=scenarioMon(attacker,ad,set,state),d=scenarioMon(defender,dd,defenderSet,defenderState);
  if(!a||!d)return null;
  // Cloud Nine can be on either active partner, not just the two participants
  // passed to calc. Known weather suppression is represented conditionally.
  const weatherSuppressed=active.some(([,m])=>["Cloud Nine","Air Lock"].includes(m.observed?.ability))||
    options.evidence?.some(x=>["Cloud Nine","Air Lock"].includes(x.state?.ability));
  const field=new Field({gameType:"Doubles",weather:weatherSuppressed?undefined:WEATHER[ctx.weather],
    terrain:ctx.field_effects.map(e=>TERRAIN[e]).find(Boolean),
    isWonderRoom:ctx.field_effects.includes("Wonder Room"),isMagicRoom:ctx.field_effects.includes("Magic Room"),
    attackerSide:sideField(ctx.side_effects[attackerSide]),defenderSide:sideField(ctx.side_effects[defenderSide])});
  try {
    const result=calculateWithOffenseItem(gen,a,d,new Move(gen,move.name,{isCrit:critical,...(singleTarget?{overrides:{target:"any"}}:{})}),field);
    if(!result || (options.incoming && !!result.rawDesc.isCritical!==critical))return null;
    const [lo,hi]=result.range();
    if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo<0||hi<lo||!d.maxHP())return null;
    const attackerLabel=conditionalAttacker?"Neutral zero-SP/nature attacker, conditional reported item/ability":set?.sp&&set.nature?"Imported attacker stats, conditional item/ability":set?"Incomplete set: zero SP/neutral nature if missing, conditional attacker item/ability":"Neutral zero-SP/nature attacker";
    const defenderLabel=conditionalDefender?"neutral zero-SP/nature defender, conditional reported item/ability":"neutral opponent";
    return {min:lo/d.maxHP()*100,max:hi/d.maxHP()*100, min_hp:lo,max_hp:hi,target_max_hp:d.maxHP(),effective_type:result.move.type,
      ...(!options.incoming&&(set||defenderSet)?{scenario:attackerLabel+" vs "+defenderLabel+"; unknown item/ability treated as neutral, full-HP mechanics"}:{})};
  }catch{return null;}
}
// Conditional item/ability selection from an open sheet (if recognized), the
// user import, and explicit action-time state. No future reveals or set priors.
function incomingState(mon,dex,sheet,imported){
  const bySpecies=new Map();
  for(const p of sheet||[]){
    if(!species(p.species))continue;
    const item=p.item&&gen.items.get(toID(p.item));
    const ability=p.ability&&gen.abilities.get(toID(p.ability));
    bySpecies.set(toID(p.species),{species:p.species,item:item?.name??null,ability:ability?.name??null,
      nature:null,sp:null});
  }
  for(const [id,value] of imported||[])bySpecies.set(id,value);
  const state=battleSet(mon,dex,bySpecies);
  const own=imported&&(imported.has(dex.id)||imported.has(toID(dex.baseSpecies??"")));
  if(!own&&state.set){
    if(state.item_source==="imported assumption")state.item_source=state.item==null?"unknown":"sheet/form assumption";
    if(state.ability_source==="imported/form assumption")state.ability_source=state.ability==null?"unknown":"sheet/form assumption";
  }
  return state;
}
function stateEvidence(snapshot,sheets,imported,side){
  return Object.entries(snapshot).filter(([,mon])=>!mon.fainted).map(([slot,mon])=>{
    const dex=species(mon.species),state=dex?incomingState(mon,dex,sheets[slot.slice(0,2)],slot.startsWith(side)?imported:null):null;
    return {slot,mon,dex,state};
  });
}
function recordedPriority(e,t,sheets,imported,side){
  const move=moveData(e.move);
  const snapshot=e.move_start&&e.move_context?e.move_start:t.start;
  const context=e.move_start&&e.move_context?e.move_context:t.start_context;
  const evidence=stateEvidence(snapshot,sheets,imported,side);
  const actor=evidence.find(a=>a.slot===e.slot&&toID(a.mon.species)===toID(e.species));
  const basis=snapshot===t.start?"turn-start fallback":"before observed move";
  if(!actor)return {base:basePriority(move),effective:null,modifiers:[],notes:["Actor state could not be aligned."],basis,
    ability_source:"unknown",assumption:"Observed move log; not reconstructed action order."};
  return priorityDetail(move,actor.mon,actor.dex,actor.state,context,evidence,basis);
}
function withheldPriority(prevention){
  return ["blocked","uncertain"].includes(prevention.status);
}
function withKO(range,hp){
  if(!range)return null;
  const ko=hp==null?"unknown":range.max<hp*100?"below":range.min>=hp*100?"at_or_above":"overlap";
  return {...range,ko};
}
function observedHit(events,index,move,defender){
  // Attribution limited to one direct damage event on the explicitly targeted
  // slot before the next move. Tagged residual/recoil/ability damage is excluded.
  const following=[];
  for(let j=index+1;j<events.length&&events[j].kind!=="move";j++)following.push(events[j]);
  const hits=following.filter(e=>e.kind==="damage"&&e.direct===true&&e.slot===move.target_slot&&e.species===defender.species);
  if(hits.length!==1)return {observed_critical:null};
  const hit=hits[0],before=following.slice(0,following.indexOf(hit));
  // Stop attribution after a replacement or form change on the target.
  if(before.some(e=>(e.slot===move.target_slot&&["entry","switch","drag","form_change","faint"].includes(e.kind))||
    (e.kind==="position_swap"&&(e.slot===move.target_slot||e.other_slot===move.target_slot))))return {observed_critical:null};
  const crit=before.filter(e=>e.kind==="signal"&&e.signal==="crit"&&e.slot===move.target_slot&&e.species===defender.species);
  if(crit.length>1)return {observed_critical:null};
  return {observed_critical:crit.length===1,observed_damage:{before:hit.previous_hp_fraction,after:hit.hp_fraction}};
}
function incomingThreats(t,side,opp,sheets,imported){
  const rows=[];
  for(const [index,e] of t.events.entries()){
    if(e.kind!=="move"||!e.slot?.startsWith(opp)||!e.target_slot?.startsWith(side))continue;
    const snapshot=e.move_start&&e.move_context?e.move_start:t.start,context=e.move_start&&e.move_context?e.move_context:t.start_context;
    const a=snapshot[e.slot],d=snapshot[e.target_slot],move=moveData(e.move);
    const ad=a&&species(a.species),dd=d&&species(d.species);
    if(!ad||!dd||a.fainted||d.fainted||toID(a.species)!==toID(e.species))continue;
    if(move?.category==="Status")continue;
    const attacker=incomingState(a,ad,sheets[opp]),defender=incomingState(d,dd,sheets[side],imported);
    const active=Object.entries(snapshot).filter(([,m])=>!m.fainted);
    const hp=typeof d.hp_fraction==="number"&&Number.isFinite(d.hp_fraction)&&d.hp_fraction>=0&&d.hp_fraction<=1?d.hp_fraction:null;
    const defenderAssumption=defender.set?.sp&&defender.set.nature?"Supplied SP and nature":
      "Use supplied SP/nature when present; zero SP and neutral nature otherwise";
    const row={attacker:a.species,defender:d.species,move:e.move,attacker_slot:e.slot,defender_slot:e.target_slot,
      state_basis:snapshot===t.start?"turn start":"before observed move",hp_fraction:hp,
      attacker_item:attacker.item,attacker_ability:attacker.ability,defender_item:defender.item,defender_ability:defender.ability,
      attacker_item_source:attacker.item_source,attacker_ability_source:attacker.ability_source,
      defender_item_source:defender.item_source,defender_ability_source:defender.ability_source,
      defender_assumption:defenderAssumption,scenarios:[],observed_critical:null};
    // Spread targeting is not established by the single logged target.
    if(!move||!FIXED.has(move.id)||SPREAD.has(move.id)){
      row.unavailable="Only supported fixed-power single-target moves are compared.";rows.push(row);continue;
    }
    Object.assign(row,observedHit(t.events,index,e,d));
    const evidence=stateEvidence(snapshot,sheets,imported,side);
    const attackerEvidence=evidence.find(x=>x.slot===e.slot),defenderEvidence=evidence.find(x=>x.slot===e.target_slot);
    const detail=priorityDetail(move,a,ad,attacker,context,evidence,row.state_basis);
    row.priority_detail=detail;
    row.priority_prevention=priorityPrevention(move,detail,attackerEvidence,defenderEvidence,context,evidence,true);
    if(contextIncomplete(context)){row.unavailable=CONTEXT_WARNING;rows.push(row);continue;}
    if(withheldPriority(row.priority_prevention)){
      row.unavailable="Priority prevention under the recorded assumptions is unresolved or indicated; no counterfactual damage estimate.";
      rows.push(row);continue;
    }
    const attackStat=move.category==="Physical"?"atk":"spa",statLabel=attackStat==="atk"?"Atk":"SpA";
    for(const [nature,sp,label] of [["Serious",0,"Neutral 0 "+statLabel+" SP"],
      [attackStat==="atk"?"Adamant":"Modest",32,"Boosting 32 "+statLabel+" SP"]]){
      const set={species:a.species,item:attacker.item||"",ability:attacker.ability||"No Ability",nature,sp:{[attackStat]:sp}};
      const defSet={...(defender.set||{}),item:defender.item||"",ability:defender.ability||"No Ability"};
      const simulate=critical=>damageScenario(a,d,move,context,opp,side,active,set,attacker,
        {defenderSet:defSet,defenderState:defender,critical,incoming:true,evidence});
      row.scenarios.push({label,normal:withKO(simulate(false),hp),critical:withKO(simulate(true),hp)});
    }
    if(row.scenarios.every(s=>!s.normal&&!s.critical))row.unavailable=
      "Unsupported item, ability or battle-state interaction; no damage estimate.";
    rows.push(row);
  }
  return rows;
}
function sheetMoves(sheets,side,dex){
  const exact=sheets[side].filter(m=>toID(m.species)===dex.id);
  // Mega inherits base moves, but don't guess general form or identity relations.
  const parents=dex.name.endsWith("-Mega")||dex.name.includes("-Mega-")
    ?sheets[side].filter(m=>species(m.species)?.otherFormes?.includes(dex.name)): [];
  const choices=exact.length?exact:parents;
  return choices.length===1?choices[0].moves:[];
}
function analyze(input) {
  const side=input.perspective,opp=side==="p1"?"p2":"p1",seen={p1:new Map(),p2:new Map()};
  const imported=input.team?matchTeam(parseTeam(input.team),input.sheets[side]):new Map();
  const result=[],priorTurns=[];
  for(const t of input.turns){
    const active=Object.entries(t.start).filter(([,m])=>!m.fainted);
    const evidence=stateEvidence(t.start,input.sheets,imported,side);
    const actionPriority=t.events.filter(e=>e.kind==="move").map(e=>({event:e,detail:recordedPriority(e,t,input.sheets,imported,side)}));
    const boards=active.map(([slot,m])=>{
      const dex=species(m.species);
      const state=dex?battleSet(m,dex,slot.startsWith(side)?imported:new Map()):null;
      const set=state?.set;
      const sheetState=dex?incomingState(m,dex,input.sheets[slot.slice(0,2)],slot.startsWith(side)?imported:null):null;
      const boardState=sheetState||state;
      const mega=set?megaPreview(m,dex,t.start_context,side,imported,state):null;
      return {slot,species:m.species,types:dex?.types??null,base_stats:dex?.baseStats??null,
        speed:dex?speedRange(m,dex,t.start_context,slot.slice(0,2),set,boardState,evidence):null,
        speed_condition:weatherSpeedDetail(boardState,t.start_context,evidence),
        speed_modifiers:conditionalSpeedModifiers(m,boardState,t.start_context,slot.slice(0,2),evidence),
        ...(boardState?{battle_state:{ability:boardState.ability,item:boardState.item,unburden:boardState.unburden,item_source:boardState.item_source,ability_source:boardState.ability_source}}:{}),
        ...(mega?{mega_preview:{species:mega.dex.name,types:mega.dex.types,base_stats:mega.dex.baseStats,
          stats:mega.state.set.stats??null,ability:mega.state.ability,speed:speedRange(mega.mon,mega.dex,t.start_context,side,mega.state.set,mega.state,evidence)}}:{}),
        ...(set?{imported_set:{nature:set.nature,sp:set.sp,stats:set.stats??null,ability:set.ability,item:set.item}}:{})};
    });
    const pairs=[];
    for(const a of boards.filter(m=>m.slot.startsWith(side))){
      for(const b of boards.filter(m=>m.slot.startsWith(opp))){
        if(!a.types||!b.types)continue;
        pairs.push({attacker:a.species,defender:b.species,
          your_types:a.types.map(type=>({type,multiplier:effectiveness(type,b.types)})),
          opposing_types:b.types.map(type=>({type,multiplier:effectiveness(type,a.types)})),
          speed_order:speedOrder(a.speed,b.speed,t.start_context.field_effects.includes("Trick Room"))});
      }
    }
    const choices=[];
    for(const [slot,m] of active.filter(([s])=>s.startsWith(side))){
      const dex=species(m.species);
      if(!dex)continue;
      const state=battleSet(m,dex,imported),set=state.set,mega=megaPreview(m,dex,t.start_context,side,imported,state);
      // Honor conditional known item/ability even without an uploaded set.
      const sheetState=incomingState(m,dex,input.sheets[side],imported);
      const damageState=sheetState;
      const moveset=set||((dex.name.includes("-Mega")&&dex.baseSpecies)?imported.get(toID(dex.baseSpecies)):null);
      const known=new Map();
      for(const name of moveset?.moves||[]) known.set(toID(name),{name,source:"imported team"});
      for(const name of sheetMoves(input.sheets,side,dex)) if(!known.has(toID(name)))known.set(toID(name),{name,source:"team sheet"});
      for(const name of seen[side].get(dex.id)||[]) if(!known.has(toID(name)))known.set(toID(name),{name,source:"earlier observed"});
      // Current turn only as retrospective evidence, never silently introduce a future move.
      for(const e of t.events.filter(e=>e.kind==="move"&&e.slot===slot&&toID(e.species)===dex.id)){
        const id=toID(e.move);
        if(known.has(id))known.get(id).used=true;
        else known.set(id,{name:e.move,source:"used this turn",used:true});
      }
      const options=[];
      for(const k of known.values()){
        const md=moveData(k.name);
        if(!md){options.push({name:k.name,source:k.source,used:!!k.used,unavailable:"Move not in pinned Champions data",targets:[]});continue;}
        const status=category(md)==="Status";
        const actor=evidence.find(x=>x.slot===slot);
        const detail=priorityDetail(md,m,dex,sheetState,t.start_context,evidence);
        const megaActor=mega?{slot,mon:mega.mon,dex:mega.dex,state:mega.state}:null;
        const megaEvidence=mega?evidence.map(x=>x.slot===slot?megaActor:x):null;
        const megaDetail=mega?priorityDetail(md,mega.mon,mega.dex,mega.state,t.start_context,megaEvidence,"conditional Mega preview"):null;
        const priorityTargets=evidence.filter(x=>x.slot.startsWith(opp)).map(target=>({
          slot:target.slot,species:target.mon.species,priority_prevention:priorityPrevention(md,detail,actor,target,t.start_context,evidence,FIXED.has(md.id)&&!SPREAD.has(md.id))
        })).filter(x=>x.priority_prevention.status!=="not_applicable");
        const targets=[];
        if(!status){
          for(const [ds,dm] of active.filter(([s])=>s.startsWith(opp))){
            const dd=species(dm.species);
            if(!dd)continue;
            const prevention=priorityTargets.find(x=>x.slot===ds)?.priority_prevention;
            const defenderState=evidence.find(x=>x.slot===ds)?.state;
            const damageOptions={defenderState,evidence};
            // Neutral defender damage scenarios cannot accurately substitute actual
            // target grounding/ability in Psychic Terrain. Keep the rule evidence,
            // but withhold inconsistent damage ranges rather than guessing.
            const blocked=prevention&&withheldPriority(prevention);
            const terrainRisk=t.start_context.field_effects.includes("Psychic Terrain")&&detail.effective>0;
            const megaPrevention=mega?priorityPrevention(md,megaDetail,megaActor,evidence.find(x=>x.slot===ds),t.start_context,megaEvidence,FIXED.has(md.id)&&!SPREAD.has(md.id)):null;
            const megaBlocked=megaPrevention&&(withheldPriority(megaPrevention)||
              t.start_context.field_effects.includes("Psychic Terrain")&&megaDetail.effective>0);
            targets.push({slot:ds,species:dm.species,type_multiplier:effectiveness(md.type,dd.types),
              ...(prevention?{priority_prevention:prevention}:{}),
              damage:blocked||terrainRisk?null:damageScenario(m,dm,md,t.start_context,side,opp,active,set,damageState,damageOptions),
              ...(mega?{mega_damage:megaBlocked?null:damageScenario(mega.mon,dm,md,t.start_context,side,opp,active,mega.state.set,mega.state,{defenderState,evidence:megaEvidence}),mega_species:mega.dex.name,mega_priority_prevention:megaPrevention}:{})});
          }
        }
        options.push({name:md.name,source:k.source,used:!!k.used,type:md.type,category:md.category||"Status",
          power:md.basePower,priority:detail.base,priority_detail:detail,priority_targets:priorityTargets,
          ...(megaDetail?{mega_priority_detail:megaDetail}:{}),
          ...(LOCKING_CHOICE_ITEMS.has(damageState.item)&&damageState.ability!=="Klutz"&&!t.start_context.field_effects.includes("Magic Room")?{restriction:"Choice item conditionally locks the holder into one move while active; the currently locked move is not reconstructed."}:{}),
          ...(status&&damageState.item==="Assault Vest"&&damageState.ability!=="Klutz"&&!t.start_context.field_effects.includes("Magic Room")?{restriction:"Assault Vest prevents selecting status moves while held (conditional on the reported item state)."}:{}),
          ...(md.id==="fakeout"&&m.observed?.entry_turn===1&&t.turn>1?{restriction:"Fake Out normally fails outside the first turn of the current entry (opening entrant still active); legality not simulated."}:{}),
          priority_comparisons:actionPriority.filter(({event:e})=>e.slot.startsWith(opp)).map(({event:e,detail:enemy})=>{
            const compare=(a,b)=>a===null||b===null?"unknown":a>b?"higher":a<b?"lower":"same";
            return {opponent:e.species,move:e.move,priority:enemy.base,
              comparison:compare(detail.base,enemy.base),effective_priority:enemy.effective,
              effective_comparison:compare(detail.effective,enemy.effective),scope:"Retrospective opposing action compared with conditional turn-start bracket."};
          }),spread:SPREAD.has(md.id),ally_risk:md.target==="allAdjacent",targets});
      }
      const offSet=moveset?options.filter(o=>o.source!=="imported team").map(o=>o.name):[];
      choices.push({species:m.species,slot,options,...(offSet.length?{off_set_moves:offSet}:{})});
    }
    const row={turn:t.turn,boards,pairs,choices,incoming:incomingThreats(t,side,opp,input.sheets,imported),
      observed_move_order:actionPriority.map(({event:e,detail})=>{
        // Catalog metadata describes the recorded move label, not its actual
        // resolved typing/category, targets, success, or damage in this battle.
        // Keep one row per logged move, including unknown/mid-turn actors.
        const md=moveData(e.move),kind=category(md);
        return {slot:e.slot,species:e.species,move:e.move,
          base_priority:detail.base,priority_detail:detail,
          move_category:["Physical","Special","Status"].includes(kind)?kind:null,
          move_type:md?.type??null,target_mode:md?.target??null};
      }),
      trick_room:t.start_context.field_effects.includes("Trick Room")};
    row.alternatives=buildReplayAlternatives(t,row,side);
    // The counterfactual adapter receives only the start snapshot and earlier
    // turns. Do not pass current events, incoming/threat observations, outcome,
    // or retrospective options from this turn to either new component.
    const decisionTurn={turn:t.turn,start:t.start,start_context:t.start_context};
    row.action_evidence=buildActionEvidence(decisionTurn,input.sheets,imported,side,priorTurns);
    row.joint_scenarios=buildReplayJoint(decisionTurn,row.action_evidence,side);
    row.opponent_build_sensitivity=buildOpponentSensitivity(decisionTurn,row.action_evidence,side,imported);
    // Only a matched supplied team can request the separately labeled mixed
    // build variant. It receives the same strict pre-turn evidence as neutral.
    // Never replace or silently reinterpret the original neutral comparison.
    if(imported.size)row.joint_imported_scenarios=buildReplayJoint(decisionTurn,row.action_evidence,side,{mixed:true,imported});
    result.push(row);
    priorTurns.push({turn:t.turn,start:t.start,start_context:t.start_context,events:t.events});
    for(const e of t.events.filter(e=>e.kind==="move")){
      const map=seen[e.slot.slice(0,2)],id=toID(e.species);
      if(!map.has(id))map.set(id,new Set());
      map.get(id).add(e.move);
    }
  }
  return result;
}
if(require.main===module){
  let s="";process.stdin.setEncoding("utf8");process.stdin.on("data",c=>s+=c);
  process.stdin.on("end",()=>{try{const input=JSON.parse(s);process.stdout.write(JSON.stringify(input.operation==="team"?{team:parseTeam(input.team)}:analyze(input)));}
    catch(e){if(e instanceof TeamError){process.stdout.write(JSON.stringify({team_error:e.message}));return;}process.stderr.write("Mechanics analysis unavailable\n");process.exitCode=1;}});
}
module.exports={analyze,incomingThreats,battleSet,megaPreview,effectiveness,speedRange,speedOrder,damageScenario,gen,species,moveData};

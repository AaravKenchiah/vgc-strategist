"use strict";
// Local analytical adapter, not a battle simulator. Champions generation 0.
const {Pokemon, Move, Field, calculate, toID, Stats} = require("@smogon/calc");
const {gen}=require("./champions.cjs");
const {parseTeam,matchTeam,TeamError}=require("./team.cjs");
const WEATHER = {SunnyDay:"Sun",RainDance:"Rain",Sandstorm:"Sand",Snowscape:"Snow",Hail:"Hail",
  DesolateLand:"Harsh Sunshine",PrimordialSea:"Heavy Rain",DeltaStream:"Strong Winds"};
const TERRAIN = {"Electric Terrain":"Electric","Grassy Terrain":"Grassy","Psychic Terrain":"Psychic","Misty Terrain":"Misty"};
// Conservative subset of fixed-power, single-target, ordinary direct attacks.
// Unsupported moves still get a type/category label, not a fabricated damage estimate.
const FIXED = new Set("moonblast headsmash closecombat drainpunch icebeam flamethrower thunderbolt shadowball playrough gigadrain flashcannon earthpower psychic crunch dracometeor dragonclaw woodhammer bravebird airslash energyball sludgebomb ironhead poisonjab direclaw waterfall liquidation leafblade focusblast wildcharge thunderpunch icepunch firepunch darkpulse dazzlinggleam rockslide earthquake fakeout flareblitz hydropump uturn voltswitch extremespeed magmastorm hypervoice".split(" "));
const SPREAD = new Set(["rockslide","earthquake","dazzlinggleam","hypervoice"]);
const species = name => gen.species.get(toID(name));
const moveData = name => gen.moves.get(toID(name));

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
function speedRange(mon, dex, context, side, set=null, state=null) {
  const stage=stages(mon,"spe");
  if(stage===null)return null;
  const mod = stage>=0?(2+stage)/2:2/(2-stage);
  const speed=(sp,nature)=>{
    let s=Math.floor(Stats.calcStat(gen,"spe",dex.baseStats.spe,31,sp,50,nature)*mod);
    if(context.side_effects[side].includes("Tailwind"))s*=2;
    if(state?.unburden)s*=2;
    if(mon.status==="par")s=Math.floor(s/2);
    return Math.max(1,s);
  };
  if(set?.sp&&set.nature){const exact=speed(set.sp.spe,set.nature);return {min:exact,max:exact};}
  return {min:speed(0,set?.nature||"Brave"),max:speed(32,set?.nature||"Timid")};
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
function damageScenario(attacker,defender,move,ctx,attackerSide,defenderSide,active,set=null,state=null) {
  if(state?.ability_source==="uncertain"||(set&&state?.ability&&!gen.abilities.get(toID(state.ability)))||(set&&state?.item&&!gen.items.get(toID(state.item))))return null;
  if(!FIXED.has(move.id)||!move.basePower||!["Physical","Special"].includes(move.category))return null;
  // The pinned Champions damage engine does not implement the M-D Choice modifiers.
  if(set&&["Choice Band","Choice Specs"].includes(state?state.item:set.item))return null;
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
  const a=scenarioMon(attacker, species(attacker.species),set,state),d=scenarioMon(defender,species(defender.species));
  if(!a||!d)return null;
  const field=new Field({gameType:"Doubles",weather:WEATHER[ctx.weather],
    terrain:ctx.field_effects.map(e=>TERRAIN[e]).find(Boolean),
    isWonderRoom:ctx.field_effects.includes("Wonder Room"),isMagicRoom:ctx.field_effects.includes("Magic Room"),
    attackerSide:sideField(ctx.side_effects[attackerSide]),defenderSide:sideField(ctx.side_effects[defenderSide])});
  try {
    const result=calculate(gen,a,d,new Move(gen,move.name,singleTarget?{overrides:{target:"any"}}:{}),field),[lo,hi]=result.range();
    if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo<0||hi<lo||!d.maxHP())return null;
    return {min:lo/d.maxHP()*100,max:hi/d.maxHP()*100, min_hp:lo,max_hp:hi,target_max_hp:d.maxHP(),effective_type:result.move.type, ...(set?{scenario:set.sp&&set.nature?"Imported stats, conditional item/ability vs neutral opponent":"Incomplete set: zero SP if missing, neutral nature if missing; conditional item/ability vs neutral opponent"}:{})};
  }catch{return null;}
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
  const result=[];
  for(const t of input.turns){
    const active=Object.entries(t.start).filter(([,m])=>!m.fainted);
    const boards=active.map(([slot,m])=>{
      const dex=species(m.species);
      const state=dex?battleSet(m,dex,slot.startsWith(side)?imported:new Map()):null;
      const set=state?.set;
      const mega=set?megaPreview(m,dex,t.start_context,side,imported,state):null;
      return {slot,species:m.species,types:dex?.types??null,base_stats:dex?.baseStats??null,
        speed:dex?speedRange(m,dex,t.start_context,slot.slice(0,2),set,state):null,
        ...(state?{battle_state:{ability:state.ability,item:state.item,unburden:state.unburden,item_source:state.item_source,ability_source:state.ability_source}}:{}),
        ...(mega?{mega_preview:{species:mega.dex.name,types:mega.dex.types,base_stats:mega.dex.baseStats,
          stats:mega.state.set.stats??null,ability:mega.state.ability,speed:speedRange(mega.mon,mega.dex,t.start_context,side,mega.state.set,mega.state)}}:{}),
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
        const status=!md.basePower&&!md.category || md.category==="Status";
        const targets=[];
        if(!status){
          for(const [ds,dm] of active.filter(([s])=>s.startsWith(opp))){
            const dd=species(dm.species);
            if(!dd)continue;
            targets.push({species:dm.species,type_multiplier:effectiveness(md.type,dd.types),
              damage:damageScenario(m,dm,md,t.start_context,side,opp,active,set,state),
              ...(mega?{mega_damage:damageScenario(mega.mon,dm,md,t.start_context,side,opp,active,mega.state.set,mega.state),mega_species:mega.dex.name}:{})});
          }
        }
        options.push({name:md.name,source:k.source,used:!!k.used,type:md.type,category:md.category||"Status",
          power:md.basePower,priority:md.priority||0,
          ...(status&&state.item==="Assault Vest"?{restriction:"Assault Vest prevents selecting status moves while held (conditional on the reported item state)."}:{}),
          priority_comparisons:t.events.filter(e=>e.kind==="move"&&e.slot.startsWith(opp)).flatMap(e=>{
            const enemy=moveData(e.move);
            if(!enemy)return [];
            const difference=(md.priority||0)-(enemy.priority||0);
            return [{opponent:e.species,move:e.move,priority:enemy.priority||0,
              comparison:difference>0?"higher":difference<0?"lower":"same"}];
          }),spread:SPREAD.has(md.id),ally_risk:md.target==="allAdjacent",targets});
      }
      const offSet=moveset?options.filter(o=>o.source!=="imported team").map(o=>o.name):[];
      choices.push({species:m.species,slot,options,...(offSet.length?{off_set_moves:offSet}:{})});
    }
    result.push({turn:t.turn,boards,pairs,choices,
      observed_move_order:t.events.filter(e=>e.kind==="move").map(e=>({slot:e.slot,species:e.species,move:e.move,
        base_priority:moveData(e.move)?moveData(e.move).priority||0:null})),
      trick_room:t.start_context.field_effects.includes("Trick Room")});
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
module.exports={analyze,battleSet,megaPreview,effectiveness,speedRange,speedOrder,damageScenario,gen,species,moveData};

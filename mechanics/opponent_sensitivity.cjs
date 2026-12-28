"use strict";
// Pre-turn, discrete hypothetical opponent builds, not estimates of hidden sets.
const {Pokemon,Move,Field,toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {JOINT_DIRECT}=require("./replay_moves.cjs");
const {jointBuildFor,jointBuildPokemon,jointBuildDamage}=require("./joint_builds.cjs");
const MODE="opponent-build-sensitivity-v1",CAP=4;
const STATS=["hp","atk","def","spa","spd","spe"];
const stages=STATS.slice(1);
const WEATHER={SunnyDay:"Sun",RainDance:"Rain",Sandstorm:"Sand",Snowscape:"Snow",Hail:"Hail"};
const TERRAIN={"Electric Terrain":"Electric","Grassy Terrain":"Grassy","Misty Terrain":"Misty","Psychic Terrain":"Psychic"};
const SIDES=new Set(["Tailwind","Reflect","Light Screen","Aurora Veil"]);
const SOURCES=new Set(["team sheet","imported team","earlier observed"]);
const ASSUMPTIONS=[
  "Only conditional direct attack candidates known before the turn. At most four examples, selected in slot and move order, not by damage or quality.",
  "Three separately constructed level-50 opponent builds: zero-SP neutral baseline, invested speed/offense, and invested HP/relevant defense. These are examples, not inferred builds, probabilities or exhaustive bounds.",
  "Opponents have hypothetical no item or ability in all three profiles, regardless of real or reported sets. Attacker uses complete supported imported stats/item/ability if available; otherwise explicitly neutral zero-SP, no item or ability.",
  "Observed supported stages, weather, terrain and screens are held fixed. Damage ranges are normal connected single-hit rolls as a percentage of full hypothetical target HP. No crit, miss, end-of-turn effect, allied effects, or action-order prediction. Each attack is evaluated independently, not a paired turn simulation."
];
const id=x=>typeof x==="string"?toID(x):"";
const slot=x=>typeof x==="string"&&/^p[12][ab]$/.test(x);
const zero=()=>Object.fromEntries(STATS.map(k=>[k,0]));
function profilesFor(category,targetDex=null){
  if(!["Physical","Special"].includes(category))return [];
  const def=category==="Physical"?"def":"spd",atk=targetDex? (targetDex.baseStats.atk>=targetDex.baseStats.spa?"atk":"spa") : (category==="Physical"?"atk":"spa");
  return [
    {label:"Neutral baseline",nature:"Serious",sp:zero()},
    {label:"Offense + speed investment",nature:atk==="atk"?"Jolly":"Timid",sp:{...zero(),hp:2,[atk]:32,spe:32}},
    {label:category==="Physical"?"Physical bulk investment":"Special bulk investment",
      nature:def==="def"?"Impish":"Careful",sp:{...zero(),hp:32,[def]:32,spe:2}}
  ];
}
function contextOK(c){
  return c&&c.mechanics_context_complete!==false&&(!c.weather||Object.hasOwn(WEATHER,c.weather))&&
    Array.isArray(c.field_effects)&&c.field_effects.every(v=>v==="Trick Room"||Object.hasOwn(TERRAIN,v))&&
    c.field_effects.filter(v=>Object.hasOwn(TERRAIN,v)).length<=1&&
    ["p1","p2"].every(s=>Array.isArray(c.side_effects?.[s])&&c.side_effects[s].every(v=>SIDES.has(v)));
}
function actor(mon,s){
  if(!mon||mon.fainted||!(mon.hp_fraction>0&&mon.hp_fraction<=1)||
    !gen.species.get(id(mon.species))||!["","brn","psn","tox"].includes(mon.status??"")||
    !stages.every(k=>Number.isInteger(mon.boosts?.[k])&&Math.abs(mon.boosts[k])<=6)||
    !["accuracy","evasion"].every(k=>mon.boosts?.[k]===0))return null;
  return {slot:s,side:s.slice(0,2),species:mon.species,status:mon.status??"",boosts:Object.fromEntries(stages.map(k=>[k,mon.boosts[k]]))};
}
function neutral(a,profile=profilesFor("Physical")[0]){
  return new Pokemon(gen,a.species,{level:50,nature:profile.nature,evs:profile.sp,
    ability:"No Ability",item:"",boosts:a.boosts,status:a.status});
}
function field(c,a,d){
  const side=s=>({isReflect:c.side_effects[s].includes("Reflect"),isLightScreen:c.side_effects[s].includes("Light Screen"),
    isAuroraVeil:c.side_effects[s].includes("Aurora Veil"),isTailwind:c.side_effects[s].includes("Tailwind")});
  return new Field({gameType:"Doubles",weather:WEATHER[c.weather],terrain:TERRAIN[c.field_effects.find(e=>Object.hasOwn(TERRAIN,e))],
    attackerSide:side(a.side),defenderSide:side(d.side)});
}
function buildOpponentSensitivity(turn,evidence,perspective,imported=new Map()){
  const unavailable=reason=>({available:false,mode:MODE,reason,assumptions:ASSUMPTIONS,comparisons:[]});
  if(!["p1","p2"].includes(perspective)||!contextOK(turn?.start_context)||!turn?.start||
    evidence?.mode!=="preturn-conditional-evidence"||!evidence.available||!Array.isArray(evidence.actors))
    return unavailable("No complete conditional pre-turn context.");
  const board=new Map(Object.entries(turn.start).sort(([a],[b])=>a.localeCompare(b)).filter(([s])=>slot(s)).map(([s,m])=>[s,actor(m,s)]).filter(([,a])=>a));
  const pools=[];
  for(const [s,a] of board){
    if(a.side!==perspective)continue;
    const aligned=evidence.actors.filter(e=>e.slot===s&&id(e.species)===id(a.species));
    if(aligned.length!==1||!Array.isArray(aligned[0].actions)||aligned[0].actions.length>128)continue;
    const seen=new Set(),candidates=[];
    for(const e of aligned[0].actions){
      if(e.kind!=="attack"||e.status!=="conditional"||!SOURCES.has(e.source)||
        !slot(e.target_slot)||e.target_slot.startsWith(perspective)||!board.has(e.target_slot)||!JOINT_DIRECT.has(id(e.move)))continue;
      const m=gen.moves.get(id(e.move)),key=id(e.move)+":"+e.target_slot;
      if(!m||!m.basePower||!["Physical","Special"].includes(m.category)||seen.has(key))continue;
      seen.add(key);candidates.push({e,m});
    }
    candidates.sort((x,y)=>id(x.m.name).localeCompare(id(y.m.name))||x.e.target_slot.localeCompare(y.e.target_slot));
    pools.push({a,candidates});
  }
  const comparisons=[];
  // A bounded round-robin of own slots, independent of outcomes or damage.
  const selected=[];
  for(let i=0;i<128&&selected.length<CAP;i++){
    if(pools.every(p=>p.candidates.length<=i))break;
    for(const p of pools)if(p.candidates[i]&&selected.length<CAP)selected.push({a:p.a,...p.candidates[i]});
  }
  for(const {a,e,m} of selected){
    try{
      const d=board.get(e.target_slot),c=turn.start_context;
      const built=jointBuildFor(a,turn.start[a.slot],perspective,imported,c);
      const attackerBuild=built.ok?"Matched imported attacker":"Neutral zero-SP attacker";
      const getAttacker=()=>built.ok?jointBuildPokemon({...a,build:built.build}):neutral(a);
      const profiles=[];
      for(const p of profilesFor(m.category,gen.species.get(id(d.species)))){
        const at=getAttacker(),dt=neutral(d,p);
        if(!at)break;
        const result=jointBuildDamage(at,dt,new Move(gen,m.name),field(c,a,d));
        if(!result||result.rawDesc?.isCritical)break;
        const [lo,hi]=result.range(),hp=dt.maxHP();
        if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||lo<0||hi<lo||!hp)break;
        profiles.push({...p,min_hp:lo,max_hp:hi,target_max_hp:hp,min_percent:100*lo/hp,max_percent:100*hi/hp});
      }
      if(profiles.length!==3)continue;
      comparisons.push({attacker_slot:a.slot,target_slot:d.slot,attacker_species:a.species,target_species:d.species,
        move:m.name,source:e.source,attacker_build:attackerBuild,profiles});
    }catch{/* decline unsupported combinations rather than filling missing values */}
  }
  return comparisons.length?{available:true,mode:MODE,assumptions:ASSUMPTIONS,comparisons}:
    unavailable("No supported conditional direct attack has a complete three-build comparison.");
}
module.exports={buildOpponentSensitivity,profilesFor,MODE,CAP};

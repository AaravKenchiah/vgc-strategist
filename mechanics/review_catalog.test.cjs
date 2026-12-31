"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Pokemon,Move,Field,calculate,Generations,toID}=require("@smogon/calc");
const {gen,additions}=require("./review_catalog.cjs");
const {gen:sealed}=require("./champions.cjs");
const {parseTeam,matchTeam}=require("./team.cjs");
const {analyze,damageScenario,species,moveData,battleSet}=require("./review.cjs");
const {JOINT_DIRECT,JOINT_SPREAD}=require("./replay_moves.cjs");
const {jointBuildFor,jointBuildPokemon}=require("./joint_builds.cjs");
const baseStats={
  Latias:[80,80,90,110,130,110],"Latias-Mega":[80,100,120,140,150,110],
  Latios:[80,90,80,130,110,110],"Latios-Mega":[80,130,100,160,120,110]
};
const boosts={atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0};
const mon=(species,extra={})=>({species,boosts, hp_fraction:1,...extra});
const context={weather:null,field_effects:[],side_effects:{p1:[],p2:[]},mega_observed:{p1:false,p2:false}};
const members=[
  ["Latias","Levitate","Latiasite","Mist Ball"],["Latios","Levitate","Latiosite","Luster Purge"],
  ["Salamence","Intimidate","","Dragon Pulse"],["Rillaboom","Grassy Surge","","Energy Ball"],
  ["Primarina","Liquid Voice","","Moonblast"],["Sneasler","Unburden","","Sludge Bomb"]
];
const exportTeam=()=>members.map(([s,a,i,m])=>s+(i?" @ "+i:"")+"\nAbility: "+a+"\nLevel: 50\nSPs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- "+m+"\n- Protect\n- Shadow Ball\n- Psychic").join("\n\n");

test("review catalog is a finite verified overlay and leaves sealed model catalog unchanged",()=>{
  const reference=Generations.get(9);
  assert.equal(gen.num,0);
  assert.deepEqual(additions.species,Object.keys(baseStats));
  for(const [name,stats] of Object.entries(baseStats)){
    const id=toID(name),d=species(name);
    assert.equal(sealed.species.get(id),undefined);
    assert.deepEqual(d.baseStats,Object.fromEntries(["hp","atk","def","spa","spd","spe"].map((s,i)=>[s,stats[i]])));
    assert.deepEqual(d.types,["Dragon","Psychic"]);
    assert.equal(d.abilities["0"],"Levitate");
    assert.equal(d,reference.species.get(id));
  }
  for(const name of ["Latias","Latios"]){
    const id=toID(name+"ite");
    assert.equal(sealed.items.get(id),undefined);
    assert.deepEqual(gen.items.get(id).megaStone,{[name]:name+"-Mega"});
  }
  for(const move of ["Mist Ball","Luster Purge"]){
    const id=toID(move),md=moveData(move);
    assert.equal(sealed.moves.get(id),undefined);
    assert.equal(md.basePower,95);assert.equal(md.type,"Psychic");assert.equal(md.category,"Special");
    assert.equal(md.priority??0,0);assert.equal(md.secondaries,true);
    assert.ok(!JOINT_DIRECT.has(id)&&!JOINT_SPREAD.has(id));
  }
  assert.equal(gen.species.get("arceus"),undefined);
  assert.equal(gen.items.get("souldew"),undefined);
  assert.equal(gen.species.get("heatran"),sealed.species.get("heatran"));
  assert.equal(gen.species.get("heatranmega"),sealed.species.get("heatranmega"));
  assert.equal(species("Heatran-Mega").abilities["0"],"Water Compaction");
});

test("imported forms retain actual Stat Point allocations and stone match",()=>{
  const text=exportTeam(),team=parseTeam(text),sheet=members.map(([species])=>({species,moves:[]}));
  const imported=matchTeam(team,sheet);
  for(const [name,spa] of [["Latias",192],["Latios",212]]){
    const m=mon(name+"-Mega");
    const st=battleSet(m,species(m.species),imported);
    assert.equal(st.set.stats.spe,178);
    assert.equal(st.set.stats.spa,spa);
    assert.equal(st.ability,"Levitate");
    assert.equal(st.item,name+"ite");
    const build=jointBuildFor({...m,side:"p1"},m,"p1",imported,context);
    assert.ok(build.ok,build.reason);
    assert.deepEqual(jointBuildPokemon({...m,build:build.build}).rawStats,st.set.stats);
  }
  assert.throws(()=>parseTeam(text.replace("Latiasite","Soul Dew")),/Unknown held item/);
  assert.throws(()=>parseTeam(text.replace("Latias @","Arceus @")),/Unknown species/);
});

test("neutral metadata and damage use Gen 0 and preserve conditional Levitate, while signature moves remain excluded from joint simulation",()=>{
  const a=mon("Latias-Mega"),d=mon("Garchomp");
  const active=[["p1a",a],["p2a",d]];
  const damage=damageScenario(a,d,moveData("Mist Ball"),context,"p1","p2",active);
  const expected=calculate(gen,new Pokemon(gen,a.species,{level:50,ability:"No Ability"}),new Pokemon(gen,d.species,{level:50,ability:"No Ability"}),new Move(gen,"Mist Ball"),new Field({gameType:"Doubles"})).range();
  assert.deepEqual([damage.min_hp,damage.max_hp],expected);
  const groundFrom=mon("Garchomp"),groundTo=mon("Latias");
  const immune=damageScenario(groundFrom,groundTo,moveData("Earth Power"),context,"p2","p1",[["p2a",groundFrom],["p1a",groundTo]],null,null,{defenderState:{ability:"Levitate",ability_source:"observed",item:null}});
  assert.deepEqual([immune.min_hp,immune.max_hp],[0,0]);
  const start={p1a:mon("Latias"),p2a:mon("Garchomp")};
  const sheets={p1:members.map(([species])=>({species,moves:[]})),p2:[{species:"Garchomp",moves:["Dragon Claw","Protect"]}]};
  const turn={turn:1,start,start_context:context,events:[]};
  const [row]=analyze({perspective:"p1",sheets,team:exportTeam(),turns:[turn]});
  assert.equal(row.boards[0].base_stats.spa,110);
  assert.equal(row.boards[0].mega_preview.species,"Latias-Mega");
  assert.equal(row.boards[0].mega_preview.stats.spa,192);
  assert.ok(row.choices[0].options.find(x=>x.name==="Mist Ball").targets[0].damage.min_hp>0);
  assert.ok(row.choices[0].options.find(x=>x.name==="Mist Ball").targets[0].mega_damage.min_hp>0);
  assert.ok(row.action_evidence.actors.flatMap(a=>a.actions).every(a=>a.move!=="Mist Ball"));
  assert.ok(row.action_evidence.actors[0].unsupported_moves.some(a=>a.move==="Mist Ball"));
  const [noImport]=analyze({perspective:"p1",sheets,turns:[turn]});
  assert.deepEqual(noImport.boards[0].types,["Dragon","Psychic"]);
  assert.equal(noImport.boards[0].imported_set,undefined);
});

test("Electroweb neutral eligibility requires verified Champions Electric spread metadata",()=>{
  const {verifiedNeutralSpeedSpread,NEUTRAL_SPEED_SPREAD,JOINT_SPREAD}=require("./replay_moves.cjs");
  const md=gen.moves.get("electroweb");
  assert.equal(md.category,"Special");assert.equal(md.type,"Electric");assert.equal(md.basePower,55);
  assert.equal(md.priority??0,0);assert.equal(md.target,"allAdjacentFoes");assert.equal(md.secondaries,true);
  assert.notEqual(md.flags?.wind,1);
  assert.ok(NEUTRAL_SPEED_SPREAD.has("electroweb"));assert.ok(!JOINT_SPREAD.has("electroweb"));
  assert.equal(verifiedNeutralSpeedSpread(md),true);
  for(const changed of [{type:"Ice"},{category:"Physical"},{basePower:60},{priority:1},{target:"normal"},{secondaries:false},{flags:{wind:1}}])
    assert.equal(verifiedNeutralSpeedSpread({...md,...changed}),false);
});

test("Rock Tomb neutral eligibility requires verified Champions Rock physical metadata",()=>{
  const {verifiedNeutralSpeedDirect,NEUTRAL_SPEED_DIRECT,JOINT_DIRECT}=require("./replay_moves.cjs");
  const md=gen.moves.get("rocktomb"),calcMove=new Move(gen,"Rock Tomb");
  assert.equal(md.category,"Physical");assert.equal(md.type,"Rock");assert.equal(md.basePower,60);
  assert.equal(md.priority??0,0);assert.equal(md.target??"any","any");assert.equal(calcMove.target,"any");assert.equal(md.secondaries,true);
  assert.notEqual(md.flags?.contact,1);assert.notEqual(md.flags?.wind,1);
  assert.ok(NEUTRAL_SPEED_DIRECT.has("rocktomb"));assert.ok(!JOINT_DIRECT.has("rocktomb"));
  assert.equal(verifiedNeutralSpeedDirect(md),true);
  for(const changed of [{type:"Ground"},{category:"Special"},{basePower:50},{priority:1},{target:"allAdjacentFoes"},{secondaries:false},{flags:{contact:1}},{flags:{wind:1}}])
    assert.equal(verifiedNeutralSpeedDirect({...md,...changed}),false);
});

test("Mud Shot neutral eligibility requires verified Champions Ground special metadata",()=>{
  const {verifiedNeutralSpeedDirect,NEUTRAL_SPEED_DIRECT,JOINT_DIRECT,NO_SECONDARY}=require("./replay_moves.cjs");
  const md=gen.moves.get("mudshot"),calcMove=new Move(gen,"Mud Shot");
  assert.equal(md.category,"Special");assert.equal(md.type,"Ground");assert.equal(md.basePower,55);
  assert.equal(md.priority??0,0);assert.equal(md.target??"any","any");assert.equal(calcMove.target,"any");assert.equal(md.secondaries,true);
  assert.notEqual(md.flags?.contact,1);assert.notEqual(md.flags?.wind,1);
  assert.ok(NEUTRAL_SPEED_DIRECT.has("mudshot"));assert.ok(!JOINT_DIRECT.has("mudshot"));assert.ok(!NO_SECONDARY.has("mudshot"));
  assert.equal(verifiedNeutralSpeedDirect(md),true);
  for(const changed of [{type:"Rock"},{category:"Physical"},{basePower:60},{priority:1},{target:"allAdjacentFoes"},{secondaries:false},{flags:{contact:1}},{flags:{wind:1}}])
    assert.equal(verifiedNeutralSpeedDirect({...md,...changed}),false);
});

test("Freeze-Dry neutral eligibility requires verified Champions metadata without freeze secondary",()=>{
  const {verifiedNeutralDirect,NEUTRAL_DIRECT,JOINT_DIRECT}=require("./replay_moves.cjs");
  const md=gen.moves.get("freezedry");
  assert.equal(md.category,"Special");assert.equal(md.type,"Ice");assert.equal(md.basePower,70);assert.equal(md.priority??0,0);
  assert.equal(md.secondaries,undefined);
  assert.ok(NEUTRAL_DIRECT.has("freezedry"));assert.ok(!JOINT_DIRECT.has("freezedry"));
  assert.equal(verifiedNeutralDirect(md),true);
  for(const changed of [{secondaries:true},{secondaries:{}},{type:"Water"},{category:"Physical"},{basePower:90},{priority:1},{target:"allAdjacentFoes"}])
    assert.equal(verifiedNeutralDirect({...md,...changed}),false);
});

"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
const {gen}=require("./champions.cjs");
const {buildReplayJoint,MODE,TRANSITION_CAP,PROFILE_CAP}=require("./replay_joint.cjs");
const allBoosts={atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0};
const mon=(species,hp_fraction=1)=>({species,hp_fraction,fainted:false,status:null,boosts:{...allBoosts}});
const attack=(move,target_slot,extra={})=>({kind:"attack",move,target_slot,source:"earlier observed",status:"conditional",...extra});
const protect=slot=>({kind:"protect",move:"Protect",target_slot:slot,source:"team sheet",status:"conditional"});
const actor=(slot,species,actions)=>({slot,species,actions});
const evidence=actors=>({available:true,mode:"preturn-conditional-evidence",actors});
const base=()=>({turn:3,start:{p1a:mon("Dragonite",.51),p2a:mon("Salamence",.8)},
  start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}});
const two=()=>evidence([actor("p1a","Dragonite",[attack("Extreme Speed","p2a"),protect("p1a")]),
  actor("p2a","Salamence",[attack("Dragon Claw","p1a"),protect("p2a")])]);
const neutral=name=>new Pokemon(gen,name,{level:50,nature:"Serious",
  ability:"No Ability",item:"",evs:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0}});
test("both sides use coherent neutral stats and discrete damage branches",()=>{
  const r=buildReplayJoint(base(),two(),"p1");
  assert.equal(r.mode,MODE);assert.equal(r.available,true,r.reason);
  assert.equal(r.profile_count,4);
  const a=r.roster.find(x=>x.slot==="p1a"),b=r.roster.find(x=>x.slot==="p2a");
  assert.equal(a.max_hp,neutral("Dragonite").maxHP());
  assert.equal(a.hp,Math.round(a.max_hp*.51));
  assert.equal(a.speed.min,neutral("Dragonite").rawStats.spe);
  const row=r.choices.find(p=>p.your_actions[0].move==="Extreme Speed").responses[0];
  const rolls=row.resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes;
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral("Salamence"),
    new Move(gen,"Extreme Speed",{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));
  assert.ok(row.remaining_hp.every(x=>x.hp.min>=0&&x.hp.max<=x.max_hp));
  assert.ok(r.assumptions.some(x=>x.includes("not exact replay HP")));
  assert.equal(b.max_hp,neutral("Salamence").maxHP());
  const opposite=buildReplayJoint(base(),two(),"p2");
  assert.equal(opposite.available,true);
  assert.ok(opposite.choices.every(c=>c.your_actions[0].slot==="p2a"));
});
test("current events and postturn state are never consumed",()=>{
  const t=base();
  for(const key of ["events","end","end_context","winner"])Object.defineProperty(t,key,{get(){throw Error("future access");}});
  assert.deepEqual(buildReplayJoint(t,two(),"p1"),buildReplayJoint(base(),two(),"p1"));
});
test("unsupported sources, blocked moves and switches are not simulated",()=>{
  const e=two();
  e.actors[0].actions.push(attack("Hydro Pump","p2a",{status:"blocked"}),
    attack("Dragon Claw","p2a",{source:"current turn"}),attack("Earthquake","p2a"),
    {kind:"switch",entrant_species:"Pikachu",source:"earlier observed reserve",status:"conditional"});
  assert.deepEqual(buildReplayJoint(base(),e,"p1"),buildReplayJoint(base(),two(),"p1"));
});
test("type immunity and Hydro Pump miss are discrete zero outcomes",()=>{
  const t=base();t.start.p2a=mon("Gengar");
  const e=two();e.actors[1]=actor("p2a","Gengar",[protect("p2a")]);
  e.actors[0].actions.push(attack("Hydro Pump","p2a"));
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  const outcomes=name=>r.choices.find(c=>c.your_actions[0].move===name).responses[0].resolved_attacks[0].damage_outcomes;
  assert.deepEqual(outcomes("Extreme Speed"),[0]);assert.ok(outcomes("Hydro Pump").includes(0));
});
test("observed boosts, Tailwind, weather and Trick Room remain conditional",()=>{
  const t=base();t.start.p1a.boosts.spe=1;
  t.start_context={weather:"RainDance",field_effects:["Trick Room"],side_effects:{p1:["Tailwind"],p2:["Reflect"]}};
  const r=buildReplayJoint(t,two(),"p1");
  assert.equal(r.available,true,r.reason);assert.equal(r.trick_room,true);
  assert.equal(r.roster.find(x=>x.slot==="p1a").speed.min,Math.floor(neutral("Dragonite").rawStats.spe*1.5)*2);
});
test("missing conditions and one choice fail closed",()=>{
  const tests=[t=>{t.start.p1a.hp_fraction=null;},t=>{t.start.p1a.boosts.spe=null;},
    t=>{t.start.p1a.boosts.accuracy=1;},t=>{t.start.p1a.status="par";},
    t=>{t.start.p1a.species="Unknown";},t=>{t.start_context.field_effects.push("Psychic Terrain");}];
  for(const mutate of tests){const t=base();mutate(t);const r=buildReplayJoint(t,two(),"p1");
    assert.equal(r.available,false);assert.ok(r.reason);assert.deepEqual(r.choices,[]);}
  const e=two();e.actors[0].actions.pop();assert.equal(buildReplayJoint(base(),e,"p1").available,false);
});
test("bounded samples omit counts deterministically in doubles",()=>{
  const t=base();t.start.p1b=mon("Salamence",.1);t.start.p2b=mon("Dragonite",.1);
  const e=evidence(Object.entries(t.start).map(([s,m])=>actor(s,m.species,
    [protect(s),...Object.keys(t.start).filter(k=>s.slice(0,2)!==k.slice(0,2))
      .flatMap(k=>[attack("Extreme Speed",k),attack("Dragon Claw",k)])])));
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  assert.ok(r.profile_count<=PROFILE_CAP**2&&r.transitions<=TRANSITION_CAP);
  assert.equal(r.enumeration.own_total,25);assert.equal(r.enumeration.opponent_total,25);
  assert.equal(r.enumeration.own_total-r.enumeration.own_included,r.enumeration.omitted_own);
  assert.deepEqual(r,buildReplayJoint(t,e,"p1"));
});

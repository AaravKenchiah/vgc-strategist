"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
const {gen}=require("./champions.cjs");
const {buildOpponentSensitivity,profilesFor,MODE,CAP}=require("./opponent_sensitivity.cjs");
const boosts={atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0};
const mon=species=>({species,hp_fraction:1,boosts:{...boosts},fainted:false,status:null});
const turn=()=>({turn:2,start:{p1a:mon("Dragonite"),p2a:mon("Arcanine")},
  start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}});
const attack=(move,target_slot="p2a",source="earlier observed")=>({kind:"attack",status:"conditional",move,target_slot,source});
const evidence=()=>({available:true,mode:"preturn-conditional-evidence",actors:[{slot:"p1a",species:"Dragonite",actions:[attack("Dragon Claw")]}]});
test("three valid concrete stat allocations and exact pinned normal-roll parity",()=>{
  const r=buildOpponentSensitivity(turn(),evidence(),"p1");
  assert.equal(r.mode,MODE);assert.equal(r.available,true,r.reason);
  const c=r.comparisons[0];assert.equal(c.attacker_build,"Neutral zero-SP attacker");
  assert.equal(c.profiles.length,3);
  const neutral=()=>new Pokemon(gen,"Dragonite",{level:50,nature:"Serious",ability:"No Ability",item:"",evs:profilesFor("Physical")[0].sp});
  for(const p of c.profiles){
    assert.equal(Object.values(p.sp).reduce((a,b)=>a+b),p.label==="Neutral baseline"?0:66);
    assert.ok(Object.values(p.sp).every(n=>n<=32&&n>=0));
    const target=new Pokemon(gen,"Arcanine",{level:50,nature:p.nature,evs:p.sp,ability:"No Ability",item:""});
    assert.deepEqual([p.min_hp,p.max_hp],calculate(gen,neutral(),target,new Move(gen,"Dragon Claw"),new Field({gameType:"Doubles"})).range());
    assert.equal(p.target_max_hp,target.maxHP());
    assert.equal(p.max_percent,100*p.max_hp/p.target_max_hp);
  }
  assert.ok(c.profiles[2].max_percent<c.profiles[0].min_percent);
});
test("uses matched complete attacker build while neutral opponent profiles stay identical",()=>{
  const base=buildOpponentSensitivity(turn(),evidence(),"p1").comparisons[0];
  const imported=new Map([["dragonite",{species:"Dragonite",level:50,nature:"Adamant",ability:"Inner Focus",item:"",
    sp:{hp:2,atk:32,def:0,spa:0,spd:0,spe:32}}]]);
  const c=buildOpponentSensitivity(turn(),evidence(),"p1",imported).comparisons[0];
  assert.equal(c.attacker_build,"Matched imported attacker");
  assert.deepEqual(c.profiles.map(p=>[p.nature,p.sp,p.target_max_hp]),base.profiles.map(p=>[p.nature,p.sp,p.target_max_hp]));
  assert.ok(c.profiles[0].max_hp>base.profiles[0].max_hp);
  imported.get("dragonite").sp=null;
  assert.deepEqual(buildOpponentSensitivity(turn(),evidence(),"p1",imported).comparisons[0],base);
});
test("never reads current or future events; excludes unsupported/current-turn candidates",()=>{
  const initial=turn(),pre=evidence();
  const base=buildOpponentSensitivity(initial,pre,"p1");
  for(const k of ["events","end","winner"])Object.defineProperty(initial,k,{get(){throw Error("future access");}});
  pre.actors[0].actions.push(attack("Hydro Pump","p2a","current turn"),attack("Earthquake"),{...attack("Dragon Claw"),status:"blocked"});
  assert.deepEqual(buildOpponentSensitivity(initial,pre,"p1"),base);
  initial.start_context.mechanics_context_complete=false;
  assert.equal(buildOpponentSensitivity(initial,pre,"p1").available,false);
});
test("bounded deterministic own-slot selection is independent of damage and opposing moves",()=>{
  const t=turn();t.start.p1b=mon("Salamence");t.start.p2b=mon("Garchomp");
  const e=evidence();e.actors[0].actions=["Dragon Claw","Aerial Ace","Extreme Speed"].flatMap(m=>[attack(m),attack(m,"p2b")]);
  e.actors.push({slot:"p1b",species:"Salamence",actions:[attack("Dragon Claw"),attack("Hydro Pump"),attack("Dragon Claw","p2b")]});
  const r=buildOpponentSensitivity(t,e,"p1");
  assert.equal(r.comparisons.length,CAP);
  assert.deepEqual(r.comparisons.map(c=>c.attacker_slot),["p1a","p1b","p1a","p1b"]);
  e.actors[0].actions.reverse();e.actors[1].actions.reverse();
  t.start=Object.fromEntries(Object.entries(t.start).reverse());
  assert.deepEqual(buildOpponentSensitivity(t,e,"p1"),r);
});
test("unknown target species, unsupported accuracy and unknown context fail closed",()=>{
  const t=turn(),e=evidence();
  t.start.p2a.species="missing catalog";assert.equal(buildOpponentSensitivity(t,e,"p1").available,false);
  t.start.p2a=mon("Arcanine");t.start.p1a.boosts.accuracy=1;
  assert.equal(buildOpponentSensitivity(t,e,"p1").available,false);
  t.start.p1a=mon("Dragonite");t.start_context.field_effects=["Gravity"];
  assert.equal(buildOpponentSensitivity(t,e,"p1").available,false);
});

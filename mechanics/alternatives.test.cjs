"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {compareAlternatives,demoScenario,MODE,DIRECT,LIMITS}=require("./alternatives.cjs");
const {gen}=require("./champions.cjs");
const mon=(slot,hp,speed,max_hp=100)=>({slot,hp,max_hp,speed:typeof speed==="number"?{min:speed,max:speed}:speed});
const attack=(move,target_slot,min_hp,max_hp=min_hp)=>({move,target_slot,damage:{min_hp,max_hp},eligible:true});
const protect=()=>({move:"Protect",eligible:true});
const scenario=(combatants,actions,extra={})=>({mode:MODE,perspective:"p1",trick_room:false,combatants,actions,...extra});
const hp=(r,slot)=>r.remaining_hp.find(x=>x.slot===slot);

test("synthetic doubles review compares two own joint choices against the same fixed response",()=>{
  // p1a is threatened by a faster-priority hit. Its partner can damage the
  // lone opponent. Protect preserves p1a; a lower-priority attack is skipped
  // if p1a is KO'd. This is a hypothetical supplied-HP scenario, not a replay.
  const r=compareAlternatives(demoScenario());
  assert.equal(r.available,true);
  assert.equal(r.profile_count,2);
  const atk=r.results.find(x=>x.your_actions[0].move==="Dragon Claw");
  const pr=r.results.find(x=>x.your_actions[0].move==="Protect");
  assert.equal(hp(atk,"p1a").ko_in_every_scenario,true);
  assert.deepEqual([hp(atk,"p2a").min_hp,hp(atk,"p2a").max_hp],[40,50]);
  assert.deepEqual([hp(pr,"p1a").min_hp,hp(pr,"p1a").max_hp],[55,55]);
  assert.deepEqual([hp(pr,"p2a").min_hp,hp(pr,"p2a").max_hp],[40,50]);
  assert.deepEqual(atk.feasible_orders,[["p2a","p1a","p1b"]]);
  assert.deepEqual(pr.feasible_orders,[["p1a","p2a","p1b"]]);
  assert.deepEqual(pr.active_counts.p1,{min:2,max:2});
  assert.equal(r.win_probability,undefined);
  assert.match(r.assumptions.join(" "),/not inferred from replay/);
});
test("damage intervals branch at every integer, including conditional knockout and action cancellation",()=>{
  const r=compareAlternatives(scenario([mon("p1a",50,110),mon("p2a",40,100)],{
    p1a:[attack("Dragon Claw","p2a",35,45)],p2a:[attack("Power Gem","p1a",50)]
  })).results[0];
  assert.deepEqual([hp(r,"p2a").min_hp,hp(r,"p2a").max_hp],[0,5]);
  assert.equal(hp(r,"p2a").ko_possible,true);
  assert.equal(hp(r,"p2a").ko_in_every_scenario,false);
  assert.deepEqual([hp(r,"p1a").min_hp,hp(r,"p1a").max_hp],[0,50]);
  assert.equal(r.distinct_hp_outcomes,6);
  // There is no possible outcome with both combatants fainted; no recoil.
  assert.deepEqual(r.active_counts,{p1:{min:0,max:1},p2:{min:0,max:1}});
});
test("same priority overlapping intervals branch; fixed speed and Trick Room reverse guaranteed order",()=>{
  const actions={p1a:[attack("Power Gem","p2a",100)],p2a:[attack("Dragon Claw","p1a",100)]};
  const r=compareAlternatives(scenario([mon("p1a",100,{min:99,max:101}),mon("p2a",100,100)],actions)).results[0];
  assert.equal(r.feasible_orders.length,2);
  assert.equal(r.distinct_hp_outcomes,2);
  assert.deepEqual(r.remaining_hp.map(x=>[x.min_hp,x.max_hp]),[[0,100],[0,100]]);
  const fast=scenario([mon("p1a",100,101),mon("p2a",100,100)],actions);
  const normal=compareAlternatives(fast).results[0];
  const reversed=compareAlternatives({...fast,trick_room:true}).results[0];
  assert.equal(hp(normal,"p2a").ko_in_every_scenario,true);
  assert.equal(hp(reversed,"p1a").ko_in_every_scenario,true);
  assert.deepEqual(normal.feasible_orders,[["p1a","p2a"]]);
  assert.deepEqual(reversed.feasible_orders,[["p2a","p1a"]]);
  const tied=compareAlternatives(scenario([mon("p1a",100,100),mon("p2a",100,100)],actions)).results[0];
  assert.equal(tied.feasible_orders.length,2);
});
test("global speed interval feasibility filters impossible same-bracket permutations",()=>{
  const r=compareAlternatives(scenario([mon("p1a",100,{min:120,max:130}),mon("p1b",100,{min:100,max:140}),mon("p2a",100,{min:80,max:110})],{
    p1a:[attack("Power Gem","p2a",0)],p1b:[attack("Power Gem","p2a",0)],p2a:[attack("Dragon Claw","p1a",0)]
  })).results[0];
  assert.equal(r.feasible_orders.length,3);
  assert.ok(r.feasible_orders.every(order=>order.indexOf("p1a")<order.indexOf("p2a")));
});
test("base priority remains before ordinary speed even in Trick Room",()=>{
  const r=compareAlternatives(scenario([mon("p1a",100,250),mon("p2a",100,90)],{
    p1a:[attack("Extreme Speed","p2a",100)],p2a:[attack("Dragon Claw","p1a",100)]
  },{trick_room:true})).results[0];
  assert.deepEqual(r.feasible_orders,[["p1a","p2a"]]);
  assert.equal(hp(r,"p2a").ko_in_every_scenario,true);
});
test("both opponent response choices are explored and not pooled into one certainty",()=>{
  const r=compareAlternatives(scenario([mon("p1a",100,120),mon("p2a",100,90)],{
    p1a:[attack("Power Gem","p2a",100)],p2a:[attack("Extreme Speed","p1a",100),protect()]
  },{perspective:"p2"}));
  assert.equal(r.profile_count,2);
  assert.ok(r.results.every(x=>x.your_actions[0].slot==="p2a"));
  assert.equal(hp(r.results[0],"p1a").ko_in_every_scenario,true);
  assert.deepEqual(r.results[1].remaining_hp.map(x=>[x.min_hp,x.max_hp]),[[100,100],[100,100]]);
});
test("no retarget after another actor KOs the selected target",()=>{
  const r=compareAlternatives(scenario([mon("p1a",100,150),mon("p1b",100,140),mon("p2a",100,90),mon("p2b",100,80)],{
    p1a:[attack("Dragon Claw","p2a",100)],p1b:[attack("Power Gem","p2a",100)],
    p2a:[attack("Dragon Claw","p1a",100)],p2b:[protect()]
  })).results[0];
  assert.equal(hp(r,"p2a").ko_in_every_scenario,true);
  assert.deepEqual([hp(r,"p2b").min_hp,hp(r,"p2b").max_hp],[100,100]);
  assert.deepEqual([hp(r,"p1a").min_hp,hp(r,"p1a").max_hp],[100,100]);
});
test("fail closed for invalid or unsupported input, without partial results",()=>{
  const base=scenario([mon("p1a",100,100),mon("p2a",100,100)],{p1a:[attack("Power Gem","p2a",50)],p2a:[protect()]});
  const bad=[
    {...base,mode:"replay"},
    {...base,trick_room:undefined},
    {...base,combatants:[{...base.combatants[0],hp:50.5},base.combatants[1]]},
    {...base,combatants:[{...base.combatants[0],hp:null},base.combatants[1]]},
    {...base,actions:{...base.actions,p1a:[{...base.actions.p1a[0],eligible:false}]}},
    {...base,actions:{...base.actions,p1a:[attack("Fake Out","p2a",50)]}},
    {...base,actions:{...base.actions,p1a:[attack("Close Combat","p2a",50)]}},
    {...base,actions:{...base.actions,p1a:[attack("Hyper Voice","p2a",50)]}},
    {...base,actions:{...base.actions,p1a:[attack("Dragon Claw","p1a",50)]}},
    {...base,actions:{...base.actions,p1a:[attack("Dragon Claw","p2a",50,40)]}},
    {...base,actions:{...base.actions,p1a:[base.actions.p1a[0],base.actions.p1a[0]]}},
    {...base,actions:{p1a:base.actions.p1a}}
  ];
  for(const s of bad){
    const r=compareAlternatives(s);assert.equal(r.available,false);assert.deepEqual(r.results,[]);
  }
  for(const id of DIRECT){const m=gen.moves.get(id);assert.ok(m);assert.ok(m.basePower&&!m.secondaries&&!m.target);}
});
test("profile and work limits reject expensive requests without partial outcomes",()=>{
  const actions=Object.fromEntries(["p1a","p1b","p2a","p2b"].map(slot=>[slot,
    ["Extreme Speed","Dragon Claw","Aerial Ace","Power Gem"].map(move=>attack(move,slot.startsWith("p1")?"p2a":"p1a",10))
  ]));
  const four=[mon("p1a",100,100),mon("p1b",100,100),mon("p2a",100,100),mon("p2b",100,100)];
  const profiles=compareAlternatives(scenario(four,actions));
  assert.equal(profiles.code,"limit");assert.equal(profiles.available,false);
  const broad=four.map(a=>({...a,hp:LIMITS.hp,max_hp:LIMITS.hp}));
  const large=Object.fromEntries(broad.map(a=>[a.slot,[attack("Dragon Claw",a.slot.startsWith("p1")?"p2a":"p1a",0,LIMITS.hp)]]));
  const work=compareAlternatives(scenario(broad,large));
  assert.equal(work.code,"limit");assert.deepEqual(work.results,[]);
});

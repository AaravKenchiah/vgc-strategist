"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {sameResponseComparisons,compareBounds,MAX}=require("./interval_comparison.cjs");
const {LIMITS,compareJointActions,MODE}=require("./joint_actions.cjs");
const hp=(min,max=min)=>({min,max});
const atk=(slot,move,target_slot,priority=0)=>({kind:"attack",slot,actor_id:slot,move,effective_priority:priority,target_slot});
const protect=(slot,success_outcomes=[true,false])=>({kind:"protect",slot,actor_id:slot,move:"Protect",effective_priority:4,success_outcomes});
const wind=(slot,targets)=>({kind:"attack",slot,actor_id:slot,move:"Icy Wind",effective_priority:0,target_slots:targets,
  conditional_speed_drop_on_positive_hit:1});
const response=(opponent_choice_id,opponent_actions,hp_exchange=hp(0),ko_exchange=hp(0))=>({opponent_choice_id,opponent_actions,hp_exchange,ko_exchange});
const choice=(choice_id,your_actions,responses)=>({choice_id,your_actions,responses,
  across_supplied_responses:{hp_exchange:hp(-999,999),ko_exchange:hp(-6,6)}});
const ownA=[atk("p1a","Dragon Claw","p2a"),protect("p1b")];
const ownB=[protect("p1a"),protect("p1b")];
const other=[wind("p2a",["p1a","p1b"]),protect("p2b")];
test("interval separation is strict and unit-specific; invalid, touching and equal intervals are not ordered",()=>{
  for(const [a,b,wanted] of [
    [hp(-4,0),hp(-10,-5),{relation:"first_strictly_higher",minimum_gap:1}],
    [hp(-10,-5),hp(-4,0),{relation:"second_strictly_higher",minimum_gap:1}],
    [hp(-5,0),hp(-10,-5),{relation:"overlap_or_touch"}],
    [hp(-4,6),hp(0,10),{relation:"overlap_or_touch"}],
    [hp(3),hp(3),{relation:"overlap_or_touch"}],
    [hp(-5,10),hp(-5,10),{relation:"overlap_or_touch"}],
    [hp(-6000),hp(6000),{relation:"second_strictly_higher",minimum_gap:12000}]
  ])assert.deepEqual(compareBounds(a,b,MAX.hp),wanted);
  for(const invalid of [null,{},hp(2,1),hp(Infinity),hp(NaN),hp(.5),hp(6001),hp(-6001),hp(true),hp("1"),{...hp(1),marker:"PRIVATE"}])
    assert.deepEqual(compareBounds(invalid,hp(0),MAX.hp),{relation:"unavailable"});
  assert.deepEqual(compareBounds(hp(7),hp(0),MAX.ko),{relation:"unavailable"});
});
test("same response identity normalizes slot, property, spread and Protect-outcome set ordering only",()=>{
  const reordered=[protect("p2b",[false,true]),Object.fromEntries(Object.entries(wind("p2a",["p1b","p1a"])).reverse())];
  const a=choice("a",ownA,[response("r",other,hp(-10,-5),hp(1)),response("extra",[protect("p2a"),protect("p2b")],hp(500))]);
  const b=choice("b",[...ownB].reverse(),[response("r",reordered,hp(-4,3),hp(-1,0))]);
  assert.deepEqual(sameResponseComparisons([a,b],"p1"),[
    {first_choice_id:"a",second_choice_id:"b",opponent_choice_id:"r",hp_exchange:{relation:"second_strictly_higher",minimum_gap:1},ko_exchange:{relation:"first_strictly_higher",minimum_gap:1}}
  ]);
  for(const mismatched of [
    response("different",other,hp(-4,3)),
    response("r",[wind("p2a",["p1a"]),protect("p2b")],hp(-4,3)),
    response("r",[wind("p2a",["p1a","p1b"]),protect("p2b",[true])],hp(-4,3)),
    response("r",[{...other[0],effective_priority:1},other[1]],hp(-4,3)),
    response("r",[{...other[0],actor_id:"different"},other[1]],hp(-4,3)),
    response("r",[other[0],{...other[1],slot:"p2a"}],hp(-4,3)),
    response("r",[other[0],null],hp(-4,3)),
    response("r",[other[0],{...other[1],actor_id:null}],hp(-4,3)),
    response("r",[atk("p2a","Icy Wind","p1a"),other[1]],hp(-4,3)),
    response("r",[{...other[0],target_slots:["p1a","p1a"]},other[1]],hp(-4,3))
  ])assert.deepEqual(sameResponseComparisons([a,{...b,responses:[mismatched]}],"p1"),[]);
  assert.deepEqual(sameResponseComparisons([a,b],"p2"),[]);
});
test("duplicate semantic decisions, duplicate IDs and ambiguous response profiles cannot yield comparison rows",()=>{
  const r=response("r",other), a=choice("a",ownA,[r]), b=choice("b",ownB,[r]);
  const alteredOwn=[atk("p1a","Dragon Claw","p2a",1),protect("p1b",[true])];
  const c=choice("c",alteredOwn,[r]);
  assert.deepEqual(sameResponseComparisons([a,b,c],"p1"),[]); // both versions of the same choice omitted
  assert.deepEqual(sameResponseComparisons([a,{...b,choice_id:"a"}],"p1"),[]);
  const duplicates=[
    [r,{...r,opponent_actions:[protect("p2a"),protect("p2b")]}],
    [r,response("different",other)],
    [r,response("different",[other[0],protect("p2b",[true])])],
    [r,{...r,opponent_actions:null}]
  ];
  for(const responses of duplicates)assert.deepEqual(sameResponseComparisons([a,{...b,responses}],"p1"),[]);
  assert.deepEqual(sameResponseComparisons([a,{...b,your_actions:[protect("p1a"),protect("p1a")]}],"p1"),[]);
  const missing={...r,hp_exchange:null,ko_exchange:hp(-1,-1)};
  const ok=sameResponseComparisons([a,{...b,responses:[missing]}],"p1");
  assert.deepEqual(ok[0].hp_exchange,{relation:"unavailable"});
  assert.deepEqual(ok[0].ko_exchange,{relation:"first_strictly_higher",minimum_gap:1});
  assert.doesNotMatch(JSON.stringify(ok),/across_supplied|PRIVATE/);
});
test("comparison rows remain bounded by the existing profile budget",()=>{
  assert.equal(MAX.choices,LIMITS.choices_per_side);assert.equal(MAX.profiles,LIMITS.profile_pairs);
  assert.equal(MAX.hp,LIMITS.roster_per_side*LIMITS.hp);assert.equal(MAX.ko,LIMITS.roster_per_side);
  const moves=["Dragon Claw","Power Gem","Aerial Ace","Hydro Pump","Quick Attack","Bullet Punch","Aqua Jet","Mach Punch",
    "Dragon Pulse","Smart Strike","High Horsepower","Stone Edge","Aura Sphere","Ice Shard","Shadow Sneak","Vacuum Wave"];
  const responses=moves.slice(0,4).map((move,i)=>response("opp-"+i,[atk("p2a",move,"p1a")],hp(i)));
  const choices=moves.map((move,i)=>choice("own-"+i,[atk("p1a",move,"p2a")],responses));
  const rows=sameResponseComparisons(choices,"p1");
  assert.equal(rows.length,480);
  assert.ok(rows.every(r=>r.hp_exchange.relation==="overlap_or_touch"));
  assert.deepEqual(sameResponseComparisons([...choices,choice("extra",ownA,responses)],"p1"),[]);
  assert.deepEqual(sameResponseComparisons(choices.map(c=>({...c,responses:[...responses,response("more",[protect("p2a")])]})),"p1"),[]);
});
test("both actual engine perspectives independently use opposing loss minus own loss",()=>{
  const roster=[{id:"a",side:"p1",slot:"p1a",hp:100,max_hp:100,speed:hp(110)},
    {id:"b",side:"p2",slot:"p2a",hp:100,max_hp:100,speed:hp(90)}];
  for(const perspective of ["p1","p2"]){
    const own=perspective+"a",other=perspective==="p1"?"p2a":"p1a",
      ownId=perspective==="p1"?"a":"b",otherId=perspective==="p1"?"b":"a";
    const action=(slot,target,receiver,roll)=>({kind:"attack",slot,eligible:true,move:"Dragon Claw",effective_priority:0,target_slot:target,damage_by_target:{[receiver]:[roll]}});
    const input={mode:MODE,perspective,fixed_effects_confirmed:true,trick_room:false,roster,
      own_choices:[{id:"attack",actions:[action(own,other,otherId,30)]},
        {id:"guard",actions:[{kind:"protect",slot:own,eligible:true,effective_priority:4,success_outcomes:[true]}]}],
      opponent_choices:[{id:"response",actions:[action(other,own,ownId,40)]}]};
    const r=compareJointActions(input);assert.equal(r.available,true,r.reason);assert.equal(r.perspective,perspective);
    assert.deepEqual(r.same_response_comparisons[0].hp_exchange,{relation:"second_strictly_higher",minimum_gap:10});
  }
});

test("a same-scenario comparison cannot align profiles with different starting actor identities",()=>{
  const r=response("r",other),a=choice("a",ownA,[r]),b=choice("b",ownB,[r]);
  assert.deepEqual(sameResponseComparisons([a,{...b,your_actions:[{...ownB[0],actor_id:"different"},ownB[1]]}],"p1"),[]);
  assert.deepEqual(sameResponseComparisons([a,{...b,your_actions:[ownB[0]]}],"p1"),[]);
  const alternate=[{...other[0],actor_id:"different"},other[1]];
  assert.deepEqual(sameResponseComparisons([
    {...a,responses:[r,response("other",alternate)]},
    {...b,responses:[r,response("other",alternate)]}
  ],"p1"),[]);
});

test("browser exact public-action validator stays in parity with every pinned admitted move and malformed metadata",()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  const {profileKey}=require("./interval_comparison.cjs");
  const {gen}=require("./review_catalog.cjs");
  const {JOINT_DIRECT,NEUTRAL_DIRECT,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,NEUTRAL_SPEED_DIRECT}=require("./replay_moves.cjs");
  const src=fs.readFileSync(path.join(__dirname,"..","web","app.js"),"utf8");
  const block=src.split("// BEGIN comparison annotation contract (pure browser mirror).")[1].split("// END comparison annotation contract.")[0];
  const browser=vm.runInNewContext(block+"\nintervalComparisonContract;");
  const direct=[...JOINT_DIRECT,"fakeout","feint"],neutral=[...NEUTRAL_DIRECT,...NEUTRAL_SPEED_DIRECT],spread=[...JOINT_SPREAD,...NEUTRAL_SPEED_SPREAD];
  const names=ids=>ids.map(id=>gen.moves.get(id).name).sort();
  assert.deepEqual([...browser.directNames].sort(),names(direct));
  assert.deepEqual([...browser.neutralNames].sort(),names(neutral));
  assert.deepEqual([...browser.spreadNames].sort(),names(spread));
  for(const side of ["p1","p2"]){
    const actor=side+"a",opp=side==="p1"?"p2a":"p1a",partner=side+"b",enemyB=opp.slice(0,2)+"b";
    const valid=[...direct.map(id=>({...atk(actor,gen.moves.get(id).name,opp,gen.moves.get(id).priority??0),
      ...(id==="fakeout"?{conditional_flinch:true,entry_scope:"opening"}:{}),...(id==="feint"?{conditional_protection_break:true}:{})})),
      ...neutral.map(id=>({...atk(actor,gen.moves.get(id).name,opp),...(["rocktomb","mudshot"].includes(id)?{conditional_speed_drop_on_positive_hit:1}:{})})),
      ...spread.map(id=>({kind:"attack",slot:actor,actor_id:actor,move:gen.moves.get(id).name,effective_priority:0,
        target_slots:[opp,enemyB],...(["icywind","electroweb"].includes(id)?{conditional_speed_drop_on_positive_hit:1}:{})})),
      protect(actor),{kind:"switch",slot:actor,actor_id:actor,entrant_id:"reserve"},
      ...["Tailwind","Wide Guard","Quick Guard"].map(move=>({kind:"support",slot:actor,actor_id:actor,move,effective_priority:move==="Tailwind"?0:3,target_side:side})),
      {kind:"support",slot:actor,actor_id:actor,move:"Helping Hand",effective_priority:5,target_slot:partner},
      {kind:"support",slot:actor,actor_id:actor,move:"Scary Face",effective_priority:0,target_slot:opp}];
    for(const action of valid){
      const a=[action];assert.notEqual(profileKey(a,side),null,action.move);
      assert.equal(JSON.stringify(browser.profileKey(a,side)),JSON.stringify(profileKey(a,side)),action.move);
      const missing={...action};delete missing.actor_id;
      for(const malformed of [missing,{...action,actor_id:"bad opaque ID"},{...action,PRIVATE_EXTRA:"marker"},
        {...action,slot:opp}, {...action,effective_priority:null}].filter(x=>x.kind!=="switch"||!Object.hasOwn(x,"effective_priority")||x.effective_priority===null)){
        assert.equal(browser.profileKey([malformed],side),null);assert.equal(profileKey([malformed],side),null);
      }
    }
    const malformed=[{kind:"attack",slot:actor,actor_id:actor,move:"NON_CATALOG_SYNTHETIC"},
      {...wind(actor,[opp,opp])},{...wind(actor,[opp]),conditional_speed_drop_on_positive_hit:0},
      {...protect(actor),success_outcomes:[true,true]},{...atk(actor,"Dragon Claw",opp),effective_priority:undefined}];
    for(const a of malformed){assert.equal(browser.profileKey([a],side),null);assert.equal(profileKey([a],side),null);}
  }
  const r=response("r",other),a=choice("a",ownA,[r]),b=choice("b",ownB,[r]);
  const absentTarget=response("r",[atk("p2a","Dragon Claw","p1b")]);
  const subset=response("r",[wind("p2a",["p1a"]),protect("p2b")]);
  for(const choices of [[a,b],[a,{...b,your_actions:[{...ownB[0],actor_id:"different"},ownB[1]]}],
    [a,{...b,responses:[r,response("duplicate",other)]}],[a,b,{...a,choice_id:"duplicate-own"}],
    [choice("a",[atk("p1a","Dragon Claw","p2a")],[absentTarget]),choice("b",[protect("p1a")],[absentTarget])],
    [{...a,responses:[subset]},{...b,responses:[subset]}]]){
    assert.equal(JSON.stringify(browser.sameResponseComparisons(choices,"p1")),JSON.stringify(sameResponseComparisons(choices,"p1")));
  }
});

test("same-response scope refuses nonexistent starting-board targets and incomplete opponent spreads",()=>{
  const onlyOwn=[atk("p1a","Dragon Claw","p2a")],guardOwn=[protect("p1a")],opp=[protect("p2a")];
  const r=response("r",opp);
  const badOwn=choice("attack",[atk("p1a","Dragon Claw","p2b")],[r]),b=choice("guard",guardOwn,[r]);
  assert.deepEqual(sameResponseComparisons([badOwn,b],"p1"),[]);
  const badOpp=response("r",[atk("p2a","Dragon Claw","p1b")]);
  assert.deepEqual(sameResponseComparisons([choice("attack",onlyOwn,[badOpp]),choice("guard",guardOwn,[badOpp])],"p1"),[]);
  const subset=response("r",[wind("p2a",["p1a"]),protect("p2b")]);
  assert.deepEqual(sameResponseComparisons([choice("a",ownA,[subset]),choice("b",ownB,[subset])],"p1"),[]);
  const aliased=response("r",[{...protect("p2a"),actor_id:"p1a"}]);
  assert.deepEqual(sameResponseComparisons([choice("attack",onlyOwn,[aliased]),choice("guard",guardOwn,[aliased])],"p1"),[]);
  const switchAlias=choice("switch",[{kind:"switch",slot:"p1a",actor_id:"p1a",entrant_id:"p2a"}],[r]);
  assert.deepEqual(sameResponseComparisons([switchAlias,b],"p1"),[]);
});

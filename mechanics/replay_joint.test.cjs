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
test("unsupported sources, blocked moves and unverified switches are not simulated",()=>{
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
test("recorded terrains match pinned calculator for conditional neutral direct damage",()=>{
  for(const [terrain,move] of [["Electric","Thunderbolt"],["Grassy","Energy Ball"],
    ["Psychic","Psychic"],["Misty","Dragon Pulse"]]){
    // A grounded target not immune to Dragon is required to test Misty reduction.
    const t=base();t.start={p1a:mon("Pikachu"),p2a:mon("Rillaboom")};
    t.start_context.field_effects=[terrain+" Terrain"];
    const e=evidence([actor("p1a","Pikachu",[attack(move,"p2a"),protect("p1a")]),
      actor("p2a","Rillaboom",[protect("p2a")])]);
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const rolls=r.choices.find(c=>c.your_actions[0].move===move).responses[0].resolved_attacks[0].damage_outcomes;
    const pinned=(field)=>[...new Set([false,true].flatMap(isCrit=>
      calculate(gen,neutral("Pikachu"),neutral("Rillaboom"),new Move(gen,move,{isCrit}),
        new Field({gameType:"Doubles",...field})).damage))].sort((a,b)=>a-b);
    assert.deepEqual(rolls,pinned({terrain}));assert.notDeepEqual(rolls,pinned({}));
    assert.ok(r.assumptions.some(x=>x.includes("NO proc")));
  }
});
test("Psychic Terrain damage is zero for a neutral grounded priority target but not airborne target",()=>{
  const t=base();t.start_context.field_effects=["Psychic Terrain"];
  t.start.p2a=mon("Rillaboom");const e=two();
  e.actors[1]=actor("p2a","Rillaboom",[protect("p2a")]);
  let r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices.find(c=>c.your_actions[0].move==="Extreme Speed").responses[0].resolved_attacks[0].damage_outcomes,[0]);
  t.start.p2a=mon("Salamence");e.actors[1].species="Salamence";
  r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  assert.ok(r.choices.find(c=>c.your_actions[0].move==="Extreme Speed").responses[0].resolved_attacks[0].damage_outcomes.every(x=>x>0));
});
test("expanded moves preserve miss branches and fixed-hit parity",()=>{
  const t=base();t.start.p2a=mon("Rillaboom");
  for(const move of ["Kowtow Cleave","High Horsepower","Stone Edge","Play Rough","Focus Blast","Iron Head"]){
    const e=evidence([actor("p1a","Dragonite",[attack(move,"p2a"),protect("p1a")]),
      actor("p2a","Rillaboom",[protect("p2a")])]);
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const rolls=r.choices.find(c=>c.your_actions[0].move===move).responses[0].resolved_attacks[0].damage_outcomes;
    const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral("Rillaboom"),new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage);
    if(["High Horsepower","Stone Edge","Play Rough","Focus Blast"].includes(move))expected.push(0);
    assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));
  }
});
test("missing conditions and one choice fail closed",()=>{
  const tests=[t=>{t.start.p1a.hp_fraction=null;},t=>{t.start.p1a.boosts.spe=null;},
    t=>{t.start.p1a.boosts.accuracy=1;},t=>{t.start.p1a.status="slp";},
    t=>{t.start.p1a.species="Unknown";},t=>{t.start_context.field_effects.push("Wonder Room");},
    t=>{t.start_context.field_effects.push("Psychic Terrain","Electric Terrain");},
    t=>{t.start_context.mechanics_context_complete=false;}];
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
test("known reserve switches recompute recipient-specific rolls, preserve outgoing health and expose assumptions",()=>{
  const t=base(),e=two();
  const a=e.actors[0];
  a.reserve_evidence=[{species:"Gengar",hp_fraction:.6,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  a.actions.push({kind:"switch",entrant_species:"Gengar",status:"conditional",source:"earlier observed reserve"});
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  const sw=r.choices.find(c=>c.your_actions.some(a=>a.kind==="switch"));
  assert.ok(sw);const entrant=sw.your_actions[0].entrant_id;
  const reserve=r.roster.find(x=>x.id===entrant),active=r.roster.find(x=>x.id==="p1a");
  assert.equal(reserve.species,"Gengar");assert.equal(reserve.slot,null);
  assert.equal(reserve.hp,Math.round(neutral("Gengar").maxHP()*.6));
  const response=sw.responses.find(x=>x.opponent_actions[0].move==="Dragon Claw");
  const hit=response.resolved_attacks[0];
  assert.equal(hit.recipient_id,entrant);
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Salamence"),neutral("Gengar"),
    new Move(gen,"Dragon Claw",{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(hit.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  assert.deepEqual(response.remaining_hp.find(x=>x.id===active.id).hp,{min:active.hp,max:active.hp});
  assert.notDeepEqual(hit.damage_outcomes,r.choices.find(c=>c.your_actions[0].move==="Extreme Speed")
    .responses.find(x=>x.opponent_actions[0].move==="Dragon Claw").resolved_attacks.find(x=>x.slot==="p2a").damage_outcomes);
});
test("switch evidence requires strictly earlier status, health and identity, and no block",()=>{
  const reserve={species:"Gengar",hp_fraction:.6,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"};
  const action={kind:"switch",entrant_species:"Gengar",status:"conditional",source:"earlier observed reserve"};
  for(const [entry,sw] of [
    [{...reserve,last_seen_turn:3,switched_out_turn:3},action],
    [{...reserve,last_known_status:"slp"},action],
    [{...reserve,last_known_status:"frz"},action],
    [{...reserve,hp_fraction:0},action],
    [{...reserve,species:"Dragonite"},{...action,entrant_species:"Dragonite"}],
    [reserve,{...action,status:"unsupported"}],
    [reserve,{...action,source:"team sheet"}]
  ]){
    const e=two();e.actors[0].reserve_evidence=[entry];e.actors[0].actions.push(sw);
    assert.deepEqual(buildReplayJoint(base(),e,"p1"),buildReplayJoint(base(),two(),"p1"));
  }
  const {last_known_status,...unknown}=reserve;
  const e=two();e.actors[0].reserve_evidence=[unknown];e.actors[0].actions.push(action);
  assert.deepEqual(buildReplayJoint(base(),e,"p1"),buildReplayJoint(base(),two(),"p1"));
});
test("a doubles profile never switches the same reserve into both positions",()=>{
  const t=base();t.start.p1b=mon("Garchomp",.1);
  const e=two();e.actors.push(actor("p1b","Garchomp",[protect("p1b")]));
  const row={species:"Gengar",hp_fraction:.6,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"};
  for(const a of e.actors.filter(x=>x.slot.startsWith("p1"))){
    a.reserve_evidence=[row];a.actions.push({kind:"switch",entrant_species:"Gengar",status:"conditional",source:"earlier observed reserve"});
  }
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  assert.equal(r.enumeration.own_total,5); // 3 x 2, minus duplicate-reserve profile
  assert.ok(r.choices.some(c=>c.your_actions.some(a=>a.kind==="switch")));
  assert.ok(r.choices.every(c=>c.your_actions.filter(a=>a.kind==="switch").length<=1));
});
test("strictly earlier public switch-out flows through evidence into the paired engine",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const t=base();t.turn=2;
  const previous={...base(),turn:1,start:{p1a:mon("Gengar",.6),p2a:mon("Salamence",.8)},
    events:[{kind:"entry",slot:"p1a",species:"Dragonite",hp_fraction:.51}]};
  const sheets={p1:[{species:"Gengar",moves:[]},{species:"Dragonite",moves:["Protect","Extreme Speed"]}],
    p2:[{species:"Salamence",moves:["Protect","Dragon Claw"]}]};
  const future={turn:3,get events(){throw Error("future access");}};
  Object.defineProperty(t,"events",{get(){throw Error("current event access");}});
  const e=buildActionEvidence(t,sheets,new Map(),"p1",[previous,t,future]);
  const a=e.actors.find(x=>x.slot==="p1a");
  assert.ok(a.actions.some(x=>x.kind==="switch"&&x.entrant_species==="Gengar"&&x.status==="conditional"));
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  assert.ok(r.choices.some(c=>c.your_actions.some(x=>x.kind==="switch")));
});
test("Psychic Terrain prevention is recalculated for each hypothetical switch recipient",()=>{
  const t=base();t.start_context.field_effects=["Psychic Terrain"];
  const e=two();const a=e.actors[1];
  a.reserve_evidence=[{species:"Rillaboom",hp_fraction:.6,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  a.actions.push({kind:"switch",entrant_species:"Rillaboom",status:"conditional",source:"earlier observed reserve"});
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const choice=r.choices.find(c=>c.your_actions[0].move==="Extreme Speed");
  const sw=choice.responses.find(x=>x.opponent_actions[0].kind==="switch");
  const stay=choice.responses.find(x=>x.opponent_actions[0].move==="Dragon Claw");
  assert.deepEqual(sw.resolved_attacks.find(x=>x.slot==="p1a").damage_outcomes,[0]);
  assert.ok(stay.resolved_attacks.find(x=>x.slot==="p1a").damage_outcomes.every(x=>x>0));
});
test("Aura Sphere enables joint comparison when fixed direct damage is the only supported attack",()=>{
  const t=base();t.start.p1a=mon("Incineroar");t.start.p2a=mon("Rillaboom",.4);
  const e=evidence([actor("p1a","Incineroar",[
    {kind:"attack",move:"Aura Sphere",target_slot:"p2a",source:"team sheet",status:"conditional"},protect("p1a")]),
    actor("p2a","Rillaboom",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  assert.ok(r.choices.some(c=>c.your_actions[0].move==="Aura Sphere"));
});
test("Snarl spread joint scenarios are withheld because SpAtk drop is guaranteed on hit",()=>{
  const t=base();t.start.p1a=mon("Incineroar");t.start.p2a=mon("Rillaboom",.4);
  const e=evidence([actor("p1a","Incineroar",[
    {kind:"attack",move:"Snarl",target_slots:["p2a"],source:"team sheet",status:"conditional"},protect("p1a")]),
    actor("p2a","Rillaboom",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,false);
  assert.match(r.reason,/Fewer than two supported paired choices|no supported conditional attack/i);
});
test("spread neutral rolls match pinned doubles and target override without changing doubles screens",()=>{
  for(const [move,miss,attacker] of [["Dazzling Gleam",false,"Salamence"],["Rock Slide",true,"Salamence"],["Heat Wave",true,"Salamence"],["Hyper Voice",false,"Salamence"]]){
    const t=base();t.start.p1a=mon(attacker);
    t.start.p2a=mon("Rillaboom",.08);t.start.p2b=mon("Primarina",.08);
    t.start_context.side_effects.p2=["Light Screen"];
    const e=evidence([actor("p1a",attacker,[
      {kind:"attack",move,target_slots:["p2a","p2b"],source:"team sheet",status:"conditional"},protect("p1a")]),
      actor("p2a","Rillaboom",[protect("p2a")]),actor("p2b","Primarina",[protect("p2b")])]);
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const q=r.choices.find(c=>c.your_actions[0].move===move).responses[0];
    for(const x of q.resolved_attacks){
      const target=t.start[x.target_slot].species;
      const expected=(count)=>{
        const rolls=[false,true].flatMap(isCrit=>calculate(gen,neutral(attacker),neutral(target),
          new Move(gen,move,{isCrit,...(count===1?{overrides:{target:"any"}}:{})}),
          new Field({gameType:"Doubles",defenderSide:{isLightScreen:true}})).damage);
        if(miss)rolls.push(0);return [...new Set(rolls)].sort((a,b)=>a-b);
      };
      assert.deepEqual(x.damage_outcomes_by_living_target_count,{1:expected(1),2:expected(2)});
      assert.notDeepEqual(expected(1),expected(2));
    }
    assert.deepEqual(q.opponent_actions.map(a=>a.slot),["p2a","p2b"]);
  }
});
test("single living opposing target uses unpenalized spread rolls and no extra targeting",()=>{
  const t=base(),e=two();
  e.actors[0].actions=[{kind:"attack",move:"Hyper Voice",target_slots:["p2a"],source:"earlier observed",status:"conditional"},protect("p1a")];
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const row=r.choices.find(c=>c.your_actions[0].move==="Hyper Voice").responses[0].resolved_attacks[0];
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral("Salamence"),
    new Move(gen,"Hyper Voice",{isCrit,overrides:{target:"any"}}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(row.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  assert.deepEqual(Object.keys(row.damage_outcomes_by_living_target_count),["1"]);
});
test("Blizzard miss branch is withheld in recorded snow but present without snow",()=>{
  const t=base();t.start.p2a=mon("Rillaboom");
  const e=evidence([actor("p1a","Dragonite",[
    {kind:"attack",move:"Blizzard",target_slots:["p2a"],source:"earlier observed",status:"conditional"},protect("p1a")]),
    actor("p2a","Rillaboom",[protect("p2a")])]);
  const rolls=()=>{const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    return r.choices.find(c=>c.your_actions[0].move==="Blizzard").responses[0].resolved_attacks[0].damage_outcomes;};
  assert.ok(rolls().includes(0));t.start_context.weather="Snowscape";
  assert.ok(rolls().every(x=>x>0));
});
test("independent spread roll products respect deterministic bounded replay budget",()=>{
  const t=base();t.start={p1a:mon("Salamence"),p1b:mon("Primarina"),p2a:mon("Rillaboom"),p2b:mon("Dragonite")};
  const e=evidence(Object.entries(t.start).map(([s,m])=>actor(s,m.species,[
    {kind:"attack",move:"Rock Slide",target_slots:Object.keys(t.start).filter(k=>k.slice(0,2)!==s.slice(0,2)),source:"earlier observed",status:"conditional"},protect(s)
  ])));
  const r=buildReplayJoint(t,e,"p1");
  assert.deepEqual(r,buildReplayJoint(t,e,"p1"));
  if(r.available){
    assert.ok(r.transitions<=TRANSITION_CAP);assert.ok(r.profile_count<=PROFILE_CAP**2);
    assert.equal(r.enumeration.own_total,4);assert.equal(r.enumeration.opponent_total,4);
    assert.ok(r.enumeration.omitted_own+r.enumeration.omitted_opponent>0);
  }else{assert.match(r.reason,/budget/);assert.deepEqual(r.choices,[]);}
});
test("overbudget optional spread profiles cannot suppress feasible original direct comparison",()=>{
  const t=base();
  t.start={p1a:mon("Salamence"),p1b:mon("Primarina"),p2a:mon("Rillaboom"),p2b:mon("Dragonite")};
  const e=evidence(Object.entries(t.start).map(([s,m])=>actor(s,m.species,[
    {kind:"attack",move:"Air Cutter",target_slots:Object.keys(t.start).filter(k=>k.slice(0,2)!==s.slice(0,2)),source:"earlier observed",status:"conditional"},
    ...(s==="p1a"?[attack("Dragon Claw","p2a")]:[]),protect(s)
  ])));
  const result=buildReplayJoint(t,e,"p1");
  assert.equal(result.available,true,result.reason);
  assert.equal(result.enumeration.budget_fallback,"non_spread");
  assert.equal(result.enumeration.own_total,6);
  assert.equal(result.enumeration.opponent_total,4);
  assert.equal(result.enumeration.omitted_own,4);assert.equal(result.enumeration.omitted_opponent,3);
  assert.ok(result.assumptions.some(x=>x.includes("computational filtering")));
  const old=structuredClone(e);
  for(const a of old.actors)a.actions=a.actions.filter(m=>!m.target_slots);
  const direct=buildReplayJoint(t,old,"p1");
  assert.equal(direct.available,true,direct.reason);
  // IDs remain those of the full expanded enumeration; choice and outcomes
  // are invariant to the optional branch once it is computationally filtered.
  const comparable=r=>r.choices.map(c=>({...c,choice_id:null,responses:c.responses.map(x=>({...x,opponent_choice_id:null}))}));
  assert.deepEqual(comparable(result),comparable(direct));
  assert.equal(result.transitions,direct.transitions);
  assert.ok(result.transitions<=TRANSITION_CAP);
  assert.deepEqual(buildReplayJoint(t,e,"p1"),result);
});
test("an incomplete optional spread calculation is withheld without losing independent direct comparisons",(tc)=>{
  const t=base(),e=two();
  e.actors[0].actions.push({kind:"attack",move:"Air Cutter",target_slots:["p2a"],source:"earlier observed",status:"conditional"});
  const original=gen.moves.get.bind(gen.moves);
  // Simulate a pinned-data mismatch in the optional spread candidate only.
  tc.mock.method(gen.moves,"get",id=>{
    const m=original(id);return id==="aircutter"?{...m,target:"any"}:m;
  });
  const result=buildReplayJoint(t,e,"p1");
  assert.equal(result.available,true,result.reason);
  assert.equal(result.enumeration.withheld_spread_candidates,1);
  assert.equal(result.enumeration.own_total,2);
  assert.ok(result.assumptions.some(x=>x.includes("incomplete profiles")));
  const direct=buildReplayJoint(t,two(),"p1");
  assert.deepEqual(result.choices,direct.choices);
});
test("opening Fake Out uses pinned rolls, does not flinch immunity, and refuses unverified later entry",()=>{
  const t=base();t.turn=1;t.start.p1a=mon("Incineroar");t.start.p2a=mon("Rillaboom");
  const e=evidence([actor("p1a","Incineroar",[attack("Fake Out","p2a",{source:"team sheet",opening_entry:true}),protect("p1a")]),
    actor("p2a","Rillaboom",[attack("Power Gem","p1a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const choice=r.choices.find(c=>c.your_actions[0].move==="Fake Out"),q=choice.responses[0];
  assert.equal(choice.your_actions[0].conditional_flinch,true);
  const hit=q.resolved_attacks[0];
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Incineroar"),neutral("Rillaboom"),
    new Move(gen,"Fake Out",{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(hit.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  assert.equal(q.remaining_hp.find(x=>x.id==="p1a").hp.min,neutral("Incineroar").maxHP());
  t.start.p2a=mon("Gengar");e.actors[1].species="Gengar";
  const immune=buildReplayJoint(t,e,"p1");assert.equal(immune.available,true,immune.reason);
  const noHit=immune.choices.find(c=>c.your_actions[0].move==="Fake Out").responses[0];
  assert.deepEqual(noHit.resolved_attacks[0].damage_outcomes,[0]);
  assert.ok(noHit.remaining_hp.find(x=>x.id==="p1a").hp.max<neutral("Incineroar").maxHP());
  t.turn=2;assert.equal(buildReplayJoint(t,e,"p1").available,false);
  t.turn=1;delete e.actors[0].actions[0].opening_entry;
  assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("mixed paired variant uses matched own SP/nature and neutral opponent without replacing baseline",()=>{
  const t=base();t.start.p1a=mon("Incineroar");
  const e=evidence([actor("p1a","Incineroar",[attack("High Horsepower","p2a"),protect("p1a")]),
    actor("p2a","Salamence",[attack("Dragon Claw","p1a"),protect("p2a")])]);
  const points={hp:16,atk:32,def:2,spa:0,spd:0,spe:16};
  const imported=new Map([["incineroar",{species:"Incineroar",level:50,nature:"Adamant",sp:points,item:"Expert Belt",ability:"Intimidate"}]]);
  const neutralResult=buildReplayJoint(t,e,"p1");
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});
  assert.equal(mixed.available,true,mixed.reason);
  assert.equal(mixed.mode,"replay-imported-vs-neutral-joint-v1");
  const own=mixed.roster.find(x=>x.slot==="p1a"),opp=mixed.roster.find(x=>x.slot==="p2a");
  const user=new Pokemon(gen,"Incineroar",{level:50,nature:"Adamant",evs:points,item:"Expert Belt",ability:"Intimidate"});
  assert.equal(own.max_hp,user.maxHP());assert.equal(own.speed.min,user.rawStats.spe);
  assert.equal(own.build_source,"matched imported");
  assert.equal(opp.max_hp,neutral("Salamence").maxHP());assert.equal(opp.build_source,"neutral opponent");
  assert.equal(own.build,undefined);
  const incoming=mixed.choices.find(x=>x.your_actions[0].move==="High Horsepower")
    .responses.find(x=>x.opponent_actions[0].move==="Dragon Claw").resolved_attacks.find(x=>x.slot==="p2a");
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Salamence"),user,
    new Move(gen,"Dragon Claw",{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(incoming.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  const missing=buildReplayJoint(t,e,"p1",{mixed:true,imported:new Map()});
  assert.equal(missing.available,false);assert.match(missing.reason,/complete supplied|current matched/);
  assert.deepEqual(buildReplayJoint(t,e,"p1"),neutralResult);
});
test("mixed variant avoids current/future getters, own reserve build and Fake Out",()=>{
  const t=base();t.start.p1a=mon("Incineroar");t.turn=2;
  const own=actor("p1a","Incineroar",[attack("Power Gem","p2a"),protect("p1a")]);
  own.reserve_evidence=[{species:"Gengar",hp_fraction:.6,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  own.actions.push({kind:"switch",entrant_species:"Gengar",status:"conditional",source:"earlier observed reserve"});
  const e=evidence([own,actor("p2a","Salamence",[protect("p2a")])]);
  const imported=new Map([["incineroar",{species:"Incineroar",level:50,nature:"Adamant",sp:{hp:0,atk:32,def:2,spa:0,spd:0,spe:32},item:"",ability:"Intimidate"}]]);
  for(const key of ["events","end","end_context","winner"])Object.defineProperty(t,key,{get(){throw Error("future access");}});
  const r=buildReplayJoint(t,e,"p1",{mixed:true,imported});
  assert.equal(r.available,true,r.reason);assert.ok(r.roster.every(a=>a.species!=="Gengar"));
  assert.ok(r.choices.every(c=>c.your_actions[0].kind!=="switch"));
  t.turn=1;own.actions.push(attack("Fake Out","p2a",{source:"team sheet",opening_entry:true}));
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(mixed.available,true,mixed.reason);
  assert.ok(mixed.choices.every(c=>c.your_actions[0].move!=="Fake Out"));
  const neutral=buildReplayJoint(t,e,"p1");assert.ok(neutral.choices.some(c=>c.your_actions[0].move==="Fake Out"));
});
test("replay Helping Hand uses separately pinned boosted damage and leaves mixed variant excluded",()=>{
  const t=base();
  t.start={p1a:mon("Salamence"),p1b:mon("Dragonite"),p2a:mon("Rillaboom",.45)};
  const e=evidence([actor("p1a","Salamence",[
    {kind:"support",move:"Helping Hand",target_slot:"p1b",source:"team sheet",status:"conditional"},protect("p1a")]),
    actor("p1b","Dragonite",[attack("Dragon Claw","p2a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const h=r.choices.find(c=>c.your_actions[0].kind==="support").responses[0];
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral("Rillaboom"),
    new Move(gen,"Dragon Claw",{isCrit}),new Field({gameType:"Doubles",attackerSide:{isHelpingHand:true}})).damage);
  assert.deepEqual(h.resolved_attacks[0].damage_outcomes_with_helping_hand,[...new Set(expected)].sort((a,b)=>a-b));
  assert.deepEqual(h.resolved_support,[{slot:"p1a",target_slot:"p1b",recipient_id:"p1b",move:"Helping Hand"}]);
  assert.ok(r.transitions<=TRANSITION_CAP);
  const normal=r.choices.find(c=>c.your_actions[0].kind==="protect").responses[0];
  assert.equal(normal.resolved_attacks[0].damage_outcomes_with_helping_hand,undefined);
  const imported=new Map([["salamence",{species:"Salamence",level:50,nature:"Serious",sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0},ability:"Intimidate",item:""}],
    ["dragonite",{species:"Dragonite",level:50,nature:"Serious",sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0},ability:"Inner Focus",item:""}]]);
  assert.equal(buildReplayJoint(t,e,"p1",{mixed:true,imported}).available,false);
});
test("replay post-opening Fake Out requires aligned recorded replacement metadata",()=>{
  const t=base();t.turn=4;
  const e=evidence([actor("p1a","Dragonite",[attack("Fake Out","p2a",{source:"earlier observed",first_action_entry:true,entry_evidence:"recorded replacement",entry_turn:4}),protect("p1a")]),
    actor("p2a","Salamence",[attack("Dragon Claw","p1a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  assert.ok(r.choices.some(c=>c.your_actions[0].entry_scope==="recorded replacement"));
  for(const change of [x=>delete x.first_action_entry,x=>x.entry_turn=3,x=>x.entry_evidence="opening"]){
    const copy=structuredClone(e);change(copy.actors[0].actions[0]);assert.equal(buildReplayJoint(t,copy,"p1").available,false);
  }
});
test("neutral recorded paralysis halves effective speed with Tailwind and branches move interruption",()=>{
  const t=base();t.start.p1a=mon("Dragonite");t.start.p1a.status="par";
  t.start_context.side_effects.p1=["Tailwind"];
  const e=evidence([actor("p1a","Dragonite",[attack("Extreme Speed","p2a"),protect("p1a")]),
    actor("p2a","Salamence",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const a=r.roster.find(x=>x.slot==="p1a"),b=r.roster.find(x=>x.slot==="p2a");
  assert.equal(a.speed.min,neutral("Dragonite").rawStats.spe);assert.equal(a.paralyzed,true);
  const q=r.choices.find(c=>c.your_actions[0].move==="Extreme Speed").responses[0];
  const hp=q.remaining_hp.find(x=>x.id==="p2a").hp;
  assert.ok(hp.min<b.hp);assert.equal(hp.max,b.hp);
  assert.ok(r.transitions<=TRANSITION_CAP);
  const imported=new Map([["dragonite",{species:"Dragonite",level:50,nature:"Serious",sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0},ability:"Inner Focus",item:""}]]);
  assert.equal(buildReplayJoint(t,e,"p1",{mixed:true,imported}).available,false);
});
test("Helping Hand spread damage matches separately pinned one- and two-target rolls",()=>{
  const t=base();t.start={p1a:mon("Salamence"),p1b:mon("Dragonite"),p2a:mon("Rillaboom",.12),p2b:mon("Primarina",.12)};
  const e=evidence([actor("p1a","Salamence",[{kind:"support",move:"Helping Hand",target_slot:"p1b",source:"team sheet",status:"conditional"},protect("p1a")]),
    actor("p1b","Dragonite",[{kind:"attack",move:"Hyper Voice",target_slots:["p2a","p2b"],source:"team sheet",status:"conditional"}]),
    actor("p2a","Rillaboom",[protect("p2a")]),actor("p2b","Primarina",[protect("p2b")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const q=r.choices.find(c=>c.your_actions[0].kind==="support").responses[0];
  for(const x of q.resolved_attacks){
    const expected=count=>[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral(t.start[x.target_slot].species),
      new Move(gen,"Hyper Voice",{isCrit,...(count===1?{overrides:{target:"any"}}:{})}),
      new Field({gameType:"Doubles",attackerSide:{isHelpingHand:true}})).damage))].sort((a,b)=>a-b);
    assert.deepEqual(x.helped_damage_outcomes_by_living_target_count,{1:expected(1),2:expected(2)});
  }
});
test("preturn Tailwind evidence produces exact dynamic schedule, no current/future access",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const t=base();t.start={p1a:mon("Salamence"),p1b:mon("Arcanine"),p2a:mon("Dragonite")};
  t.start.p1b.status="par";
  const sheet={p1:[{species:"Salamence",moves:["Tailwind","Protect"],ability:"Intimidate",item:""},
    {species:"Arcanine",moves:["Dragon Claw"],ability:"Intimidate",item:""}],
    p2:[{species:"Dragonite",moves:["Dragon Claw"],ability:"Inner Focus",item:""}]};
  // Action evidence remains pre-turn; the current battle events are unread.
  Object.defineProperty(t,"events",{get(){throw Error("future access");}});
  const e=buildActionEvidence(t,sheet,new Map(),"p1");
  const support=e.actors.find(x=>x.slot==="p1a").actions.find(a=>a.move==="Tailwind");
  assert.equal(support.status,"conditional",support.reasons?.join(","));
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);assert.equal(r.enumeration.dynamic_tailwind_included,true);
  assert.deepEqual(r.tailwind_sides,{p1:false,p2:false});
  const ally=r.roster.find(x=>x.slot==="p1b");
  assert.equal(ally.speed.min,Math.floor(neutral("Arcanine").rawStats.spe/2));
  assert.equal(ally.speed_with_tailwind,neutral("Arcanine").rawStats.spe);
  assert.notEqual(ally.speed_with_tailwind,ally.speed.min*2);
  const setup=r.choices.find(c=>c.your_actions.some(a=>a.move==="Tailwind"));
  assert.ok(setup.responses.every(q=>q.dynamic_order===true&&q.feasible_move_orders.every(x=>x.indexOf("p1b")<x.indexOf("p2a"))));
  assert.ok(r.transitions<=TRANSITION_CAP);
  t.start_context.side_effects.p1=["Tailwind"];
  const existing=buildReplayJoint(t,e,"p1");
  assert.equal(existing.enumeration.dynamic_tailwind_included,undefined);
  assert.equal(existing.available,false); // only one remaining own paired choice
});
test("dynamic Tailwind replay respects interrupted setup order and capped deterministic profiles",()=>{
  const t=base();t.start={p1a:mon("Salamence"),p1b:mon("Incineroar",.12),p2a:mon("Rillaboom",.12)};
  t.start.p1a.status="par";t.start.p1a.boosts.spe=2;
  const e=evidence([actor("p1a","Salamence",[{kind:"support",move:"Tailwind",target_side:"p1",source:"earlier observed",status:"conditional"},protect("p1a")]),
    actor("p1b","Incineroar",[attack("Dragon Claw","p2a")]),
    actor("p2a","Rillaboom",[attack("Dragon Claw","p1b")])]);
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);assert.ok(r.transitions<=TRANSITION_CAP);
  assert.deepEqual(buildReplayJoint(t,e,"p1"),r);
  const setup=r.choices.find(c=>c.your_actions.some(a=>a.move==="Tailwind")&&c.your_actions.some(a=>a.move==="Dragon Claw"));
  assert.ok(setup);
  const orders=setup.responses[0].feasible_move_orders;
  assert.ok(orders.some(x=>x.indexOf("p1b")<x.indexOf("p2a")));
  assert.ok(orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
});
test("fixed direct priority attacks match Champions damage and grounded terrain prevention",()=>{
  for(const [species,move,category] of [["Mamoswine","Ice Shard","Physical"],["Gallade","Shadow Sneak","Physical"],["Lucario","Vacuum Wave","Special"]]){
    const t=base();t.start={p1a:mon(species),p2a:mon("Rillaboom")};
    const e=evidence([actor("p1a",species,[attack(move,"p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
    const md=new Move(gen,move);
    assert.equal(md.bp,40);assert.equal(md.priority,1);assert.equal(md.category,category);
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const rolls=r.choices.find(c=>c.your_actions[0].move===move).responses[0].resolved_attacks[0].damage_outcomes;
    const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral(species),neutral("Rillaboom"),new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage);
    assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));
    assert.ok(rolls.every(x=>x>0));
    t.start_context.field_effects=["Psychic Terrain"];
    const blocked=buildReplayJoint(t,e,"p1");
    assert.equal(blocked.available,true,blocked.reason);
    assert.deepEqual(blocked.choices.find(c=>c.your_actions[0].move===move).responses[0].resolved_attacks[0].damage_outcomes,[0]);
  }
});
test("conditional Thunder and Hurricane use pinned rolls and omit accuracy miss only in observed rain",()=>{
  for(const [species,move] of [["Pikachu","Thunder"],["Pelipper","Hurricane"]]){
    for(const [weather,calculatorWeather] of [[null,undefined],["SunnyDay","Sun"],["RainDance","Rain"],["Sandstorm","Sand"],["Snowscape","Snow"]]){
      const t=base();t.start={p1a:mon(species),p2a:mon("Rillaboom")};
      t.start_context.weather=weather;
      const e=evidence([actor("p1a",species,[attack(move,"p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
      const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
      const rolls=r.choices.find(c=>c.your_actions[0].move===move).responses[0].resolved_attacks[0].damage_outcomes;
      const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral(species),neutral("Rillaboom"),new Move(gen,move,{isCrit}),new Field({gameType:"Doubles",weather:calculatorWeather})).damage);
      assert.ok(expected.every(x=>x>0));
      if(weather!=="RainDance")expected.push(0);
      assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));
      assert.ok(r.assumptions.some(a=>a.includes("NO proc")));
    }
  }
  // Even guaranteed accuracy is not the same as bypassing type immunity.
  const t=base();t.start={p1a:mon("Pikachu"),p2a:mon("Garchomp")};t.start_context.weather="RainDance";
  const e=evidence([actor("p1a","Pikachu",[attack("Thunder","p2a"),protect("p1a")]),actor("p2a","Garchomp",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices.find(c=>c.your_actions[0].move==="Thunder").responses[0].resolved_attacks[0].damage_outcomes,[0]);
  t.start_context.weather="Unverified weather";
  assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Grassy Glide conditional priority follows pre-turn terrain and agrees with neutral grounding",()=>{
  const t=base();t.start={p1a:mon("Rillaboom"),p2a:mon("Garchomp")};
  const e=evidence([actor("p1a","Rillaboom",[attack("Grassy Glide","p2a",{conditional_priority:1}),protect("p1a")]),
    actor("p2a","Garchomp",[attack("Dragon Claw","p1a")])]);
  t.start_context.field_effects=["Grassy Terrain"];
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const glide=r.choices.find(c=>c.your_actions[0].move==="Grassy Glide");
  assert.equal(glide.your_actions[0].effective_priority,1);
  assert.ok(glide.responses[0].feasible_move_orders.every(x=>x.indexOf("p1a")<x.indexOf("p2a")));
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Rillaboom"),neutral("Garchomp"),new Move(gen,"Grassy Glide",{isCrit}),new Field({gameType:"Doubles",terrain:"Grassy"})).damage);
  assert.deepEqual(glide.responses[0].resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  for(const bad of [undefined,null,0,2]){
    const copy=structuredClone(e);copy.actors[0].actions[0].conditional_priority=bad;
    assert.equal(buildReplayJoint(t,copy,"p1").available,false);
  }
  const imported=new Map([["rillaboom",{species:"Rillaboom",level:50,nature:"Adamant",sp:{hp:0,atk:32,def:2,spa:0,spd:0,spe:32},item:"",ability:"Grassy Surge"}]]);
  assert.equal(buildReplayJoint(t,e,"p1",{mixed:true,imported}).available,false);
  t.start_context.field_effects=[];
  e.actors[0].actions[0].conditional_priority=0;
  const plain=buildReplayJoint(t,e,"p1");assert.equal(plain.available,true,plain.reason);
  const plainGlide=plain.choices.find(c=>c.your_actions[0].move==="Grassy Glide");
  assert.equal(plainGlide.your_actions[0].effective_priority,0);
  assert.ok(plainGlide.responses[0].feasible_move_orders.every(x=>x.indexOf("p2a")<x.indexOf("p1a")));
});
test("neutral Wide Guard protects both allies from supported spread, not direct damage",()=>{
  const t=base();t.start={p1a:mon("Garganacl"),p1b:mon("Rillaboom"),p2a:mon("Pelipper")};
  const wide={kind:"support",move:"Wide Guard",target_side:"p1",source:"team sheet",status:"conditional"};
  const e=evidence([actor("p1a","Garganacl",[wide,protect("p1a")]),actor("p1b","Rillaboom",[protect("p1b")]),actor("p2a","Pelipper",[
    {kind:"attack",move:"Hurricane",target_slot:"p1b",source:"team sheet",status:"conditional"},
    {kind:"attack",move:"Hyper Voice",target_slots:["p1a","p1b"],source:"team sheet",status:"conditional"}])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const wideProfile=r.choices.find(c=>c.your_actions.some(a=>a.move==="Wide Guard"));
  assert.equal(wideProfile.your_actions[0].effective_priority,3);
  const spread=wideProfile.responses.find(q=>q.opponent_actions[0].move==="Hyper Voice");
  for(const id of ["p1a","p1b"]){const p=spread.remaining_hp.find(x=>x.id===id);assert.deepEqual(p.hp,{min:p.max_hp,max:p.max_hp});}
  const directed=wideProfile.responses.find(q=>q.opponent_actions[0].move==="Hurricane");
  const ally=directed.remaining_hp.find(x=>x.id==="p1b");assert.ok(ally.hp.min<ally.max_hp);
  assert.deepEqual(spread.resolved_support,[{slot:"p1a",target_side:"p1",move:"Wide Guard"}]);
  for(const mutate of [a=>a.target_side="p2",a=>a.target_slot="p1b",a=>a.status="unsupported"]){
    const copy=structuredClone(e);mutate(copy.actors[0].actions[0]);assert.equal(buildReplayJoint(t,copy,"p1").available,false);
  }
  t.start.p1a.status="par";
  const interrupted=buildReplayJoint(t,e,"p1");assert.equal(interrupted.available,true,interrupted.reason);
  const q=interrupted.choices.find(c=>c.your_actions.some(a=>a.move==="Wide Guard")).responses.find(q=>q.opponent_actions[0].move==="Hyper Voice");
  const p=q.remaining_hp.find(x=>x.id==="p1b");assert.ok(p.hp.min<p.max_hp&&p.hp.max===p.max_hp);
});
test("neutral Quick Guard distinguishes positive priority from ordinary attacks and excludes mixed builds",()=>{
  const t=base();t.start={p1a:mon("Talonflame"),p1b:mon("Rillaboom"),p2a:mon("Dragonite")};
  const quick={kind:"support",move:"Quick Guard",target_side:"p1",source:"team sheet",status:"conditional"};
  const e=evidence([actor("p1a","Talonflame",[quick,protect("p1a")]),actor("p1b","Rillaboom",[protect("p1b")]),actor("p2a","Dragonite",[
    attack("Extreme Speed","p1b"),attack("Dragon Claw","p1b")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const profile=r.choices.find(c=>c.your_actions.some(a=>a.move==="Quick Guard"));
  assert.equal(profile.your_actions[0].effective_priority,3);
  const priority=profile.responses.find(a=>a.opponent_actions[0].move==="Extreme Speed");
  const ally=priority.remaining_hp.find(a=>a.id==="p1b");assert.deepEqual(ally.hp,{min:ally.max_hp,max:ally.max_hp});
  assert.deepEqual(priority.resolved_support,[{slot:"p1a",target_side:"p1",move:"Quick Guard"}]);
  const regular=profile.responses.find(a=>a.opponent_actions[0].move==="Dragon Claw").remaining_hp.find(a=>a.id==="p1b");
  assert.ok(regular.hp.min<regular.max_hp);
  const imported=new Map([["talonflame",{species:"Talonflame",nature:"Jolly",sp:{hp:0,atk:32,def:2,spa:0,spd:0,spe:32},item:"",ability:"Flame Body"}],
    ["rillaboom",{species:"Rillaboom",nature:"Adamant",sp:{hp:0,atk:32,def:2,spa:0,spd:0,spe:32},item:"",ability:"Grassy Surge"}]]);
  assert.equal(buildReplayJoint(t,e,"p1",{mixed:true,imported}).available,false);
});
test("neutral Feint damage matches pinned calculator, immunity and Psychic Terrain do not break",()=>{
  const t=base();t.start={p1a:mon("Raichu"),p1b:mon("Scizor"),p2a:mon("Garchomp")};
  const e=evidence([actor("p1a","Raichu",[attack("Feint","p2a"),protect("p1a")]),actor("p1b","Scizor",[attack("Bullet Punch","p2a")]),actor("p2a","Garchomp",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const profile=r.choices.find(c=>c.your_actions.some(a=>a.move==="Feint"));assert.equal(profile.your_actions[0].effective_priority,2);
  const q=profile.responses[0],rolls=q.resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes;
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Raichu"),neutral("Garchomp"),new Move(gen,"Feint",{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));assert.ok(profile.your_actions[0].conditional_protection_break);
  const p=q.remaining_hp.find(x=>x.id==="p2a");assert.ok(p.hp.max<p.max_hp);
  t.start_context.field_effects=["Psychic Terrain"];
  const psychic=buildReplayJoint(t,e,"p1");assert.equal(psychic.available,true,psychic.reason);
  const pq=psychic.choices.find(c=>c.your_actions.some(a=>a.move==="Feint")).responses[0];
  assert.deepEqual(pq.resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes,[0]);
  const pp=pq.remaining_hp.find(x=>x.id==="p2a");assert.deepEqual(pp.hp,{min:pp.max_hp,max:pp.max_hp});
  t.start_context.field_effects=[];t.start.p2a=mon("Gengar");e.actors[2].species="Gengar";
  const immune=buildReplayJoint(t,e,"p1");assert.equal(immune.available,true,immune.reason);
  const iq=immune.choices.find(c=>c.your_actions.some(a=>a.move==="Feint")).responses[0];
  assert.deepEqual(iq.resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes,[0]);
  const ip=iq.remaining_hp.find(x=>x.id==="p2a");assert.equal(ip.hp.max,ip.max_hp);
});
test("Feint is withheld from mixed-build paired alternatives even with a supported imported build",()=>{
  const t=base();t.start={p1a:mon("Lucario"),p2a:mon("Garchomp")};
  const e=evidence([actor("p1a","Lucario",[attack("Feint","p2a"),attack("Aura Sphere","p2a"),protect("p1a")]),actor("p2a","Garchomp",[protect("p2a")])]);
  const imported=new Map([["lucario",{species:"Lucario",level:50,nature:"Jolly",sp:{hp:0,atk:32,def:2,spa:0,spd:0,spe:32},item:"",ability:"Inner Focus"}]]);
  const neutral=buildReplayJoint(t,e,"p1");assert.ok(neutral.choices.some(c=>c.your_actions[0].move==="Feint"));
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(mixed.available,true,mixed.reason);
  assert.ok(mixed.choices.some(c=>c.your_actions[0].move==="Aura Sphere"));
  assert.ok(!mixed.choices.some(c=>c.your_actions[0].move==="Feint"));
  assert.ok(mixed.assumptions.some(x=>x.includes("Feint")&&x.includes("not simulated")));
  assert.ok(!mixed.assumptions.some(x=>/Feint at \+2|Feint bypasses|except verified neutral Feint|positive hit removes target Protect/.test(x)));
});
test("neutral Body Press uses the user's recorded Defense stage, not Attack stage",()=>{
  const t=base();t.start={p1a:mon("Garganacl"),p2a:mon("Rillaboom")};
  const e=evidence([actor("p1a","Garganacl",[attack("Body Press","p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
  const move=new Move(gen,"Body Press");
  assert.equal(move.bp,80);assert.equal(move.category,"Physical");assert.equal(move.overrideOffensiveStat,"def");
  const rolls=(def,atk,status=null,screen=false)=>{
    t.start.p1a.boosts.def=def;t.start.p1a.boosts.atk=atk;t.start.p1a.status=status;
    t.start_context.side_effects.p2=screen?["Reflect"]:[];
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const outcome=r.choices.find(c=>c.your_actions[0].move==="Body Press")?.responses[0].resolved_attacks[0].damage_outcomes;
    const expected=[false,true].flatMap(isCrit=>{
      const a=neutral("Garganacl");a.boosts.def=def;a.boosts.atk=atk;a.status=status??"";
      return calculate(gen,a,neutral("Rillaboom"),new Move(gen,"Body Press",{isCrit}),new Field({gameType:"Doubles",defenderSide:{isReflect:screen}})).damage;
    });
    assert.deepEqual(outcome,[...new Set(expected)].sort((a,b)=>a-b));
    return outcome;
  };
  assert.deepEqual(rolls(0,0),rolls(0,-2));
  assert.notDeepEqual(rolls(0,0),rolls(2,0));
  assert.ok(Math.max(...rolls(2,0,"brn"))<Math.max(...rolls(2,0)));
  assert.ok(Math.min(...rolls(2,0,null,true))<Math.min(...rolls(2,0)));
  t.start.p2a=mon("Gengar");e.actors[1].species="Gengar";
  const r=buildReplayJoint(t,e,"p1");
  assert.deepEqual(r.choices.find(c=>c.your_actions[0].move==="Body Press").responses[0].resolved_attacks[0].damage_outcomes,[0]);
  t.start_context.mechanics_context_complete=false;
  assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Body Press stays neutral-only; imported and standalone sensitivity omit it",()=>{
  const t=base();t.start={p1a:mon("Garganacl"),p2a:mon("Rillaboom")};
  const e=evidence([actor("p1a","Garganacl",[attack("Body Press","p2a"),attack("Stone Edge","p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
  const imported=new Map([["garganacl",{species:"Garganacl",level:50,nature:"Impish",sp:{hp:32,atk:2,def:32,spa:0,spd:0,spe:0},item:"",ability:"Purifying Salt"}]]);
  const n=buildReplayJoint(t,e,"p1");assert.ok(n.choices.some(c=>c.your_actions[0].move==="Body Press"));
  const m=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(m.available,true,m.reason);
  assert.ok(m.choices.some(c=>c.your_actions[0].move==="Stone Edge"));
  assert.ok(m.choices.every(c=>c.your_actions[0].move!=="Body Press"));
  assert.ok(m.assumptions.some(x=>x.includes("Body Press")&&x.includes("not simulated")));
  const s=require("./opponent_sensitivity.cjs").buildOpponentSensitivity(t,e,"p1",imported);
  assert.ok(s.comparisons.some(c=>c.move==="Stone Edge"));
  assert.ok(s.comparisons.every(c=>c.move!=="Body Press"));
});
test("neutral Foul Play borrows target Attack stage, not user Attack, and uses user burn",()=>{
  const t=base();t.start={p1a:mon("Grimmsnarl"),p2a:mon("Garchomp")};
  const e=evidence([actor("p1a","Grimmsnarl",[attack("Foul Play","p2a"),protect("p1a")]),actor("p2a","Garchomp",[protect("p2a")])]);
  const m=new Move(gen,"Foul Play");assert.equal(m.bp,95);assert.equal(m.overrideOffensivePokemon,"target");assert.equal(m.priority,0);
  const outcomes=(atk,targetAtk,userBurn=false,targetBurn=false,reflect=false)=>{
    t.start.p1a.boosts.atk=atk;t.start.p2a.boosts.atk=targetAtk;
    t.start.p1a.status=userBurn?"brn":null;t.start.p2a.status=targetBurn?"brn":null;
    t.start_context.side_effects.p2=reflect?["Reflect"]:[];
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const row=r.choices.find(c=>c.your_actions[0].move==="Foul Play").responses[0].resolved_attacks[0];
    const expected=[false,true].flatMap(isCrit=>{
      const a=neutral("Grimmsnarl"),d=neutral("Garchomp");a.boosts.atk=atk;d.boosts.atk=targetAtk;
      a.status=userBurn?"brn":"";d.status=targetBurn?"brn":"";
      return calculate(gen,a,d,new Move(gen,"Foul Play",{isCrit}),new Field({gameType:"Doubles",defenderSide:{isReflect:reflect}})).damage;
    });
    assert.deepEqual(row.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
    return row.damage_outcomes;
  };
  assert.deepEqual(outcomes(0,0),outcomes(3,0));
  assert.deepEqual(outcomes(0,0),outcomes(0,0,false,true));
  assert.ok(Math.max(...outcomes(0,2))>Math.max(...outcomes(0,0)));
  assert.ok(Math.min(...outcomes(0,-2))<Math.min(...outcomes(0,0)));
  assert.ok(Math.max(...outcomes(0,2,true))<Math.max(...outcomes(0,2)));
  assert.ok(Math.min(...outcomes(0,2,false,false,true))<Math.min(...outcomes(0,2)));
  assert.ok(outcomes(0,0).every(d=>d>0));
  t.start.p2a.boosts.atk=undefined;assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Foul Play uses switch recipient Attack and Helping Hand boost before the attack",()=>{
  const t=base();t.start={p1a:mon("Grimmsnarl"),p1b:mon("Indeedee"),p2a:mon("Garchomp")};
  t.start.p2a.boosts.atk=2;
  const help={kind:"support",move:"Helping Hand",target_slot:"p1a",source:"team sheet",status:"conditional"};
  const defender=actor("p2a","Garchomp",[protect("p2a"),{kind:"switch",entrant_species:"Rillaboom",source:"earlier observed reserve",status:"conditional"}]);
  defender.reserve_evidence=[{species:"Rillaboom",hp_fraction:1,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  const e=evidence([actor("p1a","Grimmsnarl",[attack("Foul Play","p2a")]),actor("p1b","Indeedee",[help,protect("p1b")]),defender]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const choice=r.choices.find(c=>c.your_actions.some(a=>a.move==="Helping Hand"));
  const expected=(species,stage,helped)=>[...new Set([false,true].flatMap(isCrit=>{
    const d=neutral(species);d.boosts.atk=stage;
    return calculate(gen,neutral("Grimmsnarl"),d,new Move(gen,"Foul Play",{isCrit}),new Field({gameType:"Doubles",attackerSide:{isHelpingHand:helped}})).damage;
  }))].sort((a,b)=>a-b);
  const sw=choice.responses.find(q=>q.opponent_actions[0].kind==="switch");
  const entrant=sw.active_slots.find(a=>a.slot==="p2a").recipient_id;
  const attackRow=sw.resolved_attacks.find(a=>a.slot==="p1a");
  assert.equal(attackRow.recipient_id,entrant);
  assert.deepEqual(attackRow.damage_outcomes_with_helping_hand,expected("Rillaboom",0,true));
  const p=sw.remaining_hp.find(a=>a.id===entrant),rolls=expected("Rillaboom",0,true);
  assert.deepEqual(p.hp,{min:Math.max(0,p.max_hp-Math.max(...rolls)),max:Math.max(0,p.max_hp-Math.min(...rolls))});
  assert.ok(sw.feasible_move_orders.every(o=>o.indexOf("p1b")<o.indexOf("p1a")));
  const stay=choice.responses.find(q=>q.opponent_actions[0].move==="Protect");
  assert.deepEqual(stay.resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes_with_helping_hand,expected("Garchomp",2,true));
  const active=stay.remaining_hp.find(a=>a.id==="p2a");assert.equal(active.hp.max,active.max_hp);
});
test("Foul Play remains withheld from mixed builds and separate opponent sensitivity",()=>{
  const t=base();t.start={p1a:mon("Tyranitar"),p2a:mon("Garchomp")};
  const e=evidence([actor("p1a","Tyranitar",[attack("Foul Play","p2a"),attack("Stone Edge","p2a"),protect("p1a")]),actor("p2a","Garchomp",[protect("p2a")])]);
  const imported=new Map([["tyranitar",{species:"Tyranitar",level:50,nature:"Impish",sp:{hp:32,atk:2,def:32,spa:0,spd:0,spe:0},item:"",ability:"Sand Stream"}]]);
  assert.ok(buildReplayJoint(t,e,"p1").choices.some(c=>c.your_actions[0].move==="Foul Play"));
  const m=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(m.available,true,m.reason);
  assert.ok(m.choices.some(c=>c.your_actions[0].move==="Stone Edge"));
  assert.ok(m.choices.every(c=>c.your_actions[0].move!=="Foul Play"));
  assert.ok(m.assumptions.some(a=>a.includes("Foul Play")&&a.includes("not simulated")));
  const s=require("./opponent_sensitivity.cjs").buildOpponentSensitivity(t,e,"p1",imported);
  assert.ok(s.comparisons.some(c=>c.move==="Stone Edge"));
  assert.ok(s.comparisons.every(c=>c.move!=="Foul Play"));
});
test("neutral Psyshock targets Defense stages but is Special for burn and screens",()=>{
  const t=base();t.start={p1a:mon("Gardevoir"),p2a:mon("Milotic")};
  const e=evidence([actor("p1a","Gardevoir",[attack("Psyshock","p2a"),protect("p1a")]),actor("p2a","Milotic",[protect("p2a")])]);
  const m=new Move(gen,"Psyshock");assert.equal(m.bp,80);assert.equal(m.category,"Special");assert.equal(m.overrideDefensiveStat,"def");assert.equal(m.priority,0);
  const outcomes=(def,spd,spa=0,burn=false,screen=null)=>{
    t.start.p2a.boosts.def=def;t.start.p2a.boosts.spd=spd;t.start.p1a.boosts.spa=spa;t.start.p1a.status=burn?"brn":null;
    t.start_context.side_effects.p2=screen?[screen]:[];
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const row=r.choices.find(c=>c.your_actions[0].move==="Psyshock").responses[0].resolved_attacks[0];
    const expected=[false,true].flatMap(isCrit=>{
      const a=neutral("Gardevoir"),d=neutral("Milotic");a.boosts.spa=spa;d.boosts.def=def;d.boosts.spd=spd;a.status=burn?"brn":"";
      return calculate(gen,a,d,new Move(gen,"Psyshock",{isCrit}),new Field({gameType:"Doubles",defenderSide:{isReflect:screen==="Reflect",isLightScreen:screen==="Light Screen"}})).damage;
    });
    assert.deepEqual(row.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));return row.damage_outcomes;
  };
  assert.deepEqual(outcomes(0,0),outcomes(0,3));
  assert.deepEqual(outcomes(0,0),outcomes(0,0,0,true,"Reflect"));
  assert.ok(Math.min(...outcomes(2,0))<Math.min(...outcomes(0,0)));
  assert.ok(Math.max(...outcomes(-2,0))>Math.max(...outcomes(0,0)));
  assert.ok(Math.max(...outcomes(0,0,2))>Math.max(...outcomes(0,0)));
  assert.ok(Math.min(...outcomes(0,0,0,false,"Light Screen"))<Math.min(...outcomes(0,0)));
  assert.ok(outcomes(0,0).every(d=>d>0));
  t.start.p2a=mon("Tyranitar");e.actors[1].species="Tyranitar";
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices.find(c=>c.your_actions[0].move==="Psyshock").responses[0].resolved_attacks[0].damage_outcomes,[0]);
  t.start.p2a.boosts.def=undefined;assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Psyshock recalculates switch recipient Defense and separately boosted Helping Hand rolls",()=>{
  const t=base();t.start={p1a:mon("Alakazam"),p1b:mon("Indeedee"),p2a:mon("Milotic")};
  t.start.p2a.boosts.def=2;
  const help={kind:"support",move:"Helping Hand",target_slot:"p1a",source:"team sheet",status:"conditional"};
  const defender=actor("p2a","Milotic",[protect("p2a"),{kind:"switch",entrant_species:"Garchomp",source:"earlier observed reserve",status:"conditional"}]);
  defender.reserve_evidence=[{species:"Garchomp",hp_fraction:1,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  const e=evidence([actor("p1a","Alakazam",[attack("Psyshock","p2a")]),actor("p1b","Indeedee",[help,protect("p1b")]),defender]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const choice=r.choices.find(c=>c.your_actions.some(a=>a.move==="Helping Hand"));
  const expected=(species,stage,helped)=>[...new Set([false,true].flatMap(isCrit=>{
    const d=neutral(species);d.boosts.def=stage;
    return calculate(gen,neutral("Alakazam"),d,new Move(gen,"Psyshock",{isCrit}),new Field({gameType:"Doubles",attackerSide:{isHelpingHand:helped}})).damage;
  }))].sort((a,b)=>a-b);
  const sw=choice.responses.find(q=>q.opponent_actions[0].kind==="switch"),entrant=sw.active_slots.find(a=>a.slot==="p2a").recipient_id;
  const row=sw.resolved_attacks.find(a=>a.slot==="p1a"),rolls=expected("Garchomp",0,true);
  assert.equal(row.recipient_id,entrant);
  assert.deepEqual(row.damage_outcomes_with_helping_hand,rolls);
  const p=sw.remaining_hp.find(a=>a.id===entrant);
  assert.deepEqual(p.hp,{min:Math.max(0,p.max_hp-Math.max(...rolls)),max:Math.max(0,p.max_hp-Math.min(...rolls))});
  assert.ok(sw.feasible_move_orders.every(o=>o.indexOf("p1b")<o.indexOf("p1a")));
  const stay=choice.responses.find(q=>q.opponent_actions[0].move==="Protect");
  assert.deepEqual(stay.resolved_attacks.find(a=>a.slot==="p1a").damage_outcomes_with_helping_hand,expected("Milotic",2,true));
  const active=stay.remaining_hp.find(a=>a.id==="p2a");assert.equal(active.hp.max,active.max_hp);
});
test("Psyshock remains excluded from imported pairs and standalone sensitivity",()=>{
  const t=base();t.start={p1a:mon("Alakazam"),p2a:mon("Milotic")};
  const e=evidence([actor("p1a","Alakazam",[attack("Psyshock","p2a"),attack("Psychic","p2a"),protect("p1a")]),actor("p2a","Milotic",[protect("p2a")])]);
  const imported=new Map([["alakazam",{species:"Alakazam",level:50,nature:"Timid",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32},item:"",ability:"Inner Focus"}]]);
  assert.ok(buildReplayJoint(t,e,"p1").choices.some(c=>c.your_actions[0].move==="Psyshock"));
  const m=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(m.available,true,m.reason);
  assert.ok(m.choices.some(c=>c.your_actions[0].move==="Psychic"));
  assert.ok(m.choices.every(c=>c.your_actions[0].move!=="Psyshock"));
  assert.ok(m.assumptions.some(a=>a.includes("Psyshock")&&a.includes("not simulated")));
  const s=require("./opponent_sensitivity.cjs").buildOpponentSensitivity(t,e,"p1",imported);
  assert.ok(s.comparisons.some(c=>c.move==="Psychic"));
  assert.ok(s.comparisons.every(c=>c.move!=="Psyshock"));
});
test("recorded Gravity grounds Flying recipients and adjusts verified inaccurate attacks only",()=>{
  const t=base();t.start={p1a:mon("Garchomp"),p2a:mon("Salamence")};
  const e=evidence([actor("p1a","Garchomp",[attack("High Horsepower","p2a"),protect("p1a")]),actor("p2a","Salamence",[protect("p2a")])]);
  const rolls=r=>r.choices.find(c=>c.your_actions[0].move==="High Horsepower").responses[0].resolved_attacks[0].damage_outcomes;
  assert.deepEqual(rolls(buildReplayJoint(t,e,"p1")),[0]);
  t.start_context.field_effects=["Gravity"];
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Garchomp"),neutral("Salamence"),
    new Move(gen,"High Horsepower",{isCrit}),new Field({gameType:"Doubles",isGravity:true})).damage);
  assert.deepEqual(rolls(r),[...new Set(expected)].sort((a,b)=>a-b));assert.ok(rolls(r).every(n=>n>0));
  const p=r.choices.find(c=>c.your_actions[0].move==="High Horsepower").responses[0].remaining_hp.find(a=>a.id==="p2a");
  assert.ok(p.hp.min<p.max_hp&&p.hp.max===p.max_hp);
  t.start_context.field_effects.push("Wonder Room");assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Gravity miss suppression is conditional on verified accuracy, with Thunder/Hurricane sun exception",()=>{
  const t=base();t.start={p1a:mon("Dragonite"),p2a:mon("Rillaboom")};
  for(const move of ["Hydro Pump","Stone Edge","Play Rough","Focus Blast","Thunder","Hurricane"]){
    const e=evidence([actor("p1a","Dragonite",[attack(move,"p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
    for(const weather of [null,"SunnyDay","RainDance"]){
      t.start_context.weather=weather;t.start_context.field_effects=["Gravity"];
      const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
      const rolls=r.choices.find(c=>c.your_actions[0].move===move).responses[0].resolved_attacks[0].damage_outcomes;
      const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral("Rillaboom"),
        new Move(gen,move,{isCrit}),new Field({gameType:"Doubles",isGravity:true,...(weather?{weather:weather==="SunnyDay"?"Sun":"Rain"}:{})})).damage);
      if(weather==="SunnyDay"&&["Thunder","Hurricane"].includes(move))expected.push(0);
      assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));
    }
  }
  const e=evidence([actor("p1a","Dragonite",[attack("Thunder","p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
  t.start.p2a.boosts.evasion=1;assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Gravity suppresses supported spread misses for both target-count roll sets",()=>{
  const t=base();t.start={p1a:mon("Dragonite"),p2a:mon("Rillaboom",.1),p2b:mon("Garchomp",.1)};
  t.start_context.field_effects=["Gravity"];
  for(const move of ["Rock Slide","Heat Wave","Muddy Water","Blizzard","Air Cutter"]){
    const e=evidence([actor("p1a","Dragonite",[{kind:"attack",move,target_slots:["p2a","p2b"],source:"team sheet",status:"conditional"},protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")]),actor("p2b","Garchomp",[protect("p2b")])]);
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const q=r.choices.find(c=>c.your_actions[0].move===move).responses[0];
    for(const row of q.resolved_attacks){
      const expected=count=>[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral(t.start[row.target_slot].species),
        new Move(gen,move,{isCrit,...(count===1?{overrides:{target:"any"}}:{})}),new Field({gameType:"Doubles",isGravity:true})).damage))].sort((a,b)=>a-b);
      assert.deepEqual(row.damage_outcomes_by_living_target_count,{1:expected(1),2:expected(2)});
      assert.ok(row.damage_outcomes.every(n=>n>0));
    }
  }
});
test("Gravity respects Psychic Terrain, neutral grounding for Grassy Glide, and strict mixed exclusion",()=>{
  const t=base();t.start={p1a:mon("Dragonite"),p2a:mon("Salamence")};
  const e=evidence([actor("p1a","Dragonite",[attack("Extreme Speed","p2a"),protect("p1a")]),actor("p2a","Salamence",[protect("p2a")])]);
  t.start_context.field_effects=["Psychic Terrain","Gravity"];
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices.find(c=>c.your_actions[0].move==="Extreme Speed").responses[0].resolved_attacks[0].damage_outcomes,[0]);
  const imported=new Map([["dragonite",{species:"Dragonite",level:50,nature:"Serious",sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0},item:"",ability:"Inner Focus"}]]);
  assert.equal(buildReplayJoint(t,e,"p1",{mixed:true,imported}).available,false);
  assert.equal(require("./opponent_sensitivity.cjs").buildOpponentSensitivity(t,e,"p1",imported).available,false);
  t.start_context.field_effects=["Grassy Terrain","Gravity"];
  // A hypothetical supplied move candidate, not a claim of species move legality.
  e.actors[0].actions[0]=attack("Grassy Glide","p2a",{conditional_priority:1});
  const grassy=buildReplayJoint(t,e,"p1");assert.equal(grassy.available,true,grassy.reason);
  const choice=grassy.choices.find(c=>c.your_actions[0].move==="Grassy Glide");assert.equal(choice.your_actions[0].effective_priority,1);
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Dragonite"),neutral("Salamence"),new Move(gen,"Grassy Glide",{isCrit}),new Field({gameType:"Doubles",terrain:"Grassy",isGravity:true})).damage);
  assert.deepEqual(choice.responses[0].resolved_attacks[0].damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  e.actors[0].actions[0].conditional_priority=0;assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("neutral Weather Ball uses fixed pre-turn weather type and power, not an assumed Normal hit",()=>{
  const t=base();t.start={p1a:mon("Pelipper"),p2a:mon("Gengar")};
  const e=evidence([actor("p1a","Pelipper",[attack("Weather Ball","p2a"),protect("p1a")]),actor("p2a","Gengar",[protect("p2a")])]);
  const md=new Move(gen,"Weather Ball");assert.equal(md.bp,50);assert.equal(md.type,"Normal");assert.equal(md.category,"Special");
  for(const [weather,calcWeather,type,power] of [[null,undefined,"Normal",50],["SunnyDay","Sun","Fire",100],
      ["RainDance","Rain","Water",100],["Sandstorm","Sand","Rock",100],["Snowscape","Snow","Ice",100]]){
    t.start_context.weather=weather;
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const choice=r.choices.find(c=>c.your_actions[0].move==="Weather Ball");
    const rolls=choice.responses[0].resolved_attacks[0].damage_outcomes;
    const expected=[false,true].flatMap(isCrit=>{
      const result=calculate(gen,neutral("Pelipper"),neutral("Gengar"),new Move(gen,"Weather Ball",{isCrit}),new Field({gameType:"Doubles",weather:calcWeather}));
      assert.equal(result.rawDesc.moveType,type);
      if(weather!==null)assert.equal(result.rawDesc.moveBP,power);
      return result.damage;
    });
    assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));
    if(weather===null)assert.deepEqual(rolls,[0]);else assert.ok(rolls.every(n=>n>0));
    const hp=choice.responses[0].remaining_hp.find(x=>x.id==="p2a");
    assert.equal(hp.hp.max,hp.max_hp); // successful Protect still blocks
    if(weather!==null)assert.ok(hp.hp.min<hp.max_hp);
  }
  for(const weather of ["Hail","DeltaStream","DesolateLand","unknown"]){
    t.start_context.weather=weather;assert.equal(buildReplayJoint(t,e,"p1").available,false);
  }
});
test("Weather Ball still uses 50 BP in clear weather and refuses mixed/sensitivity expansion",()=>{
  const t=base();t.start={p1a:mon("Pelipper"),p2a:mon("Rillaboom")};
  const e=evidence([actor("p1a","Pelipper",[attack("Weather Ball","p2a"),attack("Hurricane","p2a"),protect("p1a")]),actor("p2a","Rillaboom",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const rolls=r.choices.find(c=>c.your_actions[0].move==="Weather Ball").responses[0].resolved_attacks[0].damage_outcomes;
  const expected=[false,true].flatMap(isCrit=>{
    const result=calculate(gen,neutral("Pelipper"),neutral("Rillaboom"),new Move(gen,"Weather Ball",{isCrit}),new Field({gameType:"Doubles"}));
    assert.equal(result.rawDesc.moveType,"Normal");assert.equal(result.rawDesc.moveBP,50);return result.damage;
  });
  assert.deepEqual(rolls,[...new Set(expected)].sort((a,b)=>a-b));assert.ok(rolls.every(n=>n>0));
  const imported=new Map([["pelipper",{species:"Pelipper",level:50,nature:"Modest",sp:{hp:32,atk:0,def:2,spa:32,spd:0,spe:0},item:"",ability:"Drizzle"}]]);
  t.start_context.weather="RainDance";
  const m=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(m.available,true,m.reason);
  assert.ok(m.choices.some(c=>c.your_actions[0].move==="Hurricane"));
  assert.ok(m.choices.every(c=>c.your_actions[0].move!=="Weather Ball"));
  assert.ok(m.assumptions.some(a=>a.includes("Weather Ball")&&a.includes("not simulated")));
  const s=require("./opponent_sensitivity.cjs").buildOpponentSensitivity(t,e,"p1",imported);
  assert.ok(s.comparisons.some(c=>c.move==="Hurricane"));assert.ok(s.comparisons.every(c=>c.move!=="Weather Ball"));
});
test("rain Weather Ball recalculates reserve recipient damage and Helping Hand roll order",()=>{
  const t=base();t.start={p1a:mon("Pelipper"),p1b:mon("Indeedee"),p2a:mon("Garchomp")};
  t.start_context.weather="RainDance";
  const help={kind:"support",move:"Helping Hand",target_slot:"p1a",source:"team sheet",status:"conditional"};
  const defender=actor("p2a","Garchomp",[protect("p2a"),{kind:"switch",entrant_species:"Arcanine",source:"earlier observed reserve",status:"conditional"}]);
  defender.reserve_evidence=[{species:"Arcanine",hp_fraction:1,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  const e=evidence([actor("p1a","Pelipper",[attack("Weather Ball","p2a")]),actor("p1b","Indeedee",[help,protect("p1b")]),defender]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const choice=r.choices.find(c=>c.your_actions.some(a=>a.move==="Helping Hand"));
  const sw=choice.responses.find(q=>q.opponent_actions[0].kind==="switch"),entrant=sw.active_slots.find(a=>a.slot==="p2a").recipient_id;
  const expected=[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Pelipper"),neutral("Arcanine"),new Move(gen,"Weather Ball",{isCrit}),new Field({gameType:"Doubles",weather:"Rain",attackerSide:{isHelpingHand:true}})).damage))].sort((a,b)=>a-b);
  const row=sw.resolved_attacks.find(a=>a.slot==="p1a");
  assert.equal(row.recipient_id,entrant);assert.deepEqual(row.damage_outcomes_with_helping_hand,expected);
  const p=sw.remaining_hp.find(a=>a.id===entrant);
  assert.deepEqual(p.hp,{min:Math.max(0,p.max_hp-Math.max(...expected)),max:Math.max(0,p.max_hp-Math.min(...expected))});
  assert.ok(sw.feasible_move_orders.every(o=>o.indexOf("p1b")<o.indexOf("p1a")));
  t.start_context.mechanics_context_complete=false;assert.equal(buildReplayJoint(t,e,"p1").available,false);
});
test("Weather Ball matches equivalent fixed-power Special attacks across elemental matchups",()=>{
  // Roserade has no STAB in these four weather types, so this checks ordinary
  // type multipliers and weather modifiers independently of Weather Ball's
  // own calculator switch against the equivalent supplied direct attack.
  for(const [weather,calcWeather,type] of [["SunnyDay","Sun","Fire"],["RainDance","Rain","Water"],
      ["Sandstorm","Sand","Rock"],["Snowscape","Snow","Ice"]]){
    for(const defender of ["Garchomp","Arcanine","Milotic","Tyranitar","Glaceon"]){
      const t=base();t.start={p1a:mon("Roserade"),p2a:mon(defender)};
      t.start_context.weather=weather;
      const e=evidence([actor("p1a","Roserade",[attack("Weather Ball","p2a"),protect("p1a")]),actor("p2a",defender,[protect("p2a")])]);
      const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
      const choice=r.choices.find(c=>c.your_actions[0].move==="Weather Ball");
      assert.equal(choice.your_actions[0].effective_priority,0);
      const actual=choice.responses[0].resolved_attacks[0].damage_outcomes;
      const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Roserade"),neutral(defender),
        new Move(gen,"Shadow Ball",{isCrit,overrides:{basePower:100,type,category:"Special",target:"any"}}),
        new Field({gameType:"Doubles",weather:calcWeather})).damage);
      assert.deepEqual(actual,[...new Set(expected)].sort((a,b)=>a-b),weather+" / "+defender);
      assert.ok(actual.every(n=>n>0));
    }
  }
});

test("Scary Face replay stage speed matches pinned Champions calculation with paralysis and active Tailwind",()=>{
  const {getFinalSpeed}=require("@smogon/calc/dist/mechanics/util");
  const t=base();t.start={p1a:mon("Salamence"),p1b:mon("Incineroar"),p2a:mon("Dragonite",.1)};
  const sheet={p1:[{species:"Salamence",moves:["Scary Face","Protect"],ability:"Intimidate",item:""},
    {species:"Incineroar",moves:["Dragon Claw"],ability:"Intimidate",item:""}],
    p2:[{species:"Dragonite",moves:["Dragon Claw"],ability:"Inner Focus",item:""}]};
  const {buildActionEvidence}=require("./action_evidence.cjs");
  Object.defineProperty(t,"events",{get(){throw Error("future access");}});
  const e=buildActionEvidence(t,sheet,new Map(),"p1");
  assert.equal(e.actors[0].actions.find(a=>a.move==="Scary Face")?.status,"conditional");
  for(const stage of [-6,-5,-3,-1,0,1,3,6])for(const par of [false,true])for(const tw of [false,true]){
    const current={...t,start:{...t.start,p2a:{...t.start.p2a,status:par?"par":null,boosts:{...allBoosts,spe:stage}}},
      start_context:{...t.start_context,side_effects:{p1:[],p2:tw?["Tailwind"]:[]}}};
    const r=buildReplayJoint(current,e,"p1");assert.equal(r.available,true,r.reason);
    assert.equal(r.enumeration.dynamic_speed_stage_included,true);
    const actor=r.roster.find(x=>x.slot==="p2a"),p=neutral("Dragonite");p.boosts.spe=stage;p.status=par?"par":"";
    const expected=getFinalSpeed(gen,p,new Field({gameType:"Doubles"}),{isTailwind:tw});
    assert.equal(actor.speed.min,expected);
    assert.equal(actor.raw_speed,p.rawStats.spe);
    assert.equal(actor.speed_with_tailwind,getFinalSpeed(gen,p,new Field({gameType:"Doubles"}),{isTailwind:true}));
    assert.ok(r.transitions<=TRANSITION_CAP);
    const scary=r.choices.find(c=>c.your_actions.some(a=>a.move==="Scary Face"));assert.ok(scary);
    assert.ok(scary.responses.every(q=>q.dynamic_order===true));
  }
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true});
  assert.ok(!mixed.choices.some(c=>c.your_actions.some(a=>a.move==="Scary Face")));
  const bad={...t,start:{...t.start,p2a:{...t.start.p2a,boosts:{...allBoosts,evasion:1}}}};
  assert.equal(buildReplayJoint(bad,e,"p1").available,false);
});

test("Icy Wind roll tables match pinned normal/critical damage for each recipient count and Gravity misses",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const t=base();t.start={p1a:mon("Gengar"),p1b:mon("Clefable"),p2a:mon("Arcanine",.1),p2b:mon("Milotic",.1)};
  const sheet={p1:[{species:"Gengar",moves:["Icy Wind","Protect"],ability:"Cursed Body",item:""},
    {species:"Clefable",moves:["Helping Hand"],ability:"Magic Guard",item:""}],
    p2:[{species:"Arcanine",moves:["Protect"],ability:"Intimidate",item:""},
      {species:"Milotic",moves:["Protect"],ability:"Marvel Scale",item:""}]};
  const md=new Move(gen,"Icy Wind");
  assert.equal(md.bp,55);assert.equal(md.type,"Ice");assert.equal(md.category,"Special");assert.equal(md.target,"allAdjacentFoes");assert.equal(md.priority,0);
  for(const gravity of [false,true]){
    t.start_context.field_effects=gravity?["Gravity"]:[];
    const e=buildActionEvidence(t,sheet,new Map(),"p1");
    const action=e.actors[0].actions.find(a=>a.move==="Icy Wind");
    assert.equal(action?.status,"conditional",action?.reasons?.join(","));
    assert.equal(action.conditional_priority,0);assert.deepEqual(action.target_slots,["p2a","p2b"]);
    assert.ok(!action.reasons.some(x=>x.includes("no-secondary")));
    const result=buildReplayJoint(t,e,"p1");assert.equal(result.available,true,result.reason);
    assert.equal(result.enumeration.icy_wind_included,true);assert.ok(result.transitions<=TRANSITION_CAP);
    const wind=result.choices.find(c=>c.your_actions.some(a=>a.move==="Icy Wind"));
    const rows=wind.responses[0].resolved_attacks;
    assert.equal(rows.length,2);
    for(const row of rows){
      const species=t.start[row.target_slot].species;
      for(const count of [1,2])for(const helped of [false,true]){
        const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Gengar"),neutral(species),
          new Move(gen,"Icy Wind",{isCrit,...(count===1?{overrides:{target:"any"}}:{})}),
          new Field({gameType:"Doubles",isGravity:gravity,attackerSide:{isHelpingHand:helped}})).damage);
        const wanted=[...new Set([...expected,...(gravity?[]:[0])])].sort((a,b)=>a-b);
        const table=helped?row.helped_damage_outcomes_by_living_target_count:row.damage_outcomes_by_living_target_count;
        assert.deepEqual(table[count],wanted);
      }
      assert.equal(row.speed_stage_drop_on_positive_hit,1);
    }
    assert.deepEqual(buildReplayJoint(t,e,"p1"),result);
  }
});
test("Icy Wind is withheld from mixed builds and standalone direct sensitivity",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const {buildOpponentSensitivity}=require("./opponent_sensitivity.cjs");
  const t=base();t.start={p1a:mon("Pelipper"),p2a:mon("Arcanine")};t.start_context.weather="RainDance";
  const sheet={p1:[{species:"Pelipper",moves:["Icy Wind","Hydro Pump","Protect"],ability:"Drizzle",item:""}],
    p2:[{species:"Arcanine",moves:["Protect"],ability:"Intimidate",item:""}]};
  const imported=new Map([["pelipper",{species:"Pelipper",level:50,nature:"Timid",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32},item:"",ability:"Drizzle",moves:["Icy Wind","Hydro Pump","Protect"]}]]);
  const e=buildActionEvidence(t,sheet,imported,"p1");
  const neutralResult=buildReplayJoint(t,e,"p1");assert.equal(neutralResult.available,true,neutralResult.reason);assert.equal(neutralResult.enumeration.icy_wind_included,true);
  const n=neutralResult.choices.find(c=>c.your_actions[0].move==="Icy Wind").responses[0].resolved_attacks[0];
  assert.deepEqual(Object.keys(n.damage_outcomes_by_living_target_count),["1"]);
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(mixed.available,true,mixed.reason);
  assert.ok(!mixed.choices.some(c=>c.your_actions.some(a=>a.move==="Icy Wind")));
  assert.equal(mixed.enumeration.icy_wind_included,undefined);
  const sensitivity=buildOpponentSensitivity(t,e,"p1",imported);assert.equal(sensitivity.available,true,sensitivity.reason);
  assert.ok(sensitivity.comparisons.every(c=>c.move!=="Icy Wind"));
});

test("Electroweb roll tables match pinned normal/critical damage, Ground immunity and Gravity misses",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const t=base();t.start={p1a:mon("Rotom-Wash"),p1b:mon("Clefable"),p2a:mon("Garchomp",.1),p2b:mon("Rillaboom",.1)};
  const sheet={p1:[{species:"Rotom-Wash",moves:["Electroweb","Protect"],ability:"Levitate",item:""},
    {species:"Clefable",moves:["Helping Hand"],ability:"Magic Guard",item:""}],
    p2:[{species:"Garchomp",moves:["Protect"],ability:"Rough Skin",item:""},
      {species:"Rillaboom",moves:["Protect"],ability:"Grassy Surge",item:""}]};
  const md=new Move(gen,"Electroweb");
  assert.equal(md.bp,55);assert.equal(md.type,"Electric");assert.equal(md.category,"Special");assert.equal(md.target,"allAdjacentFoes");assert.equal(md.priority,0);
  for(const gravity of [false,true]){
    t.start_context.field_effects=gravity?["Gravity"]:[];
    const e=buildActionEvidence(t,sheet,new Map(),"p1");
    const action=e.actors[0].actions.find(a=>a.move==="Electroweb");
    assert.equal(action?.status,"conditional",action?.reasons?.join(","));
    const result=buildReplayJoint(t,e,"p1");assert.equal(result.available,true,result.reason);
    assert.equal(result.enumeration.electroweb_included,true);assert.ok(result.transitions<=TRANSITION_CAP);
    const web=result.choices.find(c=>c.your_actions.some(a=>a.move==="Electroweb"));
    const rows=web.responses[0].resolved_attacks.filter(a=>a.slot==="p1a");
    assert.equal(rows.length,2);
    for(const row of rows){
      const species=t.start[row.target_slot].species;
      for(const count of [1,2])for(const helped of [false,true]){
        const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Rotom-Wash"),neutral(species),
          new Move(gen,"Electroweb",{isCrit,...(count===1?{overrides:{target:"any"}}:{})}),
          new Field({gameType:"Doubles",isGravity:gravity,attackerSide:{isHelpingHand:helped}})).damage);
        const immune=expected.every(n=>n===0);
        const wanted=[...new Set([...expected,...(gravity||immune?[]:[0])])].sort((a,b)=>a-b);
        const table=helped?row.helped_damage_outcomes_by_living_target_count:row.damage_outcomes_by_living_target_count;
        assert.deepEqual(table[count],wanted);
      }
      assert.equal(row.speed_stage_drop_on_positive_hit,1);
    }
  }
});
test("Electroweb is withheld from mixed builds and standalone direct sensitivity",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const {buildOpponentSensitivity}=require("./opponent_sensitivity.cjs");
  const t=base();t.start={p1a:mon("Rotom-Wash"),p2a:mon("Rillaboom")};
  const sheet={p1:[{species:"Rotom-Wash",moves:["Electroweb","Hydro Pump","Protect"],ability:"Levitate",item:""}],
    p2:[{species:"Rillaboom",moves:["Protect"],ability:"Grassy Surge",item:""}]};
  const imported=new Map([["rotomwash",{species:"Rotom-Wash",level:50,nature:"Timid",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32},item:"",ability:"Levitate",moves:["Electroweb","Hydro Pump","Protect"]}]]);
  const e=buildActionEvidence(t,sheet,imported,"p1");
  const neutralResult=buildReplayJoint(t,e,"p1");assert.equal(neutralResult.available,true,neutralResult.reason);assert.equal(neutralResult.enumeration.electroweb_included,true);
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(mixed.available,true,mixed.reason);
  assert.ok(!mixed.choices.some(c=>c.your_actions.some(a=>a.move==="Electroweb")));
  assert.equal(mixed.enumeration.electroweb_included,undefined);
  const sensitivity=buildOpponentSensitivity(t,e,"p1",imported);assert.equal(sensitivity.available,true,sensitivity.reason);
  assert.ok(sensitivity.comparisons.every(c=>c.move!=="Electroweb"));
});

test("Freeze-Dry neutral direct scenario retains special Water matchup and ordinary no-freeze damage",()=>{
  const t=base();
  t.start={p1a:mon("Ninetales-Alola"),p2a:mon("Pelipper")};
  const e=evidence([actor("p1a","Ninetales-Alola",[attack("Freeze-Dry","p2a"),protect("p1a")]),
    actor("p2a","Pelipper",[protect("p2a")])]);
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,true,r.reason);
  const row=r.choices.find(c=>c.your_actions[0].move==="Freeze-Dry").responses[0].resolved_attacks[0];
  const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Ninetales-Alola"),neutral("Pelipper"),
    new Move(gen,"Freeze-Dry",{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(row.damage_outcomes,[...new Set(expected)].sort((a,b)=>a-b));
  assert.ok(row.damage_outcomes.every(n=>n>0));
});

test("Freeze-Dry Water exception combines dual typing and recipient-specific Helping Hand/switch damage",()=>{
  const {getMoveEffectiveness}=require("@smogon/calc/dist/mechanics/util");
  const md=new Move(gen,"Freeze-Dry");
  assert.equal(md.bp,70);assert.equal(md.category,"Special");assert.equal(md.priority,0);assert.ok(!md.secondaries);
  for(const [type,value] of [["Water",2],["Flying",2],["Ground",2],["Dragon",2],["Ice",.5],["Fire",.5],["Steel",.5],["Fairy",1]])
    assert.equal(getMoveEffectiveness(gen,md,type,false,false,false),value);
  for(const species of ["Milotic","Pelipper","Garchomp","Arcanine"]){
    const t=base();t.start={p1a:mon("Ninetales-Alola"),p2a:mon(species)};
    const e=evidence([actor("p1a","Ninetales-Alola",[attack("Freeze-Dry","p2a"),protect("p1a")]),actor("p2a",species,[protect("p2a")])]);
    const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
    const actual=r.choices.find(c=>c.your_actions[0].move==="Freeze-Dry").responses[0].resolved_attacks[0].damage_outcomes;
    const expected=[false,true].flatMap(isCrit=>calculate(gen,neutral("Ninetales-Alola"),neutral(species),new Move(gen,"Freeze-Dry",{isCrit}),new Field({gameType:"Doubles"})).damage);
    assert.deepEqual(actual,[...new Set(expected)].sort((a,b)=>a-b));
  }
  const t=base();t.start={p1a:mon("Ninetales-Alola"),p1b:mon("Indeedee"),p2a:mon("Garchomp")};
  const helper={kind:"support",move:"Helping Hand",target_slot:"p1a",source:"team sheet",status:"conditional"};
  const defender=actor("p2a","Garchomp",[protect("p2a"),{kind:"switch",entrant_species:"Pelipper",source:"earlier observed reserve",status:"conditional"}]);
  defender.reserve_evidence=[{species:"Pelipper",hp_fraction:1,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source:"earlier observed reserve"}];
  const e=evidence([actor("p1a","Ninetales-Alola",[attack("Freeze-Dry","p2a")]),actor("p1b","Indeedee",[helper,protect("p1b")]),defender]);
  const r=buildReplayJoint(t,e,"p1");assert.equal(r.available,true,r.reason);
  const pair=r.choices.find(c=>c.your_actions.some(a=>a.move==="Helping Hand"));
  const sw=pair.responses.find(q=>q.opponent_actions[0].kind==="switch");
  const row=sw.resolved_attacks.find(a=>a.slot==="p1a");
  const expected=[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Ninetales-Alola"),neutral("Pelipper"),new Move(gen,"Freeze-Dry",{isCrit}),new Field({gameType:"Doubles",attackerSide:{isHelpingHand:true}})).damage))].sort((a,b)=>a-b);
  assert.deepEqual(row.damage_outcomes_with_helping_hand,expected);
  assert.equal(row.recipient_id,sw.active_slots.find(a=>a.slot==="p2a").recipient_id);
});

test("available mixed and standalone sensitivity comparisons omit Freeze-Dry",()=>{
  const t=base();t.start={p1a:mon("Ninetales-Alola"),p2a:mon("Milotic")};t.start_context.weather="Snowscape";
  const e=evidence([actor("p1a","Ninetales-Alola",[attack("Freeze-Dry","p2a"),attack("Moonblast","p2a"),protect("p1a")]),actor("p2a","Milotic",[protect("p2a")])]);
  const imported=new Map([["ninetalesalola",{species:"Ninetales-Alola",level:50,nature:"Timid",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32},item:"",ability:"Snow Warning"}]]);
  const neutralResult=buildReplayJoint(t,e,"p1");assert.equal(neutralResult.available,true,neutralResult.reason);
  const m=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(m.available,true,m.reason);
  assert.ok(m.choices.every(c=>c.your_actions[0].move!=="Freeze-Dry"));
  const s=require("./opponent_sensitivity.cjs").buildOpponentSensitivity(t,e,"p1",imported);
  assert.ok(s.comparisons.length);assert.ok(s.comparisons.every(c=>c.move!=="Freeze-Dry"));
});

test("Rock Tomb roll tables match pinned normal/critical damage and Gravity misses",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const t=base();t.start={p1a:mon("Tyranitar"),p1b:mon("Clefable"),p2a:mon("Arcanine",.1),p2b:mon("Milotic",.1)};
  const sheet={p1:[{species:"Tyranitar",moves:["Rock Tomb","Protect"],ability:"Sand Stream",item:""},
    {species:"Clefable",moves:["Helping Hand"],ability:"Magic Guard",item:""}],
    p2:[{species:"Arcanine",moves:["Protect"],ability:"Intimidate",item:""},
      {species:"Milotic",moves:["Protect"],ability:"Marvel Scale",item:""}]};
  const md=new Move(gen,"Rock Tomb");
  assert.equal(md.bp,60);assert.equal(md.type,"Rock");assert.equal(md.category,"Physical");assert.equal(md.target,"any");assert.equal(md.priority,0);
  for(const gravity of [false,true]){
    t.start_context.field_effects=gravity?["Gravity"]:[];
    const e=buildActionEvidence(t,sheet,new Map(),"p1");
    const action=e.actors[0].actions.find(a=>a.move==="Rock Tomb"&&a.target_slot==="p2a");
    assert.equal(action?.status,"conditional",action?.reasons?.join(","));
    assert.equal(action.conditional_priority,0);
    assert.ok(!action.reasons.some(x=>x.includes("no-secondary")));
    const result=buildReplayJoint(t,e,"p1");assert.equal(result.available,true,result.reason);
    assert.equal(result.enumeration.rock_tomb_included,true);assert.ok(result.transitions<=TRANSITION_CAP);
    const tomb=result.choices.find(c=>c.your_actions.some(a=>a.move==="Rock Tomb"&&a.target_slot==="p2a"));
    const row=tomb.responses[0].resolved_attacks.find(a=>a.slot==="p1a");
    const rolls=helped=>[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Tyranitar"),neutral("Arcanine"),
      new Move(gen,"Rock Tomb",{isCrit}),
      new Field({gameType:"Doubles",isGravity:gravity,attackerSide:{isHelpingHand:helped}})).damage).concat(gravity?[]:[0]))].sort((a,b)=>a-b);
    assert.deepEqual(row.damage_outcomes_with_helping_hand,rolls(true));
    assert.deepEqual(row.damage_outcomes,[...new Set([...rolls(false),...rolls(true)])].sort((a,b)=>a-b));
    assert.equal(row.speed_stage_drop_on_positive_hit,1);
    assert.deepEqual(buildReplayJoint(t,e,"p1"),result);
  }
});
test("Mud Shot roll tables match pinned normal/critical damage, Flying immunity and Gravity misses",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const t=base();t.start={p1a:mon("Glimmora"),p1b:mon("Clefable"),p2a:mon("Arcanine",.1),p2b:mon("Pelipper",.1)};
  const sheet={p1:[{species:"Glimmora",moves:["Mud Shot","Protect"],ability:"Toxic Debris",item:""},
    {species:"Clefable",moves:["Helping Hand"],ability:"Magic Guard",item:""}],
    p2:[{species:"Arcanine",moves:["Protect"],ability:"Intimidate",item:""},
      {species:"Pelipper",moves:["Protect"],ability:"Keen Eye",item:""}]};
  const md=new Move(gen,"Mud Shot");
  assert.equal(md.bp,55);assert.equal(md.type,"Ground");assert.equal(md.category,"Special");assert.equal(md.target,"any");assert.equal(md.priority,0);
  for(const gravity of [false,true]){
    t.start_context.field_effects=gravity?["Gravity"]:[];
    const e=buildActionEvidence(t,sheet,new Map(),"p1");
    const action=e.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a");
    assert.equal(action?.status,"conditional",action?.reasons?.join(","));
    assert.equal(action.conditional_priority,0);
    assert.ok(!action.reasons.some(x=>x.includes("no-secondary")));
    const result=buildReplayJoint(t,e,"p1");assert.equal(result.available,true,result.reason);
    assert.equal(result.enumeration.mud_shot_included,true);assert.ok(result.transitions<=TRANSITION_CAP);
    const shot=result.choices.find(c=>c.your_actions.some(a=>a.move==="Mud Shot"&&a.target_slot==="p2a"));
    const row=shot.responses[0].resolved_attacks.find(a=>a.slot==="p1a"&&a.target_slot==="p2a");
    const rolls=helped=>[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Glimmora"),neutral("Arcanine"),
      new Move(gen,"Mud Shot",{isCrit}),
      new Field({gameType:"Doubles",isGravity:gravity,attackerSide:{isHelpingHand:helped}})).damage).concat(gravity?[]:[0]))].sort((a,b)=>a-b);
    assert.deepEqual(row.damage_outcomes_with_helping_hand,rolls(true));
    assert.deepEqual(row.damage_outcomes,[...new Set([...rolls(false),...rolls(true)])].sort((a,b)=>a-b));
    assert.equal(row.speed_stage_drop_on_positive_hit,1);
    const flying=result.choices.find(c=>c.your_actions.some(a=>a.move==="Mud Shot"&&a.target_slot==="p2b"));
    const flyingRow=flying.responses[0].resolved_attacks.find(a=>a.slot==="p1a"&&a.target_slot==="p2b");
    const flyingRolls=helped=>[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Glimmora"),neutral("Pelipper"),
      new Move(gen,"Mud Shot",{isCrit}),
      new Field({gameType:"Doubles",isGravity:gravity,attackerSide:{isHelpingHand:helped}})).damage).concat(gravity?[]:[0]))].sort((a,b)=>a-b);
    assert.deepEqual(flyingRow.damage_outcomes,[...new Set([...flyingRolls(false),...flyingRolls(true)])].sort((a,b)=>a-b));
    if(!gravity)assert.deepEqual(flyingRow.damage_outcomes,[0]);
    else assert.ok(flyingRow.damage_outcomes.some(x=>x>0));
    assert.deepEqual(buildReplayJoint(t,e,"p1"),result);
  }
  t.start_context.field_effects=["Grassy Terrain"];
  const grassyEvidence=buildActionEvidence(t,sheet,new Map(),"p1");
  const grassy=buildReplayJoint(t,grassyEvidence,"p1");assert.equal(grassy.available,true,grassy.reason);
  const grassyRow=grassy.choices.find(c=>c.your_actions.some(a=>a.move==="Mud Shot"&&a.target_slot==="p2a"))
    .responses[0].resolved_attacks.find(a=>a.slot==="p1a"&&a.target_slot==="p2a");
  const grassyRolls=helped=>[...new Set([false,true].flatMap(isCrit=>calculate(gen,neutral("Glimmora"),neutral("Arcanine"),
    new Move(gen,"Mud Shot",{isCrit}),
    new Field({gameType:"Doubles",terrain:"Grassy",attackerSide:{isHelpingHand:helped}})).damage).concat([0]))].sort((a,b)=>a-b);
  assert.deepEqual(grassyRow.damage_outcomes,[...new Set([...grassyRolls(false),...grassyRolls(true)])].sort((a,b)=>a-b));
});
test("Mud Shot is withheld from mixed builds and standalone direct sensitivity",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const {buildOpponentSensitivity}=require("./opponent_sensitivity.cjs");
  const t=base();t.start={p1a:mon("Glimmora"),p2a:mon("Arcanine")};
  const sheet={p1:[{species:"Glimmora",moves:["Mud Shot","Earth Power","Protect"],ability:"Clear Body",item:""}],
    p2:[{species:"Arcanine",moves:["Protect"],ability:"Intimidate",item:""}]};
  const imported=new Map([["glimmora",{species:"Glimmora",level:50,nature:"Modest",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32},item:"",ability:"Clear Body",moves:["Mud Shot","Earth Power","Protect"]}]]);
  const e=buildActionEvidence(t,sheet,imported,"p1");
  const neutralResult=buildReplayJoint(t,e,"p1");assert.equal(neutralResult.available,true,neutralResult.reason);assert.equal(neutralResult.enumeration.mud_shot_included,true);
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(mixed.available,true,mixed.reason);
  assert.ok(!mixed.choices.some(c=>c.your_actions.some(a=>a.move==="Mud Shot")));
  assert.equal(mixed.enumeration.mud_shot_included,undefined);
  const sensitivity=buildOpponentSensitivity(t,e,"p1",imported);assert.equal(sensitivity.available,true,sensitivity.reason);
  assert.ok(sensitivity.comparisons.every(c=>c.move!=="Mud Shot"));
});

test("Rock Tomb is withheld from mixed builds and standalone direct sensitivity",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const {buildOpponentSensitivity}=require("./opponent_sensitivity.cjs");
  const t=base();t.start={p1a:mon("Tyranitar"),p2a:mon("Arcanine")};
  const sheet={p1:[{species:"Tyranitar",moves:["Rock Tomb","High Horsepower","Protect"],ability:"Sand Stream",item:""}],
    p2:[{species:"Arcanine",moves:["Protect"],ability:"Intimidate",item:""}]};
  const imported=new Map([["tyranitar",{species:"Tyranitar",level:50,nature:"Adamant",sp:{hp:2,atk:32,def:0,spa:0,spd:0,spe:32},item:"",ability:"Sand Stream",moves:["Rock Tomb","High Horsepower","Protect"]}]]);
  const e=buildActionEvidence(t,sheet,imported,"p1");
  const neutralResult=buildReplayJoint(t,e,"p1");assert.equal(neutralResult.available,true,neutralResult.reason);assert.equal(neutralResult.enumeration.rock_tomb_included,true);
  const mixed=buildReplayJoint(t,e,"p1",{mixed:true,imported});assert.equal(mixed.available,true,mixed.reason);
  assert.ok(!mixed.choices.some(c=>c.your_actions.some(a=>a.move==="Rock Tomb")));
  assert.equal(mixed.enumeration.rock_tomb_included,undefined);
  const sensitivity=buildOpponentSensitivity(t,e,"p1",imported);assert.equal(sensitivity.available,true,sensitivity.reason);
  assert.ok(sensitivity.comparisons.every(c=>c.move!=="Rock Tomb"));
});

test("sole Rock Slide and Protect response: charge edges before merging HP",()=>{
  const run=(change=()=>{})=>{
    const t=base();
    t.start={p1a:mon("Garchomp"),p1b:mon("Rillaboom"),p2a:mon("Arcanine",.7),p2b:mon("Dragonite")};
    const source="earlier observed reserve";
    const e=evidence([
      actor("p1a","Garchomp",[{kind:"attack",move:"Rock Slide",target_slots:["p2a","p2b"],status:"conditional",source:"team sheet"}]),
      actor("p1b","Rillaboom",[protect("p1b")]),
      actor("p2a","Arcanine",[attack("Flamethrower","p1b")]),
      {...actor("p2b","Dragonite",[attack("Dragon Claw","p1b"),
        {kind:"switch",entrant_species:"Milotic",source,status:"conditional"}]),
        reserve_evidence:[{species:"Milotic",hp_fraction:1,last_seen_turn:1,switched_out_turn:1,last_known_status:null,source}]}]);
    change(t,e.actors);
    return buildReplayJoint(t,e,"p2");
  };
  const result=run();
  assert.ok(result.available,result.reason);
  // Independent doubles calculations and Cartesian HP oracle, including
  // misses, ordinary and critical rolls, both guards and clipped overkill.
  function rolls(from,to,move){
    const damage=[false,true].flatMap(isCrit=>calculate(gen,neutral(from),neutral(to),
      new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage);
    if(move==="Rock Slide")damage.push(0);
    return [...new Set(damage)].sort((a,b)=>a-b);
  }
  let work=0;
  for(const choice of result.choices){
    const switched=choice.your_actions.some(a=>a.kind==="switch"),r=choice.responses[0];
    const target=switched?"Milotic":"Dragonite";
    const left=rolls("Garchomp","Arcanine","Rock Slide"),right=rolls("Garchomp",target,"Rock Slide");
    const fire=rolls("Arcanine","Rillaboom","Flamethrower"),claw=rolls("Dragonite","Rillaboom","Dragon Claw");
    for(const a of r.resolved_attacks){
      if(a.slot==="p1a")assert.deepEqual(a.damage_outcomes_by_living_target_count[2],a.target_slot==="p2a"?left:right);
      else assert.deepEqual(a.damage_outcomes,a.slot==="p2a"?fire:claw);
    }
    const final=new Set(),exchange=[];
    work+=2;
    for(const guard of [false,true])for(const x of left)for(const y of right){
      work++;
      let hp=new Set([175]);
      for(const damage of switched?[fire]:[fire,claw]){
        const next=new Set();
        for(const h of hp){
          const successors=new Set(damage.map(d=>guard?h:Math.max(0,h-d)));
          work+=successors.size;
          for(const value of successors)next.add(value);
        }
        hp=next;
      }
      work+=hp.size;
      for(const h of hp){final.add([x,y,h].join());exchange.push(175-h-x-y);}
    }
    assert.equal(r.distinct_hp_outcomes,final.size);
    assert.deepEqual(r.hp_exchange,{min:Math.min(...exchange),max:Math.max(...exchange)});
    assert.deepEqual(r.ko_exchange,{min:0,max:1});
  }
  assert.equal(work,16996);
  assert.equal(result.transitions,work);
  // A Fairy immunity or smaller first hit cannot justify the same HP collapse.
  for(const change of [
    (t,a)=>{t.start.p1b.species=a[1].species="Clefable";},
    t=>t.start.p2a.boosts.spa=-1,
    t=>t.start_context.field_effects.push("Trick Room"),
    t=>t.start.p2a.hp_fraction=.5,
    t=>t.start.p2a.status="par",
    (t,a)=>{t.start.p1a.species=a[0].species="Arcanine";}
  ]){
    const refused=run(change);
    assert.equal(refused.available,false);
    assert.match(refused.reason,/bounded per-turn scenario budget/);
    assert.deepEqual(refused.choices,[]);
  }
  assert.match(run(t=>delete t.start.p2a.boosts.spe).reason,/stages/);
  assert.match(run((t,a)=>{a[0].actions[0].target_slots=["p2a"];}).reason,/no supported/);
});

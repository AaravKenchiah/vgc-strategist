"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {analyze}=require("./review.cjs");
const mon=(species,ability)=>({species,hp_fraction:1,fainted:false,status:null,
  boosts:{atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0},
  observed:{ability,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}});
const start={p1a:mon("Salamence","Intimidate"),p1b:mon("Garchomp","Rough Skin"),
  p2a:mon("Dragonite","Multiscale"),p2b:mon("Talonflame","Flame Body")};
const context={weather:null,field_effects:[],side_effects:{p1:[],p2:[]},mega_observed:{p1:false,p2:false}};
const sheets={p1:[{species:"Salamence",ability:"Intimidate",item:"",moves:["Dragon Claw","Protect"]},
  {species:"Garchomp",ability:"Rough Skin",item:"",moves:["Dragon Claw","Protect"]}],
  p2:[{species:"Dragonite",ability:"Multiscale",item:"",moves:["Extreme Speed","Protect"]},
    {species:"Talonflame",ability:"Flame Body",item:"",moves:["Aerial Ace","Protect"]}]};
const t=(turn,events=[])=>({turn,start,start_context:context,events});
const move=(slot,species,name,target_slot)=>({kind:"move",slot,species,move:name,target_slot});
const input=turns=>({perspective:"p1",sheets,turns});
test("integrated decision results are invariant to selected-turn and future actions",()=>{
  const a=analyze(input([t(1,[move("p2a","Dragonite","Extreme Speed","p1a")]),t(2)]));
  const b=analyze(input([t(1,[move("p2a","Dragonite","Hydro Pump","p1b")]),t(2,[move("p1a","Salamence","Earthquake","p2a")]),t(3)]));
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"]){
    assert.ok(a[0][key]);
    assert.deepEqual(a[0][key],b[0][key]);
  }
  assert.ok(a[0].action_evidence.actors.length>=2);
  assert.notEqual(b[0].observed_move_order[0].move,a[0].observed_move_order[0].move);
});
test("closed-sheet current-turn moves do not become candidates until a later turn",()=>{
  const r=analyze({...input([t(1,[move("p2a","Dragonite","Extreme Speed","p1a")]),t(2)]),
    sheets:{p1:sheets.p1,p2:[{species:"Dragonite",moves:[]},{species:"Talonflame",moves:[]}]}});
  const opponentMoves=i=>r[i].action_evidence.actors.find(a=>a.slot==="p2a")?.actions||[];
  assert.ok(!opponentMoves(0).some(a=>a.move==="Extreme Speed"));
  assert.ok(opponentMoves(1).some(a=>a.move==="Extreme Speed"&&a.source==="earlier observed"));
  assert.equal(r[0].joint_scenarios.available,false);
});
test("supported decision board offers bounded paired profiles through review integration",()=>{
  const only={p1a:mon("Dragonite","Inner Focus"),p2a:mon("Salamence","Intimidate")};
  const known={p1:[{species:"Dragonite",moves:["Extreme Speed","Protect"]}],
    p2:[{species:"Salamence",moves:["Dragon Claw","Protect"]}]};
  const [r]=analyze({perspective:"p1",sheets:known,turns:[{turn:1,start:only,start_context:context,events:[]}]});
  assert.equal(r.joint_scenarios.available,true,r.joint_scenarios.reason);
  assert.equal(r.opponent_build_sensitivity.available,true,r.opponent_build_sensitivity.reason);
  assert.equal(r.joint_scenarios.choices.length,2);
  assert.ok(r.joint_scenarios.choices.every(c=>c.responses.length===2));
});
test("new priority candidates enter only after earlier evidence and maintain selected-turn prefix invariance",()=>{
  for(const [species,name] of [["Mamoswine","Ice Shard"],["Gallade","Shadow Sneak"],["Lucario","Vacuum Wave"]]){
    const board={p1a:mon(species),p2a:mon("Rillaboom")};
    const known={p1:[{species,moves:["Protect"]}],p2:[{species:"Rillaboom",moves:["Protect"]}]};
    const turn=(n,events=[])=>({turn:n,start:board,start_context:context,events});
    const earlier=turn(1,[move("p1a",species,name,"p2a")]);
    const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
    const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p1a",species,"Protect","p1a")]),turn(3)]});
    assert.ok(!prefix[0].action_evidence.actors[0].actions.some(x=>x.move===name));
    const candidate=prefix[1].action_evidence.actors[0].actions.find(x=>x.move===name);
    assert.equal(candidate?.source,"earlier observed");assert.equal(candidate?.status,"conditional");
    assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
    for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
      assert.deepEqual(prefix[1][key],suffix[1][key]);
  }
});
test("rain-accurate direct moves require pre-turn evidence, retain no-proc caveat, and ignore suffix weather changes",()=>{
  for(const [species,name] of [["Pikachu","Thunder"],["Pelipper","Hurricane"]]){
    const board={p1a:mon(species),p2a:mon("Rillaboom")};
    const known={p1:[{species,moves:["Protect"]}],p2:[{species:"Rillaboom",moves:["Protect"]}]};
    const turn=(n,events=[],weather="RainDance")=>({turn:n,start:board,start_context:{...context,weather},events});
    const earlier=turn(1,[move("p1a",species,name,"p2a")]);
    const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
    const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p1a",species,"Protect","p1a")]),turn(3,[],"SunnyDay")]});
    assert.ok(!prefix[0].action_evidence.actors[0].actions.some(x=>x.move===name));
    const candidate=prefix[1].action_evidence.actors[0].actions.find(x=>x.move===name);
    assert.equal(candidate?.source,"earlier observed");assert.equal(candidate?.status,"conditional");
    assert.ok(candidate.reasons.some(x=>x.includes("no-secondary-effect")));
    assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
    for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
      assert.deepEqual(prefix[1][key],suffix[1][key]);
  }
});
test("Grassy Glide uses earlier move and known grounding evidence, never suffix terrain or item observations",()=>{
  const board={p1a:mon("Rillaboom","Grassy Surge"),p2a:mon("Garchomp","Rough Skin")};
  const known={p1:[{species:"Rillaboom",moves:["Protect"]}],p2:[{species:"Garchomp",moves:["Dragon Claw"]}]};
  const turn=(n,events=[],start=board,field_effects=["Grassy Terrain"])=>({turn:n,start,start_context:{...context,field_effects},events});
  const earlier=turn(1,[move("p1a","Rillaboom","Grassy Glide","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const changed={...board,p1a:{...board.p1a,observed:{...board.p1a.observed,item:"Air Balloon"}}};
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p1a","Rillaboom","Protect","p1a")]),turn(3,[],changed,[])]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(x=>x.move==="Grassy Glide"));
  const candidate=prefix[1].action_evidence.actors[0].actions.find(x=>x.move==="Grassy Glide");
  assert.equal(candidate?.source,"earlier observed");assert.equal(candidate?.status,"conditional");
  assert.equal(candidate.conditional_priority,1);
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const item of ["Air Balloon",null]){
    const uncertain={...board,p1a:{...board.p1a,observed:{...board.p1a.observed,item}}};
    const result=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],uncertain)]})[1];
    assert.equal(result.joint_scenarios.available,false);
  }
});
test("Wide Guard side support is admitted from earlier evidence only and suffix invariant",()=>{
  const board={p1a:mon("Garganacl","Purifying Salt"),p1b:mon("Rillaboom","Grassy Surge"),p2a:mon("Pelipper","Drizzle")};
  const known={p1:[{species:"Garganacl",moves:["Protect"]},{species:"Rillaboom",moves:["Protect"]}],p2:[{species:"Pelipper",moves:["Hyper Voice"]}]};
  const turn=(n,events=[])=>({turn:n,start:board,start_context:context,events});
  const earlier=turn(1,[move("p1a","Garganacl","Wide Guard","p1a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p1a","Garganacl","Protect","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Wide Guard"));
  const a=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Wide Guard");
  assert.equal(a?.source,"earlier observed");assert.equal(a?.status,"conditional");assert.equal(a?.target_side,"p1");
  assert.equal(a?.target_slot,undefined);
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  const uncertain=turn(2);uncertain.start_context={...context,mechanics_context_complete:false};
  const rejected=analyze({perspective:"p1",sheets:known,turns:[earlier,uncertain]})[1];
  assert.equal(rejected.joint_scenarios.available,false);
  const assault={...board,p1a:{...board.p1a,observed:{...board.p1a.observed,item:"Assault Vest"}}};
  const blocked=analyze({perspective:"p1",sheets:known,turns:[earlier,{...turn(2),start:assault}]})[1];
  assert.equal(blocked.action_evidence.actors[0].actions.find(a=>a.move==="Wide Guard")?.status,"blocked");
  assert.equal(blocked.joint_scenarios.available,false);
});
test("Quick Guard earlier side-support evidence remains suffix invariant and uncertain restrictions are withheld",()=>{
  const board={p1a:mon("Talonflame","Flame Body"),p1b:mon("Rillaboom","Grassy Surge"),p2a:mon("Dragonite","Inner Focus")};
  const known={p1:[{species:"Talonflame",moves:["Protect"]},{species:"Rillaboom",moves:["Protect"]}],p2:[{species:"Dragonite",moves:["Extreme Speed"]}]};
  const turn=(n,events=[])=>({turn:n,start:board,start_context:context,events});
  const earlier=turn(1,[move("p1a","Talonflame","Quick Guard","p1a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p1a","Talonflame","Protect","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Quick Guard"));
  const a=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Quick Guard");
  assert.equal(a?.source,"earlier observed");assert.equal(a?.status,"conditional");assert.equal(a?.target_side,"p1");
  assert.equal(a?.target_slot,undefined);assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  const uncertain={...turn(2),start_context:{...context,mechanics_context_complete:false}};
  assert.equal(analyze({perspective:"p1",sheets:known,turns:[earlier,uncertain]})[1].joint_scenarios.available,false);
  const assault={...board,p1a:{...board.p1a,observed:{...board.p1a.observed,item:"Assault Vest"}}};
  const blocked=analyze({perspective:"p1",sheets:known,turns:[earlier,{...turn(2),start:assault}]})[1];
  assert.equal(blocked.action_evidence.actors[0].actions.find(a=>a.move==="Quick Guard")?.status,"blocked");
  assert.equal(blocked.joint_scenarios.available,false);
});
test("Feint earlier move evidence is conditional and prefix invariant; grounded Psychic Terrain withholds it",()=>{
  const board={p1a:mon("Raichu","Static"),p1b:mon("Scizor","Technician"),p2a:mon("Garchomp","Rough Skin")};
  const known={p1:[{species:"Raichu",moves:["Protect"]},{species:"Scizor",moves:["Bullet Punch"]}],p2:[{species:"Garchomp",moves:["Protect"]}]};
  const turn=(n,events=[],field_effects=[])=>({turn:n,start:board,start_context:{...context,field_effects},events});
  const earlier=turn(1,[move("p1a","Raichu","Feint","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p1a","Raichu","Protect","p1a")]),turn(3,[],["Psychic Terrain"])]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Feint"));
  const a=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Feint");
  assert.equal(a?.source,"earlier observed");assert.equal(a?.status,"conditional");
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  const terrain=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],["Psychic Terrain"])]})[1];
  assert.equal(terrain.action_evidence.actors[0].actions.find(a=>a.move==="Feint")?.status,"blocked");
});
test("Body Press is known only from earlier pre-turn evidence and is suffix invariant",()=>{
  const board={p1a:mon("Garganacl","Purifying Salt"),p2a:mon("Rillaboom","Grassy Surge")};
  board.p1a.boosts.def=2;board.p1a.boosts.atk=-1;
  const known={p1:[{species:"Garganacl",moves:["Protect"]}],p2:[{species:"Rillaboom",moves:["Protect"]}]};
  const turn=(n,events=[],start=board,start_context=context)=>({turn:n,start,start_context,events});
  const earlier=turn(1,[move("p1a","Garganacl","Body Press","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const future={...board,p1a:{...board.p1a,boosts:{...board.p1a.boosts,def:-2,atk:3},status:"brn"}};
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,{...turn(2,[move("p1a","Garganacl","Protect","p1a")]),end:future},turn(3,[],future)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Body Press"));
  const candidate=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Body Press");
  assert.equal(candidate?.source,"earlier observed");assert.equal(candidate.status,"conditional");
  assert.ok(candidate.reasons.some(x=>x.includes("observed")||x.includes("recorded Defense stage")));
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);
  const unknown=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],board,{...context,mechanics_context_complete:false})]})[1];
  assert.equal(unknown.joint_scenarios.available,false);
});
test("Foul Play only becomes known after earlier evidence and never borrows a future Attack stage",()=>{
  const board={p1a:mon("Grimmsnarl","Prankster"),p2a:mon("Garchomp","Rough Skin")};
  board.p2a.boosts.atk=2;board.p1a.boosts.atk=-1;
  const known={p1:[{species:"Grimmsnarl",moves:["Protect"]}],p2:[{species:"Garchomp",moves:["Protect"]}]};
  const turn=(n,events=[],start=board,start_context=context)=>({turn:n,start,start_context,events});
  const earlier=turn(1,[move("p1a","Grimmsnarl","Foul Play","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const future={...board,p2a:{...board.p2a,boosts:{...board.p2a.boosts,atk:-3},status:"brn"}};
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,{...turn(2,[move("p1a","Grimmsnarl","Protect","p1a")]),end:future},turn(3,[],future)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Foul Play"));
  const c=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Foul Play");
  assert.equal(c?.source,"earlier observed");assert.equal(c.status,"conditional");
  assert.ok(c.reasons.some(a=>a.includes("recorded Attack stage")));
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  const unknown=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],board,{...context,mechanics_context_complete:false})]})[1];
  assert.equal(unknown.joint_scenarios.available,false);
});
test("Psyshock needs pre-turn evidence and does not consume future Defense or Sp. Def",()=>{
  const board={p1a:mon("Alakazam","Inner Focus"),p2a:mon("Milotic","Competitive")};
  board.p2a.boosts.def=2;board.p2a.boosts.spd=-1;
  const known={p1:[{species:"Alakazam",moves:["Protect"]}],p2:[{species:"Milotic",moves:["Protect"]}]};
  const turn=(n,events=[],start=board,start_context=context)=>({turn:n,start,start_context,events});
  const earlier=turn(1,[move("p1a","Alakazam","Psyshock","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const future={...board,p2a:{...board.p2a,boosts:{...board.p2a.boosts,def:-3,spd:4}}};
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,{...turn(2,[move("p1a","Alakazam","Protect","p1a")]),end:future},turn(3,[],future)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Psyshock"));
  const c=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Psyshock");
  assert.equal(c?.source,"earlier observed");assert.equal(c.status,"conditional");
  assert.ok(c.reasons.some(x=>x.includes("recorded Defense stage")));
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  const unknown=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],board,{...context,mechanics_context_complete:false})]})[1];
  assert.equal(unknown.joint_scenarios.available,false);
});
test("already-recorded Gravity is derived solely from the pre-turn context",()=>{
  const board={p1a:mon("Garchomp","Rough Skin"),p2a:mon("Salamence","Intimidate")};
  const known={p1:[{species:"Garchomp",moves:["High Horsepower","Protect"]}],p2:[{species:"Salamence",moves:["Protect"]}]};
  const turn=(n,field_effects=[],events=[])=>({turn:n,start:board,start_context:{...context,field_effects},events});
  const earlier=turn(1,[],[{kind:"field_effect",effect:"Gravity",active:true}]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,["Gravity"])]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,["Gravity"],[{kind:"field_effect",effect:"Gravity",active:false}]),turn(3)]});
  const damage=r=>r.joint_scenarios.choices.find(c=>c.your_actions[0].move==="High Horsepower").responses[0].resolved_attacks[0].damage_outcomes;
  assert.deepEqual(damage(prefix[0]),[0]);
  assert.ok(damage(prefix[1]).every(n=>n>0));
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  assert.deepEqual(damage(suffix[2]),[0]);
  assert.equal(prefix[1].opponent_build_sensitivity.available,false);
});
test("Weather Ball needs earlier known move and uses only pre-turn weather",()=>{
  const board={p1a:mon("Pelipper","Drizzle"),p2a:mon("Gengar","Cursed Body")};
  const known={p1:[{species:"Pelipper",moves:["Protect"]}],p2:[{species:"Gengar",moves:["Protect"]}]};
  const turn=(n,weather,events=[])=>({turn:n,start:board,start_context:{...context,weather},events});
  const earlier=turn(1,null,[move("p1a","Pelipper","Weather Ball","p2a"),{kind:"weather",weather:"RainDance"}]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,"RainDance")]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,"RainDance",[{kind:"weather",weather:"SunnyDay"}]),turn(3,"SunnyDay")]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Weather Ball"));
  const c=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Weather Ball");
  assert.equal(c?.source,"earlier observed");assert.equal(c.status,"conditional");
  assert.ok(c.reasons.some(a=>a.includes("Water / 100")));
  assert.ok(c.reasons.some(a=>a.includes("Imported builds and separate opponent sensitivity are withheld")));
  const observedOption=prefix[1].choices[0].options.find(o=>o.name==="Weather Ball");
  assert.equal(observedOption.category,"Special");assert.equal(observedOption.priority,0);
  assert.ok(observedOption.targets.every(a=>a.damage===null));
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  assert.ok(suffix[2].action_evidence.actors[0].actions.find(a=>a.move==="Weather Ball").reasons.some(a=>a.includes("Fire / 100")));
  const unknown=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,"Hail")]})[1];
  assert.equal(unknown.joint_scenarios.available,false);
});

test("Scary Face enters only from earlier move evidence and does not consume suffix actions",()=>{
  const board={p1a:mon("Salamence","Intimidate"),p1b:mon("Incineroar","Intimidate"),p2a:mon("Dragonite","Inner Focus")};
  const known={p1:[{species:"Salamence",moves:["Protect"]},{species:"Incineroar",moves:["Dragon Claw"]}],
    p2:[{species:"Dragonite",moves:["Dragon Claw"]}]};
  const turn=(n,events=[],start=board)=>({turn:n,start,start_context:context,events});
  const first=turn(1,[move("p1a","Salamence","Scary Face","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[first,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[first,turn(2,[move("p2a","Dragonite","Protect","p2a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Scary Face"));
  const a=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Scary Face");
  assert.equal(a?.conditional_priority,0);assert.equal(a?.kind,"support");assert.equal(a?.source,"earlier observed");assert.equal(a?.status,"conditional",a?.reasons?.join(","));
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  assert.equal(prefix[1].joint_scenarios.enumeration.dynamic_speed_stage_included,true);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const changed of [
    {...board,p2a:mon("Dragonite","Clear Body")},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Clear Amulet"}}},
    {...board,p1a:mon("Salamence","Prankster")},
    {...board,p1a:{...board.p1a,boosts:{...board.p1a.boosts,accuracy:-1}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[first,turn(2,[],changed)]})[1];
    assert.ok(r.action_evidence.actors[0].actions.filter(a=>a.move==="Scary Face").every(a=>a.status!=="conditional"));
  }
});

test("Icy Wind conditional spread evidence is suffix-invariant and explicit known effect conflicts are withheld",()=>{
  const board={p1a:mon("Gengar","Cursed Body"),p1b:mon("Rillaboom","Grassy Surge"),
    p2a:mon("Arcanine","Intimidate"),p2b:mon("Milotic","Marvel Scale")};
  const known={p1:[{species:"Gengar",moves:["Protect"]},{species:"Rillaboom",moves:["Protect"]}],
    p2:[{species:"Arcanine",moves:["Protect"]},{species:"Milotic",moves:["Protect"]}]};
  const turn=(n,events=[],start=board)=>({turn:n,start,start_context:context,events});
  const earlier=turn(1,[move("p1a","Gengar","Icy Wind","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p2b","Milotic","Hydro Pump","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Icy Wind"));
  const candidate=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Icy Wind");
  assert.equal(candidate?.status,"conditional",candidate?.reasons?.join(","));
  assert.equal(candidate?.source,"earlier observed");assert.deepEqual(candidate.target_slots,["p2a","p2b"]);
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  assert.equal(prefix[1].joint_scenarios.enumeration.icy_wind_included,true);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const changed of [
    {...board,p1a:mon("Gengar","Sheer Force")},
    {...board,p1a:{...board.p1a,boosts:{...board.p1a.boosts,accuracy:-1}}},
    {...board,p2b:mon("Milotic","Competitive")},
    {...board,p2a:mon("Arcanine","Wind Rider")},
    {...board,p2a:mon("Arcanine","Shield Dust")},
    {...board,p2a:mon("Arcanine","Contrary")},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Covert Cloak"}}},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"White Herb"}}},
    {...board,p2a:{...board.p2a,boosts:{...board.p2a.boosts,evasion:1}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.find(a=>a.move==="Icy Wind");
    assert.ok(offered);assert.notEqual(offered.status,"conditional");
    assert.equal(r.joint_scenarios.enumeration.icy_wind_included,undefined);
  }
});

test("known Flower Veil withholds Grass Speed drops, including possible earlier-observed Grass reserve entrants",()=>{
  const board={p1a:mon("Tyranitar","Sand Stream"),p2a:mon("Florges","Flower Veil"),p2b:mon("Rillaboom","Grassy Surge")};
  board.p2a.hp_fraction=.1;board.p2b.hp_fraction=.1;
  const known={p1:[{species:"Tyranitar",moves:["Icy Wind","Scary Face","Protect"]}],
    p2:[{species:"Florges",moves:["Protect"]},{species:"Rillaboom",moves:["Protect"]},{species:"Arcanine",moves:["Protect"]}]};
  const turn=(n,start=board,events=[])=>({turn:n,start,start_context:context,events});
  const run=turns=>analyze({perspective:"p1",sheets:known,turns}).at(-1);
  const candidate=(r,move,target)=>r.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move===move&&(!target||a.target_slot===target));
  const current=run([turn(1)]);
  assert.equal(candidate(current,"Icy Wind").status,"unsupported");
  assert.equal(candidate(current,"Scary Face","p2b").status,"unsupported");
  assert.equal(candidate(current,"Scary Face","p2a").status,"conditional");
  assert.match(candidate(current,"Icy Wind").reasons.join(" "),/Flower Veil/);
  const nonGrass={...board,p2b:{...mon("Arcanine","Intimidate"),hp_fraction:.1}};
  const safe=run([turn(1,nonGrass)]);
  assert.equal(candidate(safe,"Icy Wind").status,"conditional");
  assert.equal(candidate(safe,"Scary Face","p2b").status,"conditional");
  const suppressed={...nonGrass,p1a:mon("Tyranitar","Sheer Force"),p2b:{...mon("Arcanine","Shield Dust"),hp_fraction:.1}};
  const distinct=run([turn(1,suppressed)]);
  assert.equal(candidate(distinct,"Icy Wind").status,"unsupported");
  assert.equal(candidate(distinct,"Scary Face","p2b").status,"conditional");
  const fainted={...board,p2a:{...board.p2a,fainted:true,hp_fraction:0}};
  const afterFaint=run([turn(1,fainted)]);
  assert.equal(candidate(afterFaint,"Icy Wind").status,"conditional");
  assert.equal(candidate(afterFaint,"Scary Face","p2b").status,"conditional");
  const entry={kind:"entry",slot:"p2b",species:"Arcanine",hp_fraction:.1,forced_drag:false};
  const reserve=run([turn(1,board,[entry]),turn(2,nonGrass)]);
  assert.ok(reserve.action_evidence.actors.find(a=>a.slot==="p2b").actions.some(a=>a.kind==="switch"&&a.entrant_species==="Rillaboom"&&a.status==="conditional"));
  assert.equal(candidate(reserve,"Icy Wind").status,"unsupported");
  assert.equal(candidate(reserve,"Scary Face","p2b").status,"unsupported");
  assert.equal(candidate(reserve,"Scary Face","p2a").status,"conditional");
  assert.equal(reserve.joint_scenarios.enumeration.icy_wind_included,undefined);
});

test("Electroweb conditional spread evidence is suffix-invariant and Electric immunities are withheld",()=>{
  const board={p1a:mon("Rotom-Wash","Levitate"),p1b:mon("Rillaboom","Grassy Surge"),
    p2a:mon("Arcanine","Intimidate"),p2b:mon("Milotic","Marvel Scale")};
  board.p2a.hp_fraction=.1;board.p2b.hp_fraction=.1;
  const known={p1:[{species:"Rotom-Wash",moves:["Protect"]},{species:"Rillaboom",moves:["Protect"]}],
    p2:[{species:"Arcanine",moves:["Protect"]},{species:"Milotic",moves:["Protect"]}]};
  const turn=(n,events=[],start=board)=>({turn:n,start,start_context:context,events});
  const earlier=turn(1,[move("p1a","Rotom-Wash","Electroweb","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p2b","Milotic","Hydro Pump","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Electroweb"));
  const candidate=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Electroweb");
  assert.equal(candidate?.status,"conditional",candidate?.reasons?.join(","));
  assert.equal(candidate?.source,"earlier observed");assert.deepEqual(candidate.target_slots,["p2a","p2b"]);
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  assert.equal(prefix[1].joint_scenarios.enumeration.electroweb_included,true);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const changed of [
    {...board,p1a:mon("Rotom-Wash","Sheer Force")},
    {...board,p2a:mon("Arcanine","Lightning Rod")},
    {...board,p2a:mon("Arcanine","Motor Drive")},
    {...board,p2a:mon("Arcanine","Volt Absorb")},
    {...board,p2a:mon("Arcanine","Electromorphosis")},
    {...board,p2b:mon("Milotic","Competitive")},
    {...board,p2a:mon("Rillaboom","Grassy Surge"),p2b:mon("Florges","Flower Veil")},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Covert Cloak"}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.find(a=>a.move==="Electroweb");
    assert.ok(offered);assert.notEqual(offered.status,"conditional");
    assert.equal(r.joint_scenarios.enumeration.electroweb_included,undefined);
  }
  const windRider={...board,p2a:mon("Arcanine","Wind Rider")};
  const rider=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],windRider)]})[1];
  assert.equal(rider.action_evidence.actors[0].actions.find(a=>a.move==="Electroweb")?.status,"conditional");
});

test("Electroweb withholds known eligible Electric-immune reserves and treats unknown abilities as neutral",()=>{
  const board1={p1a:mon("Jolteon","Static"),p1b:mon("Rillaboom","Grassy Surge"),
    p2a:mon("Raichu","Lightning Rod"),p2b:mon("Arcanine","Intimidate")};
  const board2={...board1,p2a:mon("Milotic","Marvel Scale")};
  board1.p1a.hp_fraction=board1.p1b.hp_fraction=board1.p2a.hp_fraction=board1.p2b.hp_fraction=.1;
  board2.p1a.hp_fraction=board2.p1b.hp_fraction=board2.p2a.hp_fraction=board2.p2b.hp_fraction=.1;
  const sheets={
    p1:[{species:"Jolteon",ability:"Static",item:"",moves:["Electroweb","Protect"]},
      {species:"Rillaboom",ability:"Grassy Surge",item:"",moves:["Protect"]}],
    p2:[{species:"Raichu",ability:"Lightning Rod",item:"",moves:["Protect"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]},
      {species:"Arcanine",ability:"Intimidate",item:"",moves:["Protect"]}]
  };
  const turn=(n,start,events=[])=>({turn:n,start,start_context:context,events});
  const switched=[{kind:"entry",slot:"p2a",species:"Milotic",hp_fraction:.1,forced_drag:false}];
  const prefix=analyze({perspective:"p1",sheets,turns:[turn(1,board1,switched),turn(2,board2)]});
  const suffix=analyze({perspective:"p1",sheets,turns:[turn(1,board1,switched),
    turn(2,board2,[move("p2b","Arcanine","Flamethrower","p1a")]),turn(3,board2)]});
  const r=prefix[1];
  assert.ok(r.action_evidence.actors.find(a=>a.slot==="p2a").actions.some(a=>a.kind==="switch"&&a.entrant_species==="Raichu"&&a.status==="conditional"));
  const web=r.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb");
  assert.ok(web);assert.notEqual(web.status,"conditional",web.reasons?.join(","));
  assert.match(web.reasons.join(" "),/reserve|Lightning Rod|Electric/i);
  assert.equal(r.joint_scenarios.enumeration?.electroweb_included,undefined);
  if(r.joint_scenarios.available){
    for(const choice of r.joint_scenarios.choices){
      if(!choice.your_actions.some(a=>a.move==="Electroweb"))continue;
      for(const resp of choice.responses){
        for(const row of resp.resolved_attacks.filter(a=>a.slot==="p1a"&&String(a.recipient_id).includes("raichu")))
          assert.ok(row.damage_outcomes.every(n=>n===0),"Lightning Rod reserve must not take Electroweb damage");
      }
    }
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const [species,ability] of [["Emolga","Motor Drive"],["Jolteon","Volt Absorb"],["Bellibolt","Electromorphosis"]]){
    const start1={...board1,p2a:mon(species,ability)};
    const reserveSheets={...sheets,p2:[{species,ability,item:"",moves:["Protect"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]},
      {species:"Arcanine",ability:"Intimidate",item:"",moves:["Protect"]}]};
    const got=analyze({perspective:"p1",sheets:reserveSheets,turns:[
      turn(1,start1,switched),turn(2,board2)]})[1];
    const offered=got.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb");
    assert.ok(offered);assert.notEqual(offered.status,"conditional",ability);
    assert.equal(got.joint_scenarios.enumeration?.electroweb_included,undefined);
  }
  const unknownBoard={p1a:mon("Jolteon","Static"),p1b:mon("Rillaboom","Grassy Surge"),
    p2a:{...mon("Milotic","Marvel Scale"),observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}},
    p2b:mon("Arcanine","Intimidate")};
  unknownBoard.p1a.hp_fraction=unknownBoard.p1b.hp_fraction=unknownBoard.p2a.hp_fraction=unknownBoard.p2b.hp_fraction=.1;
  const unknownSheets={p1:sheets.p1,p2:[{species:"Milotic",item:"",moves:["Protect"]},
    {species:"Arcanine",ability:"Intimidate",item:"",moves:["Protect"]}]};
  const unknown=analyze({perspective:"p1",sheets:unknownSheets,turns:[turn(1,unknownBoard)]})[0];
  const unknownWeb=unknown.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb");
  assert.equal(unknownWeb?.status,"conditional",unknownWeb?.reasons?.join(","));
  assert.equal(unknown.joint_scenarios.enumeration?.electroweb_included,true);
  const unknownReserveSheets={...sheets,p2:[{species:"Raichu",item:"",moves:["Protect"]},
    {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]},
    {species:"Arcanine",ability:"Intimidate",item:"",moves:["Protect"]}]};
  const unknownReserveStart={...board1,p2a:{...mon("Raichu","Lightning Rod"),observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}}};
  const unknownReserve=analyze({perspective:"p1",sheets:unknownReserveSheets,turns:[
    turn(1,unknownReserveStart,switched),turn(2,board2)]})[1];
  assert.equal(unknownReserve.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb")?.status,"conditional");
});

test("Electroweb reserve ability evidence stays side-scoped and uses earlier mid-turn reveals",()=>{
  const turn=(n,start,events=[])=>({turn:n,start,start_context:context,events});
  const low=m=>({...m,hp_fraction:.1});
  const mirror1={p1a:low(mon("Raichu","Lightning Rod")),p1b:low(mon("Jolteon","Static")),
    p2a:low(mon("Raichu","Static")),p2b:low(mon("Arcanine","Intimidate"))};
  const mirror2={...mirror1,p2a:low(mon("Milotic","Marvel Scale"))};
  const mirrorSheets={
    p1:[{species:"Raichu",ability:"Lightning Rod",item:"",moves:["Protect"]},
      {species:"Jolteon",ability:"Static",item:"",moves:["Electroweb","Protect"]}],
    p2:[{species:"Raichu",ability:"Static",item:"",moves:["Protect"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]},
      {species:"Arcanine",ability:"Intimidate",item:"",moves:["Protect"]}]
  };
  const switched=[{kind:"entry",slot:"p2a",species:"Milotic",hp_fraction:.1,forced_drag:false}];
  const mirrorPrefix=analyze({perspective:"p1",sheets:mirrorSheets,turns:[turn(1,mirror1,switched),turn(2,mirror2)]});
  const mirrorSuffix=analyze({perspective:"p1",sheets:mirrorSheets,turns:[turn(1,mirror1,switched),
    turn(2,mirror2,[move("p2b","Arcanine","Flamethrower","p1b")]),turn(3,mirror2)]});
  const mirrorWeb=mirrorPrefix[1].action_evidence.actors.find(a=>a.slot==="p1b").actions.find(a=>a.move==="Electroweb");
  assert.equal(mirrorWeb?.status,"conditional",mirrorWeb?.reasons?.join(","));
  assert.equal(mirrorPrefix[1].joint_scenarios.enumeration?.electroweb_included,true);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(mirrorPrefix[1][key],mirrorSuffix[1][key]);

  const reveal1={p1a:low(mon("Jolteon","Static")),p1b:low(mon("Rillaboom","Grassy Surge")),
    p2a:{...low(mon("Raichu","Static")),observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}},
    p2b:low(mon("Milotic","Marvel Scale"))};
  const reveal2={...reveal1,p2a:low(mon("Gengar","Cursed Body"))};
  const revealSheets={
    p1:[{species:"Jolteon",ability:"Static",item:"",moves:["Electroweb","Protect"]},
      {species:"Rillaboom",ability:"Grassy Surge",item:"",moves:["Protect"]}],
    p2:[{species:"Raichu",item:"",moves:["Volt Switch","Protect"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]}]
  };
  const revealEvents=[
    {kind:"public_reveal",slot:"p2a",species:"Raichu",reveal_type:"ability",ability:"Lightning Rod"},
    {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}
  ];
  const revealPrefix=analyze({perspective:"p1",sheets:revealSheets,turns:[turn(1,reveal1,revealEvents),turn(2,reveal2)]});
  const revealSuffix=analyze({perspective:"p1",sheets:revealSheets,turns:[turn(1,reveal1,revealEvents),
    turn(2,reveal2,[move("p2a","Gengar","Shadow Ball","p1a")]),turn(3,reveal2)]});
  const revealWeb=revealPrefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb");
  assert.ok(revealWeb);assert.notEqual(revealWeb.status,"conditional",revealWeb.reasons?.join(","));
  assert.equal(revealPrefix[1].joint_scenarios.enumeration?.electroweb_included,undefined);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(revealPrefix[1][key],revealSuffix[1][key]);
  const unresolved=analyze({perspective:"p1",sheets:revealSheets,turns:[
    turn(1,reveal1,[{kind:"public_reveal",slot:"p2a",reveal_type:"ability"},
      {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}]),
    turn(2,reveal2)]})[1];
  assert.notEqual(unresolved.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb")?.status,"conditional");
});

test("Electroweb withholds a reserve after an observed ability change and keeps same non-conflicting reports",()=>{
  const turn=(n,start,events=[])=>({turn:n,start,start_context:context,events});
  const low=m=>({...m,hp_fraction:.1});
  const change1={p1a:low(mon("Jolteon","Static")),p1b:low(mon("Rillaboom","Grassy Surge")),
    p2a:{...low(mon("Raichu","Static")),observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}},
    p2b:low(mon("Milotic","Marvel Scale"))};
  const change2={...change1,p2a:low(mon("Gengar","Cursed Body"))};
  const changeSheets={
    p1:[{species:"Jolteon",ability:"Static",item:"",moves:["Electroweb","Protect"]},
      {species:"Rillaboom",ability:"Grassy Surge",item:"",moves:["Protect"]}],
    p2:[{species:"Raichu",item:"",moves:["Volt Switch","Protect"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]}]
  };
  const changeEvents=[
    {kind:"public_reveal",slot:"p2a",species:"Raichu",reveal_type:"ability",ability:"Lightning Rod"},
    {kind:"public_reveal",slot:"p1b",species:"Rillaboom",reveal_type:"ability",ability:"Lightning Rod"},
    {kind:"public_reveal",slot:"p2a",species:"Raichu",reveal_type:"ability",ability:"Static"},
    {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}
  ];
  const changePrefix=analyze({perspective:"p1",sheets:changeSheets,turns:[turn(1,change1,changeEvents),turn(2,change2)]});
  const changeSuffix=analyze({perspective:"p1",sheets:changeSheets,turns:[turn(1,change1,changeEvents),
    turn(2,change2,[move("p2a","Gengar","Shadow Ball","p1a")]),turn(3,change2)]});
  const changeWeb=changePrefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb");
  assert.ok(changeWeb);assert.notEqual(changeWeb.status,"conditional",changeWeb.reasons?.join(","));
  assert.equal(changePrefix[1].joint_scenarios.enumeration?.electroweb_included,undefined);
  if(changePrefix[1].joint_scenarios.available){
    for(const choice of changePrefix[1].joint_scenarios.choices){
      if(!choice.your_actions.some(a=>a.move==="Electroweb"))continue;
      for(const resp of choice.responses){
        for(const row of resp.resolved_attacks.filter(a=>String(a.recipient_id).includes("raichu")))
          assert.ok(row.damage_outcomes.every(n=>n===0),"changed-ability reserve must not take Electroweb damage");
      }
    }
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(changePrefix[1][key],changeSuffix[1][key]);

  const same1={p1a:low(mon("Jolteon","Static")),p1b:low(mon("Rillaboom","Grassy Surge")),
    p2a:low(mon("Raichu","Static")),p2b:low(mon("Milotic","Marvel Scale"))};
  const same2={...same1,p2a:low(mon("Gengar","Cursed Body"))};
  const sameSheets={...changeSheets,p2:[{species:"Raichu",ability:"Static",item:"",moves:["Volt Switch","Protect"]},
    {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
    {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]}]};
  const sameEvents=[
    {kind:"public_reveal",slot:"p2a",species:"Raichu",reveal_type:"ability",ability:"Static"},
    {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}
  ];
  const same=analyze({perspective:"p1",sheets:sameSheets,turns:[turn(1,same1,sameEvents),turn(2,same2)]})[1];
  const sameWeb=same.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Electroweb");
  assert.equal(sameWeb?.status,"conditional",sameWeb?.reasons?.join(","));
  assert.equal(same.joint_scenarios.enumeration?.electroweb_included,true);
});

test("Rock Tomb conditional direct evidence is suffix-invariant and explicit known effect conflicts are withheld",()=>{
  const board={p1a:mon("Tyranitar","Sand Stream"),p1b:mon("Rillaboom","Grassy Surge"),
    p2a:mon("Arcanine","Intimidate"),p2b:mon("Milotic","Marvel Scale")};
  board.p2a.hp_fraction=.1;board.p2b.hp_fraction=.1;
  const known={p1:[{species:"Tyranitar",moves:["Protect"]},{species:"Rillaboom",moves:["Protect"]}],
    p2:[{species:"Arcanine",moves:["Protect"]},{species:"Milotic",moves:["Protect"]}]};
  const turn=(n,events=[],start=board)=>({turn:n,start,start_context:context,events});
  const earlier=turn(1,[move("p1a","Tyranitar","Rock Tomb","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p2b","Milotic","Hydro Pump","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Rock Tomb"));
  const candidate=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Rock Tomb"&&a.target_slot==="p2a");
  assert.equal(candidate?.status,"conditional",candidate?.reasons?.join(","));
  assert.equal(candidate?.source,"earlier observed");
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  assert.equal(prefix[1].joint_scenarios.enumeration.rock_tomb_included,true);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const changed of [
    {...board,p1a:{...mon("Tyranitar","Sheer Force"),hp_fraction:1}},
    {...board,p1a:{...board.p1a,boosts:{...board.p1a.boosts,accuracy:-1}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.filter(a=>a.move==="Rock Tomb");
    assert.ok(offered.length);assert.ok(offered.every(a=>a.status!=="conditional"));
    assert.equal(r.joint_scenarios.enumeration.rock_tomb_included,undefined);
  }
  for(const changed of [
    {...board,p2a:{...mon("Arcanine","Competitive"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Shield Dust"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Contrary"),hp_fraction:.1}},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Covert Cloak"}}},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"White Herb"}}},
    {...board,p2a:{...board.p2a,boosts:{...board.p2a.boosts,evasion:1}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.find(a=>a.move==="Rock Tomb"&&a.target_slot==="p2a");
    assert.ok(offered);assert.notEqual(offered.status,"conditional");
    const other=r.action_evidence.actors[0].actions.find(a=>a.move==="Rock Tomb"&&a.target_slot==="p2b");
    assert.equal(other?.status,"conditional",other?.reasons?.join(","));
  }
});

test("Rock Tomb withholds Weak Armor and known reserve conflicts without inferring unknown abilities",()=>{
  const turn=(n,start,events=[])=>({turn:n,start,start_context:context,events});
  const fainted=species=>({species,hp_fraction:0,fainted:true,status:null,
    boosts:{atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0},
    observed:{ability:"Cursed Body",item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}});
  const active={p1a:mon("Aerodactyl","Rock Head"),p1b:mon("Incineroar","Blaze"),
    p2a:mon("Armarouge","Weak Armor"),p2b:fainted("Gengar")};
  const sheets={
    p1:[{species:"Aerodactyl",ability:"Rock Head",item:"",moves:["Rock Tomb","Protect"]},
      {species:"Incineroar",ability:"Blaze",item:"",moves:["Dragon Claw","Protect"]}],
    p2:[{species:"Armarouge",ability:"Weak Armor",item:"",moves:["Protect"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]}]
  };
  const earlier=turn(1,active,[move("p1a","Aerodactyl","Rock Tomb","p2a")]);
  const prefix=analyze({perspective:"p1",sheets,turns:[earlier,turn(2,active)]});
  const suffix=analyze({perspective:"p1",sheets,turns:[earlier,turn(2,active,[move("p1b","Incineroar","Dragon Claw","p2a")]),turn(3,active)]});
  const tomb=prefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Rock Tomb"&&a.target_slot==="p2a");
  assert.ok(tomb);assert.notEqual(tomb.status,"conditional",tomb.reasons?.join(","));
  assert.match(tomb.reasons.join(" "),/Weak Armor|stat-drop|trigger/i);
  assert.equal(prefix[1].joint_scenarios.enumeration?.rock_tomb_included,undefined);
  if(prefix[1].joint_scenarios.available){
    for(const choice of prefix[1].joint_scenarios.choices)
      assert.ok(!choice.your_actions.some(a=>a.move==="Rock Tomb"));
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);

  const reserve1={p1a:mon("Aerodactyl","Rock Head"),p1b:mon("Incineroar","Blaze"),
    p2a:mon("Armarouge","Weak Armor"),p2b:mon("Pelipper","Drizzle")};
  const reserve2={...reserve1,p2a:mon("Gengar","Cursed Body")};
  const reserveSheets={...sheets,p2:[
    {species:"Armarouge",ability:"Weak Armor",item:"",moves:["Protect"]},
    {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
    {species:"Pelipper",ability:"Drizzle",item:"",moves:["Protect"]}]};
  const switched=[{kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:1,forced_drag:false}];
  const reservePrefix=analyze({perspective:"p1",sheets:reserveSheets,turns:[turn(1,reserve1,switched),turn(2,reserve2)]});
  const reserveSuffix=analyze({perspective:"p1",sheets:reserveSheets,turns:[turn(1,reserve1,switched),
    turn(2,reserve2,[move("p2a","Gengar","Shadow Ball","p1a")]),turn(3,reserve2)]});
  assert.ok(reservePrefix[1].action_evidence.actors.find(a=>a.slot==="p2a").actions.some(a=>a.kind==="switch"&&a.entrant_species==="Armarouge"&&a.status==="conditional"));
  for(const slot of ["p2a","p2b"]){
    const offered=reservePrefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Rock Tomb"&&a.target_slot===slot);
    assert.ok(offered);assert.notEqual(offered.status,"conditional",offered.reasons?.join(","));
    assert.match(offered.reasons.join(" "),/reserve|Weak Armor|stat-drop|trigger/i);
  }
  assert.equal(reservePrefix[1].joint_scenarios.enumeration?.rock_tomb_included,undefined);
  if(reservePrefix[1].joint_scenarios.available){
    for(const choice of reservePrefix[1].joint_scenarios.choices){
      if(!choice.your_actions.some(a=>a.move==="Rock Tomb"))continue;
      for(const resp of choice.responses)
        for(const row of resp.resolved_attacks.filter(a=>String(a.recipient_id).includes("armarouge")))
          assert.fail("Weak Armor reserve must not receive modeled Rock Tomb damage");
    }
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(reservePrefix[1][key],reserveSuffix[1][key]);

  for(const [species,ability,item] of [
    ["Metagross","Clear Body",""],
    ["Milotic","Competitive","White Herb"],
    ["Corviknight","Mirror Armor",""]
  ]){
    const start1={...reserve1,p2a:mon(species,ability)};
    if(item)start1.p2a={...start1.p2a,observed:{...start1.p2a.observed,item}};
    const blockSheets={...reserveSheets,p2:[
      {species,ability,item,moves:["Protect"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Pelipper",ability:"Drizzle",item:"",moves:["Protect"]}]};
    const got=analyze({perspective:"p1",sheets:blockSheets,turns:[turn(1,start1,[{kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:1,forced_drag:false}]),turn(2,{...reserve2,p2b:mon("Pelipper","Drizzle")})] })[1];
    const offered=got.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Rock Tomb");
    assert.ok(offered);assert.notEqual(offered.status,"conditional",species+" "+ability);
    assert.equal(got.joint_scenarios.enumeration?.rock_tomb_included,undefined);
  }

  const unknown={...active,p2a:{...mon("Armarouge","Weak Armor"),observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}}};
  const unknownSheets={...sheets,p2:[{species:"Armarouge",item:"",moves:["Protect"]},{species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]}]};
  const unknownTurn=analyze({perspective:"p1",sheets:unknownSheets,turns:[turn(1,unknown,[move("p1a","Aerodactyl","Rock Tomb","p2a")]),turn(2,unknown)]})[1];
  assert.equal(unknownTurn.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Rock Tomb")?.status,"conditional");

  const mirror={p1a:mon("Armarouge","Weak Armor"),p1b:mon("Incineroar","Blaze"),
    p2a:mon("Gengar","Cursed Body"),p2b:mon("Milotic","Marvel Scale")};
  const mirrorSheets={
    p1:[{species:"Armarouge",ability:"Weak Armor",item:"",moves:["Protect"]},
      {species:"Incineroar",ability:"Blaze",item:"",moves:["Dragon Claw","Rock Tomb"]}],
    p2:[{species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]}]
  };
  const mirrored=analyze({perspective:"p1",sheets:mirrorSheets,turns:[turn(1,mirror,[move("p1b","Incineroar","Rock Tomb","p2a")]),turn(2,mirror)]})[1];
  assert.equal(mirrored.action_evidence.actors.find(a=>a.slot==="p1b").actions.find(a=>a.move==="Rock Tomb"&&a.target_slot==="p2a")?.status,"conditional");
});

test("Mud Shot conditional direct evidence is suffix-invariant and explicit known effect conflicts are withheld",()=>{
  const board={p1a:mon("Glimmora","Toxic Debris"),p1b:mon("Clefable","Magic Guard"),
    p2a:mon("Arcanine","Intimidate"),p2b:mon("Milotic","Marvel Scale")};
  board.p2a.hp_fraction=.1;board.p2b.hp_fraction=.1;
  const known={p1:[{species:"Glimmora",moves:["Protect"]},{species:"Clefable",moves:["Protect"]}],
    p2:[{species:"Arcanine",moves:["Protect"]},{species:"Milotic",moves:["Protect"]}]};
  const turn=(n,events=[],start=board)=>({turn:n,start,start_context:context,events});
  const earlier=turn(1,[move("p1a","Glimmora","Mud Shot","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p2b","Milotic","Hydro Pump","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Mud Shot"));
  const candidate=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a");
  assert.equal(candidate?.status,"conditional",candidate?.reasons?.join(","));
  assert.equal(candidate?.source,"earlier observed");
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  assert.equal(prefix[1].joint_scenarios.enumeration.mud_shot_included,true);
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);
  for(const changed of [
    {...board,p1a:{...mon("Glimmora","Sheer Force"),hp_fraction:1}},
    {...board,p1a:{...board.p1a,boosts:{...board.p1a.boosts,accuracy:-1}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.filter(a=>a.move==="Mud Shot");
    assert.ok(offered.length);assert.ok(offered.every(a=>a.status!=="conditional"));
    assert.equal(r.joint_scenarios.enumeration.mud_shot_included,undefined);
  }
  for(const changed of [
    {...board,p2a:{...mon("Arcanine","Competitive"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Shield Dust"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Contrary"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Levitate"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Earth Eater"),hp_fraction:.1}},
    {...board,p2a:{...mon("Arcanine","Stamina"),hp_fraction:.1}},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Covert Cloak"}}},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Air Balloon"}}},
    {...board,p2a:{...board.p2a,observed:{...board.p2a.observed,item:"Assault Vest"}}},
    {...board,p2a:{...board.p2a,boosts:{...board.p2a.boosts,evasion:1}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a");
    assert.ok(offered);assert.notEqual(offered.status,"conditional");
    const other=r.action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2b");
    assert.equal(other?.status,"conditional",other?.reasons?.join(","));
  }
  const weak={...board,p2a:{...mon("Arcanine","Weak Armor"),hp_fraction:.1}};
  const weakTurn=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],weak)]})[1];
  assert.equal(weakTurn.action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a")?.status,"conditional");
  for(const changed of [
    {...board,p2a:{...mon("Drampa","Berserk"),hp_fraction:.55}},
    {...board,p2a:mon("Mimikyu","Disguise")},
    {...board,p2a:{...mon("Arcanine","Intimidate"),observed:{...board.p2a.observed,item:"Shuca Berry"}}},
    {...board,p2a:{...mon("Arcanine","Intimidate"),observed:{...board.p2a.observed,item:"Focus Sash"}}}
  ]){
    const r=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[],changed)]})[1];
    const offered=r.action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a");
    assert.ok(offered);assert.notEqual(offered.status,"conditional",changed.p2a.species+" "+(changed.p2a.observed.ability||changed.p2a.observed.item));
    const other=r.action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2b");
    assert.equal(other?.status,"conditional",other?.reasons?.join(","));
    if(r.joint_scenarios.available){
      for(const choice of r.joint_scenarios.choices)
        assert.ok(!choice.your_actions.some(a=>a.move==="Mud Shot"&&a.target_slot==="p2a"));
    }
  }
  const unknownBerserk={...board,p2a:{...mon("Drampa","Berserk"),hp_fraction:.55,observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}}};
  const unknownTurn=analyze({perspective:"p1",sheets:{...known,p2:[{species:"Drampa",moves:["Protect"]},{species:"Milotic",moves:["Protect"]}]},
    turns:[earlier,turn(2,[],unknownBerserk)]})[1];
  assert.equal(unknownTurn.action_evidence.actors[0].actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a")?.status,"conditional");
});

test("Mud Shot withholds Ground immunity and known reserve conflicts without inferring unknown abilities",()=>{
  const turn=(n,start,events=[])=>({turn:n,start,start_context:context,events});
  const fainted=species=>({species,hp_fraction:0,fainted:true,status:null,
    boosts:{atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0},
    observed:{ability:"Cursed Body",item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}});
  const active={p1a:mon("Glimmora","Toxic Debris"),p1b:mon("Incineroar","Blaze"),
    p2a:mon("Orthworm","Earth Eater"),p2b:fainted("Gengar")};
  const sheets={
    p1:[{species:"Glimmora",ability:"Toxic Debris",item:"",moves:["Mud Shot","Protect"]},
      {species:"Incineroar",ability:"Blaze",item:"",moves:["Dragon Claw","Protect"]}],
    p2:[{species:"Orthworm",ability:"Earth Eater",item:"",moves:["Protect"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]}]
  };
  const earlier=turn(1,active,[move("p1a","Glimmora","Mud Shot","p2a")]);
  const prefix=analyze({perspective:"p1",sheets,turns:[earlier,turn(2,active)]});
  const suffix=analyze({perspective:"p1",sheets,turns:[earlier,turn(2,active,[move("p1b","Incineroar","Dragon Claw","p2a")]),turn(3,active)]});
  const shot=prefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a");
  assert.ok(shot);assert.notEqual(shot.status,"conditional",shot.reasons?.join(","));
  assert.match(shot.reasons.join(" "),/Earth Eater|Ground|immunity|stat-drop|trigger|special/i);
  assert.equal(prefix[1].joint_scenarios.enumeration?.mud_shot_included,undefined);
  if(prefix[1].joint_scenarios.available){
    for(const choice of prefix[1].joint_scenarios.choices)
      assert.ok(!choice.your_actions.some(a=>a.move==="Mud Shot"));
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(prefix[1][key],suffix[1][key]);

  const reserve1={p1a:mon("Glimmora","Toxic Debris"),p1b:mon("Incineroar","Blaze"),
    p2a:mon("Orthworm","Earth Eater"),p2b:mon("Pelipper","Drizzle")};
  const reserve2={...reserve1,p2a:mon("Gengar","Cursed Body")};
  const reserveSheets={...sheets,p2:[
    {species:"Orthworm",ability:"Earth Eater",item:"",moves:["Protect"]},
    {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
    {species:"Pelipper",ability:"Drizzle",item:"",moves:["Protect"]}]};
  const switched=[{kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:1,forced_drag:false}];
  const reservePrefix=analyze({perspective:"p1",sheets:reserveSheets,turns:[turn(1,reserve1,switched),turn(2,reserve2)]});
  const reserveSuffix=analyze({perspective:"p1",sheets:reserveSheets,turns:[turn(1,reserve1,switched),
    turn(2,reserve2,[move("p2a","Gengar","Shadow Ball","p1a")]),turn(3,reserve2)]});
  assert.ok(reservePrefix[1].action_evidence.actors.find(a=>a.slot==="p2a").actions.some(a=>a.kind==="switch"&&a.entrant_species==="Orthworm"&&a.status==="conditional"));
  for(const slot of ["p2a","p2b"]){
    const offered=reservePrefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot"&&a.target_slot===slot);
    assert.ok(offered);assert.notEqual(offered.status,"conditional",offered.reasons?.join(","));
    assert.match(offered.reasons.join(" "),/reserve|Earth Eater|Ground|immunity|stat-drop|trigger|special/i);
  }
  assert.equal(reservePrefix[1].joint_scenarios.enumeration?.mud_shot_included,undefined);
  if(reservePrefix[1].joint_scenarios.available){
    for(const choice of reservePrefix[1].joint_scenarios.choices){
      if(!choice.your_actions.some(a=>a.move==="Mud Shot"))continue;
      for(const resp of choice.responses)
        for(const row of resp.resolved_attacks.filter(a=>String(a.recipient_id).includes("orthworm")))
          assert.fail("Earth Eater reserve must not receive modeled Mud Shot damage");
    }
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(reservePrefix[1][key],reserveSuffix[1][key]);

  for(const [species,ability,item] of [
    ["Metagross","Clear Body",""],
    ["Milotic","Competitive","White Herb"],
    ["Corviknight","Mirror Armor",""],
    ["Rotom-Wash","Levitate",""],
    ["Drampa","Berserk",""],
    ["Mimikyu","Disguise",""],
    ["Arcanine","Intimidate","Shuca Berry"],
    ["Arcanine","Intimidate","Focus Sash"]
  ]){
    const start1={...reserve1,p2a:mon(species,ability)};
    if(item)start1.p2a={...start1.p2a,observed:{...start1.p2a.observed,item}};
    const blockSheets={...reserveSheets,p2:[
      {species,ability,item,moves:["Protect"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Pelipper",ability:"Drizzle",item:"",moves:["Protect"]}]};
    const got=analyze({perspective:"p1",sheets:blockSheets,turns:[turn(1,start1,[{kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:1,forced_drag:false}]),turn(2,{...reserve2,p2b:mon("Pelipper","Drizzle")})] })[1];
    const offered=got.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot");
    assert.ok(offered);assert.notEqual(offered.status,"conditional",species+" "+ability);
    assert.equal(got.joint_scenarios.enumeration?.mud_shot_included,undefined);
  }

  const unknown={...active,p2a:{...mon("Orthworm","Earth Eater"),observed:{ability:null,item:"",item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}}};
  const unknownSheets={...sheets,p2:[{species:"Orthworm",item:"",moves:["Protect"]},{species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]}]};
  const unknownTurn=analyze({perspective:"p1",sheets:unknownSheets,turns:[turn(1,unknown,[move("p1a","Glimmora","Mud Shot","p2a")]),turn(2,unknown)]})[1];
  assert.equal(unknownTurn.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot")?.status,"conditional");

  const mirror={p1a:mon("Orthworm","Earth Eater"),p1b:mon("Incineroar","Blaze"),
    p2a:mon("Gengar","Cursed Body"),p2b:mon("Milotic","Marvel Scale")};
  const mirrorSheets={
    p1:[{species:"Orthworm",ability:"Earth Eater",item:"",moves:["Protect"]},
      {species:"Incineroar",ability:"Blaze",item:"",moves:["Dragon Claw","Mud Shot"]}],
    p2:[{species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]}]
  };
  const mirrored=analyze({perspective:"p1",sheets:mirrorSheets,turns:[turn(1,mirror,[move("p1b","Incineroar","Mud Shot","p2a")]),turn(2,mirror)]})[1];
  assert.equal(mirrored.action_evidence.actors.find(a=>a.slot==="p1b").actions.find(a=>a.move==="Mud Shot"&&a.target_slot==="p2a")?.status,"conditional");
});

test("Mud Shot withholds a reserve after an earlier Air Balloon item reveal and ignores later events",()=>{
  const turn=(n,start,events=[])=>({turn:n,start,start_context:context,events});
  const low=m=>({...m,hp_fraction:.1});
  const reveal1={p1a:low(mon("Glimmora","Toxic Debris")),p1b:low(mon("Incineroar","Blaze")),
    p2a:{...low(mon("Arcanine","Intimidate")),observed:{ability:"Intimidate",item:null,item_lost_this_entry:false,ability_uncertain:false,entry_turn:1}},
    p2b:low(mon("Milotic","Marvel Scale"))};
  const reveal2={...reveal1,p2a:low(mon("Gengar","Cursed Body"))};
  const revealSheets={
    p1:[{species:"Glimmora",ability:"Toxic Debris",item:"",moves:["Mud Shot","Protect"]},
      {species:"Incineroar",ability:"Blaze",item:"",moves:["Protect"]}],
    p2:[{species:"Arcanine",ability:"Intimidate",item:"",moves:["Flamethrower"]},
      {species:"Gengar",ability:"Cursed Body",item:"",moves:["Shadow Ball"]},
      {species:"Milotic",ability:"Marvel Scale",item:"",moves:["Protect"]}]
  };
  const revealEvents=[
    {kind:"public_reveal",slot:"p2a",species:"Arcanine",reveal_type:"item",item:"Air Balloon"},
    {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}
  ];
  const revealPrefix=analyze({perspective:"p1",sheets:revealSheets,turns:[turn(1,reveal1,revealEvents),turn(2,reveal2)]});
  const revealSuffix=analyze({perspective:"p1",sheets:revealSheets,turns:[turn(1,reveal1,revealEvents),
    turn(2,reveal2,[move("p2a","Gengar","Shadow Ball","p1a")]),turn(3,reveal2)]});
  const revealShot=revealPrefix[1].action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot");
  assert.ok(revealShot);assert.notEqual(revealShot.status,"conditional",revealShot.reasons?.join(","));
  assert.equal(revealPrefix[1].joint_scenarios.enumeration?.mud_shot_included,undefined);
  if(revealPrefix[1].joint_scenarios.available){
    for(const choice of revealPrefix[1].joint_scenarios.choices){
      if(!choice.your_actions.some(a=>a.move==="Mud Shot"))continue;
      for(const resp of choice.responses)
        for(const row of resp.resolved_attacks.filter(a=>String(a.recipient_id).includes("arcanine")))
          assert.fail("Air Balloon reserve must not receive modeled Mud Shot damage");
    }
  }
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])
    assert.deepEqual(revealPrefix[1][key],revealSuffix[1][key]);
  const unresolved=analyze({perspective:"p1",sheets:revealSheets,turns:[
    turn(1,reveal1,[{kind:"public_reveal",slot:"p2a",reveal_type:"item"},
      {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}]),
    turn(2,reveal2)]})[1];
  assert.notEqual(unresolved.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot")?.status,"conditional");
  const leftovers=analyze({perspective:"p1",sheets:revealSheets,turns:[
    turn(1,reveal1,[{kind:"public_reveal",slot:"p2a",species:"Arcanine",reveal_type:"item",item:"Leftovers"},
      {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}]),
    turn(2,reveal2)]})[1];
  assert.equal(leftovers.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot")?.status,"conditional");
  for(const item of ["Shuca Berry","Focus Sash"]){
    const revealed=analyze({perspective:"p1",sheets:revealSheets,turns:[
      turn(1,reveal1,[{kind:"public_reveal",slot:"p2a",species:"Arcanine",reveal_type:"item",item},
        {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}]),
      turn(2,reveal2)]})[1];
    assert.notEqual(revealed.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot")?.status,"conditional",item);
    assert.equal(revealed.joint_scenarios.enumeration?.mud_shot_included,undefined);
  }
  const allied=analyze({perspective:"p1",sheets:revealSheets,turns:[
    turn(1,reveal1,[{kind:"public_reveal",slot:"p1b",species:"Incineroar",reveal_type:"item",item:"Air Balloon"},
      {kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:.1,forced_drag:false}]),
    turn(2,reveal2)]})[1];
  assert.equal(allied.action_evidence.actors.find(a=>a.slot==="p1a").actions.find(a=>a.move==="Mud Shot")?.status,"conditional");
});

test("Freeze-Dry enters from earlier move evidence only and preserves independent sensitivity boundary",()=>{
  const board={p1a:mon("Ninetales-Alola","Snow Warning"),p2a:mon("Pelipper","Drizzle")};
  const known={p1:[{species:"Ninetales-Alola",moves:["Protect"]}],p2:[{species:"Pelipper",moves:["Protect"]}]};
  const turn=(n,events=[])=>({turn:n,start:board,start_context:context,events});
  const earlier=turn(1,[move("p1a","Ninetales-Alola","Freeze-Dry","p2a")]);
  const prefix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2)]});
  const suffix=analyze({perspective:"p1",sheets:known,turns:[earlier,turn(2,[move("p2a","Pelipper","Hydro Pump","p1a")]),turn(3)]});
  assert.ok(!prefix[0].action_evidence.actors[0].actions.some(a=>a.move==="Freeze-Dry"));
  const action=prefix[1].action_evidence.actors[0].actions.find(a=>a.move==="Freeze-Dry");
  assert.equal(action.status,"conditional");assert.equal(action.source,"earlier observed");
  assert.ok(action.reasons.some(x=>x.includes("No freeze secondary")));
  assert.equal(prefix[1].joint_scenarios.available,true,prefix[1].joint_scenarios.reason);
  assert.ok(prefix[1].opponent_build_sensitivity.comparisons.every(c=>c.move!=="Freeze-Dry"));
  for(const key of ["action_evidence","joint_scenarios","opponent_build_sensitivity"])assert.deepEqual(prefix[1][key],suffix[1][key]);
  assert.ok(prefix[1].choices[0].options.find(o=>o.name==="Freeze-Dry").targets.every(a=>a.damage===null));
});

const openingSheets=Object.fromEntries(["p1","p2"].map(side=>[side,
  [...sheets[side],...["Gengar","Pikachu","Lucario","Sylveon"].map(species=>({species,moves:[]}))]]));
const openingInput=turns=>({perspective:"p1",sheets:openingSheets,turns});
test("neutral normalization preserves only the producer's current opening",()=>{
  const opening=require("./neutral_opening.cjs");
  const original=opening.normalizeOpening,seen=[];
  const spy=require("node:test").mock.method(opening,"normalizeOpening",(...args)=>{
    const result=original(...args);
    seen.push(result);
    return result;
  });
  try{
    const first=structuredClone(t(1));
    first.start_context.mechanics_context_complete=true;
    first.start_context.uninterrupted_opening=true;
    first.start.p1a.boosts.spa=-2;
    first.start.p2a.boosts.spd=3;
    const before=analyze(openingInput([first]))[0].joint_scenarios;
    assert.ok(before.available,before.reason);
    assert.deepEqual(seen[0].p1a,{slot:"p1a",preview_index:0,species:"Salamence",spa:-2,spd:0});
    assert.equal(seen[0].p2a.spd,3);
    assert.ok(Object.isFrozen(seen[0])&&Object.isFrozen(seen[0].p1a));
    const suffix=structuredClone(first);
    suffix.events=[{kind:"entry",slot:"p1a",species:"Salamence",hp_fraction:1}];
    const later=structuredClone(first);later.turn=2;
    assert.deepEqual(analyze(openingInput([suffix,later]))[0].joint_scenarios,before);
    assert.deepEqual(seen[1],seen[0]);
    assert.notEqual(seen[1].p1a,seen[0].p1a);
    assert.equal(seen[2],null);
    const legacy=structuredClone(first);
    delete legacy.start_context.uninterrupted_opening;
    assert.deepEqual(analyze(openingInput([legacy]))[0].joint_scenarios,before);
    assert.equal(seen.at(-1),null);
  }finally{spy.mock.restore();}
});

test("opening evidence cannot follow a clone, replacement, form change or unknown stage",()=>{
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const {bindOpening,normalizeOpening}=require("./neutral_opening.cjs");
  const roster=Object.entries(start).map(([slot,m])=>({slot,id:slot,side:slot.slice(0,2),species:m.species}));
  const make=()=>{
    const turn=structuredClone(t(1));
    Object.assign(turn.start_context,{uninterrupted_opening:true,mechanics_context_complete:true});
    return turn;
  };
  const consume=(turn,evidence)=>{
    const scenario={roster};
    bindOpening(scenario,turn,evidence);
    const result=normalizeOpening(roster,scenario);
    assert.equal(normalizeOpening(roster,scenario),null);
    return result;
  };
  const produce=turn=>buildActionEvidence(turn,openingSheets,new Map(),"p1");
  const first=make(),proof=produce(first);
  assert.equal(consume(make(),proof),null);
  assert.equal(consume(first,structuredClone(proof)),null);
  assert.ok(consume(first,proof));
  assert.equal(consume(first,proof),null);
  for(const change of [
    turn=>turn.start.p1a=structuredClone(turn.start.p1a),
    turn=>turn.start.p1a.species="Salamence-Mega",
    turn=>turn.start.p1a.boosts.spd=1,
    turn=>turn.turn=2
  ]){
    const turn=make(),evidence=produce(turn);
    change(turn);
    assert.equal(consume(turn,evidence),null);
  }
  for(const spa of [undefined,null,7,-7,1.5,"0"]){
    const turn=make();
    turn.start.p1a.boosts.spa=spa;
    assert.equal(consume(turn,produce(turn)),null);
  }
  for(const change of [
    team=>team.p1[5]=team.p1[0],
    team=>team.p1.pop(),
    team=>team.p1[5].species="Zoroark",
    team=>team.p2[1].ability="Illusion",
    team=>team.p1[0].species="Salamence-Mega"
  ]){
    const turn=make(),ambiguous=structuredClone(openingSheets);
    change(ambiguous);
    assert.equal(consume(turn,buildActionEvidence(turn,ambiguous,new Map(),"p1")),null);
  }
});

function specialOpening(move,target="Tyranitar"){
  const turn=t(1);
  turn.start_context={...context,mechanics_context_complete:true,mechanics_context_gaps:[],uninterrupted_opening:true};
  turn.start={};
  const teams=structuredClone(openingSheets);
  for(const [slot,species,moves] of [
    ["p1a","Lucario",[move,"Protect"]],["p1b","Dragonite",["Dragon Claw"]],
    ["p2a",target,["Flamethrower"]],["p2b","Incineroar",["Flamethrower"]]
  ]){
    const member=mon(species,null);
    member.observed.item=null;
    member.hp_fraction=slot==="p2a"?1:0.01;
    turn.start[slot]=member;
    teams[slot.slice(0,2)][slot.endsWith("a")?0:1]={species,moves};
  }
  teams.p1[4]={species:"Garchomp",moves:[]};
  turn.start.p1a.boosts.spa=-2;
  turn.start.p2a.boosts.spd=2;
  return {perspective:"p1",turns:[turn],sheets:teams};
}

for(const [move,target,immune] of [["Aura Sphere","Tyranitar","Chandelure"],["Dragon Pulse","Arcanine-Hisui","Clefable"]]){
test(`first neutral ${move} consumes the exact opening row and preserves replay results`,t=>{
  const stage=require("./stage_special_damage.cjs");
  const lookup=t.mock.method(stage,"lookupStageSpecialDamage");
  const replay=specialOpening(move,target);
  const result=analyze(replay)[0].joint_scenarios;
  assert.ok(result.available,result.reason);
  const hit=lookup.mock.calls.find(c=>c.arguments[3].defender.slot==="p2a");
  assert.ok(hit,"the selected recipient must consume a verified opening row");
  assert.deepEqual(hit.arguments.slice(1,3),[-2,2]);
  assert.deepEqual(hit.arguments[3].defender,{id:"p2_0",slot:"p2a",species:target});
  if(move==="Dragon Pulse"){
    const orders=result.choices.filter(c=>c.your_actions.some(a=>a.move===move&&a.target_slot==="p2a"))
      .flatMap(c=>c.responses.flatMap(r=>r.feasible_move_orders));
    assert.ok(orders.some(o=>o[0]==="p2a"),"the tied opponent can move first");
    assert.equal(lookup.mock.calls.filter(c=>c.arguments[3].defender.slot==="p2a").length,
      orders.filter(o=>o[0]==="p1a").length);
  }
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {gen}=require("./review_catalog.cjs");
  const options={level:50,nature:"Serious",ability:"No Ability",item:"",evs:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0}};
  const branches=[false,true].map(isCrit=>calculate(gen,
    new Pokemon(gen,"Lucario",{...options,boosts:{spa:-2}}),
    new Pokemon(gen,target,{...options,boosts:{spd:2}}),
    new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.notDeepEqual(branches[0],branches[1]);
  assert.deepEqual(hit.result.rolls,[...new Set(branches.flat())].sort((a,b)=>a-b));
  const suffix=structuredClone(replay);
  suffix.turns[0].events=[{kind:"entry",slot:"p2a",species:"Gengar",hp_fraction:1}];
  const future=structuredClone(suffix.turns[0]);
  future.turn=2;
  future.start.p1a.boosts.spa=6;
  suffix.turns.push(future);
  assert.deepEqual(analyze(suffix)[0].joint_scenarios,result);
  const legacy=structuredClone(replay);
  delete legacy.turns[0].start_context.uninterrupted_opening;
  const count=lookup.mock.callCount();
  assert.deepEqual(analyze(legacy)[0].joint_scenarios,result);
  assert.equal(lookup.mock.callCount(),count);
});

test(`opening ${move} verification failure withholds the entire comparison`,t=>{
  const stage=require("./stage_special_damage.cjs");
  t.mock.method(stage,"lookupStageSpecialDamage",()=>({available:true,rolls:[9999]}));
  const result=analyze(specialOpening(move,target))[0].joint_scenarios;
  assert.equal(result.available,false);
  assert.equal(result.reason,`Opening ${move} rolls could not be verified.`);
  assert.deepEqual(result.choices,[]);
});

test(`prior actions and nonempty or uncertain context bypass opening ${move}`,t=>{
  const lookup=t.mock.method(require("./stage_special_damage.cjs"),"lookupStageSpecialDamage");
  for(const change of [
    r=>r.sheets.p1[1].moves=["Extreme Speed"],
    r=>{
      r.sheets.p2[0].moves=["Protect"];
      r.sheets.p2[1].moves=["Protect"];
    },
    r=>r.turns[0].start_context.weather="RainDance",
    r=>r.turns[0].start_context.side_effects={p1:[],p2:["Light Screen"]},
    r=>r.turns[0].start.p1a.status="par",
    r=>r.sheets.p1[0].item="Life Orb",
    r=>r.sheets.p1[0].moves=["Flash Cannon","Protect"]
  ]){
    const replay=specialOpening(move,target);
    change(replay);
    const result=analyze(replay)[0].joint_scenarios;
    assert.ok(result.available,result.reason);
    assert.equal(lookup.mock.callCount(),0);
  }
});

test(`opening ${move} keeps ${immune} immunity and clips overkill at current HP`,t=>{
  const lookup=t.mock.method(require("./stage_special_damage.cjs"),"lookupStageSpecialDamage");
  const replay=specialOpening(move,immune);
  const result=analyze(replay)[0].joint_scenarios;
  assert.ok(result.available,result.reason);
  const hit=lookup.mock.calls.find(c=>c.arguments[3].defender.slot==="p2a");
  assert.deepEqual(hit.result.rolls,[0]);
  const ko=result.choices.find(c=>c.your_actions.some(a=>a.move===move&&a.target_slot==="p2b"));
  assert.ok(ko);
  for(const response of ko.responses)
    assert.deepEqual(response.remaining_hp.find(x=>x.id==="p2b").hp,{min:0,max:0});
});
}

for(const move of ["Aura Sphere","Dragon Pulse"])
test(`second ${move} verifies only exposed branches after one executed Protect`,t=>{
  const stage=require("./stage_special_damage.cjs");
  const lookup=t.mock.method(stage,"lookupStageSpecialDamage");
  const replay=specialOpening(move);
  replay.sheets.p2[0].moves=["Protect"];
  const result=analyze(replay)[0].joint_scenarios;
  assert.ok(result.available,result.reason);
  const calls=lookup.mock.calls;
  const hits=slot=>calls.filter(c=>c.arguments[3].defender.slot===slot);
  // Only failure exposes the Protect user. Both branches expose its partner.
  for(const slot of ["p2a","p2b"]){
    const responses=result.choices.filter(c=>c.your_actions[0].target_slot===slot).flatMap(c=>c.responses);
    assert.ok(responses.length);
    assert.equal(hits(slot).length,responses.length*(slot==="p2a"?1:2));
  }
  const [hit]=hits("p2a");
  assert.deepEqual(hit.arguments.slice(1,3),[-2,2]);
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {gen}=require("./review_catalog.cjs");
  const mon=(name,boosts)=>new Pokemon(gen,name,{level:50,nature:"Serious",ability:"No Ability",boosts});
  const rolls=[false,true].flatMap(isCrit=>calculate(gen,mon("Lucario",{spa:-2}),
    mon("Tyranitar",{spd:2}),new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage);
  assert.deepEqual(hit.result.rolls,[...new Set(rolls)].sort((a,b)=>a-b));
  // A replacement invalidates the uninterrupted deployment, even in the same slot.
  const replaced=structuredClone(replay);
  delete replaced.turns[0].start_context.uninterrupted_opening;
  replaced.turns[0].start.p2a.observed.entry_turn=0;
  const prior=lookup.mock.callCount();
  assert.ok(analyze(replaced)[0].joint_scenarios.available);
  assert.equal(lookup.mock.callCount(),prior);

  // Tie Lucario with the other attacker. Only orders with Lucario second qualify.
  const tie=structuredClone(replay);
  tie.turns[0].start.p2b.species=tie.sheets.p2[1].species="Arcanine-Hisui";
  const before=lookup.mock.callCount();
  const tied=analyze(tie)[0].joint_scenarios;
  assert.ok(tied.available,tied.reason);
  let expected=0,skipped=0;
  for(const c of tied.choices){
    if(c.your_actions[0].move!==move)continue;
    for(const r of c.responses)for(const order of r.feasible_move_orders){
      assert.equal(order[0],"p2a");
      if(order[1]==="p1a")expected+=c.your_actions[0].target_slot==="p2a"?1:2;
      else skipped++;
    }
  }
  assert.ok(expected&&skipped);
  assert.equal(lookup.mock.callCount()-before,expected);
  if(move==="Dragon Pulse"){
    const fairy=specialOpening(move,"Clefable");
    fairy.sheets.p2[0].moves=["Protect"];
    const start=lookup.mock.callCount();
    const immune=analyze(fairy)[0].joint_scenarios;
    assert.ok(immune.available,immune.reason);
    const exposed=lookup.mock.calls.slice(start).filter(c=>c.arguments[3].defender.slot==="p2a");
    assert.ok(exposed.length);
    for(const c of exposed){
      assert.equal(c.arguments[3].move,move);
      assert.equal(c.arguments[3].defender.species,"Clefable");
      assert.deepEqual(c.result.rolls,[0]);
    }
  }
  lookup.mock.mockImplementation(()=>({available:true,rolls:[9999]}));
  const refused=analyze(replay)[0].joint_scenarios;
  assert.equal(refused.reason,`Opening ${move} rolls could not be verified.`);
  assert.deepEqual(refused.choices,[]);
});

test("one opening keeps separate tables for both moves against the same recipient",t=>{
  const lookup=t.mock.method(require("./stage_special_damage.cjs"),"lookupStageSpecialDamage");
  const replay=specialOpening("Dragon Pulse");
  replay.sheets.p1[0].moves=["Aura Sphere","Dragon Pulse"];
  const result=analyze(replay)[0].joint_scenarios;
  assert.ok(result.available,result.reason);
  const calls=lookup.mock.calls.filter(c=>c.arguments[3].defender.slot==="p2a");
  assert.deepEqual(new Set(calls.map(c=>c.arguments[0].move)),new Set(["Aura Sphere","Dragon Pulse"]));
});

function seedOpening(){
  const replay=specialOpening("Seed Bomb","Arcanine");
  const board=replay.turns[0].start;
  for(const [slot,species,move] of [
    ["p1a","Venusaur","seedbomb"],["p1b","Rillaboom","Protect"],
    ["p2a","Arcanine","Flamethrower"],["p2b","Milotic","Protect"]
  ]){
    board[slot].species=species;
    board[slot].hp_fraction=1;
    replay.sheets[slot.slice(0,2)][slot.endsWith("a")?0:1]={species,moves:[move]};
  }
  return replay;
}

test("Seed Bomb opens two conditional targets with exact neutral rolls, order and Protect",()=>{
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {gen}=require("./review_catalog.cjs");
  const {verifiedNeutralDirect}=require("./replay_moves.cjs");
  const md=gen.moves.get("seedbomb");
  assert.ok(verifiedNeutralDirect(md));
  for(const changes of [{flags:{}},{priority:1},{secondaries:true},{basePower:90},{target:"allAdjacentFoes"}])
    assert.equal(verifiedNeutralDirect({...md,...changes}),false);
  const replay=seedOpening();
  const result=analyze(replay)[0],joint=result.joint_scenarios;
  assert.ok(joint.available,joint.reason);
  assert.equal(joint.choices.length,2);
  const neutral=species=>new Pokemon(gen,species,{level:50,nature:"Serious",item:"",ability:"No Ability",
    evs:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0}});
  for(const choice of joint.choices){
    const action=choice.your_actions[0];
    assert.equal(action.move,"Seed Bomb");
    assert.equal(action.effective_priority,0);
    const slot=action.target_slot,species=replay.turns[0].start[slot].species;
    const rolls=[false,true].flatMap(isCrit=>calculate(gen,neutral("Venusaur"),neutral(species),
      new Move(gen,"Seed Bomb",{isCrit}),new Field({gameType:"Doubles"})).damage);
    assert.ok(rolls.every(d=>d>0));
    for(const response of choice.responses){
      const attack=response.resolved_attacks.find(a=>a.slot==="p1a");
      assert.equal(attack.recipient_id,slot);
      assert.deepEqual(attack.damage_outcomes,[...new Set(rolls)].sort((a,b)=>a-b));
      assert.ok(response.feasible_move_orders.every(o=>o.indexOf("p2a")<o.indexOf("p1a")));
      if(slot==="p2b"){
        const target=response.remaining_hp.find(a=>a.id===slot);
        assert.equal(target.hp.max,target.max_hp);
        assert.equal(target.hp.min,Math.max(0,target.max_hp-Math.max(...rolls)));
      }
    }
  }
  assert.ok(result.opponent_build_sensitivity.comparisons.every(c=>c.move!=="Seed Bomb"));
  const ko=seedOpening();
  ko.turns[0].start.p1a.hp_fraction=.01;
  const killed=analyze(ko)[0].joint_scenarios;
  assert.ok(killed.available,killed.reason);
  for(const choice of killed.choices){
    const response=choice.responses.find(r=>r.opponent_actions[0].target_slot==="p1a");
    const target=response.remaining_hp.find(a=>a.id===choice.your_actions[0].target_slot);
    assert.equal(target.hp.min,target.max_hp,"KO before Seed Bomb skips execution");
  }
});

test("Seed Bomb refuses replacement, unknown stages, build conflicts and unbound input",()=>{
  for(const change of [
    r=>r.turns[0].turn=2,
    r=>delete r.turns[0].start_context.uninterrupted_opening,
    r=>r.turns[0].start.p2a.observed.entry_turn=null,
    r=>r.turns[0].start.p2a.boosts.evasion=1,
    r=>r.turns[0].start.p1a.boosts.atk=null,
    r=>r.turns[0].start.p1a.boosts.accuracy=-1,
    r=>r.turns[0].start.p2a.observed.ability_uncertain=true,
    r=>r.turns[0].start.p2a.observed.item_uncertain=true,
    r=>r.sheets.p2[0].ability="Bulletproof",
    r=>r.sheets.p2[1].ability="Sap Sipper",
    r=>r.sheets.p1[0].item="Life Orb",
    r=>r.turns[0].start_context.weather="RainDance"
  ]){
    const replay=seedOpening();
    change(replay);
    const row=analyze(replay)[0];
    assert.ok(!row.action_evidence.actors[0].actions.some(a=>a.move==="Seed Bomb"&&a.status==="conditional"),String(change));
    assert.equal(row.joint_scenarios.available,false);
  }
  const replay=seedOpening(),turn=replay.turns[0];
  const {buildActionEvidence}=require("./action_evidence.cjs");
  const {buildReplayJoint}=require("./replay_joint.cjs");
  const proof=buildActionEvidence(turn,replay.sheets,new Map(),"p1");
  assert.equal(buildReplayJoint(turn,structuredClone(proof),"p1").available,false);
  assert.equal(buildReplayJoint(turn,proof,"p1",{mixed:true,imported:new Map()}).available,false);
});

for(const move of ["Aura Sphere","Dragon Pulse"])
test(`second ${move} requires a surviving Seed Bomb hit on the other pair`,t=>{
  const stage=require("./stage_special_damage.cjs");
  const lookup=t.mock.method(stage,"lookupStageSpecialDamage");
  const replay=specialOpening(move);
  const {start}=replay.turns[0];
  replay.sheets.p1[0].moves=[move];
  replay.sheets.p1[1]={species:"Leafeon",moves:["Seed Bomb"]};
  start.p1b.species="Leafeon";
  start.p2a.hp_fraction=0.01; // Every Seed Bomb here is a KO.
  start.p2b.hp_fraction=0.2; // Some rolls KO, others leave a living target.
  const result=analyze(replay)[0].joint_scenarios;
  assert.ok(result.available,result.reason);
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {gen}=require("./review_catalog.cjs");
  const mon=(name,boosts)=>new Pokemon(gen,name,{level:50,nature:"Serious",ability:"No Ability",boosts});
  const rolls=(move,user,target)=>[...new Set([false,true].flatMap(isCrit=>
    calculate(gen,user,target,new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage))].sort((a,b)=>a-b);
  const seed=rolls("Seed Bomb",mon("Leafeon"),mon("Incineroar"));
  const expected=rolls(move,mon("Lucario",{spa:-2}),mon("Tyranitar",{spd:2}));
  const hp=result.roster.find(r=>r.id==="p2b").hp;
  const surviving=seed.filter(d=>d<hp);
  assert.ok(surviving.length&&surviving.length<seed.length);
  const distinct=result.choices.find(c=>c.your_actions[0].target_slot==="p2a"&&c.your_actions[1].target_slot==="p2b");
  assert.equal(lookup.mock.callCount(),distinct.responses.length*surviving.length);
  for(const call of lookup.mock.calls){
    assert.deepEqual(call.arguments.slice(1,3),[-2,2]);
    assert.equal(call.arguments[3].defender.slot,"p2a");
    assert.equal(call.arguments[3].move,move);
    assert.deepEqual(call.result.rolls,expected);
  }
  if(move==="Dragon Pulse"){
    const fairy=structuredClone(replay);
    fairy.turns[0].start.p2a.species=fairy.sheets.p2[0].species="Clefable";
    const before=lookup.mock.callCount();
    assert.ok(analyze(fairy)[0].joint_scenarios.available);
    const immune=lookup.mock.calls.slice(before);
    assert.ok(immune.length);
    for(const c of immune){
      assert.equal(c.arguments[3].defender.species,"Clefable");
      assert.deepEqual(c.result.rolls,[0]);
    }
  }
  lookup.mock.mockImplementation(()=>({available:true,rolls:[9999]}));
  for(const change of [
    r=>r.turns[0].start.p2b.hp_fraction=0.01,
    r=>r.sheets.p1[0].moves=["Flash Cannon"],
    r=>r.sheets.p1[1].moves=["Dragon Claw"],
  ]){
    const other=structuredClone(replay);
    change(other);
    assert.ok(analyze(other)[0].joint_scenarios.available);
  }
  for(const change of [
    r=>delete r.turns[0].start.p1a.boosts.spa,
    r=>r.turns[0].start.p2a.observed.entry_turn=0,
    r=>r.turns[0].start_context.weather="RainDance",
  ]){
    const other=structuredClone(replay);
    change(other);
    const before=lookup.mock.callCount();
    assert.equal(analyze(other)[0].joint_scenarios.available,false);
    assert.equal(lookup.mock.callCount(),before);
  }
  const refused=analyze(replay)[0].joint_scenarios;
  assert.equal(refused.reason,`Opening ${move} rolls could not be verified.`);
  assert.deepEqual(refused.choices,[]);
});

for(const [move,branches,immuneTarget] of [["Aura Sphere",4,"Chandelure"],["Dragon Pulse",1,"Clefable"]])
test(`third ${move} verifies eligible Protect outcomes only for the untouched pair`,t=>{
  const stage=require("./stage_special_damage.cjs");
  const lookup=t.mock.method(stage,"lookupStageSpecialDamage");
  const replay=specialOpening(move);
  replay.sheets.p1[0].moves=[move];
  replay.sheets.p1[1].moves=replay.sheets.p2[1].moves=["Protect"];
  const joint=r=>analyze(r)[0].joint_scenarios;
  const result=joint(replay);
  assert.ok(result.available,result.reason);
  const choice=result.choices.find(c=>c.your_actions[0].target_slot==="p2a");
  assert.equal(lookup.mock.callCount(),branches*choice.responses.length);
  const {gen}=require("./review_catalog.cjs");
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const mon=(name,boosts)=>new Pokemon(gen,name,{level:50,nature:"Serious",ability:"No Ability",boosts});
  const rolls=[false,true].flatMap(isCrit=>calculate(gen,mon("Lucario",{spa:-2}),mon("Tyranitar",{spd:2}),
    new Move(gen,move,{isCrit}),new Field({gameType:"Doubles"})).damage);
  for(const c of lookup.mock.calls){
    assert.equal(c.arguments[3].move,move);
    assert.deepEqual(c.arguments.slice(1,3),[-2,2]);
    assert.equal(c.arguments[3].defender.slot,"p2a");
    assert.deepEqual(c.result.rolls,[...new Set(rolls)].sort((a,b)=>a-b));
  }
  for(const response of choice.responses){
    const target=response.remaining_hp.find(a=>a.id==="p2a");
    assert.deepEqual(target.hp,{min:Math.max(0,target.max_hp-Math.max(...rolls)),max:target.max_hp-Math.min(...rolls)});
  }
  const changeSpecies=(slot,name)=>{
    const other=structuredClone(replay);
    other.turns[0].start[slot].species=other.sheets.p2[slot==="p2a"?0:1].species=name;
    return other;
  };
  const count=lookup.mock.callCount();
  const immune=joint(changeSpecies("p2a",immuneTarget));
  assert.ok(immune.available,immune.reason);
  assert.ok(lookup.mock.callCount()>count);
  for(const c of lookup.mock.calls.slice(count))assert.deepEqual(c.result.rolls,[0]);
  for(const change of [
    r=>r.sheets.p1[0].moves=["Flash Cannon"],
    r=>delete r.turns[0].start.p2a.boosts.spd,
    r=>r.turns[0].start.p1b.status="par",
    r=>r.turns[0].start.p2a.observed.entry_turn=0,
    r=>r.sheets.p2[0].species="Tyranitar-Mega",
    r=>r.turns[0].start_context.weather="RainDance",
    r=>r.sheets.p1[1].item="Leftovers",
    r=>delete r.turns[0].start_context.uninterrupted_opening,
  ]){
    const other=structuredClone(replay);
    change(other);
    const before=lookup.mock.callCount();
    joint(other);
    assert.equal(lookup.mock.callCount(),before,String(change));
  }
  lookup.mock.mockImplementation(()=>({available:true,rolls:[9999]}));
  for(const other of [changeSpecies("p2b","Venusaur"),changeSpecies("p2a","Arcanine-Hisui"),replay]){
    const refused=joint(other);
    assert.equal(refused.available,false);
    assert.deepEqual(refused.choices,[]);
    assert.match(refused.reason,other===replay?/rolls could not be verified/:/ambiguous order/);
  }
});

test("third Dragon Pulse requires both guard bits, independently of Aura Sphere",t=>{
  const opening=require("./neutral_opening.cjs"),bind=opening.bindOpening;
  const lookup=t.mock.method(require("./stage_special_damage.cjs"),"lookupStageSpecialDamage");
  const replay=specialOpening("Dragon Pulse");
  replay.sheets.p1[0].moves=["Dragon Pulse","Aura Sphere"];
  replay.sheets.p1[1].moves=replay.sheets.p2[1].moves=["Protect"];
  let guards;
  t.mock.method(opening,"bindOpening",(input,...rest)=>{
    for(const choice of [...input.own_choices,...input.opponent_choices])
      for(const a of choice.actions)if(a.kind==="protect")a.success_outcomes=[guards[a.slot]];
    return bind(input,...rest);
  });
  for(const p1b of [true,false])for(const p2b of [true,false]){
    guards={p1b,p2b};
    const before=lookup.mock.callCount();
    const result=analyze(replay)[0].joint_scenarios;
    assert.ok(result.available,result.reason);
    const calls=lookup.mock.calls.slice(before);
    const tables=new Set(calls.map(c=>c.arguments[0]));
    assert.deepEqual([...tables].map(table=>table.move).sort(),
      p1b&&p2b?["Aura Sphere","Dragon Pulse"]:["Aura Sphere"]);
  }
});

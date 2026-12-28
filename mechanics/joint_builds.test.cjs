"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pokemon,Move,Field,calculate,toID}=require("@smogon/calc");
const {getFinalSpeed}=require("@smogon/calc/dist/mechanics/util");
const {gen}=require("./champions.cjs");
const {jointBuildFor,jointBuildPokemon,jointBuildSpeed,jointBuildDamage}=require("./joint_builds.cjs");
const sp=(x={})=>({hp:0,atk:0,def:0,spa:0,spd:0,spe:0,...x});
const boosts=(x={})=>({atk:0,def:0,spa:0,spd:0,spe:0,...x});
const context=(x={})=>({field_effects:[],side_effects:{p1:[],p2:[]},weather:null,...x});
const mon=(side,species,x={})=>({side,species,boosts:boosts(),status:"",hp_fraction:.7,...x});
const set=(species,ability,item,nature,alloc)=>({species,ability,item,nature,level:50,sp:sp(alloc)});
const map=(...sets)=>new Map(sets.map(s=>[toID(s.species),s]));
function built(a,i,c=context(),perspective="p1",raw=a){const r=jointBuildFor(a,raw,perspective,i,c);assert.ok(r.ok,r.reason);return {...a,build:r.build};}
test("complete imported stats and neutral opponent reproduce pinned calculation; inputs untouched",()=>{
  const a=mon("p1","Salamence",{boosts:boosts({atk:-1,spe:1})}),d=mon("p2","Rillaboom");
  const s=set("Salamence","Intimidate","","Adamant",{hp:2,atk:32,spe:32}), i=map(s);
  const before=JSON.stringify([a,d,s]);
  const x=built(a,i),y=built(d,i);
  assert.equal(x.build.source,"imported active stats");assert.equal(y.build.source,"neutral opponent");
  assert.deepEqual(y.build.sp,sp());assert.equal(y.build.ability,"No Ability");
  const reference=new Pokemon(gen,a.species,{level:50,ability:s.ability,item:s.item,nature:s.nature,evs:s.sp,boosts:a.boosts});
  const target=new Pokemon(gen,d.species,{level:50,ability:"No Ability",item:"",nature:"Serious",evs:sp()});
  assert.deepEqual(jointBuildPokemon(x).rawStats,reference.rawStats);
  const f=new Field({gameType:"Doubles"});
  for(const critical of [false,true]){
    const move=new Move(gen,"Dragon Claw",{isCrit:critical});
    assert.deepEqual(jointBuildDamage(jointBuildPokemon(x),jointBuildPokemon(y),move,f).damage,calculate(gen,reference,target,move,f).damage);
  }
  const c=context({side_effects:{p1:["Tailwind"],p2:[]}});
  assert.equal(jointBuildSpeed(x,c),getFinalSpeed(gen,reference,new Field(),{isTailwind:true}));
  assert.equal(JSON.stringify([a,d,s]),before);
});
test("observed compatible Mega uses inherited allocation and form ability, not old form ability",()=>{
  const mega=mon("p1","Salamence-Mega");
  const parent=set("Salamence","Intimidate","Salamencite","Timid",{hp:2,spa:32,spe:32});
  const x=built(mega,map(parent));
  assert.equal(x.build.source,"imported stats in observed compatible Mega form");
  assert.equal(x.build.ability,"Aerilate");
  assert.equal(jointBuildPokemon(x).rawStats.spe,189);
  const neutral=built(mon("p2","Garchomp"),map(parent));
  const damage=jointBuildDamage(jointBuildPokemon(x),jointBuildPokemon(neutral),new Move(gen,"Hyper Voice"),new Field({gameType:"Doubles"}));
  assert.equal(damage.move.type,"Flying");
  assert.equal(jointBuildFor(mega,mega,"p1",map({...parent,item:""}),context()).ok,false);
  const changed={...mega,observed:{ability:"Clear Body",item:""}};
  assert.equal(built(mega,map(parent),context(),"p1",changed).build.ability,"Clear Body");
  assert.equal(jointBuildFor(mega,{...mega,observed:{ability_uncertain:true}},"p1",map(parent),context()).ok,false);
});
test("Unburden follows observed item loss and does not invent activation; speed matches reference",()=>{
  const a=mon("p1","Sneasler",{boosts:boosts({spe:1})});
  const i=map(set("Sneasler","Unburden","White Herb","Adamant",{atk:32,spe:32,hp:2}));
  const held=built(a,i),lost=built(a,i,context(),"p1",{...a,observed:{item:"",item_lost_this_entry:true}});
  assert.equal(held.build.unburden,false);assert.equal(lost.build.unburden,true);assert.equal(lost.build.item,"");
  assert.equal(jointBuildSpeed(lost,context()),jointBuildSpeed(held,context())*2);
  const ref=jointBuildPokemon(lost);
  assert.equal(jointBuildSpeed(lost,context()),getFinalSpeed(gen,ref,new Field(),{}));
  const absent=built(a,i,context(),"p1",{...a,observed:{item:"",item_lost_this_entry:false}});
  assert.equal(absent.build.unburden,false);
  const lowered={...a,boosts:boosts({spe:-1})};
  assert.equal(jointBuildFor(lowered,lowered,"p1",i,context()).ok,false);
});
test("mixed-build Assault Vest modifies incoming special hits, and rejects unsafe Sand/Rock composition",()=>{
  const a=mon("p2","Heatran"),d=mon("p1","Rillaboom");
  const vest=set("Rillaboom","Grassy Surge","Assault Vest","Careful",{hp:32,spd:32,spe:2});
  const i=map(vest),enemy=built(a,i),target=built(d,i);
  const fire=new Move(gen,"Flamethrower"),f=new Field({gameType:"Doubles"});
  const covered=jointBuildDamage(jointBuildPokemon(enemy),jointBuildPokemon(target),fire,f);
  const bare=built(d,map({...vest,item:""}));
  const bareResult=jointBuildDamage(jointBuildPokemon(enemy),jointBuildPokemon(bare),fire,f);
  assert.ok(covered.range()[1]<bareResult.range()[1]);
  assert.deepEqual(jointBuildDamage(jointBuildPokemon(enemy),jointBuildPokemon(target),new Move(gen,"Dragon Claw"),f).damage,
    jointBuildDamage(jointBuildPokemon(enemy),jointBuildPokemon(bare),new Move(gen,"Dragon Claw"),f).damage);
  const t=mon("p1","Tyranitar"),rock=built(t,map(set("Tyranitar","Sand Stream","Assault Vest","Careful",{hp:32,spd:32,spe:2})));
  assert.equal(jointBuildDamage(jointBuildPokemon(enemy),jointBuildPokemon(rock),fire,new Field({weather:"Sand"})),null);
});
test("unsafe or incomplete own builds and unsupported action effects fail closed",()=>{
  const a=mon("p1","Rillaboom"),s=set("Rillaboom","Grassy Surge","","Adamant",{atk:32,spe:32,hp:2});
  const rejects=[{...s,sp:null},{...s,sp:{atk:32}},{...s,sp:sp({hp:32,atk:32,spe:32})},{...s,nature:null},{...s,item:"Choice Scarf"},
    {...s,item:"Life Orb"},{...s,item:"Sitrus Berry"},{...s,ability:"Sturdy"},{...s,item:null}];
  for(const x of rejects)assert.equal(jointBuildFor(a,a,"p1",map(x),context()).ok,false,JSON.stringify(x));
  assert.equal(jointBuildFor(a,null,"p1",map(s),context()).ok,false);
  assert.equal(jointBuildFor(a,a,"p1",map(s),context({mechanics_context_complete:false})).ok,false);
  assert.equal(jointBuildFor(a,{...a,observed:{item_uncertain:true}},"p1",map(s),context()).ok,false);
  const enemy=built(mon("p2","Salamence"),map(s)),own=built(a,map(s));
  assert.equal(jointBuildDamage(jointBuildPokemon(own),jointBuildPokemon(enemy),new Move(gen,"Fake Out"),new Field()),null);
  assert.equal(jointBuildDamage(jointBuildPokemon(own),jointBuildPokemon(enemy),new Move(gen,"Close Combat"),new Field()),null);
});
test("matched team attaches a separate pre-turn mixed-build comparison without replacing neutral output",()=>{
  const {analyze}=require("./review.cjs"),{buildReplayJoint,MIXED_MODE}=require("./replay_joint.cjs");
  const members=[
    ["Salamence","Intimidate"],["Rillaboom","Grassy Surge"],["Primarina","Liquid Voice"],
    ["Sneasler","Unburden"],["Heatran","Flash Fire"],["Rotom-Wash","Levitate"]
  ];
  const moves=["Dragon Claw","Protect","Hyper Voice","Flamethrower"];
  const team=members.map(([s,a])=>`${s}\nAbility: ${a}\nLevel: 50\nSPs: 2 HP / 32 Atk / 32 Spe\nAdamant Nature\n${moves.map(m=>"- "+m).join("\n")}`).join("\n\n");
  const sheets={p1:members.map(([species])=>({species,moves:[]})),p2:[{species:"Garchomp",moves:["Dragon Claw","Protect"]}]};
  const turn={turn:1,start_context:context(),start:{p1a:mon("p1","Salamence",{boosts:{...boosts(),accuracy:0,evasion:0}}),p2a:mon("p2","Garchomp",{boosts:{...boosts(),accuracy:0,evasion:0}})},events:[]};
  const input={perspective:"p1",sheets,team,turns:[turn]};
  const [row]=analyze(input);
  assert.ok(row.joint_imported_scenarios.available,row.joint_imported_scenarios.reason);
  assert.equal(row.joint_imported_scenarios.mode,MIXED_MODE);
  assert.deepEqual(row.joint_scenarios,buildReplayJoint({turn:1,start:turn.start,start_context:turn.start_context},row.action_evidence,"p1"));
  const [altered]=analyze({...input,turns:[{...turn,events:[{kind:"move",slot:"p1a",species:"Salamence",move:"Air Slash",target_slot:"p2a"}]}]});
  assert.deepEqual(altered.joint_imported_scenarios,row.joint_imported_scenarios);
  const [without]=analyze({...input,team:undefined});
  assert.equal(without.joint_imported_scenarios,undefined);
});

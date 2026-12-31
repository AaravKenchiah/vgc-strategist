"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {
  MODE,TABLE_SHAPE,STAGE_MIN,STAGE_MAX,SUPPORTED_MOVE,
  buildStageSpecialDamageTable,lookupStageSpecialDamage,
  remainingHpOutcomes,currentStagesFromPrefix,compareStaleAndCurrent
}=require("./stage_special_damage.cjs");

const ZERO={hp:0,atk:0,def:0,spa:0,spd:0,spe:0};
const MOVE_CASES=[["Aura Sphere","Gengar"],["Dragon Pulse","Sylveon"]];
const STAGES=Array.from({length:13},(_,i)=>i-6);
const emptyField={weather:null,field_effects:[],side_effects:{p1:[],p2:[]}};
const input=(extra={})=>({
  mode:MODE,scope:"current",turn:3,neutral_confirmed:true,fixed_field_confirmed:true,
  attacker:{id:"a",slot:"p1a",species:"Lucario"},defender:{id:"b",slot:"p2a",species:"Garchomp"},
  move:SUPPORTED_MOVE,context:emptyField,...extra
});
const neutral=(name,boosts={})=>new Pokemon(gen,name,{level:50,nature:"Serious",
  ability:"No Ability",item:"",evs:{...ZERO},boosts:{atk:0,def:0,spa:0,spd:0,spe:0,...boosts}});
function oracleRolls(attacker,defender,move,spa,spd){
  const field=new Field({gameType:"Doubles"});
  const rolls=[false,true].flatMap(isCrit=>calculate(gen,
    neutral(attacker,{spa}),neutral(defender,{spd}),
    new Move(gen,move,{isCrit}),field).damage);
  return [...new Set(rolls)].sort((a,b)=>a-b);
}
function built(extra={}){
  const table=buildStageSpecialDamageTable(input(extra));
  assert.equal(table.available,true,table.reason);
  return table;
}

test("supported Aura Sphere table is a finite 13 by 13 exact-roll grid",()=>{
  const table=built();
  assert.equal(table.mode,MODE);
  assert.equal(table.move,"Aura Sphere");
  assert.equal(table.wired_into_replay_decision_path,false);
  assert.deepEqual(TABLE_SHAPE,{spa_stages:13,spd_stages:13,cells:169,stage_min:STAGE_MIN,stage_max:STAGE_MAX});
  assert.equal(table.cells.length,13);
  assert.ok(table.cells.every(row=>row.length===13));
  let cells=0;
  for(let spa=STAGE_MIN;spa<=STAGE_MAX;spa++)for(let spd=STAGE_MIN;spd<=STAGE_MAX;spd++){
    const cell=table.cells[spa-STAGE_MIN][spd-STAGE_MIN];
    cells++;
    assert.equal(cell.attacker_spa,spa);
    assert.equal(cell.recipient_spd,spd);
    assert.ok(Array.isArray(cell.rolls)&&cell.rolls.length>=1&&cell.rolls.length<=32);
    assert.ok(cell.rolls.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=10000));
    assert.deepEqual(cell.rolls,[...cell.rolls].sort((a,b)=>a-b));
    assert.equal(new Set(cell.rolls).size,cell.rolls.length);
  }
  assert.equal(cells,169);
  assert.ok(table.assumptions.some(x=>x.includes("not wired")));
  assert.ok(table.assumptions.every(x=>!/best move|probability|odds/i.test(x)));
});

for(const [move] of MOVE_CASES)
test(`${move} all stage pairs match the pinned calculator`,()=>{
  const table=built({move});
  assert.equal(table.move,move);
  assert.ok(Object.isFrozen(table.cells[0][0].rolls));
  for(const spa of STAGES)for(const spd of STAGES){
    const row=lookupStageSpecialDamage(table,spa,spd,input({move}));
    assert.equal(row.available,true,row.reason);
    assert.equal(row.attacker_spa,spa);
    assert.equal(row.recipient_spd,spd);
    assert.equal(row.interpolated,false);
    assert.deepEqual(row.rolls,oracleRolls("Lucario","Garchomp",move,spa,spd));
  }
});

test("lookup uses the exact stage row and does not interpolate neighboring damage",()=>{
  const table=built();
  const low=lookupStageSpecialDamage(table,-2,0,input()).rolls;
  const mid=lookupStageSpecialDamage(table,-1,0,input()).rolls;
  const high=lookupStageSpecialDamage(table,0,0,input()).rolls;
  assert.deepEqual(mid,oracleRolls("Lucario","Garchomp","Aura Sphere",-1,0));
  assert.notDeepEqual(mid,low);
  assert.notDeepEqual(mid,high);
  const interpolatedMin=Math.round((low[0]+high[0])/2);
  assert.notEqual(mid[0],interpolatedMin);
  assert.equal(lookupStageSpecialDamage(table,-1.5,0,input()).available,false);
  assert.equal(lookupStageSpecialDamage(table,7,0,input()).available,false);
  assert.equal(lookupStageSpecialDamage(table,0,-7,input()).available,false);
});

for(const [move,immune] of MOVE_CASES)
test(`${move} type immunity against ${immune} at every stage`,()=>{
  const table=built({move,defender:{...input().defender,species:immune}});
  for(const spa of STAGES)for(const spd of STAGES){
    const row=lookupStageSpecialDamage(table,spa,spd,input({move,defender:{...input().defender,species:immune}}));
    assert.equal(row.available,true,row.reason);
    assert.deepEqual(row.rolls,[0]);
    assert.equal(row.immune,true);
    assert.deepEqual(row.rolls,oracleRolls("Lucario",immune,move,spa,spd));
  }
});

test("remaining HP uses exact integer floor after each verified roll",()=>{
  const table=built();
  const row=lookupStageSpecialDamage(table,0,0,input());
  const hp=neutral("Garchomp").maxHP();
  const remaining=remainingHpOutcomes(hp,row.rolls);
  assert.equal(remaining.available,true,remaining.reason);
  assert.deepEqual(remaining.remaining_hp, [...new Set(row.rolls.map(d=>Math.max(0,hp-d)))].sort((a,b)=>a-b));
  assert.ok(remaining.remaining_hp.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=hp));
  const ko=remainingHpOutcomes(row.rolls[0],row.rolls);
  assert.ok(ko.remaining_hp.includes(0));
  assert.equal(remainingHpOutcomes(0,row.rolls).available,false);
  assert.equal(remainingHpOutcomes(hp,[1.5]).available,false);
});

for(const [move] of MOVE_CASES)
test(`${move} stale and current rolls differ after a SpA drop`,()=>{
  const table=built({move});
  const comparison=compareStaleAndCurrent(table,{attacker_spa:0,recipient_spd:0},{attacker_spa:-1,recipient_spd:0},input({move}));
  assert.equal(comparison.available,true,comparison.reason);
  assert.deepEqual(comparison.stale.rolls,oracleRolls("Lucario","Garchomp",move,0,0));
  assert.deepEqual(comparison.current.rolls,oracleRolls("Lucario","Garchomp",move,-1,0));
  assert.notDeepEqual(comparison.stale.rolls,comparison.current.rolls);
  assert.equal(comparison.stale_matches_current,false);
  const same=compareStaleAndCurrent(table,{attacker_spa:0,recipient_spd:0},{attacker_spa:0,recipient_spd:0},input({move}));
  assert.equal(same.stale_matches_current,true);
});

test("current prefix stages are used and prior or future prefixes are refused",()=>{
  const table=built();
  const current={scope:"current",turn:3,attacker_spa:-1,recipient_spd:2};
  const selected=currentStagesFromPrefix(current);
  assert.equal(selected.available,true,selected.reason);
  assert.deepEqual({attacker_spa:selected.attacker_spa,recipient_spd:selected.recipient_spd},{attacker_spa:-1,recipient_spd:2});
  const looked=lookupStageSpecialDamage(table,selected.attacker_spa,selected.recipient_spd,input());
  assert.deepEqual(looked.rolls,oracleRolls("Lucario","Garchomp","Aura Sphere",-1,2));

  const prior=currentStagesFromPrefix({scope:"prior",turn:3,attacker_spa:0,recipient_spd:0});
  assert.equal(prior.available,false);
  assert.match(prior.reason,/current/i);

  const futureTurn=currentStagesFromPrefix({scope:"current",turn:3,attacker_spa:-1,recipient_spd:2,later_turn:{turn:4,attacker_spa:2,recipient_spd:-2}});
  assert.equal(futureTurn.available,false);
  assert.match(futureTurn.reason,/future|later/i);

  const futureEvents=currentStagesFromPrefix({scope:"current",turn:3,attacker_spa:-1,recipient_spd:2,events:[{move:"Nasty Plot"}]});
  assert.equal(futureEvents.available,false);

  const futureScope=currentStagesFromPrefix({scope:"future",turn:4,attacker_spa:2,recipient_spd:0});
  assert.equal(futureScope.available,false);
});

test("unsupported or invalid context is rejected before calculation",()=>{
  const cases=[
    input({mode:"replay-neutral-joint-v1"}),
    input({neutral_confirmed:false}),
    input({fixed_field_confirmed:false}),
    input({move:"Snarl"}),
    input({move:"Dragon Breath"}),
    input({move:"dragonpulse"}),
    input({move:"Dragon Pulse "}),
    input({move:"Psyshock"}),
    input({move:"Mud Shot"}),
    input({attacker:{...input().attacker,species:"Lucario",item:"Choice Specs"}}),
    input({defender:{...input().defender,species:"Garchomp",ability:"Levitate"}}),
    input({attacker:{...input().attacker,species:"Lucario",nature:"Modest"}}),
    input({attacker:{...input().attacker,species:"Lucario",sp:{hp:0,atk:0,def:0,spa:32,spd:0,spe:0}}}),
    input({attacker:{...input().attacker,species:"Lucario",build:{nature:"Modest"}}}),
    input({attacker:{...input().attacker,species:"Missingno"}}),
    input({context:{...emptyField,weather:"SunnyDay"}}),
    input({context:{...emptyField,field_effects:["Electric Terrain"]}}),
    input({context:{...emptyField,side_effects:{p1:["Light Screen"],p2:[]}}}),
    input({context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]},mechanics_context_complete:false}}),
    {mode:MODE}
  ];
  for(const bad of cases){
    const table=buildStageSpecialDamageTable(bad);
    assert.equal(table.available,false,JSON.stringify(bad));
    assert.equal(table.cells,undefined);
  }
});

test("forged, cloned or malformed tables are refused without trusting mutated rolls",()=>{
  const table=built();
  assert.equal(lookupStageSpecialDamage(table,0,0,input()).available,true);
  const clone=JSON.parse(JSON.stringify(table));
  clone.cells[6][6].rolls=[-999];
  assert.equal(lookupStageSpecialDamage(clone,0,0,input()).available,false);
  const deleted=JSON.parse(JSON.stringify(table));
  delete deleted.cells[6][6].rolls;
  assert.equal(lookupStageSpecialDamage(deleted,0,0,input()).available,false);
  const immune=JSON.parse(JSON.stringify(table));
  immune.cells[6][6].immune="false";
  assert.equal(lookupStageSpecialDamage(immune,0,0,input()).available,false);
  const nullRow=JSON.parse(JSON.stringify(table));
  nullRow.cells[6]=null;
  assert.equal(lookupStageSpecialDamage(nullRow,-1,0,input()).available,false);
  const longRow=JSON.parse(JSON.stringify(table));
  longRow.cells[6]=Array(33).fill(longRow.cells[6][6]);
  assert.equal(lookupStageSpecialDamage(longRow,0,0,input()).available,false);
  const sparse=JSON.parse(JSON.stringify(table));
  sparse.cells[6]=[];
  sparse.cells[6][6]=table.cells[6][6];
  assert.equal(lookupStageSpecialDamage(sparse,0,0,input()).available,false);
  const forged={available:true,mode:MODE,cells:table.cells};
  assert.equal(lookupStageSpecialDamage(forged,0,0,input()).available,false);
});

test("remaining HP rejects sparse, oversized or non-dense roll arrays",()=>{
  const table=built();
  const rolls=lookupStageSpecialDamage(table,0,0,input()).rolls;
  assert.equal(remainingHpOutcomes(100,rolls).available,true);
  assert.equal(remainingHpOutcomes(100,require("node:vm").runInNewContext("[1]")).available,false);
  const sparse=remainingHpOutcomes(100,Array(2));
  assert.equal(sparse.available,false);
  assert.equal(sparse.remaining_hp,undefined);
  assert.equal(remainingHpOutcomes(100,Array.from({length:33},(_,i)=>i)).available,false);
  assert.equal(remainingHpOutcomes(100,[-1]).available,false);
  assert.equal(remainingHpOutcomes(100,[1.5]).available,false);
  const holey=[10,20];
  delete holey[0];
  assert.equal(remainingHpOutcomes(100,holey).available,false);
});

test("build rejects extra own keys, unknown sides and non-boolean completeness",()=>{
  const extras=[
    input({item:"Choice Specs",future:{weather:"Rain"}}),
    input({context:{...emptyField,side_effects:{p1:[],p2:[],p3:["Light Screen"]}}}),
    input({context:{...emptyField,mechanics_context_complete:"false"}}),
    input({context:{...emptyField,mechanics_context_complete:false}}),
    input({context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]},weather_note:"clear"}})
  ];
  for(const bad of extras){
    const table=buildStageSpecialDamageTable(bad);
    assert.equal(table.available,false,JSON.stringify(bad));
    assert.equal(table.cells,undefined);
  }
  const complete=buildStageSpecialDamageTable(input({context:{...emptyField,mechanics_context_complete:true}}));
  assert.equal(complete.available,true,complete.reason);
  assert.deepEqual(lookupStageSpecialDamage(complete,0,0,input()).rolls,oracleRolls("Lucario","Garchomp","Aura Sphere",0,0));
});

test("stale comparison is diagnostic and prefix helper is a caller-marked snapshot only",()=>{
  const table=built();
  const comparison=compareStaleAndCurrent(table,{attacker_spa:0,recipient_spd:0},{attacker_spa:-1,recipient_spd:0},input());
  assert.equal(comparison.available,true,comparison.reason);
  assert.equal(comparison.diagnostic,true);
  const selected=currentStagesFromPrefix({scope:"current",turn:3,attacker_spa:-1,recipient_spd:2});
  assert.equal(selected.available,true,selected.reason);
  assert.equal(selected.caller_marked_snapshot,true);
  assert.equal(selected.observed_replay_prefix,false);
});

test("existing replay joint path stays unwired and still withholds Snarl",()=>{
  const joint=fs.readFileSync(path.join(__dirname,"replay_joint.cjs"),"utf8");
  const engine=fs.readFileSync(path.join(__dirname,"joint_actions.cjs"),"utf8");
  const review=fs.readFileSync(path.join(__dirname,"review.cjs"),"utf8");
  for(const src of [joint,engine,review]){
    assert.equal(src.includes("stage_special_damage"),false);
  }
  const {buildReplayJoint}=require("./replay_joint.cjs");
  const allBoosts={atk:0,def:0,spa:0,spd:0,spe:0,accuracy:0,evasion:0};
  const mon=(species,hp_fraction=1)=>({species,hp_fraction,fainted:false,status:null,boosts:{...allBoosts}});
  const t={turn:3,start:{p1a:mon("Incineroar"),p2a:mon("Rillaboom",.4)},
    start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}};
  const e={available:true,mode:"preturn-conditional-evidence",actors:[
    {slot:"p1a",species:"Incineroar",actions:[
      {kind:"attack",move:"Snarl",target_slots:["p2a"],source:"team sheet",status:"conditional"},
      {kind:"protect",move:"Protect",target_slot:"p1a",source:"team sheet",status:"conditional"}]},
    {slot:"p2a",species:"Rillaboom",actions:[
      {kind:"protect",move:"Protect",target_slot:"p2a",source:"team sheet",status:"conditional"}]}
  ]};
  const r=buildReplayJoint(t,e,"p1");
  assert.equal(r.available,false);
});

test("remaining HP refuses spoofed roll methods and accepts plain boundary rolls",()=>{
  class Spoof extends Array {
    every(){return true;}
    map(){return [999999];}
  }
  const rolls=new Spoof();
  rolls.push(-999);
  assert.equal(remainingHpOutcomes(100,rolls).available,false);
  const overridden=Object.defineProperty([1],"map",{value:()=>[999999]});
  assert.equal(remainingHpOutcomes(100,overridden).available,false);
  assert.equal(remainingHpOutcomes(100,[10001]).available,false);
  assert.deepEqual(remainingHpOutcomes(100,[0]).remaining_hp,[100]);
  const full=Object.freeze([...Array(31).fill(1),10000]);
  assert.deepEqual(remainingHpOutcomes(100,full).remaining_hp,[0,99]);
});

test("an authentic table alone cannot authorize another move's HP result",()=>{
  const table=built();
  const foreign=input({move:"Dragon Pulse"});
  assert.equal(lookupStageSpecialDamage(table,0,0,foreign).available,false);
  assert.equal(lookupStageSpecialDamage(table,0,0).available,false);
});

// The fixture gets the action from the scenario, never from the table.
function onHit(table,action,prefix,hp){
  const stages=currentStagesFromPrefix(prefix);
  if(!stages.available||stages.turn!==action?.turn)return {available:false};
  const row=lookupStageSpecialDamage(table,stages.attacker_spa,stages.recipient_spd,action);
  return row.available?remainingHpOutcomes(hp,row.rolls):row;
}

test("neutral hit binds independent current occupants, form, slots, move and turn",()=>{
  const source=structuredClone(input());
  const table=buildStageSpecialDamageTable(source);
  source.attacker.id="replacement";
  const action=input();
  const prefix={scope:"current",turn:3,attacker_spa:-1,recipient_spd:2};
  const rolls=oracleRolls("Lucario","Garchomp","Aura Sphere",-1,2);
  assert.deepEqual(onHit(table,action,prefix,200).remaining_hp,
    [...new Set(rolls.map(d=>Math.max(0,200-d)))].sort((a,b)=>a-b));
  for(const expected of [
    source,input({move:"Dragon Pulse"}),input({turn:4}),input({scope:"prior"}),
    input({neutral_confirmed:false}),input({fixed_field_confirmed:false}),
    input({context:{...emptyField,weather:"Rain"}}),input({events:[]}),
    input({attacker:action.defender,defender:action.attacker}),
    ...["attacker","defender"].flatMap(role=>{
      const actor=action[role];
      return [{id:"reserve"},{id:""},{id:null},{species:actor.species+"-Mega"},
        {species:actor.species.toLowerCase()},{slot:actor.slot.slice(0,2)+"b"},
        {slot:null},{item:"Life Orb"}].map(change=>input({[role]:{...actor,...change}}));
    })
  ]){
    const result=onHit(table,expected,prefix,200);
    assert.equal(result.available,false,JSON.stringify(expected));
    assert.equal(result.remaining_hp,undefined);
  }
  for(const change of [{turn:4},{scope:"future"},{events:[]},{attacker_spa:7},{recipient_spd:-7}])
    assert.equal(onHit(table,action,{...prefix,...change},200).available,false);
  const other=built({defender:{...action.defender,id:"reserve"}});
  assert.equal(onHit(other,action,prefix,200).available,false);
  assert.equal(onHit(table,input({turn:4}),{...prefix,turn:4},200).available,false);
  assert.equal(onHit(table,action,{...prefix,get scope(){throw Error("unexpected read");}},200).available,false);
  const pair={attacker_spa:0,recipient_spd:0};
  assert.equal(compareStaleAndCurrent(table,pair,pair,source).available,false);
});

test("ambiguous actors and malformed identities cannot mint a table",()=>{
  const {attacker,defender}=input();
  for(const bad of [
    input({defender:{...defender,id:attacker.id}}),
    input({defender:{...defender,slot:"p1b"}}),
    input({attacker:{species:"Lucario"}}),
    input({attacker:{...attacker,slot:"p1c"}}),
    input({attacker:{...attacker,get id(){throw Error("unexpected read");}}}),
    input({turn:0}),input({scope:"future"})
  ])assert.equal(buildStageSpecialDamageTable(bad).available,false);
});

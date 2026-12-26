"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildReplayAlternatives,MODE}=require("./replay_alternatives.cjs");
const {analyze}=require("./review.cjs");

const ctx=()=>({weather:null,field_effects:[],side_effects:{p1:[],p2:[]}});
const mon=(species,hp_fraction=1,extra={})=>({species,hp_fraction,boosts:{atk:0,def:0,spa:0,spd:0,spe:0},...extra});
const base=()=>({turn:1,start:{p1a:mon("Sneasler"),p2a:mon("Arcanine-Hisui",.85)},start_context:ctx(),events:[]});
const dr=(min_hp,max_hp,target_max_hp=100,scenario="Same scenario")=>({min_hp,max_hp,target_max_hp,scenario,effective_type:"Fighting"});
const opt=(name,damage,extra={})=>({name,source:"imported team",category:"Physical",priority:0,
  targets:[{slot:"p2a",species:"Arcanine-Hisui",damage}],...extra});
const mech=(options,extra={})=>({turn:1,boards:[{slot:"p1a",species:"Sneasler",speed:{min:75,max:120}},
  {slot:"p2a",species:"Arcanine-Hisui",speed:{min:80,max:90}}],
  choices:[{slot:"p1a",species:"Sneasler",options}],incoming:[],...extra});
const compare=(options,turn=base(),extra={})=>buildReplayAlternatives(turn,mech(options,extra),"p1");
test("same target range comparison distinguishes damage envelopes and displays threshold, not knockout probabilities",()=>{
  const result=compare([opt("Close Combat",dr(120,140)),opt("Dire Claw",dr(16,32)),opt("Fake Out",dr(85,86))]);
  assert.equal(result.available,true);
  assert.equal(result.mode,MODE);
  const [group]=result.groups;
  assert.equal(group.target_slot,"p2a");
  assert.equal(group.target_hp_fraction,.85);
  assert.deepEqual(group.actor_speed,{min:75,max:120});
  assert.deepEqual(group.candidates.map(c=>c.threshold),["at_or_above","below","at_or_above"]);
  assert.ok(group.separated_damage.some(p=>p.higher==="Close Combat"&&p.lower==="Dire Claw"));
  assert.ok(!Object.hasOwn(group,"recommended_move"));
  assert.ok(!Object.hasOwn(group.candidates[0],"ko_probability"));
  assert.match(result.assumptions.join(" "),/not an exact knockout threshold/);
});
test("known sources are pre-turn only and restricted or unsupported options are refused",()=>{
  const result=compare([
    opt("Close Combat",dr(120,140),{source:"used this turn",used:true}),
    opt("Fake Out",dr(85,86),{restriction:"not first turn"}),
    opt("Dire Claw",dr(16,32),{source:"earlier observed"}),
    opt("Protect",null,{category:"Status",unavailable:"unknown"})
  ]);
  assert.equal(result.available,false);
  assert.deepEqual(result.groups,[]);
  const withCurrentUsed=compare([opt("Close Combat",dr(50,60),{used:true}),opt("Dire Claw",dr(20,30),{source:"team sheet"})]);
  assert.equal(withCurrentUsed.available,true); // used, but already known pre-turn
});
test("reported Choice lock cannot be assumed away from public replay",()=>{
  const options=[opt("Close Combat",dr(120,140)),opt("Dire Claw",dr(16,32))];
  const result=compare(options,base(),{boards:[{slot:"p1a",species:"Sneasler",battle_state:{item:"Choice Band"}}]});
  assert.equal(result.available,false);
});
test("refuses grouping when target build, scenario, or identity differ, and rejects invalid ranges",()=>{
  assert.equal(compare([opt("Close Combat",dr(120,140,100)),opt("Dire Claw",dr(16,32,101))]).available,false);
  assert.equal(compare([opt("Close Combat",dr(120,140)),opt("Dire Claw",dr(16,32,100,"Different"))]).available,false);
  assert.equal(compare([opt("Close Combat",dr(120,140)),opt("Dire Claw",dr(42,32))]).available,false);
  const turn=base();turn.start.p2b=mon("Arcanine-Hisui",.7);
  const noSlot=(name)=>({...opt(name,dr(30,40)),targets:[{species:"Arcanine-Hisui",damage:dr(30,40)}]});
  assert.equal(compare([noSlot("Close Combat"),noSlot("Dire Claw")],turn).available,false);
  // Explicit slots can disambiguate.
  assert.equal(compare([opt("Close Combat",dr(50,60)),opt("Dire Claw",dr(20,30))],turn).available,true);
});
test("missing observed HP remains unknown; overlapping ranges do not produce separated edges",()=>{
  const turn=base();turn.start.p2a.hp_fraction=null;
  const [g]=compare([opt("Close Combat",dr(30,50)),opt("Dire Claw",dr(40,60))],turn).groups;
  assert.equal(g.target_hp_fraction,null);
  assert.deepEqual(g.candidates.map(c=>c.threshold),["unknown","unknown"]);
  assert.deepEqual(g.separated_damage,[]);
  const [g2]=compare([opt("Close Combat",dr(60,90)),opt("Dire Claw",dr(40,60))]).groups;
  assert.equal(g2.candidates[0].threshold,"overlap");
});
test("Mega and current form comparisons remain separate and require matching pre-turn preview",()=>{
  const exp=(name,damage)=>({...opt(name,dr(1,2)),targets:[{slot:"p2a",species:"Arcanine-Hisui",damage:dr(1,2),mega_damage:damage,mega_species:"Salamence-Mega"}]});
  const turn=base();turn.start.p1a=mon("Salamence");
  const options=[exp("Hyper Voice",dr(30,40)),exp("Draco Meteor",dr(40,50))];
  const extra={choices:[{slot:"p1a",species:"Salamence",options}],
    boards:[{slot:"p1a",species:"Salamence",mega_preview:{species:"Salamence-Mega",speed:{min:100,max:150}}}]};
  const result=compare(options,turn,extra);
  assert.deepEqual(result.groups.map(g=>g.form),["current","mega"]);
  assert.equal(result.groups[1].actor,"Salamence-Mega");
  assert.deepEqual(result.groups[1].actor_speed,{min:100,max:150});
  const without=compare(options,turn,{...extra,boards:[]});
  assert.deepEqual(without.groups.map(g=>g.form),["current"]);
});
test("Protect check requires prior knowledge and attributed supported incoming hit",()=>{
  const protect=opt("Protect",null,{category:"Status",priority:4,targets:[]});
  const row={attacker:"Arcanine-Hisui",attacker_slot:"p2a",defender:"Sneasler",defender_slot:"p1a",
    move:"Extreme Speed",state_basis:"before observed move",observed_critical:true,
    scenarios:[{label:"neutral attack",normal:dr(5,10),critical:dr(10,15)}]};
  const result=compare([protect],base(),{incoming:[row]});
  assert.equal(result.available,true);
  assert.equal(result.groups.length,0);
  assert.equal(result.protection_checks[0].observed_critical,true);
  assert.match(result.protection_checks[0].assumption,/If this Pokémon could legally select Protect/);
  assert.equal(compare([{...protect,source:"used this turn"}],base(),{incoming:[row]}).available,false);
  assert.equal(compare([protect],base(),{incoming:[{...row,observed_critical:null}]}).available,false);
  assert.equal(compare([protect],base(),{incoming:[{...row,move:"Rock Slide"}]}).available,false);
  assert.equal(compare([protect],base(),{incoming:[{...row,defender:"Different"}]}).available,false);
  assert.equal(compare([{...protect,restriction:"Assault Vest"}],base(),{incoming:[row]}).available,false);
});
test("actual mechanics analyzer output provides synthetic replay-linked same-target candidates",()=>{
  const turn=base();
  const [row]=analyze({perspective:"p1",sheets:{p1:[{species:"Sneasler",moves:["Close Combat","Dire Claw"]}],p2:[]},
    turns:[turn]});
  const result=buildReplayAlternatives(turn,row,"p1");
  assert.equal(result.available,true);
  const [g]=result.groups;
  assert.deepEqual(g.candidates.map(c=>c.move),["Close Combat","Dire Claw"]);
  assert.ok(g.candidates[0].damage.min_hp>g.candidates[1].damage.max_hp);
  assert.equal(buildReplayAlternatives({...turn,turn:2},row,"p1").available,false);
});
test("player two perspective uses only its own slots",()=>{
  const turn=base();
  const [row]=analyze({perspective:"p2",sheets:{p1:[],p2:[{species:"Arcanine-Hisui",moves:["Extreme Speed","Rock Slide","Flare Blitz"]}]},turns:[turn]});
  const result=buildReplayAlternatives(turn,row,"p2");
  assert.equal(result.available,true);
  assert.ok(result.groups.every(g=>g.actor_slot==="p2a"&&g.target_slot==="p1a"));
});

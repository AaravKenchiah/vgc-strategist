"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {analyze,effectiveness,speedRange,speedOrder,damageScenario,species,moveData}=require("./review.cjs");
const mon=(species,extra={})=>({species,boosts:{atk:0,def:0,spa:0,spd:0,spe:0},...extra});
const ctx=(extra={})=>({weather:null,field_effects:[],side_effects:{p1:[],p2:[]},...extra});
test("dual type effectiveness includes immunities and stacking",()=>{
  assert.equal(effectiveness("Fighting",species("Tyranitar").types),4);
  assert.equal(effectiveness("Ground",species("Salamence").types),0);
  assert.equal(effectiveness("Fairy",species("Salamence").types),2);
  assert.equal(effectiveness("Electric",species("Gliscor").types),0);
});
test("Champions speed ranges and conditional order",()=>{
  const m=mon("Salamence");
  const s=speedRange(m,species(m.species),ctx(),"p1");
  assert.deepEqual(s,{min:108,max:167});
  const slower={min:50,max:100};
  assert.equal(speedOrder(s,slower,false),"your Pokémon acts first");
  assert.equal(speedOrder(s,slower,true),"opponent acts first in Trick Room");
  assert.match(speedOrder(s,{min:109,max:180},false),/overlap/);
  assert.deepEqual(speedRange(m,species(m.species),ctx({side_effects:{p1:["Tailwind"],p2:[]}}),"p1"),{min:216,max:334});
});
test("direct damage scenarios incorporate type, stages and screens",()=>{
  const a=mon("Whimsicott"),d=mon("Salamence");
  const calc=(move,c=ctx(),attacker=a)=>damageScenario(attacker,d,moveData(move),c,"p1","p2",[]);
  const damage=calc("Moonblast");
  assert.deepEqual([damage.min_hp,damage.max_hp,damage.target_max_hp],[104,126,170]);
  assert.ok(calc("Moonblast",ctx({side_effects:{p1:[],p2:["Light Screen"]}})).max<damage.max);
  assert.ok(calc("Moonblast",ctx(),mon("Whimsicott",{boosts:{...a.boosts,spa:2}})).min>damage.min);
  assert.equal(calc("Earth Power").max,0);
  assert.equal(calc("Protect"),null);
  assert.equal(calc("Knock Off"),null);
  assert.equal(calc("Dazzling Gleam"),null);
});
test("only sheet moves, earlier reveals and explicitly current moves appear",()=>{
  const start={p1a:mon("Whimsicott"),p2a:mon("Salamence")};
  const t=(turn,events=[])=>({turn,start,start_context:ctx(),events});
  const event={kind:"move",slot:"p1a",species:"Whimsicott",move:"Moonblast"};
  const result=analyze({perspective:"p1",sheets:{p1:[{species:"Whimsicott",moves:["Protect"]}],p2:[]},
    turns:[t(1),t(2,[event]),t(3)]});
  const opts=i=>result[i].choices[0].options;
  assert.deepEqual(opts(0).map(o=>o.name),["Protect"]);
  assert.equal(opts(1)[1].source,"used this turn");
  assert.equal(opts(1)[1].used,true);
  assert.equal(opts(2)[1].source,"earlier observed");
  assert.equal(opts(2)[1].used,false);
});
test("verified M-D supplement retains Champions formulas and original narrow catalog",()=>{
  const {gen}=require("./champions.cjs"),{Pokemon,Move}=require("@smogon/calc");
  assert.equal(gen.num,0);
  for(const id of ["assaultvest","choiceband","choicespecs","weaknesspolicy","mirrorherb","adrenalineorb","toxicorb","flameorb","heatranite"])assert.ok(gen.items.get(id));
  assert.deepEqual(species("Heatran").baseStats,{hp:91,atk:90,def:106,spa:130,spd:106,spe:77});
  assert.equal(species("Heatran-Mega").abilities["0"],"Water Compaction");
  const heatran=new Pokemon(gen,"Heatran",{level:50,nature:"Modest",evs:{spa:32}});
  assert.equal(heatran.rawStats.spa,200);
  assert.equal(new Move(gen,"Magma Storm").bp,100);
  assert.equal(moveData("Magma Storm").type,"Fire");
  const damage=damageScenario(mon("Heatran"),mon("Rillaboom"),moveData("Magma Storm"),ctx(),"p1","p2",[]);
  assert.ok(damage.min_hp>0);
  assert.equal(effectiveness("Ground",species("Heatran").types),4);
  assert.equal(species("Arceus"),undefined);
  const set={sp:{hp:0,atk:32,def:0,spa:0,spd:0,spe:0},nature:"Adamant",ability:"Grassy Surge",item:"Choice Band"};
  assert.equal(damageScenario(mon("Rillaboom"),mon("Salamence"),moveData("Wood Hammer"),ctx(),"p1","p2",[],set),null);
});

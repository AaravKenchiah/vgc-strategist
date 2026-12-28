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
  assert.ok(damageScenario(mon("Rillaboom"),mon("Salamence"),moveData("Wood Hammer"),ctx(),"p1","p2",[],set));
});
test("conditional Unburden doubles speed only for lost item this entry and honors supplied nature",()=>{
  const {battleSet}=require("./review.cjs");
  const dex=species("Sneasler"),set={species:dex.name,ability:"Unburden",item:"White Herb",nature:"Adamant",sp:null};
  const imported=new Map([[dex.id,set]]);
  const m=mon(dex.name,{status:"par",observed:{item:"",item_lost_this_entry:true}});
  const state=battleSet(m,dex,imported);
  assert.equal(state.item,"");
  assert.equal(state.unburden,true);
  assert.deepEqual(speedRange(m,dex,ctx(),"p1",set,state),{min:140,max:172});
  const returned={...m,observed:{item:"",item_lost_this_entry:false}};
  assert.deepEqual(speedRange(returned,dex,ctx(),"p1",set,battleSet(returned,dex,imported)),{min:70,max:86});
  assert.equal(battleSet({...m,observed:{item:"",item_lost_this_entry:true,ability_uncertain:true}},dex,imported).unburden,false);
});
test("Mega form carries compatible SP and nature, not former ability",()=>{
  const {battleSet}=require("./review.cjs"),dex=species("Salamence-Mega");
  const set={species:"Salamence",item:"Salamencite",ability:"Intimidate",nature:"Timid",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32}};
  const state=battleSet(mon(dex.name),dex,new Map([["salamence",set]]));
  assert.equal(state.ability,"Aerilate");
  assert.equal(state.set.stats.spe,189);
  assert.equal(battleSet(mon(dex.name),dex,new Map([["salamence",{...set,item:"White Herb"}]])).set,undefined);
  const a=mon(dex.name),b=mon("Rillaboom");
  const result=damageScenario(a,b,moveData("Hyper Voice"),ctx(),"p1","p2",[["p1a",a],["p2a",b]],state.set,state);
  assert.ok(result);
  assert.equal(result.effective_type,"Flying");
  const spread=damageScenario(a,b,moveData("Hyper Voice"),ctx(),"p1","p2",[["p1a",a],["p2a",b],["p2b",mon("Sneasler")]],state.set,state);
  assert.ok(spread.max_hp<result.max_hp);
});
test("logged move order and candidate base priority comparison remain retrospective",()=>{
  const start={p1a:mon("Sneasler"),p2a:mon("Arcanine-Hisui")};
  const events=[{kind:"move",slot:"p2a",species:"Arcanine-Hisui",move:"Extreme Speed"}];
  const [r]=analyze({perspective:"p1",sheets:{p1:[{species:"Sneasler",moves:["Protect","Close Combat"]}],p2:[]},turns:[{turn:1,start,start_context:ctx(),events}]});
  assert.equal(r.observed_move_order[0].base_priority,2);
  assert.equal(r.choices[0].options[0].priority_comparisons[0].comparison,"higher");
  assert.equal(r.choices[0].options[1].priority_comparisons[0].comparison,"lower");
});
test("recorded move metadata stays in exact observed order for both sides; unknown moves remain null",()=>{
  const start={p1a:mon("Sneasler"),p1b:mon("Salamence"),p2a:mon("Arcanine-Hisui"),p2b:mon("Garchomp")};
  const events=[
    {kind:"move",slot:"p2a",species:"Arcanine-Hisui",move:"Extreme Speed",target_slot:"p1a"},
    {kind:"damage",slot:"p1a",species:"Sneasler",hp_fraction:.7},
    {kind:"move",slot:"p1b",species:"Salamence",move:"Hyper Voice"},
    {kind:"move",slot:"p2b",species:"Garchomp",move:"Earthquake"},
    {kind:"move",slot:"p1b",species:"Salamence",move:"Tailwind"},
    {kind:"entry",slot:"p2a",species:"Heatran",hp_fraction:1},
    {kind:"move",slot:"p2a",species:"Heatran",move:"Magma Storm",target_slot:"p1a"},
    {kind:"move",slot:"p1a",species:"Sneasler",move:"Unrecognized move"},
    {kind:"move",slot:"p1a",species:"Sneasler",move:"Protect",target_slot:"p1a"},
    {kind:"move",slot:"p1a",species:"Sneasler",move:"Protect",target_slot:"p1a"}
  ];
  for(const perspective of ["p1","p2"]){
    const [r]=analyze({perspective,sheets:{p1:[],p2:[]},turns:[{turn:1,start,start_context:ctx(),events}]});
    assert.deepEqual(r.observed_move_order.map(m=>[m.slot,m.species,m.move,m.move_category,m.move_type,m.target_mode]),[
      ["p2a","Arcanine-Hisui","Extreme Speed","Physical","Normal",null],
      ["p1b","Salamence","Hyper Voice","Special","Normal","allAdjacentFoes"],
      ["p2b","Garchomp","Earthquake","Physical","Ground","allAdjacent"],
      ["p1b","Salamence","Tailwind","Status","Flying",null],
      ["p2a","Heatran","Magma Storm","Special","Fire",null],
      ["p1a","Sneasler","Unrecognized move",null,null,null],
      ["p1a","Sneasler","Protect","Status","Normal",null],
      ["p1a","Sneasler","Protect","Status","Normal",null]
    ]);
  }
});
test("Mega preview is a pre-turn stone-conditioned scenario, not a future reveal",()=>{
  const {battleSet,megaPreview}=require("./review.cjs");
  const dex=species("Salamence"),m=mon(dex.name);
  const set={species:dex.name,item:"Salamencite",ability:"Intimidate",nature:"Timid",sp:{hp:2,atk:0,def:0,spa:32,spd:0,spe:32}};
  const team=new Map([[dex.id,set]]),state=battleSet(m,dex,team);
  const c=ctx({mega_observed:{p1:false,p2:false}});
  const preview=megaPreview(m,dex,c,"p1",team,state);
  assert.equal(preview.dex.name,"Salamence-Mega");
  assert.equal(preview.state.ability,"Aerilate");
  assert.equal(megaPreview(m,dex,ctx({mega_observed:{p1:true,p2:false}}),"p1",team,state),null);
  assert.equal(megaPreview(m,dex,c,"p1",team,{...state,item:""}),null);
});

test("incoming uses action-time board, observed crit and direct hit; compares conditional offensive builds",()=>{
  const {incomingThreats}=require("./review.cjs");
  const own=mon("Sneasler",{hp_fraction:1}),foe=mon("Arcanine-Hisui",{boosts:{atk:0,def:0,spa:0,spd:0,spe:0}});
  const action={p1a:mon("Sneasler",{hp_fraction:.65,boosts:{atk:0,def:-2,spa:0,spd:0,spe:0}}),
    p2a:mon("Arcanine-Hisui",{boosts:{atk:-1,def:0,spa:0,spd:0,spe:0}})};
  const move={kind:"move",slot:"p2a",species:"Arcanine-Hisui",move:"Extreme Speed",target_slot:"p1a",move_start:action,move_context:ctx()};
  const damage={kind:"damage",slot:"p1a",species:"Sneasler",direct:true,previous_hp_fraction:.65,hp_fraction:0};
  const events=[move,{kind:"signal",signal:"crit",slot:"p1a",species:"Sneasler"},damage];
  const t={turn:3,start:{p1a:own,p2a:foe},start_context:ctx(),events};
  const set={species:"Sneasler",ability:"Unburden",item:"",nature:"Adamant",sp:{hp:2,def:32,spe:32}};
  const [r]=incomingThreats(t,"p1","p2",{p1:[],p2:[]},new Map([["sneasler",set]]));
  assert.equal(r.state_basis,"before observed move");
  assert.equal(r.hp_fraction,.65);
  assert.deepEqual(r.observed_damage,{before:.65,after:0});
  assert.equal(r.observed_critical,true);
  assert.equal(r.defender_assumption,"Supplied SP and nature");
  assert.equal(r.scenarios.length,2);
  assert.equal(r.scenarios[0].label,"Neutral 0 Atk SP");
  assert.ok(r.scenarios[0].critical.min_hp>r.scenarios[0].normal.min_hp);
  assert.ok(r.scenarios[1].normal.max_hp>r.scenarios[0].normal.max_hp);
  assert.ok(["below","overlap","at_or_above"].includes(r.scenarios[0].critical.ko));
  const [ambiguous]=incomingThreats({...t,events:[...events,damage]},"p1","p2",{p1:[],p2:[]},new Map());
  assert.equal(ambiguous.observed_critical,null);
  assert.equal(ambiguous.observed_damage,undefined);
  const [tagged]=incomingThreats({...t,events:[move,{...damage,direct:false}]},"p1","p2",{p1:[],p2:[]},new Map());
  assert.equal(tagged.observed_damage,undefined);
  const [reentered]=incomingThreats({...t,events:[move,{kind:"entry",slot:"p1a",species:"Sneasler"},damage]},"p1","p2",{p1:[],p2:[]},new Map());
  assert.equal(reentered.observed_damage,undefined);
});
test("Assault Vest adapter matches reference defense modifier on audited cases, preserves physical and disabled item behavior",()=>{
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {calculateDefenseSMSSSV}=require("@smogon/calc/dist/mechanics/gen789");
  const {calculateWithDefenseItem}=require("./defense.cjs");
  const {gen}=require("./champions.cjs");
  const a=new Pokemon(gen,"Heatran",{nature:"Modest",evs:{spa:32},ability:"No Ability"});
  for(const spd of [-6,-2,0,1,2,6]){
    const d=new Pokemon(gen,"Rillaboom",{nature:"Careful",evs:{hp:32,spd:32},ability:"No Ability",item:"Assault Vest",boosts:{spd}});
    const original=d.rawStats.spd;
    const f=new Field({gameType:"Doubles"});
    for(const isCrit of [false,true]){
      const m=new Move(gen,"Flamethrower",{isCrit});
      const result=calculateWithDefenseItem(gen,a,d,m,f);
      assert.equal(result.defender.rawStats.spd,calculateDefenseSMSSSV(gen,a,d,m,f,{},isCrit));
      assert.ok(result.range()[1]<calculate(gen,a,d,m,f).range()[1]);
      assert.equal(d.rawStats.spd,original,"adapter must not mutate caller stats");
    }
    const physical=new Move(gen,"Close Combat");
    assert.deepEqual(calculateWithDefenseItem(gen,a,d,physical,f).range(),calculate(gen,a,d,physical,f).range());
    const room=new Field({isMagicRoom:true});
    assert.deepEqual(calculateWithDefenseItem(gen,a,d,new Move(gen,"Flamethrower"),room).range(),calculate(gen,a,d,new Move(gen,"Flamethrower"),room).range());
    assert.equal(calculateWithDefenseItem(gen,a,d,new Move(gen,"Flamethrower"),new Field({isWonderRoom:true})),null);
  }
  const rock=new Pokemon(gen,"Tyranitar",{item:"Assault Vest",ability:"No Ability"});
  assert.equal(calculateWithDefenseItem(gen,a,rock,new Move(gen,"Flamethrower"),new Field({weather:"Sand"})),null);
});
test("observed Assault Vest and item loss affect incoming special scenario only",()=>{
  const {incomingThreats}=require("./review.cjs");
  const start={p1a:mon("Rillaboom",{hp_fraction:1}),p2a:mon("Heatran")};
  const t={turn:1,start,start_context:ctx(),events:[{kind:"move",slot:"p2a",species:"Heatran",move:"Flamethrower",target_slot:"p1a"}]};
  const imported=new Map([["rillaboom",{species:"Rillaboom",ability:"Grassy Surge",item:"Assault Vest",nature:"Careful",sp:{hp:32,spd:32}}]]);
  const simulate=turn=>incomingThreats(turn,"p1","p2",{p1:[],p2:[]},imported)[0];
  const vest=simulate(t);
  assert.equal(vest.defender_item,"Assault Vest");
  const lost=simulate({...t,start:{...start,p1a:{...start.p1a,observed:{item:""}}}});
  assert.equal(lost.defender_item,"");
  assert.ok(vest.scenarios[0].normal.max_hp<lost.scenarios[0].normal.max_hp);
  assert.ok(vest.scenarios[0].critical.max_hp<lost.scenarios[0].critical.max_hp);
});
test("opening entrant Fake Out is flagged after opening turn without claiming later switch-in age",()=>{
  const make=(turn,entry_turn)=>({turn,start:{p1a:mon("Sneasler",{observed:{entry_turn}}),p2a:mon("Arcanine-Hisui")},events:[],start_context:ctx()});
  const result=analyze({perspective:"p1",sheets:{p1:[{species:"Sneasler",moves:["Fake Out"]}],p2:[]},
    turns:[make(1,1),make(2,1),make(3,null)]});
  assert.equal(result[0].choices[0].options[0].restriction,undefined);
  assert.match(result[1].choices[0].options[0].restriction,/first turn/);
  assert.equal(result[2].choices[0].options[0].restriction,undefined);
});
test("Choice Band/Specs adapter matches pinned reference attack rounding across stages and crits",()=>{
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {calculateAttackSMSSSV}=require("@smogon/calc/dist/mechanics/gen789");
  const {calculateWithOffenseItem}=require("./offense.cjs");
  const {gen}=require("./champions.cjs");
  for(const [name,item,stat,attack,wrong] of [
    ["Rillaboom","Choice Band","atk","Wood Hammer","Moonblast"],
    ["Heatran","Choice Specs","spa","Flamethrower","Close Combat"]
  ])for(const stage of [-6,-2,-1,0,1,2,6])for(const ability of ["No Ability","Unaware","Shell Armor"]){
    const a=new Pokemon(gen,name,{nature:stat==="atk"?"Adamant":"Modest",evs:{[stat]:32},
      ability:"No Ability",item,boosts:{[stat]:stage}});
    const d=new Pokemon(gen,"Primarina",{ability});
    const original=a.rawStats[stat],f=new Field({gameType:"Doubles"});
    for(const isCrit of [false,true]){
      const m=new Move(gen,attack,{isCrit});
      const result=calculateWithOffenseItem(gen,a,d,m,f);
      assert.ok(result);
      assert.equal(result.attacker.rawStats[stat],calculateAttackSMSSSV(gen,a,d,m,f,{},isCrit&&ability!=="Shell Armor"));
      assert.ok(result.range()[1]>=calculate(gen,a,d,m,f).range()[1]);
      assert.equal(a.rawStats[stat],original,"caller stat must not mutate");
      assert.equal(a.boosts[stat],stage,"caller stages must not mutate");
      const room=new Field({isMagicRoom:true});
      assert.deepEqual(calculateWithOffenseItem(gen,a,d,m,room).range(),calculate(gen,a,d,m,room).range());
      assert.equal(calculateWithOffenseItem(gen,a,d,m,new Field({isWonderRoom:true})),null);
    }
    const opposite=new Move(gen,wrong);
    assert.deepEqual(calculateWithOffenseItem(gen,a,d,opposite,f).range(),calculate(gen,a,d,opposite,f).range());
  }
  const a=new Pokemon(gen,"Heatran",{ability:"No Ability",item:"Choice Specs"});
  const d=new Pokemon(gen,"Rillaboom",{ability:"No Ability",item:"Assault Vest"});
  assert.ok(calculateWithOffenseItem(gen,a,d,new Move(gen,"Flamethrower"),new Field()));
  const guts=new Pokemon(gen,"Rillaboom",{ability:"Guts",item:"Choice Band",status:"brn"});
  assert.equal(calculateWithOffenseItem(gen,guts,d,new Move(gen,"Wood Hammer"),new Field()),null);
  const klutz=new Pokemon(gen,"Rillaboom",{ability:"Klutz",item:"Choice Band"});
  const move=new Move(gen,"Wood Hammer"),field=new Field();
  assert.deepEqual(calculateWithOffenseItem(gen,klutz,d,move,field).range(),calculate(gen,klutz,d,move,field).range());
});
test("Choice item outgoing scenarios respect observed loss and known ability, expose target slot and lock warning",()=>{
  const self=mon("Rillaboom"),enemy=mon("Primarina");
  const make=(own=self,context=ctx())=>({turn:1,start:{p1a:own,p2a:enemy},start_context:context,events:[]});
  const sheets={p1:[{species:"Rillaboom",item:"Choice Band",ability:"Grassy Surge",moves:["Wood Hammer"]}],p2:[]};
  const review=(turn,s=sheets)=>analyze({perspective:"p1",sheets:s,turns:[turn]})[0].choices[0].options[0];
  const base=review(make()),lost=review(make(mon("Rillaboom",{observed:{item:""}})));
  assert.equal(base.targets[0].slot,"p2a");
  assert.ok(base.targets[0].damage.max_hp>lost.targets[0].damage.max_hp);
  assert.match(base.restriction,/currently locked move is not reconstructed/);
  assert.equal(lost.restriction,undefined);
  assert.equal(review(make(self,ctx({field_effects:["Magic Room"]}))).targets[0].damage.max_hp,lost.targets[0].damage.max_hp);
  assert.equal(review(make(),{...sheets,p1:[{...sheets.p1[0],ability:""}]}).targets[0].damage,null);
  assert.equal(review(make(mon("Rillaboom",{observed:{ability_uncertain:true}}))).targets[0].damage,null);
});
test("Choice Specs incoming scenarios use known sheet evidence; item loss, unknown ability, and independent Vest defense",()=>{
  const {incomingThreats}=require("./review.cjs");
  const own=mon("Rillaboom",{hp_fraction:1}),foe=mon("Heatran");
  const start={p1a:own,p2a:foe};
  const t={turn:1,start,start_context:ctx(),events:[{kind:"move",slot:"p2a",species:"Heatran",move:"Flamethrower",target_slot:"p1a"}]};
  const sheets={p1:[],p2:[{species:"Heatran",ability:"Water Compaction",item:"Choice Specs"}]};
  const simulate=(turn,s=sheets,imported=new Map())=>incomingThreats(turn,"p1","p2",s,imported)[0];
  const withSpecs=simulate(t),lost=simulate({...t,start:{...start,p2a:{...foe,observed:{item:""}}}});
  assert.equal(withSpecs.attacker_item_source,"sheet/form assumption");
  for(let i=0;i<2;i++){
    assert.ok(withSpecs.scenarios[i].normal.max_hp>lost.scenarios[i].normal.max_hp);
    assert.ok(withSpecs.scenarios[i].critical.max_hp>lost.scenarios[i].critical.max_hp);
  }
  const unknown=simulate(t,{...sheets,p2:[{...sheets.p2[0],ability:""}]});
  assert.ok(unknown.scenarios.every(s=>s.normal===null&&s.critical===null));
  const vest=simulate(t,sheets,new Map([["rillaboom",{species:"Rillaboom",ability:"Grassy Surge",item:"Assault Vest",nature:"Careful",sp:{spd:32}}]]));
  assert.ok(vest.scenarios.every(s=>s.normal&&s.critical));
  for(let i=0;i<2;i++){
    assert.ok(vest.scenarios[i].normal.max_hp<withSpecs.scenarios[i].normal.max_hp);
    assert.ok(vest.scenarios[i].critical.max_hp<withSpecs.scenarios[i].critical.max_hp);
  }
});
test("Choice Specs and Assault Vest independently compose with reference rounding, stages, critical hits and Unaware",()=>{
  const {Pokemon,Move,Field,calculate}=require("@smogon/calc");
  const {calculateAttackSMSSSV,calculateDefenseSMSSSV}=require("@smogon/calc/dist/mechanics/gen789");
  const {calculateChampions}=require("@smogon/calc/dist/mechanics/champions");
  const {calculateWithOffenseItem}=require("./offense.cjs");
  const {gen}=require("./champions.cjs");
  for(const spa of [-3,-1,0,1,2])for(const spd of [-3,-1,0,1,2])
  for(const [attackerAbility,defenderAbility] of [["No Ability","No Ability"],["Unaware","No Ability"],["No Ability","Unaware"],["No Ability","Shell Armor"]])
  for(const isCrit of [false,true]){
    const a=new Pokemon(gen,"Heatran",{ability:attackerAbility,item:"Choice Specs",nature:"Modest",evs:{spa:31},boosts:{spa}});
    const d=new Pokemon(gen,"Rillaboom",{ability:defenderAbility,item:"Assault Vest",nature:"Careful",evs:{hp:17,spd:19},boosts:{spd}});
    const f=new Field({gameType:"Doubles",defenderSide:{isLightScreen:true}}),m=new Move(gen,"Flamethrower",{isCrit});
    const crit=isCrit&&defenderAbility!=="Shell Armor";
    const attack=calculateAttackSMSSSV(gen,a,d,m,f,{},crit);
    const defense=calculateDefenseSMSSSV(gen,a,d,m,f,{},crit);
    const originalA=a.rawStats.spa,originalD=d.rawStats.spd;
    const result=calculateWithOffenseItem(gen,a,d,m,f);
    assert.ok(result);
    assert.equal(result.attacker.rawStats.spa,attack);
    assert.equal(result.defender.rawStats.spd,defense);
    // Use the independently calculated effective stats as inputs to the
    // pinned Champions engine; compare every roll, not just monotonic ranges.
    const expectedA=a.clone(),expectedD=d.clone();
    expectedA.rawStats.spa=expectedA.stats.spa=attack;expectedA.boosts.spa=0;expectedA.item="";
    expectedD.rawStats.spd=expectedD.stats.spd=defense;expectedD.boosts.spd=0;expectedD.item="";
    assert.deepEqual(result.damage,calculateChampions(gen,expectedA,expectedD,m.clone(),f.clone()).damage);
    assert.equal(a.rawStats.spa,originalA);assert.equal(a.boosts.spa,spa);assert.equal(a.item,"Choice Specs");
    assert.equal(d.rawStats.spd,originalD);assert.equal(d.boosts.spd,spd);assert.equal(d.item,"Assault Vest");
  }
  const a=new Pokemon(gen,"Heatran",{ability:"No Ability",item:"Choice Specs"});
  const d=new Pokemon(gen,"Rillaboom",{ability:"No Ability",item:"Assault Vest"});
  const m=new Move(gen,"Flamethrower"),magic=new Field({isMagicRoom:true});
  assert.deepEqual(calculateWithOffenseItem(gen,a,d,m,magic).range(),calculate(gen,a,d,m,magic).range());
  assert.equal(calculateWithOffenseItem(gen,a,d,m,new Field({isWonderRoom:true})),null);
  const rock=new Pokemon(gen,"Tyranitar",{ability:"No Ability",item:"Assault Vest"});
  assert.equal(calculateWithOffenseItem(gen,a,rock,m,new Field({weather:"Sand"})),null);
  const stacked=new Pokemon(gen,"Heatran",{ability:"Solar Power",item:"Choice Specs"});
  assert.equal(calculateWithOffenseItem(gen,stacked,d,m,new Field({weather:"Sun"})),null);
  const defenseDisabled=new Pokemon(gen,"Rillaboom",{ability:"Klutz",item:"Assault Vest"});
  const onlyChoice=calculateWithOffenseItem(gen,a,defenseDisabled,m,new Field());
  assert.ok(onlyChoice);
  assert.equal(onlyChoice.defender.rawStats.spd,defenseDisabled.rawStats.spd);
});
test("outgoing conditions use preturn item and ability evidence for both participants without full imported stats",()=>{
  const own=mon("Primarina"),foe=mon("Rillaboom");
  const start={p1a:own,p2a:foe};
  const sheets={p1:[{species:"Primarina",item:"Life Orb",ability:"Liquid Voice",moves:["Hyper Voice","Moonblast"]}],
    p2:[{species:"Rillaboom",item:"Assault Vest",ability:"Grassy Surge",moves:[]}]};
  const run=(board=start,teams=sheets,context=ctx())=>analyze({perspective:"p1",sheets:teams,turns:[{turn:1,start:board,start_context:context,events:[]} ]})[0];
  const base=run();const attack=(r,i=0)=>r.choices[0].options[i].targets[0].damage;
  assert.ok(attack(base));assert.equal(attack(base).effective_type,"Water");
  assert.match(attack(base).scenario,/neutral zero-SP\/nature defender, conditional reported item\/ability/);
  const lostAttacker=run({...start,p1a:{...own,observed:{item:""}}});
  assert.ok(attack(lostAttacker,1).max_hp<attack(base,1).max_hp);
  const lostDefender=run({...start,p2a:{...foe,observed:{item:""}}});
  assert.ok(attack(lostDefender,1).max_hp>attack(base,1).max_hp);
  const immune=run({...start,p2a:mon("Vaporeon")},{...sheets,p2:[{species:"Vaporeon",ability:"Water Absorb",item:"",moves:[]}]});
  assert.equal(attack(immune).max_hp,0);
  const unavailable=run(start,sheets,ctx({mechanics_context_complete:false}));assert.equal(attack(unavailable),null);
  const unknown=run({...start,p2a:{...foe,observed:{ability_uncertain:true}}});assert.equal(attack(unknown),null);
});
test("reported Choice Scarf lock and Assault Vest status restriction honor Magic Room",()=>{
  const start={p1a:mon("Rotom-Wash"),p2a:mon("Salamence")};
  const run=(item,context=ctx())=>analyze({perspective:"p1",sheets:{p1:[{species:"Rotom-Wash",item,ability:"Levitate",moves:["Protect","Thunderbolt"]}],p2:[]},
    turns:[{turn:1,start,start_context:context,events:[]}]})[0];
  assert.match(run("Choice Scarf").choices[0].options[1].restriction,/currently locked move/);
  assert.equal(run("Choice Scarf",ctx({field_effects:["Magic Room"]})).choices[0].options[1].restriction,undefined);
  assert.match(run("Assault Vest").choices[0].options[0].restriction,/prevents selecting status/);
  assert.equal(run("Assault Vest",ctx({field_effects:["Magic Room"]})).choices[0].options[0].restriction,undefined);
});

"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pokemon,Field,toID}=require("@smogon/calc");
const {getFinalSpeed}=require("@smogon/calc/dist/mechanics/util");
const {priorityDetail,grounded,priorityPrevention,weatherSpeedDetail,basePriority}=require("./priority.cjs");
const {analyze,speedRange,gen,species,moveData}=require("./review.cjs");
const ctx=(field_effects=[],weather=null)=>({field_effects,weather,side_effects:{p1:[],p2:[]}});
const mon=(s,other={})=>({species:s,hp_fraction:1,boosts:{atk:0,def:0,spa:0,spd:0,spe:0},...other});
const state=(ability,item="")=>({ability,item,ability_source:"observed",item_source:"observed"});
const actor=(slot,s,ability,item="",other={})=>({slot,mon:mon(s,other),dex:species(s),state:state(ability,item)});
const detail=(move,a,c=ctx(),e=[a])=>priorityDetail(moveData(move),a.mon,a.dex,a.state,c,e);
const prevent=(move,a,b,c,e,attack=false)=>priorityPrevention(moveData(move),detail(move,a,c,e),a,b,c,e,attack);
test("Prankster status, ordinary attacks, missing ability and omitted negative priority",()=>{
  const a=actor("p1a","Whimsicott","Prankster");
  assert.equal(detail("Tailwind",a).effective,1);
  assert.equal(detail("Protect",a).effective,5);
  assert.equal(detail("Moonblast",a).effective,0);
  assert.equal(detail("Trick Room",a).effective,-6);
  assert.equal(basePriority(moveData("Trick Room")),-7);
  assert.equal(detail("Roar",a).effective,null);
  assert.equal(detail("Taunt",{...a,state:{ability:null,item:null,ability_source:"unknown"}}).effective,null);
  assert.equal(detail("Tailwind",{...a,state:{ability:"Prankster",ability_source:"uncertain"}}).effective,null);
  assert.equal(gen.abilities.get(toID("Triage")),undefined);
});
test("Gale Wings uses reported full HP, with unknown HP withheld and lower HP unboosted",()=>{
  const a=actor("p1a","Talonflame","Gale Wings");
  assert.equal(detail("Brave Bird",a).effective,1);
  assert.equal(detail("Tailwind",a).effective,1);
  assert.match(detail("Brave Bird",a).notes.join(" "),/reported full HP/);
  assert.equal(detail("Brave Bird",{...a,mon:mon("Talonflame",{hp_fraction:.8})}).effective,0);
  assert.equal(detail("Brave Bird",{...a,mon:mon("Talonflame",{hp_fraction:null})}).effective,null);
});
test("Grassy Glide conditional grounding follows known item/ability and field",()=>{
  const a=actor("p1a","Rillaboom","Grassy Surge");
  const grassy=ctx(["Grassy Terrain"]);
  assert.equal(detail("Grassy Glide",a,grassy).effective,1);
  assert.equal(detail("Grassy Glide",a,ctx()).effective,0);
  const balloon=actor("p1a","Rillaboom","Grassy Surge","Air Balloon");
  assert.equal(detail("Grassy Glide",balloon,grassy).effective,0);
  assert.equal(detail("Grassy Glide",balloon,ctx(["Grassy Terrain","Magic Room"])).effective,1);
  assert.equal(detail("Grassy Glide",balloon,ctx(["Grassy Terrain","Gravity"])).effective,1);
  const unknown=actor("p1a","Rillaboom","Grassy Surge",null);
  assert.equal(detail("Grassy Glide",unknown,grassy).effective,null);
  const flying=actor("p1a","Salamence","Intimidate","Iron Ball");
  assert.equal(grounded(flying.mon,flying.dex,flying.state,ctx()),"grounded");
  assert.equal(grounded(flying.mon,flying.dex,flying.state,ctx(["Magic Room"])),"ungrounded");
  const levitating=actor("p1a","Rotom-Wash","Levitate");
  assert.equal(grounded(levitating.mon,levitating.dex,levitating.state,ctx()),"ungrounded");
});
test("only direct opposing targets get Psychic Terrain, Dark immunity or side ability prevention",()=>{
  const a=actor("p1a","Sneasler","Unburden"),b=actor("p2a","Rillaboom","Grassy Surge");
  const psychic=ctx(["Psychic Terrain"]);
  assert.equal(prevent("Fake Out",a,b,psychic,[a,b],true).status,"blocked");
  const balloon=actor("p2a","Rillaboom","Grassy Surge","Air Balloon");
  assert.equal(prevent("Fake Out",a,balloon,psychic,[a,balloon],true).status,"not_identified");
  assert.equal(prevent("Fake Out",a,{...b,state:state("Grassy Surge",null)},psychic,[a,b],true).status,"uncertain");
  const dark=actor("p2a","Tyranitar","Sand Stream"),prank=actor("p1a","Whimsicott","Prankster");
  assert.equal(prevent("Taunt",prank,dark,ctx(),[prank,dark]).status,"blocked");
  assert.equal(prevent("Tailwind",prank,dark,psychic,[prank,dark]).status,"not_applicable");
  assert.equal(prevent("Helping Hand",prank,dark,psychic,[prank,dark]).status,"not_applicable");
  const armour=actor("p2b","Farigiraf","Armor Tail");
  assert.equal(prevent("Extreme Speed",a,b,ctx(),[a,b,armour],true).status,"blocked");
  const bypass={...a,state:state("Mold Breaker")};
  assert.equal(prevent("Extreme Speed",bypass,b,ctx(),[bypass,b,armour],true).status,"uncertain");
  const ally={...b,slot:"p1b"};
  assert.equal(prevent("Fake Out",a,ally,psychic,[a,ally],true).status,"not_applicable");
  assert.equal(prevent("Hyper Voice",a,b,psychic,[a,b]).status,"not_applicable");
});
test("weather and terrain speed multipliers match pinned final speed under specified state",()=>{
  const cases=[
    ["Venusaur","Chlorophyll",ctx([],"SunnyDay"),{weather:"Sun"}],
    ["Pelipper","Swift Swim",ctx([],"RainDance"),{weather:"Rain"}],
    ["Excadrill","Sand Rush",ctx([],"Sandstorm"),{weather:"Sand"}],
    ["Beartic","Slush Rush",ctx([],"Snowscape"),{weather:"Snow"}],
    ["Raichu-Alola","Surge Surfer",ctx(["Electric Terrain"]),{terrain:"Electric"}]
  ];
  for(const [s,ability,c,f] of cases){
    const a=actor("p1a",s,ability);
    assert.ok(a.dex,"synthetic reference species must exist in pinned catalog");
    const set={sp:{spe:32},nature:"Timid"};
    const ref=new Pokemon(gen,s,{ability,nature:set.nature,evs:set.sp,level:50});
    const range=speedRange(a.mon,a.dex,c,"p1",set,a.state,[a]);
    assert.equal(range.min,getFinalSpeed(gen,ref,new Field(f),{}));
    assert.equal(range.max,range.min);
    assert.equal(weatherSpeedDetail(a.state,c,[a]).multiplier,2);
    if(c.weather){
      const suppress=actor("p2a","Golduck","Cloud Nine");
      assert.equal(weatherSpeedDetail(a.state,c,[a,suppress]).multiplier,1);
    }
  }
});
test("review uses action-time observed priority but turn-start candidate priority; field prevention withholds damage",()=>{
  const p1=mon("Whimsicott",{observed:{ability:"Prankster",item:""}});
  const p2=mon("Talonflame",{observed:{ability:"Gale Wings",item:""}});
  const target=mon("Rillaboom",{observed:{ability:"Grassy Surge",item:""}});
  const start={p1a:p1,p1b:target,p2a:p2};
  const action={...start,p2a:{...p2,hp_fraction:.45}};
  const sheets={p1:[{species:"Whimsicott",moves:["Tailwind","Taunt"]},{species:"Rillaboom",moves:["Grassy Glide","Fake Out"]}],p2:[]};
  const [r]=analyze({perspective:"p1",sheets,turns:[{turn:1,start,start_context:ctx(["Grassy Terrain"]),events:[
    {kind:"move",slot:"p2a",species:"Talonflame",move:"Brave Bird",target_slot:"p1b",move_start:action,move_context:ctx(["Grassy Terrain"])}
  ]}]});
  assert.equal(r.choices[0].options[0].priority_detail.effective,1);
  assert.equal(r.choices[1].options[0].priority_detail.effective,1);
  assert.equal(r.observed_move_order[0].priority_detail.effective,0);
  assert.equal(r.observed_move_order[0].priority_detail.basis,"before observed move");
  assert.equal(r.choices[0].options[0].priority_comparisons[0].effective_comparison,"higher");
  const foe=mon("Rillaboom",{observed:{ability:"Grassy Surge",item:""}});
  const ally=mon("Sneasler",{observed:{ability:"Unburden",item:""}});
  const terrain=ctx(["Psychic Terrain"]);
  const [blocked]=analyze({perspective:"p1",sheets:{p1:[{species:"Sneasler",moves:["Fake Out"]}],p2:[]},
    turns:[{turn:1,start:{p1a:ally,p2a:foe},start_context:terrain,events:[
      {kind:"move",slot:"p2a",species:"Rillaboom",move:"Fake Out",target_slot:"p1a"}
    ]}]});
  assert.equal(blocked.choices[0].options[0].targets[0].priority_prevention.status,"blocked");
  assert.equal(blocked.choices[0].options[0].targets[0].damage,null);
  assert.match(blocked.incoming[0].unavailable,/Priority prevention/);
});
test("reported speed items and Quick Feet use pinned modifier chaining with status and suppression",()=>{
  const cases=[
    ["Jolteon","Quick Feet","Choice Scarf","par"],
    ["Jolteon","Quick Feet","Iron Ball","brn"],
    ["Rotom-Wash","Levitate","Choice Scarf","par"],
    ["Rotom-Wash","Levitate","Iron Ball",null],
    ["Sneasler","Unburden","",null]
  ];
  for(const [s,ability,item,status] of cases)for(const stage of [-2,0,1])for(const tailwind of [false,true])for(const magic of [false,true]){
    const a=actor("p1a",s,ability,item,{status,boosts:{spe:stage}});
    a.state.unburden=ability==="Unburden";
    const c=ctx(magic?["Magic Room"]:[]);if(tailwind)c.side_effects.p1.push("Tailwind");
    for(const sp of [0,17,32]){
      const set={sp:{spe:sp},nature:"Timid"};
      const ref=new Pokemon(gen,s,{ability,item:magic?"":item,abilityOn:a.state.unburden,status:status||"",boosts:{spe:stage},nature:set.nature,evs:set.sp,level:50});
      const actual=speedRange(a.mon,a.dex,c,"p1",set,a.state,[a]);
      const expected=getFinalSpeed(gen,ref,new Field({isMagicRoom:magic}),{isTailwind:tailwind});
      if(expected===999&&actual===null)continue; // extreme cap unverified in Champions
      assert.deepEqual(actual,{min:expected,max:expected},JSON.stringify([s,item,status,stage,tailwind,magic,sp]));
    }
  }
  const a=actor("p1a","Jolteon","Quick Feet","Choice Scarf",{status:"par"});
  const modifiers=require("./priority.cjs").conditionalSpeedModifiers(a.mon,a.state,ctx(),"p1",[a]);
  assert.deepEqual(modifiers.modifiers,[{name:"Quick Feet",multiplier:1.5},{name:"Choice Scarf",multiplier:1.5}]);
  const unknown={...a.state,ability:null,ability_source:"unknown"};
  assert.equal(speedRange(a.mon,a.dex,ctx(),"p1",null,unknown,[a]),null);
  assert.equal(speedRange(a.mon,a.dex,{...ctx(),mechanics_context_complete:false},"p1",null,a.state,[a]),null);
});

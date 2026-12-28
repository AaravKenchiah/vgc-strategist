"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {parseTeam,matchTeam}=require("./team.cjs");
const {analyze}=require("./review.cjs");
const set=(name,ability,moves,extra="")=>name+"\nAbility: "+ability+"\n"+(extra||"EVs: 2 HP / 32 Atk / 32 Spe\nAdamant Nature")+"\n"+moves.map(m=>"- "+m).join("\n");
const team=[
  set("Nickname (Incineroar) (M) @ Life Orb","Intimidate",["Fake Out","Flare Blitz","Protect","Close Combat"]),
  set("Rillaboom","Grassy Surge",["Wood Hammer","Protect","Fake Out","U-turn"]),
  set("Garchomp","Rough Skin",["Earthquake","Protect","Dragon Claw","Rock Slide"]),
  set("Rotom-Wash","Levitate",["Hydro Pump","Thunderbolt","Protect","Volt Switch"]),
  set("Gardevoir","Trace",["Moonblast","Psychic","Protect","Dazzling Gleam"]),
  set("Talonflame","Gale Wings",["Brave Bird","Flare Blitz","Protect","Tailwind"]),
].join("\n\n");
test("Showdown export supports nicknames, forms, item, nature and Champions points",()=>{
  const rows=parseTeam(team.replaceAll("EVs:","SPs:"));
  assert.equal(rows.length,6);
  assert.equal(rows[0].species,"Incineroar");
  assert.equal(rows[0].gender,"M");
  assert.equal(rows[0].item,"Life Orb");
  assert.equal(rows[0].ability,"Intimidate");
  assert.deepEqual(rows[0].sp,{hp:2,atk:32,def:0,spa:0,spd:0,spe:32});
  assert.equal(rows[0].stats.atk,183);
  assert.equal(rows[0].stats.spe,112);
  assert.equal(rows[3].species,"Rotom-Wash");
  assert.equal(rows[1].item,"");
  assert.equal(parseTeam(team.replace("EVs: 2 HP / 32 Atk / 32 Spe\n",""))[0].sp,null);
});
test("reject conventional EVs, duplicate entries, invalid SP budget, unknown moves, and incomplete sets",()=>{
  for(const bad of [
    team.replace("32 Atk","252 Atk"),
    team.replace("2 HP","3 HP"),
    team.replace("2 HP / 32 Atk","2 HP / 2 HP / 32 Atk"),
    team.replace("Flare Blitz","Invalid move"),
    team.replace("Flare Blitz","Fake Out"),
    team.replace("Nickname (Incineroar) (M)","Rillaboom"),
    team.replace("- Close Combat",""),
    team.replace("Adamant Nature","Invalid Nature"),
    team.replace("Ability: Intimidate","Ability: Unknown Ability"),
    team.replace("Adamant Nature","Adamant Nature\nIVs: 0 Spe"),
    "Not a team",
  ])assert.throws(()=>parseTeam(bad));
});
test("roster match is order-independent, rejects wrong side and OTS disagreement",()=>{
  const rows=parseTeam(team);
  const sheet=rows.map(m=>({species:m.species,moves:m.moves,item:m.item,ability:m.ability})).reverse();
  assert.equal(matchTeam(rows,sheet).size,6);
  assert.throws(()=>matchTeam(rows,[...sheet.slice(0,5),{species:"Salamence"}]),/does not match/);
  assert.throws(()=>matchTeam(rows,sheet.map((m,i)=>i===0?{...m,moves:["Protect"]}:m)),/conflict/);
  assert.throws(()=>matchTeam(rows,sheet.map((m,i)=>i===5?{...m,item:"Focus Sash"}:m)),/conflict/);
});
test("imported set offers four moves at turn one and uses supplied stats; opponent remains unknown",()=>{
  const rows=parseTeam(team),sheet=rows.map(m=>({species:m.species,moves:[]}));
  const mon=species=>({species,boosts:{atk:0,def:0,spa:0,spd:0,spe:0}});
  const input={perspective:"p1",sheets:{p1:sheet,p2:[{species:"Salamence",moves:[]}]},turns:[{turn:1,start:{p1a:mon("Incineroar"),p2a:mon("Salamence")},events:[{kind:"move",slot:"p1a",species:"Incineroar",move:"Flare Blitz"}],start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}}]};
  const [baseline]=analyze(input),[r]=analyze({...input,team});
  assert.equal(r.choices[0].options.length,4);
  assert.ok(r.choices[0].options.every(o=>o.source==="imported team"));
  assert.equal(r.boards[0].speed.min,112);
  assert.equal(r.boards[0].speed.max,112);
  assert.equal(r.boards[1].imported_set,undefined);
  const damage=r.choices[0].options.find(m=>m.name==="Flare Blitz").targets[0].damage;
  assert.equal(damage.scenario,"Imported attacker stats, conditional item/ability vs neutral opponent; unknown item/ability treated as neutral, full-HP mechanics");
  assert.ok(damage.min>baseline.choices[0].options[0].targets[0].damage.min);
});
test("M-D supplement accepts new item and species, tolerates blank lines inside a set",()=>{
  const patched=team.replace("Rillaboom\nAbility: Grassy Surge","Rillaboom @ Assault Vest\nAbility: Grassy Surge\n\n")
    .replace("Garchomp\nAbility: Rough Skin","Heatran @ Shuca Berry\nAbility: Flash Fire")
    .replace("- Earthquake\n- Protect\n- Dragon Claw\n- Rock Slide","- Magma Storm\n- Protect\n- Earth Power\n- Substitute");
  const rows=parseTeam(patched);
  assert.equal(rows.length,6);
  assert.equal(rows[1].item,"Assault Vest");
  assert.equal(rows[2].species,"Heatran");
  assert.equal(rows[2].stats.hp,168);
  assert.equal(rows[2].moves[0],"Magma Storm");
  assert.throws(()=>parseTeam(patched.replace("Assault Vest","Unknown item")),/Unknown held item/);
});
test("Assault Vest status restriction follows observed item state",()=>{
  const text=team.replace("Rillaboom\nAbility: Grassy Surge","Rillaboom @ Assault Vest\nAbility: Grassy Surge");
  const sheet=parseTeam(text).map(m=>({species:m.species,moves:[]}));
  const mon=(species,observed)=>({species,observed,boosts:{atk:0,def:0,spa:0,spd:0,spe:0}});
  const t=(turn,observed)=>({turn,start:{p1a:mon("Rillaboom",observed),p2a:mon("Salamence")},events:[],start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}});
  const r=analyze({perspective:"p1",sheets:{p1:sheet,p2:[]},team:text,turns:[t(1,{}),t(2,{item:"",item_lost_this_entry:true})]});
  assert.match(r[0].choices[0].options.find(o=>o.name==="Protect").restriction,/prevents selecting/);
  assert.equal(r[1].choices[0].options.find(o=>o.name==="Protect").restriction,undefined);
});

"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {buildActionEvidence,MODE}=require("./action_evidence.cjs");
const mon=(species,extra={})=>({species,hp_fraction:1,fainted:false,boosts:{atk:0,def:0,spa:0,spd:0,spe:0},...extra});
const ctx=(field_effects=[])=>({weather:null,field_effects,side_effects:{p1:[],p2:[]}});
const turn=(n,start,events=[],c=ctx())=>({turn:n,start,start_context:c,events});
const board={p1a:mon("Arcanine-Hisui"),p2a:mon("Salamence"),p2b:mon("Primarina")};
const sheets={p1:[{species:"Arcanine-Hisui",moves:["Extreme Speed","Protect","Head Smash","Flare Blitz"],item:"",ability:"Intimidate"}],
  p2:[{species:"Salamence",moves:["Dragon Claw"],item:"",ability:"Intimidate"},
    {species:"Primarina",moves:["Protect"],item:"",ability:"Liquid Voice"}]};
const actor=(r,slot)=>r.actors.find(x=>x.slot===slot);
const actions=(r,slot,kind)=>actor(r,slot).actions.filter(x=>x.kind===kind);
const move=(slot,species,move,target_slot)=>({kind:"move",slot,species,move,target_slot});
test("preturn candidates include both sides, directed own-target Protect, unsupported known moves, no invented hidden moves",()=>{
  const r=buildActionEvidence(turn(1,board),sheets,new Map(),"p1");
  assert.equal(r.available,true);assert.equal(r.mode,MODE);
  assert.deepEqual(r.actors.map(x=>x.slot),["p1a","p2a","p2b"]);
  assert.deepEqual(actions(r,"p1a","attack").map(x=>[x.move,x.target_slot,x.status]),
    [["Extreme Speed","p2a","conditional"],["Extreme Speed","p2b","conditional"]]);
  assert.deepEqual(actions(r,"p1a","protect").map(x=>[x.target_slot,x.status]),[["p1a","conditional"]]);
  assert.equal(actor(r,"p1a").unsupported_moves.length,2);
  assert.match(actor(r,"p1a").actions[0].reasons.join(" "),/PP/);
  assert.deepEqual(actions(r,"p2a","attack").map(x=>x.target_slot),["p1a"]);
});
test("closed-sheet hidden moves appear only after strictly earlier reveal; never touch current or future event getters",()=>{
  const empty={p1:[{species:"Arcanine-Hisui",moves:[],item:null,ability:null}],p2:[]};
  const t1=turn(1,board,[move("p1a","Arcanine-Hisui","Extreme Speed","p2a")]);
  const t2=turn(2,board);
  Object.defineProperty(t2,"events",{get(){throw new Error("current events accessed");}});
  const future={turn:3,get events(){throw new Error("future events accessed");}};
  const before=buildActionEvidence(turn(1,board,[move("p1a","Arcanine-Hisui","Extreme Speed","p2a")]),empty,new Map(),"p1");
  assert.equal(before.available,false);
  const withSuffix=buildActionEvidence(t2,empty,new Map(),"p1",[t1,t2,future]);
  const prefix=buildActionEvidence(t2,empty,new Map(),"p1",[t1]);
  assert.deepEqual(withSuffix,prefix);
  assert.equal(actions(prefix,"p1a","attack")[0].source,"earlier observed");
  assert.equal(actions(prefix,"p1a","attack")[0].status,"conditional");
  assert.match(actions(prefix,"p1a","attack")[0].reasons.join(" "),/Unknown held item/);
});
test("validated import overrides sheet; observed Choice lock withheld or item loss restores conditional candidate",()=>{
  const imported=new Map([["arcaninehisui",{species:"Arcanine-Hisui",moves:["Extreme Speed","Protect","Head Smash","Flare Blitz"],item:"Choice Band",ability:"Intimidate"}]]);
  const r=buildActionEvidence(turn(1,board),{...sheets,p1:[]},imported,"p1");
  assert.equal(actions(r,"p1a","attack")[0].source,"imported team");
  assert.ok(actor(r,"p1a").actions.every(x=>x.status==="unsupported"));
  assert.match(actor(r,"p1a").actions[0].reasons.join(" "),/Choice/);
  const lost={...board,p1a:mon("Arcanine-Hisui",{observed:{item:"",item_lost_this_entry:true}})};
  assert.equal(actions(buildActionEvidence(turn(1,lost),sheets,imported,"p1"),"p1a","attack")[0].status,"conditional");
  const observedChoice={...board,p1a:mon("Arcanine-Hisui",{observed:{item:"Choice Scarf"}})};
  assert.equal(actions(buildActionEvidence(turn(1,observedChoice),sheets,new Map(),"p1"),"p1a","attack")[0].status,"unsupported");
});
test("Assault Vest blocks Protect only when supported active state; loss/Magic Room disable",()=>{
  const av={...sheets,p1:[{...sheets.p1[0],item:"Assault Vest"}]};
  const r=buildActionEvidence(turn(1,board),av,new Map(),"p1");
  assert.equal(actions(r,"p1a","protect")[0].status,"blocked");
  assert.equal(actions(r,"p1a","attack")[0].status,"conditional");
  const magic=buildActionEvidence(turn(1,board,[],ctx(["Magic Room"])),av,new Map(),"p1");
  assert.equal(actions(magic,"p1a","protect")[0].status,"conditional");
  const uncertain={...board,p1a:mon("Arcanine-Hisui",{observed:{ability_uncertain:true,item:"Assault Vest"}})};
  assert.equal(actions(buildActionEvidence(turn(1,uncertain),av,new Map(),"p1"),"p1a","protect")[0].status,"unsupported");
});
test("earlier suspected restrictions withhold candidates, do not assume success; explicit re-entry resets",()=>{
  const prior=turn(1,board,[move("p2a","Salamence","Encore","p1a")]);
  const r=buildActionEvidence(turn(2,board),sheets,new Map(),"p1",[prior]);
  assert.ok(actor(r,"p1a").actions.every(x=>x.status==="unsupported"));
  assert.match(actor(r,"p1a").actions[0].reasons.join(" "),/Encore/);
  const taunt=turn(1,board,[move("p2a","Salamence","Taunt","p1a")]);
  const t=buildActionEvidence(turn(2,board),sheets,new Map(),"p1",[taunt]);
  assert.equal(actions(t,"p1a","protect")[0].status,"unsupported");
  assert.equal(actions(t,"p1a","attack")[0].status,"conditional");
  const switched=turn(1,board,[...prior.events,{kind:"entry",slot:"p1a",species:"Sneasler",hp_fraction:1},
    {kind:"entry",slot:"p1a",species:"Arcanine-Hisui",hp_fraction:.9}]);
  assert.equal(actions(buildActionEvidence(turn(2,board),sheets,new Map(),"p1",[switched]),"p1a","attack")[0].status,"conditional");
});
test("conditional direct priority prevention, unknown suppression and sleep/freeze fail closed",()=>{
  const psychic={...board,p1a:mon("Arcanine-Hisui",{observed:{item:"",ability:"Intimidate"}}),
    p2a:mon("Salamence",{observed:{item:"Iron Ball",ability:"Intimidate"}}),
    p2b:mon("Primarina",{observed:{item:"",ability:"Liquid Voice"}})};
  const r=buildActionEvidence(turn(1,psychic,[],ctx(["Psychic Terrain"])),sheets,new Map(),"p1");
  assert.ok(actions(r,"p1a","attack").every(x=>x.status==="blocked"));
  const slp={...board,p1a:mon("Arcanine-Hisui",{status:"slp"})};
  assert.ok(actor(buildActionEvidence(turn(1,slp),sheets,new Map(),"p1"),"p1a").actions.every(x=>x.status==="unsupported"));
});
test("reserve candidates require prior explicit living switch-out, not preview-only, fainted or still active",()=>{
  const team={p1:[...sheets.p1,{species:"Sneasler",moves:[],ability:"Unburden",item:""},{species:"Rillaboom",moves:[]}],p2:sheets.p2};
  const earlier=turn(1,board,[{kind:"damage",slot:"p1a",species:"Arcanine-Hisui",hp_fraction:.45},
    {kind:"entry",slot:"p1a",species:"Sneasler",hp_fraction:1}]);
  const current={...board,p1a:mon("Sneasler")};
  const r=buildActionEvidence(turn(2,current),team,new Map(),"p1",[earlier]);
  assert.deepEqual(actions(r,"p1a","switch").map(x=>[x.entrant_species,x.status]),[["Arcanine-Hisui","conditional"]]);
  assert.equal(actor(r,"p1a").reserve_evidence[0].hp_fraction,.45);
  const dead=turn(1,board,[{kind:"faint",slot:"p1a",species:"Arcanine-Hisui"},earlier.events[1]]);
  assert.equal(actions(buildActionEvidence(turn(2,current),team,new Map(),"p1",[dead]),"p1a","switch").length,0);
  assert.equal(actions(buildActionEvidence(turn(2,current),team,new Map(),"p1",[turn(1,board)]),"p1a","switch").length,0);
  assert.equal(actions(buildActionEvidence(turn(3,current),team,new Map(),"p1",[earlier]),"p1a","switch").length,0);
});
test("form changes and trapping uncertainty do not invent stable switch eligibility",()=>{
  const team={p1:[{species:"Salamence",moves:[]},{species:"Sneasler",moves:[]}],p2:sheets.p2};
  const opening={...board,p1a:mon("Salamence")};
  const change=turn(1,opening,[{kind:"form_change",slot:"p1a",species:"Salamence-Mega"},
    {kind:"entry",slot:"p1a",species:"Sneasler",hp_fraction:1}]);
  const current={...board,p1a:mon("Sneasler")};
  assert.equal(actions(buildActionEvidence(turn(2,current),team,new Map(),"p1",[change]),"p1a","switch").length,0);
  const sw=turn(1,opening,[{kind:"entry",slot:"p1a",species:"Sneasler",hp_fraction:1},
    move("p2a","Salamence","Mean Look","p1a")]);
  const r=buildActionEvidence(turn(2,current),team,new Map(),"p1",[sw]);
  assert.equal(actions(r,"p1a","switch")[0].status,"unsupported");
  assert.match(actions(r,"p1a","switch")[0].reasons.join(" "),/trapping/);
});
test("reserve status is strictly earlier, with latest observed status mutation and unknown entry withheld",()=>{
  const team={p1:[...sheets.p1,{species:"Sneasler",moves:[]}],p2:sheets.p2};
  const opening={...board,p1a:mon("Arcanine-Hisui",{status:null})};
  const earlier=turn(1,opening,[{kind:"status",slot:"p1a",species:"Arcanine-Hisui",status:"brn"},
    {kind:"entry",slot:"p1a",species:"Sneasler",hp_fraction:1}]);
  const current={...board,p1a:mon("Sneasler")};
  const r=buildActionEvidence(turn(2,current),team,new Map(),"p1",[earlier]);
  assert.equal(actor(r,"p1a").reserve_evidence[0].last_known_status,"brn");
  const r2=buildActionEvidence(turn(2,current),team,new Map(),"p1",[turn(1,opening,[...earlier.events.slice(0,1),
    {kind:"status",slot:"p1a",species:"Arcanine-Hisui",status:null},earlier.events[1]])]);
  assert.equal(actor(r2,"p1a").reserve_evidence[0].last_known_status,null);
});

test("new fixed-hit moves are source-bound and optional secondaries explicitly conditioned off",()=>{
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Kowtow Cleave","Moonblast","Flare Blitz","Protect"]}]};
  const r=buildActionEvidence(turn(1,board),ss,new Map(),"p1");
  const attacks=actions(r,"p1a","attack");
  assert.equal(attacks.length,4);
  assert.ok(attacks.every(a=>a.status==="conditional"));
  assert.ok(attacks.filter(a=>a.move==="Moonblast").every(a=>a.reasons.some(x=>x.includes("no-secondary-effect"))));
  assert.equal(actor(r,"p1a").unsupported_moves[0].move,"Flare Blitz");
});
test("incomplete persistent context retains candidates but withholds conditional comparisons",()=>{
  const c={...ctx(["Psychic Terrain"]),mechanics_context_complete:false,mechanics_context_gaps:["unknown_field_effect"]};
  const r=buildActionEvidence(turn(1,board,[],c),sheets,new Map(),"p1");
  assert.ok(r.actors.length);
  for(const a of r.actors)for(const x of a.actions){
    assert.equal(x.status,"unsupported");assert.match(x.reasons.join(" "),/persistent-effect context is incomplete/);
  }
});
test("opponent-only spread move appears once for all targets; allied-target spread withheld",()=>{
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Rock Slide","Hyper Voice","Surf"]}]};
  const r=buildActionEvidence(turn(1,board),ss,new Map(),"p1");
  const attacks=actions(r,"p1a","attack");
  assert.equal(attacks.length,2);
  assert.ok(attacks.every(a=>a.status==="conditional"&&a.target_slot===undefined));
  assert.ok(attacks.every(a=>JSON.stringify(a.target_slots)===JSON.stringify(["p2a","p2b"])));
  assert.ok(attacks.find(a=>a.move==="Rock Slide").reasons.some(x=>x.includes("no-secondary-effect")));
  assert.deepEqual(actor(r,"p1a").unsupported_moves.map(m=>m.move).sort(),["Surf"]);
});
test("guaranteed Sp. Atk drop spread moves stay outside the joint allowlist",()=>{
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Snarl","Protect"]}]};
  const r=buildActionEvidence(turn(1,board),ss,new Map(),"p1");
  assert.equal(actions(r,"p1a","attack").length,0);
  assert.deepEqual(actor(r,"p1a").unsupported_moves.map(m=>m.move),["Snarl"]);
});
test("Electroweb is a neutral Speed-drop spread candidate and Snarl remains excluded",()=>{
  const staged=Object.fromEntries(Object.entries(board).map(([slot,m])=>[slot,{...m,boosts:{...m.boosts,accuracy:0,evasion:0}}]));
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Electroweb","Snarl","Protect"]}]};
  const r=buildActionEvidence(turn(1,staged),ss,new Map(),"p1");
  const web=actions(r,"p1a","attack").find(a=>a.move==="Electroweb");
  assert.equal(web?.status,"conditional",web?.reasons?.join(","));
  assert.equal(web.conditional_priority,0);
  assert.deepEqual(web.target_slots,["p2a","p2b"]);
  assert.ok(!web.reasons.some(x=>x.includes("no-secondary")));
  assert.deepEqual(actor(r,"p1a").unsupported_moves.map(m=>m.move),["Snarl"]);
});
test("Aura Sphere is a fixed direct joint candidate without optional secondary branches",()=>{
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Aura Sphere","Protect"]}]};
  const r=buildActionEvidence(turn(1,board),ss,new Map(),"p1");
  const aura=actions(r,"p1a","attack").find(a=>a.move==="Aura Sphere");
  assert.equal(aura?.status,"conditional");
  assert.ok(!aura?.reasons.some(x=>x.includes("no-secondary-effect")));
});
test("allied-target spread moves remain outside the opponent-only allowlist",()=>{
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Bulldoze","Protect"]}]};
  const r=buildActionEvidence(turn(1,board),ss,new Map(),"p1");
  assert.deepEqual(actor(r,"p1a").unsupported_moves.map(m=>m.move),["Bulldoze"]);
  assert.equal(actions(r,"p1a","attack").length,0);
});
test("Fake Out opening-turn candidate requires source and withholds uncertain later entry age",()=>{
  const ss={...sheets,p1:[{...sheets.p1[0],moves:["Fake Out","Protect","Head Smash"]}]};
  const first=buildActionEvidence(turn(1,board),ss,new Map(),"p1");
  const fake=actions(first,"p1a","attack").filter(x=>x.move==="Fake Out");
  assert.equal(fake.length,2);
  assert.ok(fake.every(a=>a.status==="conditional"&&a.opening_entry===true&&a.conditional_flinch));
  const later=buildActionEvidence(turn(2,board),ss,new Map(),"p1",[turn(1,board,[])]);
  const subsequent=actions(later,"p1a","attack").filter(x=>x.move==="Fake Out");
  assert.ok(subsequent.every(x=>x.status==="unsupported"&&x.opening_entry===undefined));
});
test("Fake Out later entry requires strict preceding switch or end replacement evidence, not future/current action",()=>{
  const ss={p1:[...sheets.p1,{species:"Sneasler",moves:["Fake Out","Protect"],ability:"Unburden",item:""}],p2:sheets.p2};
  const current={...board,p1a:mon("Sneasler")};
  const entry={kind:"entry",slot:"p1a",species:"Sneasler",hp_fraction:1,forced_drag:false};
  const enemyMove=move("p2a","Salamence","Dragon Claw","p1a");
  const faint={kind:"faint",slot:"p1a",species:"Arcanine-Hisui"};
  const now=turn(2,current);
  Object.defineProperty(now,"events",{get(){throw Error("must not read current events");}});
  const future={turn:3,get events(){throw Error("must not read future events");}};
  const qualifies=(events,extra=[])=>actions(buildActionEvidence(now,ss,new Map(),"p1",[turn(1,board,events),...extra]),"p1a","attack").filter(x=>x.move==="Fake Out");
  for(const earlier of [[entry,enemyMove],[enemyMove,faint,entry]]){
    const candidates=qualifies(earlier);
    assert.equal(candidates.length,2);
    assert.ok(candidates.every(a=>a.status==="conditional"&&a.first_action_entry&&a.entry_evidence==="recorded replacement"&&a.entry_turn===2&&!a.opening_entry));
    assert.deepEqual(qualifies(earlier,[now,future]),candidates);
  }
  const bad=[[],[{...entry,forced_drag:true}],[{...entry,forced_drag:undefined}],[enemyMove,entry,enemyMove],
    [entry,move("p1a","Sneasler","Protect","p1a")],
    [entry,{kind:"signal",slot:"p1a",species:"Sneasler",signal:"cant"}],
    [entry,{kind:"form_change",slot:"p1a",species:"Sneasler"}],
    [entry,{kind:"position_swap",slot:"p1a",other_slot:"p1b"}],
    [entry,{...entry,species:"Arcanine-Hisui"},entry],
    [enemyMove,{...faint,species:"Salamence"},entry]];
  for(const e of bad)assert.ok(qualifies(e).every(x=>x.status==="unsupported"&&!x.first_action_entry),JSON.stringify(e));
  const missing=buildActionEvidence(turn(3,current),ss,new Map(),"p1",[turn(2,board,[entry])]);
  assert.ok(actions(missing,"p1a","attack").filter(x=>x.move==="Fake Out").every(x=>x.status==="unsupported"));
});
test("prior observed Fake Out can qualify after a distinct later re-entry; old entry never qualifies",()=>{
  const firstBoard={...board,p1a:mon("Sneasler")};
  const entry=(species)=>({kind:"entry",slot:"p1a",species,hp_fraction:1,forced_drag:false});
  const ss={p1:[{species:"Sneasler",moves:[],item:"",ability:"Unburden"},{...sheets.p1[0]}],p2:sheets.p2};
  const p1=turn(1,firstBoard,[move("p1a","Sneasler","Fake Out","p2a")]);
  const p2=turn(2,firstBoard,[entry("Arcanine-Hisui")]);
  const p3=turn(3,board,[entry("Sneasler")]);
  const result=buildActionEvidence(turn(4,firstBoard),ss,new Map(),"p1",[p1,p2,p3]);
  const fake=actions(result,"p1a","attack").filter(x=>x.move==="Fake Out");
  assert.equal(fake.length,2);
  assert.ok(fake.every(x=>x.status==="conditional"&&x.source==="earlier observed"&&x.entry_turn===4));
  const stale=buildActionEvidence(turn(5,firstBoard),ss,new Map(),"p1",[p1,p2,p3,turn(4,firstBoard)]);
  assert.ok(actions(stale,"p1a","attack").filter(x=>x.move==="Fake Out").every(x=>x.status==="unsupported"&&!x.first_action_entry));
});
test("Helping Hand evidence uses only preturn living ally; restrictions, unknown context and modified Tailwind are explicit",()=>{
  const b={...board,p1a:mon("Whimsicott"),p1b:mon("Rillaboom")};
  const ss={p1:[{species:"Whimsicott",moves:["Helping Hand","Tailwind","Protect"],item:"",ability:"Prankster"},{species:"Rillaboom",moves:["Wood Hammer","Protect"],ability:"Grassy Surge",item:""}],p2:sheets.p2};
  const run=(start=b,team=ss,c=ctx(),prior=[])=>buildActionEvidence(turn(prior.length+1,start,[],c),team,new Map(),"p1",prior);
  const hh=r=>actions(r,"p1a","support").filter(x=>x.move==="Helping Hand");
  assert.deepEqual(hh(run()).map(x=>[x.move,x.target_slot,x.status]),[["Helping Hand","p1b","conditional"]]);
  assert.match(hh(run())[0].reasons.join(" "),/1.5× ally attack-power modifier/);
  assert.equal(actions(run(),"p1a","support").find(x=>x.move==="Tailwind").status,"unsupported");
  assert.equal(hh(run({...b,p1b:mon("Rillaboom",{hp_fraction:0,fainted:true})})).length,0);
  const av={...ss,p1:[{...ss.p1[0],item:"Assault Vest"},ss.p1[1]]};
  assert.equal(hh(run(b,av))[0].status,"blocked");
  assert.equal(hh(run(b,av,ctx(["Magic Room"])))[0].status,"conditional");
  const prior=turn(1,b,[move("p2a","Salamence","Taunt","p1a")]);
  assert.equal(hh(run(b,ss,ctx(),[prior]))[0].status,"unsupported");
  assert.equal(hh(run(b,ss,{...ctx(),mechanics_context_complete:false}))[0].status,"unsupported");
  assert.equal(hh(run({...b,p1b:mon("Rillaboom",{observed:{ability_uncertain:true}})}))[0].status,"unsupported");
  assert.equal(hh(run({...b,p1b:mon("Rillaboom",{observed:{ability:"Good as Gold"}})}))[0].status,"unsupported");
  assert.equal(hh(run({...b,p1a:mon("Whimsicott",{status:"slp"})}))[0].status,"unsupported");
  assert.equal(hh(run({...b,p1a:mon("Whimsicott",{status:"untracked"})}))[0].status,"unsupported");
  const par=hh(run({...b,p1a:mon("Whimsicott",{status:"par"})}))[0];
  assert.equal(par.status,"conditional");assert.match(par.reasons.join(" "),/no branch odds asserted/);
});
test("Tailwind is a strictly preturn side-target support candidate, ordinary priority only",()=>{
  const b={...board,p1a:mon("Salamence"),p1b:mon("Rillaboom"),p2a:mon("Talonflame")};
  const ss={p1:[{species:"Salamence",moves:["Tailwind","Protect"],item:"",ability:"Intimidate"},
    {species:"Rillaboom",moves:["Protect"],item:"",ability:"Grassy Surge"}],
    p2:[{species:"Talonflame",moves:["Tailwind"],item:"",ability:"Flame Body"},sheets.p2[1]]};
  const run=(start=b,team=ss,c=ctx(),prior=[])=>buildActionEvidence(turn(prior.length+1,start,[],c),team,new Map(),"p1",prior);
  const tw=(r,slot="p1a")=>actions(r,slot,"support").find(x=>x.move==="Tailwind");
  const a=tw(run());
  assert.deepEqual([a.kind,a.target_side,a.source,a.status],["support","p1","team sheet","conditional"]);
  assert.equal(a.target_slot,undefined);assert.equal(a.target_slots,undefined);
  assert.match(a.reasons.join(" "),/remaining unacted allies/);
  assert.equal(tw(run(),"p2a").target_side,"p2");
  const active={...ctx(),side_effects:{p1:["Tailwind"],p2:[]}};
  assert.equal(tw(run(b,ss,active)).status,"unsupported");
  assert.equal(tw(run(b,ss,active),"p2a").status,"conditional");
  const malformed={...ctx(),side_effects:{p2:[]}};
  assert.match(tw(run(b,ss,malformed)).reasons.join(" "),/side\/field context/);
  assert.equal(tw(run(b,ss,{...ctx(),mechanics_context_complete:false})).status,"unsupported");
  const av={...ss,p1:[{...ss.p1[0],item:"Assault Vest"},ss.p1[1]]};
  assert.equal(tw(run(b,av)).status,"blocked");
  assert.equal(tw(run(b,av,ctx(["Magic Room"]))).status,"conditional");
  const taunt=turn(1,b,[move("p2a","Talonflame","Taunt","p1a")]);
  assert.equal(tw(run(b,ss,ctx(),[taunt])).status,"unsupported");
  for(const status of ["slp","frz","untracked"])
    assert.equal(tw(run({...b,p1a:mon("Salamence",{status})})).status,"unsupported");
  const par=tw(run({...b,p1a:mon("Salamence",{status:"par"})}));
  assert.equal(par.status,"conditional");assert.match(par.reasons.join(" "),/no branch odds/);
  const unknownHp=tw(run({...b,p1a:mon("Salamence",{hp_fraction:null})}));
  assert.equal(unknownHp.status,"unsupported");
  for(const ability of ["Prankster","Gale Wings",null]){
    const team={...ss,p1:[{...ss.p1[0],ability},ss.p1[1]]};
    assert.equal(tw(run(b,team)).status,"unsupported");
  }
  const hidden={...ss,p1:[{...ss.p1[0],moves:[]},ss.p1[1]]};
  const earlier=turn(1,b,[move("p1a","Salamence","Tailwind")]);
  const current=turn(2,b);
  Object.defineProperty(current,"events",{get(){throw new Error("current Tailwind event accessed");}});
  const future={turn:3,get events(){throw new Error("future Tailwind event accessed");}};
  const reveal=buildActionEvidence(current,hidden,new Map(),"p1",[earlier,current,future]);
  assert.deepEqual(reveal,buildActionEvidence(current,hidden,new Map(),"p1",[earlier]));
  assert.equal(tw(reveal).source,"earlier observed");
  assert.equal(tw(buildActionEvidence(earlier,hidden,new Map(),"p1")),undefined);
  const imported=new Map([["salamence",{species:"Salamence",moves:["Tailwind"],ability:"Intimidate",item:""}]]);
  assert.equal(tw(buildActionEvidence(turn(1,b),hidden,imported,"p1")).source,"imported team");
});

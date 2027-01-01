"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {compareJointActions,MODE,LIMITS}=require("./joint_actions.cjs");
const mon=(id,side,slot,hp,speed,max_hp=100)=>({id,side,slot,hp,max_hp,speed:typeof speed==="number"?{min:speed,max:speed}:speed});
const atk=(slot,move,target_slot,damage_by_target,effective_priority=0)=>({kind:"attack",eligible:true,slot,move,target_slot,damage_by_target,effective_priority});
const guard=(slot,success_outcomes=[true])=>({kind:"protect",eligible:true,slot,effective_priority:4,success_outcomes});
const swap=(slot,entrant_id)=>({kind:"switch",eligible:true,slot,entrant_id});
const choice=(id,...actions)=>({id,actions});
const input=(roster,own_choices,opponent_choices,extra={})=>({mode:MODE,perspective:"p1",trick_room:false,fixed_effects_confirmed:true,roster,own_choices,opponent_choices,...extra});
const hp=(r,id)=>r.remaining_hp.find(x=>x.id===id).hp;
const testRoster=()=>[mon("a","p1","p1a",55,180),mon("b","p1","p1b",100,150),mon("c","p2","p2a",90,110),mon("d","p2","p2b",100,90),mon("e","p1",null,100),mon("f","p2",null,100)];
const hit=(s="p1a",recipient="c")=>atk(s,"Dragon Claw","p2a",{[recipient]:[75]});
test("paired choices are evaluated against the same explicit opponent responses without ranking",()=>{
  const s=input(testRoster(),[
    choice("attack",hit(),atk("p1b","Power Gem","p2a",{c:[40,50]})),
    choice("protect",guard("p1a"),atk("p1b","Power Gem","p2a",{c:[40,50]}))
  ],[
    choice("target-a",atk("p2a","Extreme Speed","p1a",{a:[55]},2),guard("p2b")),
    choice("target-b",atk("p2a","Extreme Speed","p1b",{b:[100]},2),guard("p2b"))
  ]);
  const r=compareJointActions(s);assert.equal(r.available,true);assert.equal(r.profile_count,4);
  assert.deepEqual(r.choices.map(c=>c.choice_id),["attack","protect"]);
  assert.deepEqual(r.choices[0].responses.map(x=>x.opponent_choice_id),["target-a","target-b"]);
  const [a,b]=r.choices[0].responses,[c,d]=r.choices[1].responses;
  assert.deepEqual(hp(a,"a"),{min:0,max:0});assert.deepEqual(hp(a,"c"),{min:40,max:50});
  assert.deepEqual(hp(b,"b"),{min:0,max:0});assert.deepEqual(hp(b,"c"),{min:15,max:15});
  assert.deepEqual(hp(c,"a"),{min:55,max:55});assert.deepEqual(hp(c,"c"),{min:40,max:50});
  assert.deepEqual(hp(d,"c"),{min:90,max:90});
  assert.deepEqual(r.choices[1].across_supplied_responses.hp_exchange,{min:-100,max:50});
  assert.equal(r.choices[0].win_probability,undefined);
});
test("simultaneous voluntary switches hit recipients with separate damage and preserve outgoing HP",()=>{
  const r=compareJointActions(input(testRoster(),[
    choice("switch-a",swap("p1a","e"),atk("p1b","Power Gem","p2a",{c:[50],f:[20,30]}))
  ],[
    choice("switch-c",swap("p2a","f"),atk("p2b","Dragon Claw","p1a",{a:[80],e:[10,20]}))
  ]));
  assert.equal(r.available,true);
  const q=r.choices[0].responses[0];
  assert.deepEqual(q.active_slots,[{slot:"p1a",recipient_id:"e"},{slot:"p1b",recipient_id:"b"},{slot:"p2a",recipient_id:"f"},{slot:"p2b",recipient_id:"d"}]);
  assert.deepEqual(hp(q,"a"),{min:55,max:55});
  assert.deepEqual(hp(q,"c"),{min:90,max:90});
  assert.deepEqual(hp(q,"e"),{min:80,max:90});assert.deepEqual(hp(q,"f"),{min:70,max:80});
  assert.deepEqual(q.feasible_move_orders,[["p1b","p2b"]]);
  assert.deepEqual(q.resolved_attacks.map(x=>[x.recipient_id,x.damage_outcomes]),[["f",[20,30]],["e",[10,20]]]);
  assert.deepEqual(q.hp_exchange,{min:0,max:20});
});
test("missing damage for switched recipient invalidates whole batch with no partial results",()=>{
  const r=compareJointActions(input(testRoster(),[
    choice("normal",hit(),guard("p1b"))
  ],[
    choice("stay",guard("p2a"),guard("p2b")),
    choice("switch",swap("p2a","f"),guard("p2b"))
  ]));
  assert.equal(r.available,false);assert.equal(r.code,"missing_damage");assert.deepEqual(r.choices,[]);
});
test("discrete rolls preserve gaps and zero no-damage branch; counts not probabilities",()=>{
  const r=compareJointActions(input([mon("a","p1","p1a",100,110),mon("c","p2","p2a",50,90)],[
    choice("attack",atk("p1a","Power Gem","p2a",{c:[0,20,20,80]}))
  ],[choice("response",atk("p2a","Dragon Claw","p1a",{a:[100]}))]));
  const q=r.choices[0].responses[0];
  assert.equal(q.distinct_hp_outcomes,3);assert.deepEqual(hp(q,"c"),{min:0,max:50});
  assert.deepEqual(hp(q,"a"),{min:0,max:100});assert.deepEqual(q.hp_exchange,{min:-100,max:50});
  assert.deepEqual(q.ko_exchange,{min:-1,max:1});
  assert.deepEqual(q.resolved_attacks[0].damage_outcomes,[0,20,80]);
});
test("Protect success/failure branches, and blocked attack must be directed at guarded slot",()=>{
  const r=compareJointActions(input(testRoster(),[choice("guard",guard("p1a",[true,false]),guard("p1b"))],[
    choice("double",atk("p2a","Dragon Claw","p1a",{a:[55]}),atk("p2b","Power Gem","p1b",{b:[100]}))
  ]));
  const q=r.choices[0].responses[0];assert.equal(q.distinct_hp_outcomes,2);
  assert.deepEqual(hp(q,"a"),{min:0,max:55});assert.deepEqual(hp(q,"b"),{min:100,max:100});
  assert.deepEqual(q.by_side.p1.active_alive,{min:1,max:2});
});
test("effective priority supplied by caller controls order, not base priority; Trick Room reverses only within brackets",()=>{
  const roster=[mon("a","p1","p1a",100,200),mon("c","p2","p2a",100,90)];
  const own=[choice("attack",atk("p1a","Dragon Claw","p2a",{c:[100]},1))];
  const opp=[choice("response",atk("p2a","Extreme Speed","p1a",{a:[100]},0))];
  let r=compareJointActions(input(roster,own,opp,{trick_room:true}));
  assert.deepEqual(r.choices[0].responses[0].feasible_move_orders,[["p1a","p2a"]]);
  const same=structuredClone(own);same[0].actions[0].effective_priority=0;
  r=compareJointActions(input(roster,same,opp,{trick_room:true}));
  assert.deepEqual(r.choices[0].responses[0].feasible_move_orders,[["p2a","p1a"]]);
});
test("interval-order feasibility remains correlated and tied branches possible",()=>{
  const roster=[mon("a","p1","p1a",100,{min:120,max:130}),mon("b","p1","p1b",100,{min:90,max:140}),mon("c","p2","p2a",100,{min:80,max:110})];
  const r=compareJointActions(input(roster,[choice("pair",atk("p1a","Dragon Claw","p2a",{c:[0]}),atk("p1b","Dragon Claw","p2a",{c:[0]}))],
    [choice("reply",atk("p2a","Dragon Claw","p1a",{a:[0]}))]));
  assert.equal(r.available,true);
  const orders=r.choices[0].responses[0].feasible_move_orders;
  assert.equal(orders.length,3);assert.ok(orders.every(x=>x.indexOf("p1a")<x.indexOf("p2a")));
});
test("already-fainted target never retargets; no invented damage to partner",()=>{
  const r=compareJointActions(input(testRoster(),[
    choice("double",atk("p1a","Dragon Claw","p2a",{c:[90]}),atk("p1b","Dragon Claw","p2a",{c:[100]}))
  ],[choice("reply",atk("p2a","Dragon Claw","p1a",{a:[55]}),guard("p2b"))]));
  const q=r.choices[0].responses[0];
  assert.deepEqual(hp(q,"c"),{min:0,max:0});assert.deepEqual(hp(q,"d"),{min:100,max:100});assert.deepEqual(hp(q,"a"),{min:55,max:55});
});
test("both sides can switch all active slots without move order",()=>{
  const r=compareJointActions(input([mon("a","p1","p1a",50,120),mon("c","p2","p2a",50,80),mon("b","p1",null,99),mon("d","p2",null,94)],
    [choice("swap",swap("p1a","b"))],[choice("other",swap("p2a","d"))]));
  assert.equal(r.available,true);const q=r.choices[0].responses[0];
  assert.deepEqual(q.feasible_move_orders,[[]]);assert.equal(q.distinct_hp_outcomes,1);assert.deepEqual(q.hp_exchange,{min:0,max:0});
});
test("perspective p2 flips positive HP/KO exchange",()=>{
  const roster=[mon("a","p1","p1a",50,120),mon("c","p2","p2a",100,80)];
  const r=compareJointActions(input(roster,[choice("attack",atk("p2a","Dragon Claw","p1a",{a:[50]},2))],[choice("reply",atk("p1a","Dragon Claw","p2a",{c:[100]}))],{perspective:"p2"}));
  assert.equal(r.available,true);const q=r.choices[0].responses[0];assert.deepEqual(q.hp_exchange,{min:50,max:50});assert.deepEqual(q.ko_exchange,{min:1,max:1});
});
test("invalid/unsupported state fails closed: duplicate entrants, action omission, ineligible, friendly target, unsupported effects",()=>{
  const s=input(testRoster(),[choice("attack",hit(),guard("p1b"))],[choice("reply",guard("p2a"),guard("p2b"))]);
  const bad=[
    {...s,mode:"replay"},{...s,fixed_effects_confirmed:false},
    {...s,roster:s.roster.map((m,i)=>i===0?{...m,hp:55.5}:m)},
    {...s,own_choices:[choice("same-entrant",swap("p1a","e"),swap("p1b","e"))]},
    {...s,own_choices:[choice("active-entrant",swap("p1a","b"),guard("p1b"))]},
    {...s,own_choices:[choice("wrong-side",swap("p1a","f"),guard("p1b"))]},
    {...s,own_choices:[choice("none",hit())]},
    {...s,own_choices:[choice("ineligible",{...hit(),eligible:false},guard("p1b"))]},
    {...s,own_choices:[choice("priority",{...hit(),effective_priority:undefined},guard("p1b"))]},
    {...s,own_choices:[choice("friendly",atk("p1a","Dragon Claw","p1b",{b:[10]}),guard("p1b"))]},
    {...s,own_choices:[choice("spread",atk("p1a","Hyper Voice","p2a",{c:[10]}),guard("p1b"))]},
    {...s,own_choices:[choice("bad-roll",atk("p1a","Dragon Claw","p2a",{c:[-1]}),guard("p1b"))]},
    {...s,own_choices:[choice("bad-protect",guard("p1a",[true,true]),guard("p1b"))]}
  ];
  for(const x of bad){const r=compareJointActions(x);assert.equal(r.available,false);assert.deepEqual(r.choices,[]);}
});
test("profile and transition ceilings fail closed",()=>{
  const roster=testRoster(),own=Array.from({length:9},(_,i)=>choice("o"+i,hit(),guard("p1b"))),
    opp=Array.from({length:8},(_,i)=>choice("r"+i,guard("p2a"),guard("p2b")));
  let r=compareJointActions(input(roster,own,opp));assert.equal(r.code,"limit");assert.deepEqual(r.choices,[]);
  const rolls=Array.from({length:LIMITS.rolls},(_,i)=>i);
  const broad=roster.slice(0,4).map(a=>({...a,hp:1000,max_hp:1000}));
  r=compareJointActions(input(broad,[choice("many",atk("p1a","Dragon Claw","p2a",{c:rolls}),atk("p1b","Dragon Claw","p2b",{d:rolls}))],
    [choice("many",atk("p2a","Dragon Claw","p1a",{a:rolls}),atk("p2b","Dragon Claw","p1b",{b:rolls}))]));
  assert.equal(r.available,false);assert.equal(r.code,"limit");assert.deepEqual(r.choices,[]);
});
const spread=(slot,move,target_slots,damage_by_target,single_damage_by_target)=>({kind:"attack",eligible:true,slot,move,target_slots,damage_by_target,single_damage_by_target,effective_priority:0});
test("spread resolves both recipients with independent rolls and per-recipient Protect",()=>{
  const roster=testRoster();
  const own=[choice("spread",spread("p1a","Rock Slide",["p2a","p2b"],{c:[0,30],d:[0,40]},{c:[0,40],d:[0,50]}),guard("p1b"))];
  const r=compareJointActions(input(roster,own,[choice("reply",guard("p2a"),guard("p2b",[false]))]));
  assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.deepEqual(hp(q,"c"),{min:90,max:90});
  assert.deepEqual(hp(q,"d"),{min:60,max:100}); // still spread even if partner Protects
  assert.equal(q.distinct_hp_outcomes,2);
  const r2=compareJointActions(input(roster,own,[choice("reply",guard("p2a",[false]),guard("p2b",[false]))]));
  assert.equal(r2.available,true);assert.equal(r2.choices[0].responses[0].distinct_hp_outcomes,4);
});
test("a prior KO switches spread to one-living-target rolls; no retarget",()=>{
  const roster=testRoster();
  const own=[choice("prior-ko",atk("p1b","Extreme Speed","p2a",{c:[90]},2),
    spread("p1a","Dazzling Gleam",["p2a","p2b"],{c:[20],d:[30]},{c:[28],d:[40]}))];
  const r=compareJointActions(input(roster,own,[choice("reply",guard("p2a",[false]),guard("p2b",[false]))]));
  assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.deepEqual(hp(q,"c"),{min:0,max:0});
  assert.deepEqual(hp(q,"d"),{min:60,max:60});
});
test("spread recalculates switched recipient, requires both roll sets, rejects duplicate or incomplete targeting",()=>{
  const own=[choice("spread",spread("p1a","Dazzling Gleam",["p2a","p2b"],{c:[20],d:[30],f:[40]},{c:[28],d:[40],f:[50]}),guard("p1b"))];
  const opp=[choice("switch",swap("p2a","f"),guard("p2b",[false]))];
  const s=input(testRoster(),own,opp),r=compareJointActions(s);assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.deepEqual(hp(q,"f"),{min:60,max:60});
  assert.deepEqual(hp(q,"c"),{min:90,max:90});
  for(const change of [a=>delete a.single_damage_by_target.f,a=>a.target_slots=["p2b"],a=>a.target_slots=["p2a","p2a"],
    a=>a.move="Surf",a=>delete a.damage_by_target.f]){
    const copy=structuredClone(s);change(copy.own_choices[0].actions[0]);
    const fail=compareJointActions(copy);assert.equal(fail.available,false);assert.deepEqual(fail.choices,[]);
  }
});
test("simultaneous opposing switches replace both spread recipients without touching outgoing HP",()=>{
  const roster=[...testRoster(),mon("g","p2",null,80)];
  const own=[choice("spread",spread("p1a","Heat Wave",["p2a","p2b"],
    {c:[5],d:[10],f:[25],g:[35]},{c:[9],d:[15],f:[35],g:[45]}),guard("p1b"))];
  const opp=[choice("double-swap",swap("p2a","f"),swap("p2b","g"))];
  const s=input(roster,own,opp),r=compareJointActions(s);assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.deepEqual(q.resolved_attacks.map(a=>[a.target_slot,a.recipient_id]),[["p2a","f"],["p2b","g"]]);
  assert.deepEqual(hp(q,"f"),{min:75,max:75});
  assert.deepEqual(hp(q,"g"),{min:45,max:45});
  assert.deepEqual(hp(q,"c"),{min:90,max:90});
  assert.deepEqual(hp(q,"d"),{min:100,max:100});
  const fail=structuredClone(s);delete fail.own_choices[0].actions[0].single_damage_by_target.g;
  assert.equal(compareJointActions(fail).available,false);
});
const fake=(slot,target_slot,damage_by_target)=>({...atk(slot,"Fake Out",target_slot,damage_by_target,3),opening_entry_confirmed:true});
test("opening Fake Out positive damage prevents target's later action; zero damage does not",()=>{
  const roster=[mon("a","p1","p1a",100,80),mon("b","p2","p2a",100,150)];
  const own=[choice("flinch",fake("p1a","p2a",{b:[0,20]}))];
  const opp=[choice("reply",atk("p2a","Dragon Claw","p1a",{a:[50]}))];
  const r=compareJointActions(input(roster,own,opp));assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.deepEqual(hp(q,"a"),{min:50,max:100});assert.deepEqual(hp(q,"b"),{min:80,max:100});
  assert.equal(q.distinct_hp_outcomes,2);
  assert.equal(q.resolved_attacks[0].flinch_on_positive_hit,true);
  assert.equal(r.choices[0].your_actions[0].conditional_flinch,true);
  const hit=structuredClone(own);hit[0].actions[0].damage_by_target.b=[20];
  const certain=compareJointActions(input(roster,hit,opp)).choices[0].responses[0];
  assert.deepEqual(hp(certain,"a"),{min:100,max:100});
});
test("Fake Out honors Protect, faster Fake Out and Trick Room; switched target cannot attack",()=>{
  const roster=[mon("a","p1","p1a",100,80),mon("b","p2","p2a",100,150),mon("c","p2",null,100)];
  const own=[choice("flinch",fake("p1a","p2a",{b:[20],c:[30]}))];
  const protect=compareJointActions(input(roster,own,[choice("guard",guard("p2a"))])).choices[0].responses[0];
  assert.deepEqual(hp(protect,"b"),{min:100,max:100});
  const both=[choice("reply",fake("p2a","p1a",{a:[15]}))];
  const faster=compareJointActions(input(roster,own,both)).choices[0].responses[0];
  assert.deepEqual(hp(faster,"a"),{min:85,max:85});assert.deepEqual(hp(faster,"b"),{min:100,max:100});
  const reversed=compareJointActions(input(roster,own,both,{trick_room:true})).choices[0].responses[0];
  assert.deepEqual(hp(reversed,"a"),{min:100,max:100});assert.deepEqual(hp(reversed,"b"),{min:80,max:80});
  const sw=compareJointActions(input(roster,own,[choice("switch",swap("p2a","c"))])).choices[0].responses[0];
  assert.deepEqual(hp(sw,"c"),{min:70,max:70});assert.deepEqual(hp(sw,"b"),{min:100,max:100});
});
test("Fake Out explicit scenario fails closed without first-entry scope or base priority",()=>{
  const roster=[mon("a","p1","p1a",100,80),mon("b","p2","p2a",100,150)];
  const source=input(roster,[choice("flinch",fake("p1a","p2a",{b:[20]}))],[choice("reply",guard("p2a"))]);
  for(const modify of [a=>delete a.opening_entry_confirmed,a=>a.opening_entry_confirmed=false,a=>a.effective_priority=0,
    a=>a.move="Dragon Claw"]){
    const s=structuredClone(source);modify(s.own_choices[0].actions[0]);
    const r=compareJointActions(s);assert.equal(r.available,false);assert.deepEqual(r.choices,[]);
  }
});
const help=(slot,target_slot)=>({kind:"support",eligible:true,slot,move:"Helping Hand",target_slot,effective_priority:5});
test("Helping Hand boosts only the later chosen ally attack, not its partner's other choices",()=>{
  const roster=[mon("a","p1","p1a",100,80),mon("b","p1","p1b",100,150),mon("c","p2","p2a",100,100)];
  const hit={...atk("p1b","Dragon Claw","p2a",{c:[20]}),helped_damage_by_target:{c:[30]}};
  const own=[choice("help",help("p1a","p1b"),hit),choice("not-help",guard("p1a"),hit),choice("no-hit",help("p1a","p1b"),guard("p1b"))];
  const r=compareJointActions(input(roster,own,[choice("reply",guard("p2a",[false]))]));
  assert.equal(r.available,true,r.reason);
  const [a,b,c]=r.choices.map(x=>x.responses[0]);
  assert.deepEqual(hp(a,"c"),{min:70,max:70});assert.deepEqual(hp(b,"c"),{min:80,max:80});assert.deepEqual(hp(c,"c"),{min:100,max:100});
  assert.deepEqual(a.resolved_support,[{slot:"p1a",target_slot:"p1b",recipient_id:"b",move:"Helping Hand"}]);
  assert.deepEqual(a.resolved_attacks[0].damage_outcomes_with_helping_hand,[30]);
  assert.equal(b.resolved_support,undefined);
  assert.equal(b.resolved_attacks[0].damage_outcomes_with_helping_hand,undefined);
});
test("Helping Hand is blocked from affecting damage if supporter is unable to act before ally",()=>{
  const roster=[mon("a","p1","p1a",20,80),mon("b","p1","p1b",100,150),mon("c","p2","p2a",100,100)];
  const hit={...atk("p1b","Dragon Claw","p2a",{c:[20]}),helped_damage_by_target:{c:[30]}};
  const own=[choice("help",help("p1a","p1b"),hit)];
  // Explicit engine allows supplied effective priorities; use high priority
  // here to exercise pre-support KO, then confirm Protect prevents boosted damage.
  const ko=compareJointActions(input(roster,own,[choice("reply",atk("p2a","Dragon Claw","p1a",{a:[20]},6))]));
  assert.equal(ko.available,true,ko.reason);assert.deepEqual(hp(ko.choices[0].responses[0],"c"),{min:80,max:80});
  const guarded=compareJointActions(input(roster,own,[choice("reply",guard("p2a"))]));
  assert.equal(guarded.available,true);assert.deepEqual(hp(guarded.choices[0].responses[0],"c"),{min:100,max:100});
});
test("Helping Hand chooses recipient-specific spread/switch rolls; missing or foe-targeted inputs fail closed",()=>{
  const roster=testRoster();
  const hit={...spread("p1b","Dazzling Gleam",["p2a","p2b"],{c:[20],d:[30],f:[40]},{c:[28],d:[40],f:[50]}),
    helped_damage_by_target:{c:[30],d:[45],f:[60]},helped_single_damage_by_target:{c:[42],d:[60],f:[75]}};
  const s=input(roster,[choice("help",help("p1a","p1b"),hit)],[choice("switch",swap("p2a","f"),guard("p2b",[false]))]);
  const r=compareJointActions(s);assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];assert.deepEqual(hp(q,"f"),{min:40,max:40});assert.deepEqual(hp(q,"d"),{min:55,max:55});
  assert.deepEqual(hp(q,"c"),{min:90,max:90});
  for(const modify of [a=>a.actions[0].target_slot="p2a",a=>a.actions[0].target_slot="p1a",a=>delete a.actions[1].helped_damage_by_target.f,
    a=>delete a.actions[1].helped_single_damage_by_target.f]){
    const copy=structuredClone(s);modify(copy.own_choices[0]);
    const fail=compareJointActions(copy);assert.equal(fail.available,false);assert.deepEqual(fail.choices,[]);
  }
});
test("paralyzed active actor branches move failure/proceed, but switches are unaffected",()=>{
  const roster=[{...mon("a","p1","p1a",100,50),paralyzed:true},mon("b","p2","p2a",100,80),mon("c","p1",null,80)];
  const choices=[choice("attack",atk("p1a","Dragon Claw","p2a",{b:[20]})),choice("switch",swap("p1a","c"))];
  const r=compareJointActions(input(roster,choices,[choice("reply",guard("p2a",[false]))]));
  assert.equal(r.available,true,r.reason);
  const [a,b]=r.choices.map(c=>c.responses[0]);
  assert.deepEqual(hp(a,"b"),{min:80,max:100});assert.equal(a.distinct_hp_outcomes,2);
  assert.equal(b.distinct_hp_outcomes,1);assert.equal(b.active_slots[0].recipient_id,"c");
});
test("Helping Hand by paralyzed supporter branches boosted or unboosted ally damage",()=>{
  const roster=[{...mon("a","p1","p1a",100,60),paralyzed:true},mon("b","p1","p1b",100,120),mon("c","p2","p2a",100,100)];
  const hit={...atk("p1b","Dragon Claw","p2a",{c:[20]}),helped_damage_by_target:{c:[30]}};
  const r=compareJointActions(input(roster,[choice("help",help("p1a","p1b"),hit)],[choice("reply",guard("p2a",[false]))]));
  assert.equal(r.available,true,r.reason);
  assert.deepEqual(hp(r.choices[0].responses[0],"c"),{min:70,max:80});
  assert.equal(r.choices[0].responses[0].distinct_hp_outcomes,2);
});
const tailwind=(slot,target_side=slot.slice(0,2))=>({kind:"support",eligible:true,slot,move:"Tailwind",target_side,effective_priority:0});
const twMon=(id,side,slot,hp,speed,after=speed*2,paralyzed=false)=>({...mon(id,side,slot,hp,speed),speed_with_tailwind:after,...(paralyzed?{paralyzed:true}:{})});
const twInput=(roster,own,opp,extra={})=>input(roster,own,opp,{tailwind_sides:{p1:false,p2:false},...extra});
test("Tailwind activation reorders remaining same-priority moves after setter acts",()=>{
  const roster=[twMon("a","p1","p1a",100,100),twMon("b","p1","p1b",100,60),twMon("c","p2","p2a",100,90)];
  const own=[choice("setup",tailwind("p1a"),atk("p1b","Dragon Claw","p2a",{c:[100]})),
    choice("base",guard("p1a"),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("reply",atk("p2a","Dragon Claw","p1b",{b:[100]}))];
  const r=compareJointActions(twInput(roster,own,opp));assert.equal(r.available,true,r.reason);
  const [a,b]=r.choices.map(c=>c.responses[0]);
  assert.deepEqual(a.feasible_move_orders,[["p1a","p1b","p2a"]]);
  assert.deepEqual(hp(a,"b"),{min:100,max:100});assert.deepEqual(hp(a,"c"),{min:0,max:0});
  assert.deepEqual(hp(b,"b"),{min:0,max:0});assert.deepEqual(hp(b,"c"),{min:100,max:100});
  assert.equal(a.dynamic_order,true);assert.equal(b.dynamic_order,undefined);
  assert.deepEqual(a.resolved_support,[{slot:"p1a",target_side:"p1",move:"Tailwind"}]);
});
test("Tailwind respects Trick Room reverse speed and same-priority ties",()=>{
  const roster=[twMon("a","p1","p1a",100,40),twMon("b","p1","p1b",100,60),twMon("c","p2","p2a",100,90)];
  const own=[choice("setup",tailwind("p1a"),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("reply",atk("p2a","Dragon Claw","p1b",{b:[100]}))];
  const trick=compareJointActions(twInput(roster,own,opp,{trick_room:true}));
  assert.equal(trick.available,true,trick.reason);
  const q=trick.choices[0].responses[0];assert.deepEqual(q.feasible_move_orders,[["p1a","p2a","p1b"]]);
  assert.deepEqual(hp(q,"b"),{min:0,max:0});assert.deepEqual(hp(q,"c"),{min:100,max:100});
  roster[0]=twMon("a","p1","p1a",100,130);roster[2]=twMon("c","p2","p2a",100,120);
  const tie=compareJointActions(twInput(roster,own,opp));
  assert.equal(tie.available,true,tie.reason);
  const t=tie.choices[0].responses[0];
  assert.equal(t.feasible_move_orders.length,2);assert.deepEqual(hp(t,"b"),{min:0,max:100});assert.deepEqual(hp(t,"c"),{min:0,max:100});
});
test("dynamic Tailwind branches interrupted setup; Fake Out and earlier KO prevent activation",()=>{
  const roster=[twMon("a","p1","p1a",100,100,201,true),twMon("b","p1","p1b",100,60),twMon("c","p2","p2a",100,90)];
  const own=[choice("setup",tailwind("p1a"),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("reply",atk("p2a","Dragon Claw","p1b",{b:[100]}))];
  const par=compareJointActions(twInput(roster,own,opp));assert.equal(par.available,true,par.reason);
  const q=par.choices[0].responses[0];assert.equal(q.feasible_move_orders.length,2);
  assert.deepEqual(hp(q,"b"),{min:0,max:100});assert.deepEqual(hp(q,"c"),{min:0,max:100});
  const roster2=[twMon("a","p1","p1a",100,100),twMon("b","p1","p1b",100,60),twMon("c","p2","p2a",100,90),twMon("d","p2","p2b",100,80)];
  const flinch=compareJointActions(twInput(roster2,own,[choice("reply",atk("p2a","Dragon Claw","p1b",{b:[100]}),fake("p2b","p1a",{a:[10]}))]));
  assert.equal(flinch.available,true,flinch.reason);
  const f=flinch.choices[0].responses[0];
  assert.deepEqual(f.feasible_move_orders,[["p2b","p1a","p2a","p1b"]]);assert.deepEqual(hp(f,"b"),{min:0,max:0});
  const ko=compareJointActions(twInput(roster2,own,[choice("reply",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Extreme Speed","p1a",{a:[100]},2))]));
  assert.equal(ko.available,true,ko.reason);assert.deepEqual(hp(ko.choices[0].responses[0],"b"),{min:0,max:0});
});
test("Tailwind on both sides, active-side nonstacking and strict dynamic speed inputs",()=>{
  const roster=[twMon("a","p1","p1a",100,100),twMon("b","p1","p1b",100,60),twMon("c","p2","p2a",100,90),twMon("d","p2","p2b",100,55)];
  const own=[choice("setup",tailwind("p1a"),atk("p1b","Dragon Claw","p2b",{d:[10]}))];
  const opp=[choice("setup",tailwind("p2a"),atk("p2b","Dragon Claw","p1b",{b:[20]}))];
  const s=twInput(roster,own,opp),r=compareJointActions(s);assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices[0].responses[0].feasible_move_orders,[["p1a","p1b","p2a","p2b"]]);
  const active=structuredClone(s);active.tailwind_sides.p1=true;
  active.roster[0].speed_with_tailwind=100;active.roster[1].speed_with_tailwind=60;
  const noStack=compareJointActions(active);assert.equal(noStack.available,true,noStack.reason);
  assert.deepEqual(noStack.choices[0].responses[0].feasible_move_orders,[["p1a","p2a","p2b","p1b"]]);
  for(const modify of [x=>delete x.tailwind_sides,x=>delete x.roster[0].speed_with_tailwind,x=>x.roster[1].speed.max=61,
    x=>x.roster[0].speed_with_tailwind=201,x=>x.own_choices[0].actions[0].target_side="p2",x=>x.own_choices[0].actions[0].target_slot="p1b"]){
    const fail=structuredClone(s);modify(fail);const out=compareJointActions(fail);
    assert.equal(out.available,false);assert.deepEqual(out.choices,[]);
  }
});
test("Wide Guard survives duplicate setup but is interrupted by a faster Fake Out and refuses invalid side/priority",()=>{
  const wide=(slot)=>({kind:"support",eligible:true,slot,move:"Wide Guard",target_side:slot.slice(0,2),effective_priority:3});
  const roster=[mon("a","p1","p1a",100,100),mon("b","p1","p1b",100,90),mon("c","p2","p2a",100,200),mon("d","p2","p2b",100,80)];
  const hit=spread("p2b","Hyper Voice",["p1a","p1b"],{a:[30],b:[30]},{a:[40],b:[40]});
  const foes=[choice("fake",fake("p2a","p1a",{a:[10]}),hit)];
  const r=compareJointActions(input(roster,[choice("one",wide("p1a"),atk("p1b","Power Gem","p2a",{c:[5]})),choice("two",wide("p1a"),wide("p1b"))],foes));
  assert.equal(r.available,true,r.reason);
  const one=r.choices[0].responses[0],two=r.choices[1].responses[0];
  assert.deepEqual(hp(one,"a"),{min:60,max:60});assert.deepEqual(hp(one,"b"),{min:70,max:70});
  assert.deepEqual(hp(two,"a"),{min:90,max:90});assert.deepEqual(hp(two,"b"),{min:100,max:100});
  const duplicate=compareJointActions(input(roster,[choice("two",wide("p1a"),wide("p1b"))],[choice("direct",atk("p2a","Dragon Claw","p1a",{a:[10]}),hit)]));
  assert.equal(duplicate.available,true,duplicate.reason);
  assert.deepEqual(hp(duplicate.choices[0].responses[0],"a"),{min:90,max:90});
  assert.deepEqual(hp(duplicate.choices[0].responses[0],"b"),{min:100,max:100});
  for(const changed of [{...wide("p1a"),target_side:"p2"},{...wide("p1a"),effective_priority:4}]){
    const bad=compareJointActions(input(roster,[choice("invalid",changed,wide("p1b"))],foes));assert.equal(bad.available,false);
  }
  const oneTarget=compareJointActions(input([mon("a","p1","p1a",100,100),mon("c","p2","p2a",100,200)],[choice("wide",wide("p1a"))],
    [choice("spread",spread("p2a","Hyper Voice",["p1a"],{a:[30]},{a:[40]}))]));
  assert.equal(oneTarget.available,true,oneTarget.reason);assert.deepEqual(hp(oneTarget.choices[0].responses[0],"a"),{min:100,max:100});
});
test("Quick Guard shields positive priority but not ordinary damage, including duplicate and interrupted setup",()=>{
  const quick=slot=>({kind:"support",eligible:true,slot,move:"Quick Guard",target_side:slot.slice(0,2),effective_priority:3});
  const roster=[mon("a","p1","p1a",100,100),mon("b","p1","p1b",100,90),mon("c","p2","p2a",100,200),mon("d","p2","p2b",100,80)];
  const ordinary=choice("direct",atk("p2a","Dragon Claw","p1a",{a:[10]}),atk("p2b","Dragon Claw","p1b",{b:[30]}));
  const priority=choice("priority",atk("p2a","Extreme Speed","p1a",{a:[10]},2),atk("p2b","Grassy Glide","p1b",{b:[30]},1));
  const interrupt=choice("fake",fake("p2a","p1a",{a:[10]}),atk("p2b","Extreme Speed","p1b",{b:[30]},2));
  const r=compareJointActions(input(roster,[choice("one",quick("p1a"),atk("p1b","Power Gem","p2a",{c:[5]})),choice("two",quick("p1a"),quick("p1b"))],[ordinary,priority,interrupt]));
  assert.equal(r.available,true,r.reason);
  for(const profile of r.choices){
    const [regular,prio]=profile.responses;
    assert.deepEqual(hp(regular,"a"),{min:90,max:90});assert.deepEqual(hp(regular,"b"),{min:70,max:70});
    assert.deepEqual(hp(prio,"a"),{min:100,max:100});assert.deepEqual(hp(prio,"b"),{min:100,max:100});
  }
  assert.deepEqual(hp(r.choices[0].responses[2],"b"),{min:70,max:70});
  assert.deepEqual(hp(r.choices[1].responses[2],"b"),{min:100,max:100});
  // A faster guard prevents Fake Out itself rather than merely protecting the ally.
  const faster=roster.map(a=>a.id==="a"?{...a,speed:{min:250,max:250}}:a);
  const stopped=compareJointActions(input(faster,[choice("fast",quick("p1a"),atk("p1b","Power Gem","p2a",{c:[5]}))],[interrupt]));
  assert.equal(stopped.available,true,stopped.reason);
  assert.deepEqual(hp(stopped.choices[0].responses[0],"a"),{min:100,max:100});
  assert.deepEqual(hp(stopped.choices[0].responses[0],"b"),{min:100,max:100});
  const both=compareJointActions(input(roster,[choice("both",quick("p1a"),{...quick("p1b"),move:"Wide Guard"})],
    [choice("spread",atk("p2a","Extreme Speed","p1a",{a:[10]},2),spread("p2b","Hyper Voice",["p1a","p1b"],{a:[30],b:[30]},{a:[40],b:[40]}))]));
  assert.equal(both.available,true,both.reason);
  assert.deepEqual(hp(both.choices[0].responses[0],"a"),{min:100,max:100});
  assert.deepEqual(hp(both.choices[0].responses[0],"b"),{min:100,max:100});
  for(const invalid of [{...quick("p1a"),target_side:"p2"},{...quick("p1a"),effective_priority:4}]){
    assert.equal(compareJointActions(input(roster,[choice("bad",invalid,quick("p1b"))],[priority])).available,false);
  }
});
test("Feint breaks only hit target Protect and hit side guards before later ally damage",()=>{
  const roster=[mon("a","p1","p1a",100,120),mon("b","p1","p1b",100,80),mon("c","p2","p2a",100,150),mon("d","p2","p2b",100,70)];
  const feint=(rolls)=>atk("p1a","Feint","p2a",{c:rolls},2);
  const ally=spread("p1b","Hyper Voice",["p2a","p2b"],{c:[30],d:[30]},{c:[40],d:[40]});
  const quick={kind:"support",eligible:true,slot:"p2a",move:"Quick Guard",target_side:"p2",effective_priority:3};
  const wide={kind:"support",eligible:true,slot:"p2a",move:"Wide Guard",target_side:"p2",effective_priority:3};
  const choices=[choice("hit",feint([10]),ally),choice("zero",feint([0]),ally)];
  const r=compareJointActions(input(roster,choices,[choice("protect",guard("p2a"),guard("p2b")),choice("wide",wide,guard("p2b")),choice("quick",quick,guard("p2b"))]));
  assert.equal(r.available,true,r.reason);
  for(const q of r.choices[0].responses){assert.deepEqual(hp(q,"c"),{min:60,max:60});assert.deepEqual(hp(q,"d"),{min:100,max:100});}
  for(const q of r.choices[1].responses.slice(0,2)){assert.deepEqual(hp(q,"c"),{min:100,max:100});assert.deepEqual(hp(q,"d"),{min:100,max:100});}
  const priority=compareJointActions(input(roster,[choice("hit",feint([10]),atk("p1b","Bullet Punch","p2a",{c:[30]},1)),choice("zero",feint([0]),atk("p1b","Bullet Punch","p2a",{c:[30]},1))],[choice("quick",quick,guard("p2b"))]));
  assert.equal(priority.available,true,priority.reason);assert.deepEqual(hp(priority.choices[0].responses[0],"c"),{min:60,max:60});assert.deepEqual(hp(priority.choices[1].responses[0],"c"),{min:100,max:100});
  const stopped=compareJointActions(input(roster,[choices[0]],[choice("interruption",guard("p2a"),fake("p2b","p1a",{a:[10]}))]));
  assert.equal(stopped.available,true,stopped.reason);assert.deepEqual(hp(stopped.choices[0].responses[0],"c"),{min:100,max:100});
  const bad=compareJointActions(input(roster,[choice("bad",atk("p1a","Feint","p2a",{c:[10]},3),ally)],[choice("guard",guard("p2a"),guard("p2b"))]));
  assert.equal(bad.available,false);
});

const scary=(slot,target_slot)=>({kind:"support",eligible:true,slot,move:"Scary Face",target_slot,effective_priority:0});
const stageMon=(id,side,slot,hp,raw,stage=0,paralyzed=false,tailwind=false)=>{
  const stageSpeed=Math.max(1,Math.floor(stage>=0?raw*(2+stage)/2:raw*2/(2-stage)));
  const current=Math.max(1,Math.floor(stageSpeed*(tailwind?2:1)/(paralyzed?2:1)));
  return {...mon(id,side,slot,hp,current),raw_speed:raw,speed_stage:stage,paralyzed,speed_with_tailwind:Math.max(1,Math.floor(stageSpeed*2/(paralyzed?2:1)))};
};
test("Scary Face dynamically reorders an unacted target and lets the ally KO before retaliation",()=>{
  const roster=[stageMon("a","p1","p1a",100,110),stageMon("b","p1","p1b",100,75),stageMon("c","p2","p2a",100,100)];
  const r=compareJointActions(input(roster,[choice("speed",scary("p1a","p2a"),atk("p1b","Dragon Claw","p2a",{c:[100]}))],
    [choice("retaliate",atk("p2a","Dragon Claw","p1b",{b:[100]}))],{tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true}));
  assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.deepEqual(q.feasible_move_orders,[["p1a","p1b","p2a"]]);
  assert.deepEqual(hp(q,"b"),{min:100,max:100});assert.deepEqual(hp(q,"c"),{min:0,max:0});
  assert.deepEqual(q.resolved_support,[{slot:"p1a",target_slot:"p2a",recipient_id:"c",move:"Scary Face"}]);
});

test("Scary Face respects successful Protect, priority, Fake Out interruption, full paralysis and recipient KO",()=>{
  const base=[stageMon("a","p1","p1a",100,110),stageMon("b","p1","p1b",100,75),stageMon("c","p2","p2a",100,100),stageMon("d","p2","p2b",100,90)];
  const own=[choice("speed",scary("p1a","p2a"),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opts={tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true};
  const run=(roster,other)=>{const r=compareJointActions(input(roster,own,[other],opts));assert.equal(r.available,true,r.reason);return r.choices[0].responses[0]};
  const protect=run(base,choice("protect",guard("p2a"),atk("p2b","Dragon Claw","p1b",{b:[1]})));
  assert.deepEqual(hp(protect,"c"),{min:100,max:100});
  const fake={...atk("p2b","Fake Out","p1a",{a:[1]},3),opening_entry_confirmed:true};
  const interrupted=run(base,choice("interrupt",atk("p2a","Dragon Claw","p1b",{b:[100]}),fake));
  assert.deepEqual(interrupted.feasible_move_orders,[["p2b","p1a","p2a","p1b"]]);assert.deepEqual(hp(interrupted,"b"),{min:0,max:0});
  const ko=run(base,choice("ko",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Extreme Speed","p1a",{a:[100]},2)));
  assert.deepEqual(hp(ko,"a"),{min:0,max:0});assert.deepEqual(hp(ko,"b"),{min:0,max:0});
  const paralyzed=[stageMon("a","p1","p1a",100,230,0,true),...base.slice(1)];
  const par=run(paralyzed,choice("paralysis",atk("p2a","Dragon Claw","p1b",{b:[100]}),guard("p2b")));
  assert.deepEqual(hp(par,"b"),{min:0,max:100});
  assert.equal(par.feasible_move_orders.length,2);
});
test("Scary Face exact stage floor, tie, Trick Room, switched recipient and malformed inputs",()=>{
  const opts={tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true};
  const base=[stageMon("a","p1","p1a",100,200),stageMon("b","p1","p1b",100,25),stageMon("c","p2","p2a",100,101,-5),mon("d","p2",null,100)];
  const own=[choice("speed",scary("p1a","p2a"),atk("p1b","Dragon Claw","p2a",{c:[100],d:[100]}))];
  const opp=[choice("attack",atk("p2a","Dragon Claw","p1b",{b:[100]}))];
  const r=compareJointActions(input(base,own,opp,opts));assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];assert.equal(q.feasible_move_orders.length,2); // after -5 -> -6: 25 vs 25
  assert.deepEqual(hp(q,"b"),{min:0,max:100});
  const tr=compareJointActions(input([stageMon("a","p1","p1a",100,20),...base.slice(1)],own,opp,{...opts,trick_room:true}));
  assert.equal(tr.available,true,tr.reason);assert.equal(tr.choices[0].responses[0].feasible_move_orders.length,2);
  const swapped=compareJointActions(input(base,own,[choice("switch",swap("p2a","d"))],opts));
  assert.equal(swapped.available,true,swapped.reason);assert.equal(swapped.choices[0].responses[0].resolved_support[0].recipient_id,"d");
  assert.deepEqual(hp(swapped.choices[0].responses[0],"c"),{min:100,max:100});
  for(const invalid of [input(base,own,opp,{...opts,neutral_speed_stages_confirmed:false}),
    input([{...base[0],speed_stage:null},...base.slice(1)],own,opp,opts),
    input([{...base[0],speed:{min:200,max:201}},...base.slice(1)],own,opp,opts),
    input(base,[choice("ally",scary("p1a","p1b"),guard("p1b"))],opp,opts),
    input(base,[choice("badpriority",{...scary("p1a","p2a"),effective_priority:1},guard("p1b"))],opp,opts)]){
    const bad=compareJointActions(invalid);assert.equal(bad.available,false);assert.deepEqual(bad.choices,[]);
  }
});
test("Scary Face and dynamic Tailwind compose with exact stage and odd paralysis rounding",()=>{
  // c's effective Speed: 101 stage 0, par -> 50; Tailwind -> 101;
  // Scary Face -> stage -2, raw floor 50, Tailwind + par -> 50.
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,75),
    stageMon("c","p2","p2a",100,101,0,true),stageMon("d","p2","p2b",100,160)];
  const r=compareJointActions(input(roster,[choice("speed",scary("p1a","p2a"),atk("p1b","Dragon Claw","p2a",{c:[100]}))],
    [choice("tw",tailwind("p2b"),atk("p2a","Dragon Claw","p1b",{b:[100]}))],
    {tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true}));
  assert.equal(r.available,true,r.reason);const q=r.choices[0].responses[0];
  assert.deepEqual(q.feasible_move_orders,[["p2b","p1a","p1b","p2a"]]);assert.deepEqual(hp(q,"b"),{min:100,max:100});
});

test("two Scary Face actions apply sequential drops before remaining actions",()=>{
  const opts={tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true};
  // c starts at +1 (150). First drop -> -1 (66); second -> -3 (40).
  // d at 50 should then move first within the remaining priority bracket.
  const roster=[stageMon("a","p1","p1a",100,200),stageMon("b","p1","p1b",100,100),
    stageMon("c","p2","p2a",100,100,1),stageMon("d","p2","p2b",100,50)];
  // Both opponents cannot affect their own ally, so use reach-order only:
  // c targets a and d targets b; order d before c is the checked signal.
  const r=compareJointActions(input(roster,[choice("double",scary("p1a","p2a"),scary("p1b","p2a"))],
    [choice("attack",atk("p2a","Dragon Claw","p1a",{a:[10]}),atk("p2b","Dragon Claw","p1b",{b:[10]}))],opts));
  assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices[0].responses[0].feasible_move_orders,[["p1a","p1b","p2b","p2a"]]);
});

test("Scary Face switch entrants start with zero Speed stage, ignoring irrelevant reserve stage fields",()=>{
  const roster=[stageMon("a","p1","p1a",100,110),stageMon("b","p1","p1b",100,75),stageMon("c","p2","p2a",100,100),mon("d","p2",null,100)];
  const own=[choice("speed",scary("p1a","p2a"),atk("p1b","Dragon Claw","p2a",{c:[20],d:[20]}))];
  const other=[choice("switch",swap("p2a","d"))],opts={tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true};
  const baseline=compareJointActions(input(roster,own,other,opts));assert.equal(baseline.available,true,baseline.reason);
  for(const stage of [6,-6,"unknown",{toString:null}]){
    const altered=[...roster.slice(0,-1),{...roster.at(-1),speed_stage:stage}];
    assert.deepEqual(compareJointActions(input(altered,own,other,opts)),baseline);
  }
});

test("Scary Face refuses unresolved Speed above the pinned 999 cross-check boundary",()=>{
  const opts={tailwind_sides:{p1:false,p2:true},neutral_speed_stages_confirmed:true};
  const setter=stageMon("a","p1","p1a",100,200),ally=stageMon("b","p1","p1b",100,100);
  const own=[choice("speed",scary("p1a","p2a"),atk("p1b","Dragon Claw","p2a",{c:[20]}))];
  const opp=[choice("attack",atk("p2a","Dragon Claw","p1b",{b:[20]}))];
  for(const trick_room of [false,true]){
    const exact=stageMon("c","p2","p2a",100,333,4,true,true); // 999 with Tailwind + paralysis
    const beyond=stageMon("c","p2","p2a",100,250,6,true,true); // 1000
    assert.equal(exact.speed.min,999);assert.equal(beyond.speed.min,1000);
    const good=compareJointActions(input([setter,ally,exact],own,opp,{...opts,trick_room}));
    assert.equal(good.available,true,good.reason);
    const bad=compareJointActions(input([setter,ally,beyond],own,opp,{...opts,trick_room}));
    assert.equal(bad.available,false);assert.equal(bad.code,"unsupported_dynamic_order");assert.deepEqual(bad.choices,[]);
    // Also refuse a potential Tailwind value above the checked boundary,
    // even when the side is not currently boosted.
    const unboosted=stageMon("c","p2","p2a",100,250,6,true,false);
    assert.equal(unboosted.speed.min,500);
    assert.equal(compareJointActions(input([setter,ally,unboosted],own,opp,
      {...opts,trick_room,tailwind_sides:{p1:false,p2:false}})).available,false);
    // Legacy non-Scary explicit profiles are unchanged.
    const legacy=compareJointActions(input([setter,ally,beyond],[choice("plain",guard("p1a"),guard("p1b"))],opp,{...opts,trick_room}));
    assert.equal(legacy.available,true,legacy.reason);
  }
});

const icy=(slot,damage_by_target,single_damage_by_target,target_slots=["p2a","p2b"])=>spread(slot,"Icy Wind",target_slots,damage_by_target,single_damage_by_target);
const speedOpts={tailwind_sides:{p1:false,p2:false},neutral_speed_stages_confirmed:true};
test("Icy Wind independently misses or drops each surviving recipient and reorders the whole spread attack",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105)];
  const own=[choice("wind",icy("p1a",{c:[0,10],d:[0,10]},{c:[0,20],d:[0,20]}),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("attack",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))];
  const r=compareJointActions(input(roster,own,opp,speedOpts));assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  const expected=[["p1a","p1b","p2a","p2b"],["p1a","p2b","p1b","p2a"],["p1a","p2a","p1b","p2b"],["p1a","p2a","p2b","p1b"]];
  assert.deepEqual(q.feasible_move_orders.map(x=>x.join(",")).sort(),expected.map(x=>x.join(",")).sort());
  assert.deepEqual(hp(q,"b"),{min:0,max:99});assert.deepEqual(hp(q,"c"),{min:0,max:100});
  const hits=q.resolved_attacks.filter(a=>a.slot==="p1a");
  assert.equal(hits.length,2);assert.ok(hits.every(a=>a.speed_stage_drop_on_positive_hit===1));
});

test("Icy Wind respects Protect, Wide Guard, interruption and per-action living target count",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105)];
  const wind=icy("p1a",{c:[0,10],d:[0,10]},{c:[0,20],d:[0,20]});
  const own=[choice("wind",wind,atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const foe=atk("p2a","Dragon Claw","p1b",{b:[100]});
  const run=(my,opp)=>{const r=compareJointActions(input(roster,my,[opp],speedOpts));assert.equal(r.available,true,r.reason);return r.choices[0].responses[0]};
  const guardResult=run(own,choice("protect",foe,guard("p2b")));
  assert.deepEqual(hp(guardResult,"d"),{min:100,max:100});
  assert.equal(guardResult.feasible_move_orders.length,2);assert.deepEqual(hp(guardResult,"b"),{min:0,max:100});
  const wide={kind:"support",eligible:true,slot:"p2b",move:"Wide Guard",target_side:"p2",effective_priority:3};
  const wideResult=run(own,choice("wide",foe,wide));
  assert.deepEqual(wideResult.feasible_move_orders,[["p2b","p1a","p2a","p1b"]]);
  assert.deepEqual(hp(wideResult,"c"),{min:100,max:100});assert.deepEqual(hp(wideResult,"d"),{min:100,max:100});
  const fake={...atk("p2b","Fake Out","p1a",{a:[1]},3),opening_entry_confirmed:true};
  const interrupted=run(own,choice("fake",foe,fake));
  assert.deepEqual(interrupted.feasible_move_orders,[["p2b","p1a","p2a","p1b"]]);
  assert.deepEqual(hp(interrupted,"c"),{min:100,max:100});
  const single=run([choice("one",wind,atk("p1b","Extreme Speed","p2a",{c:[100]},2))],choice("one",foe,atk("p2b","Dragon Claw","p1b",{b:[1]})));
  assert.deepEqual(hp(single,"c"),{min:0,max:0});assert.deepEqual(hp(single,"d"),{min:80,max:100});
});
test("Icy Wind switches route recipient-specific rolls, Helping Hand selects boosted spread rolls, and zero remains a miss",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105),mon("e","p2",null,100)];
  const wind={...icy("p1a",{c:[0,10],d:[0,10],e:[0,15]},{c:[0,20],d:[0,20],e:[0,30]}),
    helped_damage_by_target:{c:[0,30],d:[0,30],e:[0,40]},helped_single_damage_by_target:{c:[0,50],d:[0,50],e:[0,60]}};
  const helper={kind:"support",eligible:true,slot:"p1b",move:"Helping Hand",target_slot:"p1a",effective_priority:5};
  const r=compareJointActions(input(roster,[choice("help",wind,helper)],
    [choice("swap",swap("p2a","e"),guard("p2b"))],speedOpts));
  assert.equal(r.available,true,r.reason);const q=r.choices[0].responses[0];
  assert.deepEqual(hp(q,"e"),{min:60,max:100});assert.deepEqual(hp(q,"c"),{min:100,max:100});assert.deepEqual(hp(q,"d"),{min:100,max:100});
  assert.equal(q.resolved_attacks.find(x=>x.target_slot==="p2a").recipient_id,"e");
  assert.deepEqual(q.resolved_attacks.find(x=>x.target_slot==="p2a").helped_damage_outcomes_by_living_target_count[2],[0,40]);
  const malformed={...wind,helped_damage_by_target:{...wind.helped_damage_by_target,e:[40]}};
  const bad=compareJointActions(input(roster,[choice("help",malformed,helper)],[choice("swap",swap("p2a","e"),guard("p2b"))],speedOpts));
  assert.equal(bad.available,false);assert.equal(bad.code,"missing_damage");
});
test("Icy Wind compounds Speed drops, respects the stage floor and branches zero damage separately",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,100),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,75)];
  const wind=slot=>icy(slot,{c:[10],d:[0]},{c:[20],d:[0]});
  const opts={...speedOpts,icy_wind_gravity_confirmed:true};
  const opp=[choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))];
  const r=compareJointActions(input(roster,[choice("double",wind("p1a"),wind("p1b"))],opp,opts));
  assert.equal(r.available,true,r.reason);
  assert.deepEqual(r.choices[0].responses[0].feasible_move_orders,[["p1a","p1b","p2b","p2a"]]); // c 120->80->60, d stays75
  const floor=[...roster.slice(0,2),stageMon("c","p2","p2a",100,100,-6),stageMon("d","p2","p2b",100,25)];
  const atFloor=compareJointActions(input(floor,[choice("floor",wind("p1a"),guard("p1b"))],opp,opts));
  assert.equal(atFloor.available,true,atFloor.reason);assert.equal(atFloor.choices[0].responses[0].feasible_move_orders.length,2);
  assert.equal(compareJointActions(input(roster,[choice("bad",wind("p1a"),guard("p1b"))],opp,speedOpts)).available,false);
  assert.equal(compareJointActions(input(roster,[choice("bad",wind("p1a"),guard("p1b"))],opp,{...opts,icy_wind_gravity_confirmed:"yes"})).available,false);
});
test("Icy Wind order retains Trick Room, fixed priority and exact odd paralysis/Tailwind rounding",()=>{
  const wind=icy("p1a",{c:[0,10],d:[0,10]},{c:[0,20],d:[0,20]});
  const own=[choice("wind",wind,atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("targets",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1a",{a:[1]}))];
  const tr=[stageMon("a","p1","p1a",100,40),stageMon("b","p1","p1b",100,75),stageMon("c","p2","p2a",100,100),stageMon("d","p2","p2b",100,120)];
  const r=compareJointActions(input(tr,own,opp,{...speedOpts,trick_room:true}));assert.equal(r.available,true,r.reason);
  assert.ok(r.choices[0].responses[0].feasible_move_orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
  assert.ok(r.choices[0].responses[0].feasible_move_orders.some(x=>x.indexOf("p1b")<x.indexOf("p2a")));
  const tw=[stageMon("a","p1","p1a",100,250),stageMon("b","p1","p1b",100,75),
    stageMon("c","p2","p2a",100,101,0,true,true),stageMon("d","p2","p2b",100,55)];
  // d also has starting Tailwind. c: 101 then floor(101*2/3)=67 after drop.
  tw[3]=stageMon("d","p2","p2b",100,55,0,false,true);
  const actual=compareJointActions(input(tw,own,opp,{...speedOpts,tailwind_sides:{p1:false,p2:true}}));
  assert.equal(actual.available,true,actual.reason);
  assert.ok(actual.choices[0].responses[0].feasible_move_orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
  assert.ok(actual.choices[0].responses[0].feasible_move_orders.some(x=>x.indexOf("p1b")<x.indexOf("p2a")));
  const tooFast=[...tw.slice(0,2),stageMon("c","p2","p2a",100,250,6,true,true),tw[3]];
  const refused=compareJointActions(input(tooFast,own,opp,{...speedOpts,tailwind_sides:{p1:false,p2:true}}));
  assert.equal(refused.available,false);assert.match(refused.reason,/cross-check range/);
});

test("Icy Wind composes with newly executed Tailwind, paralysis interruption and Scary Face",()=>{
  const roster=[stageMon("a","p1","p1a",100,301,0,true),stageMon("b","p1","p1b",100,75),
    stageMon("c","p2","p2a",100,101,0,true),stageMon("d","p2","p2b",100,160)];
  const wind=icy("p1a",{c:[10],d:[10]},{c:[20],d:[20]});
  const own=[choice("wind",wind,atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("tailwind",atk("p2a","Dragon Claw","p1b",{b:[100]}),tailwind("p2b"))];
  const r=compareJointActions(input(roster,own,opp,{...speedOpts,icy_wind_gravity_confirmed:true}));
  assert.equal(r.available,true,r.reason);const q=r.choices[0].responses[0];
  // c after newly activated Tailwind (101); after connected Icy Wind
  // floor(101*2/3)=67. If setter is fully paralyzed, c retains 101.
  assert.deepEqual(q.feasible_move_orders.map(x=>x.join(",")).sort(),
    ["p2b,p1a,p1b,p2a","p2b,p1a,p2a,p1b"].sort());
  assert.deepEqual(hp(q,"d"),{min:90,max:100});
  const together=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,100),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,75)];
  const same=compareJointActions(input(together,[choice("both",icy("p1a",{c:[10],d:[0]},{c:[20],d:[0]}),scary("p1b","p2a"))],
    [choice("attacks",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,icy_wind_gravity_confirmed:true}));
  assert.equal(same.available,true,same.reason);
  assert.deepEqual(same.choices[0].responses[0].feasible_move_orders,[["p1a","p1b","p2b","p2a"]]); // 120 -> 80 -> 48
});

const web=(slot,damage_by_target,single_damage_by_target,target_slots=["p2a","p2b"])=>spread(slot,"Electroweb",target_slots,damage_by_target,single_damage_by_target);
const tomb=(slot,target_slot,damage_by_target)=>atk(slot,"Rock Tomb",target_slot,damage_by_target);
const shot=(slot,target_slot,damage_by_target)=>atk(slot,"Mud Shot",target_slot,damage_by_target);
test("Mud Shot drops Speed only on a positive surviving hit and reorders remaining actions",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105)];
  const own=[choice("shot",shot("p1a","p2a",{c:[0,10]}),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("attack",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))];
  const r=compareJointActions(input(roster,own,opp,speedOpts));assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.equal(q.resolved_attacks.find(a=>a.slot==="p1a").speed_stage_drop_on_positive_hit,1);
  assert.ok(q.feasible_move_orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
  assert.ok(q.feasible_move_orders.some(x=>x.indexOf("p1b")<x.indexOf("p2a")));
  assert.equal(compareJointActions(input(roster,[choice("bad",shot("p1a","p2a",{c:[10]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],speedOpts)).available,false);
  const grounded=compareJointActions(input(roster,[choice("ok",shot("p1a","p2a",{c:[10]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(grounded.available,true,grounded.reason);
  const protectedHit=compareJointActions(input(roster,[choice("guarded",shot("p1a","p2a",{c:[10]}),atk("p1b","Dragon Claw","p2b",{d:[1]}))],
    [choice("protect",guard("p2a"),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(protectedHit.available,true,protectedHit.reason);
  assert.ok(protectedHit.choices[0].responses[0].feasible_move_orders.every(x=>x.indexOf("p2a")<x.indexOf("p1b")||!x.includes("p2a")));
  const immune=compareJointActions(input(roster,[choice("immune",shot("p1a","p2b",{d:[0]}),atk("p1b","Dragon Claw","p2a",{c:[1]}))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(immune.available,true,immune.reason);
  assert.deepEqual(hp(immune.choices[0].responses[0],"d"),{min:100,max:100});
  const ko=compareJointActions(input(roster,[choice("ko",shot("p1a","p2a",{c:[100]}),atk("p1b","Dragon Claw","p2b",{d:[1]}))],
    [choice("targets",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(ko.available,true,ko.reason);
  assert.deepEqual(hp(ko.choices[0].responses[0],"c"),{min:0,max:0});
  assert.ok(hp(ko.choices[0].responses[0],"b").min>0);
  const floor=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,100,-6),stageMon("d","p2","p2b",100,25)];
  const atFloor=compareJointActions(input(floor,[choice("floor",shot("p1a","p2a",{c:[10]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(atFloor.available,true,atFloor.reason);
  const tied=[stageMon("a","p1","p1a",100,120),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105)];
  const tie=compareJointActions(input(tied,[choice("tie",shot("p1a","p2a",{c:[10]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(tie.available,true,tie.reason);assert.ok(tie.choices[0].responses[0].feasible_move_orders.length>=2);
  const tr=[stageMon("a","p1","p1a",100,40),stageMon("b","p1","p1b",100,75),
    stageMon("c","p2","p2a",100,100),stageMon("d","p2","p2b",100,120)];
  const trick=compareJointActions(input(tr,[choice("shot",shot("p1a","p2a",{c:[0,10]}),atk("p1b","Dragon Claw","p2a",{c:[100]}))],
    [choice("attack",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1a",{a:[1]}))],
    {...speedOpts,trick_room:true}));
  assert.equal(trick.available,true,trick.reason);
  assert.ok(trick.choices[0].responses[0].feasible_move_orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
  assert.ok(trick.choices[0].responses[0].feasible_move_orders.some(x=>x.indexOf("p1b")<x.indexOf("p2a")));
  const switched=compareJointActions(input([...roster,mon("e","p2",null,100)],
    [choice("switchhit",shot("p1a","p2a",{c:[10],e:[15]}),guard("p1b"))],
    [choice("swap",swap("p2a","e"),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,mud_shot_gravity_confirmed:true}));
  assert.equal(switched.available,true,switched.reason);
  assert.equal(switched.choices[0].responses[0].resolved_attacks.find(a=>a.slot==="p1a").recipient_id,"e");
});
test("Rock Tomb drops Speed only on a positive surviving hit and reorders remaining actions",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105)];
  const own=[choice("tomb",tomb("p1a","p2a",{c:[0,10]}),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("attack",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))];
  const r=compareJointActions(input(roster,own,opp,speedOpts));assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  assert.equal(q.resolved_attacks.find(a=>a.slot==="p1a").speed_stage_drop_on_positive_hit,1);
  assert.ok(q.feasible_move_orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
  assert.ok(q.feasible_move_orders.some(x=>x.indexOf("p1b")<x.indexOf("p2a")));
  assert.equal(compareJointActions(input(roster,[choice("bad",tomb("p1a","p2a",{c:[10]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],speedOpts)).available,false);
  const grounded=compareJointActions(input(roster,[choice("ok",tomb("p1a","p2a",{c:[10]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,rock_tomb_gravity_confirmed:true}));
  assert.equal(grounded.available,true,grounded.reason);
  const protectedHit=compareJointActions(input(roster,[choice("guarded",tomb("p1a","p2a",{c:[10]}),atk("p1b","Dragon Claw","p2b",{d:[1]}))],
    [choice("protect",guard("p2a"),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,rock_tomb_gravity_confirmed:true}));
  assert.equal(protectedHit.available,true,protectedHit.reason);
  assert.ok(protectedHit.choices[0].responses[0].feasible_move_orders.every(x=>x.indexOf("p2a")<x.indexOf("p1b")||!x.includes("p2a")));
});
test("Electroweb independently misses or drops each surviving recipient and ignores zero-damage immunity",()=>{
  const roster=[stageMon("a","p1","p1a",100,150),stageMon("b","p1","p1b",100,90),
    stageMon("c","p2","p2a",100,120),stageMon("d","p2","p2b",100,105)];
  const own=[choice("web",web("p1a",{c:[0,10],d:[0]},{c:[0,20],d:[0]}),atk("p1b","Dragon Claw","p2a",{c:[100]}))];
  const opp=[choice("attack",atk("p2a","Dragon Claw","p1b",{b:[100]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))];
  const r=compareJointActions(input(roster,own,opp,speedOpts));assert.equal(r.available,true,r.reason);
  const q=r.choices[0].responses[0];
  const hits=q.resolved_attacks.filter(a=>a.slot==="p1a");
  assert.equal(hits.length,2);assert.ok(hits.every(a=>a.speed_stage_drop_on_positive_hit===1));
  assert.deepEqual(hp(q,"d"),{min:100,max:100});
  assert.ok(q.feasible_move_orders.some(x=>x.indexOf("p2a")<x.indexOf("p1b")));
  assert.equal(compareJointActions(input(roster,[choice("bad",web("p1a",{c:[10],d:[10]},{c:[20],d:[20]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],speedOpts)).available,false);
  const grounded=compareJointActions(input(roster,[choice("ok",web("p1a",{c:[10],d:[0]},{c:[20],d:[0]}),guard("p1b"))],
    [choice("targets",atk("p2a","Dragon Claw","p1a",{a:[1]}),atk("p2b","Dragon Claw","p1b",{b:[1]}))],
    {...speedOpts,electroweb_gravity_confirmed:true}));
  assert.equal(grounded.available,true,grounded.reason);
});

test("same-response comparisons distinguish strict interval separation from overlap without pooling responses",()=>{
  const roster=[mon("a","p1","p1a",100,110),mon("b","p2","p2a",100,90)];
  const mine=[choice("attack",atk("p1a","Dragon Claw","p2a",{b:[30]})),choice("protect",guard("p1a"))];
  const theirs=[choice("strong",atk("p2a","Dragon Claw","p1a",{a:[40]})),
    choice("weak",atk("p2a","Power Gem","p1a",{a:[10]})),choice("guard",guard("p2a"))];
  const result=compareJointActions(input(roster,mine,theirs));assert.equal(result.available,true,result.reason);
  assert.deepEqual(result.same_response_comparisons,[
    {first_choice_id:"attack",second_choice_id:"protect",opponent_choice_id:"strong",hp_exchange:{relation:"second_strictly_higher",minimum_gap:10},ko_exchange:{relation:"overlap_or_touch"}},
    {first_choice_id:"attack",second_choice_id:"protect",opponent_choice_id:"weak",hp_exchange:{relation:"first_strictly_higher",minimum_gap:20},ko_exchange:{relation:"overlap_or_touch"}},
    {first_choice_id:"attack",second_choice_id:"protect",opponent_choice_id:"guard",hp_exchange:{relation:"overlap_or_touch"},ko_exchange:{relation:"overlap_or_touch"}}
  ]);
  assert.deepEqual(result.choices[0].across_supplied_responses.hp_exchange,{min:-10,max:20});
});

test("one occupant cannot supply both opening Protect actions",()=>{
  const result=compareJointActions(input(testRoster(),
    [choice("attack",atk("p1a","Aura Sphere","p2a",{c:[25]}),guard("p1b"))],
    [choice("duplicate",guard("p2b"),guard("p2b"))]));
  assert.equal(result.available,false);
  assert.match(result.reason,/one explicitly eligible action/);
});

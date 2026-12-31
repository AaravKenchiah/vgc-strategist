"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const web = path.join(__dirname, "..", "web");
const source = fs.readFileSync(path.join(web, "app.js"), "utf8");
const html = fs.readFileSync(path.join(web, "index.html"), "utf8");

function frontend(storage=new Map(), fetchMock=()=>new Promise(()=>{}), extraGlobals={}, preview=false) {
  const nodes = new Map(), calls = [], missingIds=new Set();
  const context = new Proxy({}, {get: (_, key) => (...args) => {
    calls.push([key,...args]);
    if (key==="createLinearGradient") return {addColorStop(){}};
  }});
  function node(tag){return {tagName:typeof tag==="string"?tag.toUpperCase():undefined,textContent:"",className:"",value:"",hidden:false,style:{setProperty(name,value){this[name]=value;},removeProperty(name){delete this[name];}},classList:{toggle(){}},children:[],attributes:{},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},getAttribute(name){return this.attributes[name]??null;},focus(options){this.focused=true;this.focusOptions=options;},scrollIntoView(options){this.scrolledIntoView=options||true;},getBoundingClientRect(){return {left:10,right:60,top:100,bottom:144,width:50,height:44};},contains(target){return target===this||this.children.some(n=>n?.contains?.(target));},listeners:{},addEventListener(event,fn){this.listeners[event]=fn;},append(...items){for(const item of items){if(item&&typeof item==="object")item.parentNode=this;}this.children.push(...items)},insertBefore(item,before){if(before==null){this.append(item);return item;}const i=this.children.indexOf(before);if(i<0)throw Error("Invalid insert anchor");item.parentNode=this;this.children.splice(i,0,item);return item;},replaceChildren(...items){for(const item of this.children){if(item&&typeof item==="object")item.parentNode=null;}this.children=[];this.append(...items);},replaceWith(...items){if(!this.parentNode)return;const p=this.parentNode,i=p.children.indexOf(this);if(i<0)return;p.children.splice(i,1,...items);for(const item of items){if(item&&typeof item==="object")item.parentNode=p;}this.parentNode=null;},remove(){this.replaceWith();}};}
  function getElementById(id) {
    if(missingIds.has(id))return null;
    assert.ok(html.includes('id="'+id+'"'), "missing HTML target: "+id);
    if (!nodes.has(id)) nodes.set(id, {
      ...node(), listeners:{}, addEventListener(event,fn){this.listeners[event]=fn;},
      getBoundingClientRect(){return {left:0,top:0,right:260,bottom:232,width:260,height:232};}, getContext(){return context;}, showPopover(){this.open=true;},hidePopover(){this.open=false;},matches(selector){return selector===":popover-open"&&!!this.open;}
    });
    return nodes.get(id);
  }
  // The DOM harness models only the workspace selector used by application code.
  const navLinks=[...html.matchAll(/<a\b[^>]*data-target="([^"]+)"[^>]*>/g)]
    .map(([,target])=>({...node("a"),dataset:{target}}));
  const sandbox=vm.createContext({
    document:{body:{dataset:preview?{preview:"synthetic"}:{}},getElementById,listeners:{},addEventListener(event,fn){this.listeners[event]=fn;},documentElement:{clientWidth:1024,clientHeight:768},querySelectorAll:selector=>selector==="#workspace-nav [data-target]"?navLinks:[],createElement:node},
    ResizeObserver:class{observe(){}}, window:{innerWidth:1024,innerHeight:768,devicePixelRatio:1,listeners:{},addEventListener(event,fn){this.listeners[event]=fn;}},
    fetch:fetchMock,localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    ...extraGlobals
  });
  vm.runInContext(source,sandbox);
  const evaluate=script=>vm.runInContext(script,sandbox);
  return {getElementById,evaluate,calls,navLinks,missingIds,document:sandbox.document,window:sandbox.window};
}

test("selected turn displays before, after, and signed net change",()=>{
  const {getElementById:el,evaluate}=frontend();
  evaluate(`report={result:"win",probability_model:{available:true}};
    renderOutlook({turn:6,estimated_win_probability_at_start:.983},
                  {turn:7,estimated_win_probability_at_start:.927});`);
  assert.equal(el("outlook-title").textContent,"Turn 6 outlook");
  assert.equal(el("before-prob").textContent,"98.3%");
  assert.equal(el("after-prob").textContent,"92.7%");
  assert.equal(el("turn-delta").textContent,"−5.6 pp");
  assert.equal(el("turn-delta").className,"negative");
  assert.match(el("outlook-note").textContent,/start of turn 7/);
  evaluate(`renderOutlook({turn:7,estimated_win_probability_at_start:.3},
                          {turn:8,estimated_win_probability_at_start:.7});`);
  assert.equal(el("turn-delta").textContent,"+40.0 pp");
  assert.equal(el("turn-delta").className,"positive");
});

test("last turn shows observed outcome rather than an estimated after probability",()=>{
  const {getElementById:el,evaluate}=frontend();
  for (const [result,label] of [["win","Victory"],["loss","Defeat"],["tie","Tie"]]){
    evaluate(`report={result:"${result}",probability_model:{available:true}};
      renderOutlook({turn:10,estimated_win_probability_at_start:.6},undefined);`);
    assert.equal(el("after-label").textContent,"Final result");
    assert.equal(el("after-prob").textContent,label);
    assert.equal(el("turn-delta").textContent,"—");
    assert.match(el("outlook-note").textContent,/observed, not a model estimate/);
  }
});

test("unsupported model and zero probability are handled without stale numbers",()=>{
  const {getElementById:el,evaluate}=frontend();
  evaluate(`report={result:"loss",probability_model:{available:true}};
    renderOutlook({turn:1,estimated_win_probability_at_start:0},
                  {turn:2,estimated_win_probability_at_start:0});`);
  assert.equal(el("before-prob").textContent,"0.0%");
  assert.equal(el("turn-delta").textContent,"0.0 pp");
  evaluate(`report.probability_model.available=false;renderOutlook({turn:1},{turn:2});`);
  assert.equal(el("before-prob").textContent,"—");
  assert.equal(el("after-label").textContent,"After turn");
  assert.equal(el("after-prob").textContent,"—");
  assert.equal(el("turn-delta").textContent,"—");
  assert.equal(el("turn-delta").className,"");
});

test("plot highlights the two boundaries, with no fabricated terminal interval",()=>{
  const {evaluate,calls}=frontend();
  evaluate(`report={probability_model:{available:true},turns:[{turn:1,estimated_win_probability_at_start:.3},{turn:2,estimated_win_probability_at_start:.6},{turn:3,estimated_win_probability_at_start:.8}]};selected=1;draw();`);
  assert.equal(calls.filter(c=>c[0]==="fillRect").length,1);
  assert.equal(calls.filter(c=>c[0]==="arc"&&c[3]===5).length,2);
  calls.length=0;
  evaluate("selected=2;draw();");
  assert.equal(calls.filter(c=>c[0]==="fillRect").length,0);
  assert.equal(calls.filter(c=>c[0]==="arc"&&c[3]===5).length,1);
});

test("explanations show signed model factors and clear on unsupported/final turns",()=>{
  const {getElementById:el,evaluate}=frontend();
  evaluate(`const factors=[{label:"Stat stages",contribution:-.05,inputs:[{label:"Attack stages",from:0,to:-2}]}];
    renderExplanation({turn:1,estimated_win_probability_at_start:.45,change_to_next_turn:.05,
      probability_explanation:{before:factors,change:[{label:"Active HP",contribution:.05,inputs:[{label:"Combined HP",from:0,to:1}]}]}});`);
  assert.equal(el("explanation").hidden,false);
  assert.equal(el("why-before").textContent,"Why 45.0% before turn 1?");
  assert.equal(el("before-factors").children[0].children[0].children[1].textContent,"−5.0 pp");
  assert.equal(el("before-factors").children[0].children[1].textContent,"Attack stages: -2");
  assert.equal(el("change-factors").children[0].children[0].children[1].textContent,"+5.0 pp");
  assert.equal(el("change-factors").children[0].children[1].textContent,"Combined HP: 0 → 1");
  evaluate(`renderExplanation({turn:2,estimated_win_probability_at_start:.5,probability_explanation:{before:[]}});`);
  assert.equal(el("why-change-wrap").hidden,true);
  assert.equal(el("change-factors").children.length,0);
  evaluate("renderExplanation({turn:1})");
  assert.equal(el("explanation").hidden,true);
  assert.equal(el("before-factors").children.length,0);
});

test("mechanics panel labels assumptions and hides unavailable content",()=>{
  const {getElementById:el,evaluate}=frontend();
  evaluate(`report={perspective:"p1",mechanics:{available:true}};
    renderMechanics({turn:1,mechanics:{boards:[{slot:"p1a",species:"Whimsicott",types:["Grass","Fairy"],base_stats:{spe:116},speed:{min:122,max:184}}],pairs:[],choices:[{species:"Whimsicott",options:[{name:"Moonblast",source:"used this turn",used:true,type:"Fairy",category:"Special",power:95,priority:0,targets:[{species:"Salamence",type_multiplier:2,damage:{min:61.2,max:74.1}}]}]}]}});`);
  assert.equal(el("mechanics-panel").hidden,false);
  assert.match(el("mechanics-status").textContent,/separate from the win-probability model/);
  assert.match(el("mechanics-choices").children[0].children[1].children[2].textContent,/61.2–74.1% scenario damage/);
  evaluate(`report.mechanics={available:false,reason:"Missing calculator"};renderMechanics({turn:2});`);
  assert.equal(el("mechanics-content").hidden,true);
  assert.equal(el("mechanics-status").textContent,"Missing calculator");
});

test("team profiles validate, persist, reload, clear and delete without server persistence",async()=>{
  const store=new Map(),calls=[];
  const team=Array.from({length:6},(_,i)=>({species:"Mon "+i,ability:"Ability",item:"",nature:"Adamant",moves:["A","B","C","D"],stats:{spe:100}}));
  const mock=async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return {ok:true,json:async()=>({team})};};
  const a=frontend(store,mock);
  a.getElementById("team-text").value="export text";
  a.getElementById("team-name").value="Ladder";
  await a.evaluate("previewOrSave(true)");
  assert.equal(calls[0][0],"/api/team");
  assert.deepEqual(calls[0][1],{team:"export text"});
  assert.equal(a.getElementById("team-status").textContent,"Profile saved on this browser.");
  assert.equal(a.getElementById("team-summary").children.length,6);
  const b=frontend(store,mock);
  b.evaluate('selectProfile("Ladder")');
  assert.equal(b.getElementById("team-text").value,"export text");
  assert.equal(b.getElementById("team-name").value,"Ladder");
  b.getElementById("team-clear").listeners.click();
  assert.equal(b.getElementById("team-text").value,"");
  assert.equal(b.evaluate("readProfiles().length"),1);
  b.getElementById("team-select").value="Ladder";
  b.getElementById("team-delete").listeners.click();
  assert.equal(b.evaluate("readProfiles().length"),0);
});

test("rejected imports cannot overwrite saved profiles",async()=>{
  const key="vgc.review.teams.v1",store=new Map([[key,JSON.stringify([{name:"Ladder",text:"original"}])]]);
  const a=frontend(store,async()=>({ok:false,json:async()=>({error:"Wrong format"})}));
  a.getElementById("team-text").value="bad";
  a.getElementById("team-name").value="Ladder";
  await a.evaluate("previewOrSave(true)");
  assert.equal(a.getElementById("team-status").textContent,"Wrong format");
  assert.equal(JSON.parse(store.get(key))[0].text,"original");
});

test("mechanics shows item evidence, observed order and base priority comparisons",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  // Use the same renderer harness as the existing mechanics test.
  run(`report={perspective:"p1",mechanics:{available:true}};
    renderMechanics({turn:7,mechanics:{boards:[{slot:"p1a",species:"Sneasler",types:["Fighting","Poison"],base_stats:{spe:120},speed:{min:140,max:172},battle_state:{item:"",ability:"Unburden",item_source:"observed",ability_source:"imported/form assumption",unburden:true}}],pairs:[],observed_move_order:[{slot:"p2a",species:"Arcanine-Hisui",move:"Extreme Speed",base_priority:2}],choices:[{species:"Sneasler",options:[{name:"Protect",category:"Status",type:"Normal",power:0,priority:4,source:"imported team",targets:[],priority_comparisons:[{opponent:"Arcanine-Hisui",move:"Extreme Speed",priority:2,comparison:"higher"}]}]}]}});`);
  assert.match(el("mechanics-stats").children[0].children.at(-1).textContent,/Unburden scenario/);
  assert.match(el("mechanics-order").children[0].textContent,/Extreme Speed · base priority 2/);
  assert.match(el("mechanics-choices").children[0].children[1].children.at(-1).textContent,/higher base priority/);
});

test("incoming scenarios distinguish normal, critical and missing estimates",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p1",mechanics:{available:true}};
    renderMechanics({turn:2,mechanics:{boards:[],pairs:[],choices:[],incoming:[
      {attacker:"Arcanine-Hisui",move:"Extreme Speed",defender:"Sneasler",state_basis:"Before logged move",hp_fraction:.65,
      observed_critical:true,observed_damage:{before:.65,after:0},
      scenarios:[{label:"Neutral attacker",normal:{min:41,max:48,ko:"below"},critical:{min:61,max:72,ko:"overlap"},assumptions:"unknown item omitted"}]}
    ]}});`);
  const card=el("mechanics-incoming").children[0];
  assert.match(card.children[0].textContent,/Extreme Speed/);
  assert.match(card.children[2].textContent,/Critical hit recorded/);
  assert.match(card.children[3].textContent,/65.0% → 0.0%/);
  assert.match(card.children[4].children[1].textContent,/Normal hit: 41.0–48.0%/);
  assert.match(card.children[4].children[2].textContent,/Critical hit: 61.0–72.0%/);
  evaluate(`renderMechanics({turn:3,mechanics:{boards:[],pairs:[],choices:[],incoming:[]}})`);
  assert.equal(el("mechanics-incoming").children.length,1);
  assert.match(el("mechanics-incoming").children[0].textContent,/No supported/);
});


test("exact chart data table supports terminal and unavailable states",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderChartData([{turn:1,estimated_win_probability_at_start:.45,change_to_next_turn:-.15},{turn:2,estimated_win_probability_at_start:.30}],true);`);
  assert.equal(el("chart-data").hidden,false);
  const rows=el("chart-data-rows").children;
  assert.equal(rows[0].children[0].scope,"row");
  assert.equal(rows[0].children[1].textContent,"45.0%");
  assert.equal(rows[0].children[2].textContent,"−15.0 pp");
  assert.equal(rows[1].children[2].textContent,"—");
  evaluate("renderChartData([],false)");
  assert.equal(el("chart-data").hidden,true);
  assert.equal(el("chart-data-rows").children.length,0);
});

test("turn keyboard controls clamp at boundaries and focus the selected button",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={turns:[{turn:1},{turn:2},{turn:3}]};selected=1;
    $("turn-buttons").replaceChildren(el("button","T1"),el("button","T2"),el("button","T3"));
    selectTurn=i=>{selected=i};`);
  let prevented=false;
  el("turn-buttons").listeners.keydown({key:"End",preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(evaluate("selected"),2);
  assert.equal(el("turn-buttons").children[2].focused,true);
  assert.equal(el("turn-buttons").children[2].focusOptions.preventScroll,true);
  el("turn-buttons").listeners.keydown({key:"ArrowRight",preventDefault(){}});
  assert.equal(evaluate("selected"),2);
  el("turn-buttons").listeners.keydown({key:"Home",preventDefault(){}});
  assert.equal(evaluate("selected"),0);
  el("turn-buttons").listeners.keydown({key:"ArrowLeft",preventDefault(){}});
  assert.equal(evaluate("selected"),0);
});

test("conditional alternatives are displayed as comparison evidence and clear between turns",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderAlternatives({turn:4,mechanics:{alternatives:{available:true,assumptions:["Single hit if it executes"],groups:[{
    actor:"Sneasler",target:"Heatran",form:"current",scenario:"Neutral assumed",target_hp_fraction:.6,target_scenario_max_hp:160,
    actor_speed:{min:160,max:182},target_speed:{min:80,max:120},
    candidates:[{move:"Close Combat",source:"imported team",base_priority:0,damage:{min:70,max:82,effective_type:"Fighting"},threshold:"at_or_above"},
      {move:"Earthquake",source:"earlier observed",base_priority:0,spread:true,ally_risk:true,damage:{min:50,max:60},threshold:"overlap"}],
    separated_damage:[{higher:"Close Combat",lower:"Earthquake"}]
  }],protection_checks:[{actor:"Sneasler",attacker:"Heatran",move:"Earth Power",observed_critical:true,assumption:"If legal and successful protection would block the hit.",scenarios:[{label:"Neutral",normal:{min:70,max:90},critical:null}]}]}}});`);
  const [group,protect]=el("alternative-groups").children;
  assert.equal(el("alternative-panel").hidden,false);
  assert.match(el("alternative-status").textContent,/not a best-move recommendation/);
  assert.match(group.children[0].textContent,/Sneasler → Heatran/);
  assert.match(group.children[4].children[0].children[1].textContent,/70.0–82.0%/);
  assert.match(group.children[5].children.at(-1).textContent,/Possible ally damage not calculated/);
  assert.match(protect.children[1].textContent,/critical/);
  assert.match(el("alternative-assumption-list").children[0].textContent,/Single hit/);
  evaluate(`renderAlternatives({turn:5,mechanics:{alternatives:{available:false,reason:"No supported comparisons",assumptions:[]}}})`);
  assert.equal(el("alternative-groups").children.length,0);
  assert.equal(el("alternative-status").textContent,"No supported comparisons");
  evaluate("renderAlternatives({turn:6})");
  assert.equal(el("alternative-panel").hidden,true);
  assert.equal(el("alternative-status").textContent,"");
});


test("review roadmap groups flags without equating model changes with observed decisions",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderRoadmap([
    {turn:1,review_points:[{category:"missed_move"}],change_to_next_turn:.02},
    {turn:2,review_points:[{category:"critical_hit_received"},{category:"critical_hit_received"},{category:"unfavorable_faint_exchange"}]},
    {turn:3,review_points:[],change_to_next_turn:-.25},
    {turn:4,review_points:[{category:"action_interrupted"}]},
    {turn:5,review_points:[]}
  ],2,true)`);
  const counts=el("roadmap-counts").children;
  assert.deepEqual(counts.map(c=>c.children[0].textContent),["1","1","2"]);
  const cards=el("roadmap-turns").children;
  assert.deepEqual(cards.map(c=>c.children[0].children[0].textContent),["Turn 3","Turn 1","Turn 2"]);
  assert.equal(cards[0].children[1].children[0].textContent,"Estimated shift");
  assert.equal(cards[0].children[1].children.length,1);
  assert.deepEqual(cards[2].children[1].children.map(c=>c.textContent),["Critical-hit context","Decision review"]);
  assert.equal(el("roadmap-more").hidden,false);
  assert.equal(el("roadmap-more-label").textContent,"Show 1 more flagged turns");
  assert.equal(el("roadmap-more-turns").children[0].children[0].children[0].textContent,"Turn 4");
  evaluate("updateRoadmapSelection(2)");
  assert.equal(cards[0].attributes["aria-pressed"],"true");
  assert.equal(cards[1].attributes["aria-pressed"],"false");
  evaluate(`$("turn-buttons").replaceChildren(el("button","T1"),el("button","T2"),el("button","T3"));selectTurn=i=>{selected=i};`);
  cards[1].focus();
  cards[1].listeners.click();
  assert.equal(evaluate("selected"),0);
  assert.equal(cards[1].focused,true);
  assert.equal(el("turn-buttons").children[0].focused,undefined,"selection must not redirect focus");
});

test("roadmap clears stale cards and hides model shifts when model unavailable",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderRoadmap([{turn:1,review_points:[],change_to_next_turn:-.75}],0,false);`);
  assert.equal(el("roadmap-turns").children.length,0);
  assert.equal(el("roadmap-more").hidden,true);
  assert.match(el("roadmap-order").textContent,/not evidence of mistake-free/);
  evaluate(`renderRoadmap([{turn:1,review_points:[{category:"missed_move"}],change_to_next_turn:-.75}],0,false);`);
  const card=el("roadmap-turns").children[0];
  assert.equal(card.children[0].children.length,1);
  assert.equal(card.children[1].children[0].textContent,"Uncertain outcome");
});

test("turn coaching uses questions and preserves exact evidence, not move grades",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderReviewPoints({turn:6,change_to_next_turn:-.13,review_points:[
    {category:"critical_hit_received",explanation:"Sneasler received a critical hit."},
    {category:"unfavorable_faint_exchange",explanation:"Your side lost 1 Pokémon."},
    {category:"missed_move",explanation:"Salamence missed."}
  ],mechanics:{alternatives:{available:true}}},true);`);
  const [model,crit,decision,uncertain,link]=el("points").children;
  assert.equal(model.children[0].textContent,"Estimated shift");
  assert.equal(crit.children[2].textContent,"Sneasler received a critical hit.");
  assert.match(crit.children[3].textContent,/guaranteed to be critical/);
  assert.match(decision.children[3].textContent,/Legality and outcome are not established/);
  assert.match(uncertain.children[3].textContent,/does not establish why/);
  assert.equal(link.href,"#alternative-panel");
  evaluate(`renderReviewPoints({turn:7,change_to_next_turn:-.3,review_points:[]},false);`);
  assert.equal(el("points").children.length,1);
  assert.match(el("points").children[0].textContent,/Unflagged turns can still/);
});

test("multiple observations retain evidence but repeat the group prompt only once",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderReviewPoints({turn:6,review_points:[
    {category:"critical_hit_received",explanation:"Sneasler received a critical hit."},
    {category:"critical_hit_received",explanation:"Heatran received a critical hit."}
  ]},false)`);
  const [first,second]=el("points").children;
  assert.equal(first.children[2].textContent,"Sneasler received a critical hit.");
  assert.equal(second.children[2].textContent,"Heatran received a critical hit.");
  assert.match(first.children[3].textContent,/guaranteed to be critical/);
  assert.equal(second.children.length,3,"do not repeat the same review prompt");
});

test("observed HP loss has its own factual roadmap and coaching context",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p1",probability_model:{available:false}};
    const hpTurn={turn:3,events:[{kind:"damage",slot:"p1a",species:"Incineroar",previous_hp_fraction:1,hp_fraction:.45}],
      review_points:[{category:"large_observed_hp_loss",explanation:"Displayed HP fell from 100.0% to 45.0%. The reading does not establish the cause.",evidence:{slot:"p1a"}}]};
    renderRoadmap([hpTurn],null,false);
    renderReviewPoints(hpTurn,false);
    renderCoach(hpTurn);`);
  assert.equal(el("roadmap-turns").children[0].children[1].children[0].textContent,"Observed HP loss");
  const count=el("roadmap-counts").children.find(c=>c.children[1].textContent==="Observed HP loss turn");
  assert.equal(count.children[0].textContent,"1");
  const point=el("points").children[0];
  assert.equal(point.children[0].textContent,"Observed HP loss");
  assert.match(point.children[2].textContent,/100.0% to 45.0%/);
  assert.match(point.children[3].textContent,/conditional.*not establish/i);
  assert.doesNotMatch(point.children[3].textContent,/action failed/);
  assert.equal(el("coach-heading").textContent,"Large observed HP loss");
  assert.match(el("coach-text").textContent,/100.0% to 45.0%/);
  assert.match(el("coach-question").textContent,/conditional/);
});

test("conditional priority evidence distinguishes effective brackets, prevention and speed assumptions",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p1",mechanics:{available:true}};
    const priority={base:0,effective:1,modifiers:[{name:"Prankster",delta:1}],
      notes:["Rounded HP not used"],basis:"turn start",ability_source:"imported",assumption:"Not guaranteed action order or legality."};
    const block={status:"blocked",reasons:["Opposing Dark type"],assumption:"Conditional interaction only."};
    const unresolved={status:"uncertain",reasons:["Grounding uncertain"]};
    renderMechanics({turn:1,mechanics:{
      boards:[{slot:"p1a",species:"Ludicolo",types:["Water","Grass"],base_stats:{spe:70},
        speed:{min:140,max:244},speed_condition:{multiplier:2,reason:"Conditional Swift Swim with recorded weather."}}],
      pairs:[],observed_move_order:[{slot:"p1a",species:"Whimsicott",move:"Taunt",base_priority:0,priority_detail:priority}],
      incoming:[{attacker:"Sneasler",move:"Fake Out",defender:"Ludicolo",priority_detail:{base:3,effective:null,notes:["Unresolved suppression"]},priority_prevention:unresolved,unavailable:"No damage estimate."}],
      choices:[{species:"Whimsicott",options:[
        {name:"Taunt",source:"imported team",type:"Dark",category:"Status",power:0,priority:0,priority_detail:priority,
          targets:[],priority_targets:[{slot:"p2a",species:"Tyranitar",priority_prevention:block}],
          priority_comparisons:[{opponent:"Sneasler",move:"Fake Out",priority:3,comparison:"lower",effective_priority:3,effective_comparison:"lower",scope:"Retrospective conditional bracket."}]},
        {name:"Fake Out",source:"earlier observed",type:"Normal",category:"Physical",power:40,priority:3,mega_priority_detail:{base:3,effective:3},
          targets:[{slot:"p2a",species:"Tyranitar",type_multiplier:1,damage:null,priority_prevention:unresolved,mega_species:"Example-Mega",mega_damage:null,mega_priority_prevention:block}],
          priority_targets:[{slot:"p2a",species:"Tyranitar",priority_prevention:unresolved}]}
      ]}]
    }});`);
  const flatten=n=>[n.textContent,...n.children.flatMap(flatten)].join(" ");
  assert.match(flatten(el("mechanics-stats")),/Weather\/terrain speed factor: 2× · Conditional Swift Swim/);
  assert.match(flatten(el("mechanics-order")),/Base priority 0 · Conditional effective priority \+1/);
  assert.match(flatten(el("mechanics-order")),/Prankster \+1/);
  assert.match(flatten(el("mechanics-incoming")),/Conditional effective priority unresolved/);
  assert.match(flatten(el("mechanics-incoming")),/Priority prevention unresolved/);
  const [taunt,fakeOut]=el("mechanics-choices").children[0].children.slice(1);
  assert.match(flatten(taunt),/Tyranitar · Priority prevention conditionally indicated/);
  assert.match(flatten(taunt),/Opposing Dark type/);
  assert.match(flatten(taunt),/lower base priority/);
  assert.match(flatten(taunt),/lower conditional effective priority/);
  assert.match(flatten(taunt),/Retrospective conditional bracket/);
  assert.deepEqual(flatten(fakeOut).match(/Priority prevention unresolved/g),["Priority prevention unresolved"]);
  assert.match(flatten(fakeOut),/damage unavailable/);
  assert.match(flatten(fakeOut),/If Mega evolves · Base priority \+3/);
  assert.match(flatten(fakeOut),/If Example-Mega vs Tyranitar · Priority prevention conditionally indicated/);
  evaluate(`const p=el("div");renderPriorityPrevention(p,{status:"not_identified"},"Target");$("mechanics-order").replaceChildren(p);`);
  assert.match(flatten(el("mechanics-order")),/No prevention identified by supported checks/);
});

test("mechanics shows new speed factors and withheld estimates without duplicating legacy explanations",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",mechanics:{available:true}};renderMechanics({turn:1,mechanics:{boards:[
    {slot:"p1a",species:"Ludicolo",types:["Water","Grass"],base_stats:{spe:70},speed:{min:140,max:244},
      speed_condition:{multiplier:2,reason:"Legacy Swift Swim"},
      speed_modifiers:{available:true,modifiers:[{name:"Swift Swim",multiplier:2},{name:"Tailwind",multiplier:2},{name:"Paralysis",multiplier:.5}],paralysis:.5}},
    {slot:"p2a",species:"Sneasler",types:["Fighting"],base_stats:{spe:120},speed:null,
      speed_modifiers:{available:false,modifiers:[],reason:"Reported speed item may be suppressed; conditional speed withheld."}}
  ],pairs:[],choices:[],incoming:[],observed_move_order:[]}});`);
  const text=boardText(el("mechanics-stats"));
  assert.match(text,/Conditional speed factors: Swift Swim ×2 · Tailwind ×2 · Paralysis ×0.5/);
  assert.match(text,/Speed unavailable.*Speed withheld: Reported speed item may be suppressed/);
  assert.doesNotMatch(text,/Legacy Swift Swim/);
});

test("replay joint scenarios distinguish paired choices, responses and neutral HP/KO envelopes",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p1"};
    const env=(min,max=min)=>({min,max});
    const own=[{kind:"attack",slot:"p1a",actor_id:"p1a",move:"Fake Out",effective_priority:3,target_slot:"p2a",conditional_flinch:true},
      {kind:"protect",slot:"p1b",actor_id:"p1b",move:"Protect",effective_priority:4,success_outcomes:[true,false]}];
    const opponent=[{kind:"attack",slot:"p2a",actor_id:"p2a",move:"Heat Wave",effective_priority:0,target_slots:["p1a","p1b"]}];
    const response={opponent_choice_id:"r1",opponent_actions:opponent,hp_exchange:env(-20,50),ko_exchange:env(-1,1),
      by_side:{p1:{hp_lost:env(30,70),kos:env(0,1),active_alive:env(1,2)},p2:{hp_lost:env(10,120),kos:env(0,1),active_alive:env(1,2)}},
      remaining_hp:[{id:"p1a",side:"p1",max_hp:140,hp:env(70,110)}],distinct_hp_outcomes:5,
      resolved_attacks:[{slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[10,12],flinch_on_positive_hit:true}]};
    const second={...response,opponent_choice_id:"r2",opponent_actions:[{kind:"protect",slot:"p2a",actor_id:"p2a",move:"Protect",effective_priority:4,success_outcomes:[true]}],hp_exchange:env(-10,0)};
    renderJointScenarios({turn:4,mechanics:{joint_scenarios:{
      available:true,mode:"replay-neutral-joint-v1",assumptions:["No inferred legal actions."],
      roster:[{id:"p1a",slot:"p1a",species:"Sneasler",side:"p1",max_hp:140,hp:110,hp_fraction:.786,speed:env(140,170)},
        {id:"p1b",slot:"p1b",species:"Primarina",side:"p1",max_hp:130,hp:130,hp_fraction:1,speed:env(70,90)},
        {id:"p2a",slot:"p2a",species:"Heatran",side:"p2",max_hp:150,hp:150,hp_fraction:1,speed:env(80,120)}],
      enumeration:{own_total:5,own_included:2,omitted_own:3,opponent_total:4,opponent_included:2,omitted_opponent:2,budget_fallback:"bounded_diverse"},
      choices:[
        {choice_id:"first",your_actions:own,across_supplied_responses:{hp_exchange:env(-20,50),ko_exchange:env(-1,1)},responses:[response,second]},
        {choice_id:"second",your_actions:[{kind:"protect",slot:"p1a",actor_id:"p1a",move:"Protect",effective_priority:4,success_outcomes:[true]}],across_supplied_responses:{hp_exchange:env(0,90),ko_exchange:env(0,1)},responses:[second]}
      ]
    }}});`);
  const flatten=n=>[n.textContent,...n.children.flatMap(flatten)].join(" ");
  assert.equal(el("joint-panel").hidden,false);
  assert.equal(el("joint-badge").textContent,"Neutral build scenarios");
  assert.match(el("joint-status").textContent,/not probabilities, move grades, or recommendations/);
  assert.match(el("joint-status").textContent,/Neutral level-50 zero-SP assumptions on both sides, even with an imported team/);
  assert.match(flatten(el("joint-enumeration")),/2 of 5 included/);
  assert.match(flatten(el("joint-enumeration")),/Omitted profiles have no inferred outcomes/);
  assert.match(flatten(el("joint-enumeration")),/bounded diverse profile sample.*computation budget, not according to likelihood or move quality/);
  const [,first,second]=el("joint-choices").children;
  assert.equal(first.open,true);assert.equal(second.open,false); // Original order, no score sorting.
  assert.match(flatten(first.children[0]),/Sneasler \(A\) · Fake Out → Heatran/);
  assert.match(flatten(first.children[0]),/−20 to \+50 HP/);
  assert.match(flatten(first),/included Protect branches: success \/ failure/);
  assert.match(flatten(first),/Conditional opening-turn flinch.*assuming no flinch immunity/);
  assert.match(flatten(first),/conditional flinch if a positive hit occurs before the target acts/);
  const [, , , r1,r2]=first.children[1].children;
  assert.equal(r1.open,true);assert.equal(r2.open,false);
  assert.match(flatten(r1),/Heat Wave → Sneasler.*starting occupant of P1A.*Primarina.*starting occupant of P1B/);
  assert.match(flatten(r1),/HP lost: 30 to 70 HP/);
  assert.match(flatten(r1),/Pokémon fainted: 0 to 1/);
  assert.match(flatten(r1),/Ending HP envelopes for this response/);
  assert.match(flatten(r1),/70 to 110 HP/);
  assert.match(flatten(r1),/5 distinct ending HP vectors.*not weighted outcomes/);
  assert.match(flatten(r2.children[0]),/Protect/);
  assert.match(flatten(el("joint-roster-list")),/Starting scenario HP: 110 \/ 140 · replay 78.6%/);
  assert.match(flatten(el("joint-assumption-list")),/No inferred legal actions/);
});

test("build selector keeps imported scenarios separate from neutral and resets without stale data",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const variant={turn:2,mechanics:{
      joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",roster:[{id:"p1a",slot:"p1a",side:"p1",species:"Sneasler",hp:120,max_hp:120}],assumptions:["Neutral only"],choices:[]},
      joint_imported_scenarios:{available:true,mode:"replay-imported-vs-neutral-joint-v1",roster:[{id:"p1a",slot:"p1a",side:"p1",species:"Sneasler",hp:136,max_hp:136,build_source:"matched imported"},{id:"p2a",slot:"p2a",side:"p2",species:"Heatran",hp:150,max_hp:150,build_source:"neutral opponent"}],assumptions:["Imported-only conditional restriction"],choices:[]}
    }};renderJointScenarios(variant);`);
  const picker=el("joint-build-picker"), select=el("joint-build-mode");
  assert.equal(picker.hidden,false);
  assert.equal(select.value,"neutral");
  assert.equal(el("joint-badge").textContent,"Neutral build scenarios");
  assert.match(boardText(el("joint-roster-list")),/120 \/ 120/);
  select.listeners.change({target:{value:"imported"}});
  assert.equal(select.value,"imported");
  assert.equal(el("joint-badge").textContent,"Imported player build");
  assert.match(el("joint-status").textContent,/Imported player builds vs neutral opposing builds/);
  assert.match(boardText(el("joint-roster-list")),/matched imported.*136 \/ 136.*neutral opponent/);
  assert.doesNotMatch(boardText(el("joint-roster-list")),/120 \/ 120/);
  assert.match(boardText(el("joint-assumption-list")),/Imported-only conditional restriction/);
  select.listeners.change({target:{value:"neutral"}});
  assert.match(boardText(el("joint-assumption-list")),/Neutral only/);
  assert.doesNotMatch(boardText(el("joint-assumption-list")),/Imported-only/);
  run(`renderJointScenarios({turn:3,mechanics:{joint_scenarios:{available:false,mode:"replay-neutral-joint-v1",reason:"No neutral results"},joint_imported_scenarios:{available:false,mode:"replay-imported-vs-neutral-joint-v1",reason:"Missing complete SP"}}});`);
  select.listeners.change({target:{value:"imported"}});
  assert.match(el("joint-status").textContent,/Imported-player scenario: Missing complete SP/);
  assert.equal(el("joint-choices").children.length,0);
  assert.equal(el("joint-roster-list").children.length,0);
  run(`renderJointScenarios({turn:4,mechanics:{joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",choices:[]}}});`);
  assert.equal(picker.hidden,true);
  assert.equal(select.value,"neutral");
  assert.doesNotMatch(el("joint-status").textContent,/Missing complete SP/);
});

test("joint scenarios clear stale comparisons on unsupported, unavailable and old payloads",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderJointScenarios({turn:2,mechanics:{joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",choices:[],assumptions:["Prior assumption"]}}});`);
  assert.equal(el("joint-choices").children.length,1);
  evaluate(`renderJointScenarios({turn:3,mechanics:{joint_scenarios:{available:false,mode:"replay-neutral-joint-v1",reason:"Opposing moves unknown",enumeration:{own_total:4,own_included:2,omitted_own:2},assumptions:["Unsupported mechanics withheld"]}}});`);
  assert.equal(el("joint-badge").textContent,"Unavailable");
  assert.equal(el("joint-status").textContent,"Opposing moves unknown");
  assert.equal(el("joint-choices").children.length,0);
  assert.match(el("joint-enumeration").children[1].textContent,/No outcomes were calculated/);
  assert.equal(el("joint-assumption-list").children[0].textContent,"Unsupported mechanics withheld");
  evaluate(`renderJointScenarios({turn:4,mechanics:{joint_scenarios:{available:true,mode:"future-schema"}}});`);
  assert.equal(el("joint-badge").textContent,"Unsupported format");
  assert.equal(el("joint-enumeration").hidden,true);
  evaluate("renderJointScenarios({turn:5})");
  assert.equal(el("joint-panel").hidden,true);
  assert.equal(el("joint-choices").children.length,0);
  assert.equal(el("joint-assumption-list").children.length,0);
});

test("joint response routing separates original target slot from hypothetical switched recipient",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p1"};renderJointScenarios({turn:5,mechanics:{joint_scenarios:{
    available:true,mode:"replay-neutral-joint-v1",roster:[
      {id:"p1a",slot:"p1a",side:"p1",species:"Heatran",hp:130,max_hp:130},
      {id:"p2a",slot:"p2a",side:"p2",species:"Sneasler",hp:110,max_hp:110},
      {id:"reserve",slot:null,side:"p2",species:"Primarina",hp:100,max_hp:140,last_seen_turn:3,switched_out_turn:4}],
    choices:[{your_actions:[{kind:"attack",slot:"p1a",actor_id:"p1a",move:"Earth Power",target_slot:"p2a"}],responses:[{
      opponent_actions:[{kind:"switch",slot:"p2a",actor_id:"p2a",entrant_id:"reserve"}],
      active_slots:[{slot:"p2a",recipient_id:"reserve"}],resolved_attacks:[{slot:"p1a",target_slot:"p2a",recipient_id:"reserve",damage_outcomes:[0,30,45]}]
    }]}]}}});`);
  const flatten=n=>[n.textContent,...n.children.flatMap(flatten)].join(" ");
  assert.match(flatten(el("joint-choices")),/Earth Power → Sneasler.*starting occupant of P2A/);
  assert.match(flatten(el("joint-choices")),/Sneasler.*switches to Primarina/);
  assert.match(flatten(el("joint-choices")),/Target routing after switch choices.*hypothetical.*recipient Primarina.*0 to 45 HP/);
  assert.match(flatten(el("joint-roster-list")),/Previously observed reserve.*last seen turn 3.*switched out turn 4/);
});

test("unavailable joint scenarios expose only labeled pre-turn candidate evidence",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p2"};renderJointScenarios({turn:9,mechanics:{
    joint_scenarios:{available:false,mode:"replay-neutral-joint-v1",reason:"No paired response"},
    action_evidence:{mode:"preturn-conditional-evidence",available:true,assumptions:["No current-turn reveals"],
      actors:[{slot:"p2a",species:"Sneasler",ability_source:"imported",item_source:"unknown",
        actions:[{kind:"attack",move:"Close Combat",target_slot:"p1a",source:"imported team",status:"conditional",reasons:["PP unknown"]},
          {kind:"attack",move:"Rock Slide",target_slots:["p1a","p1b"],source:"earlier observed",status:"conditional",reasons:["PP unknown"]},
          {kind:"protect",move:"Protect",source:"team sheet",status:"blocked",reasons:["Assault Vest restriction"]},
          {kind:"switch",entrant_species:"Primarina",source:"earlier observed reserve",status:"unsupported",reasons:["Trapping unknown"]}],
        unsupported_moves:[{move:"Fake Out",source:"earlier observed",reason:"Outside allowlist"}],
        reserve_evidence:[{species:"Primarina",hp_fraction:.8,switched_out_turn:3}]},
        {slot:"p1a",species:"Heatran",actions:[],reserve_reason:"No reserve evidence"},{slot:"p1b",species:"Milotic",actions:[]}]}}});`);
  const flatten=n=>[n.textContent,...n.children.flatMap(flatten)].join(" ");
  assert.equal(el("joint-evidence").hidden,false);
  assert.equal(el("joint-choices").children.length,0);
  const text=flatten(el("joint-evidence-list"));
  assert.match(text,/Your Sneasler/);
  assert.match(text,/Close Combat → Heatran/);
  assert.match(text,/Rock Slide → Heatran \(P1A\) \+ Milotic \(P1B\)/);
  assert.match(text,/Conditional candidate · imported team/);
  assert.match(text,/Conditionally blocked · team sheet/);
  assert.match(text,/Unsupported candidate · earlier observed reserve/);
  assert.match(text,/Unsupported move · earlier observed/);
  assert.match(text,/Previously observed reserve: Primarina.*no switch outcome inferred/);
  assert.match(flatten(el("joint-evidence-assumptions")),/No current-turn reveals/);
  evaluate("renderJointScenarios({turn:10})");
  assert.equal(el("joint-evidence").hidden,true);
  assert.equal(el("joint-evidence-list").children.length,0);
});

// Board-specific assertions use semantic text/attributes rather than layout dimensions.
const descendants=n=>[n,...n.children.flatMap(descendants)];
const classes=(n,c)=>descendants(n).filter(x=>x.className.split(/\s+/).includes(c));
const boardText=n=>descendants(n).map(x=>x.textContent).join(" ");
test("board places opponent first and flips sides and recorded side effects with explicit perspective",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`var boardFixture={turn:7,start:{
    p2b:{species:"Sneasler",hp_fraction:.65,status:"par",boosts:{atk:-1,spe:2}},
    p1b:{species:"Primarina",hp_fraction:1,status:null,boosts:{}},
    p1a:{species:"Salamence",hp_fraction:.8,status:null,boosts:{}},
    p2a:{species:"Arcanine-Hisui",hp_fraction:.4,status:null,boosts:{}}
  },start_context:{weather:"Sandstorm",field_effects:["Trick Room"],side_effects:{p1:["Tailwind"],p2:["Reflect"]}}};
  renderBoard(boardFixture,"p1");`);
  const inspect=()=>{
    const sides=classes(el("boards"),"board-side");
    assert.equal(sides.length,2);
    assert.equal(classes(sides[0],"mon-grid").length,1);
    assert.equal(classes(sides[1],"mon-grid").length,1);
    assert.match(boardText(sides[0]),/Opponent/i);
    assert.match(boardText(sides[1]),/Your/i);
    const names=sides.map(s=>classes(s,"mon-name").map(x=>x.textContent));
    for(const side of sides){
      assert.equal(classes(side,"mon").length,2);
      assert.equal(classes(side,"mon-slot").length,2);
      const slots=classes(side,"mon-slot").map(n=>n.textContent);
      assert.notEqual(slots[0],slots[1]);
    }
    return names;
  };
  assert.deepEqual(inspect(),[["Arcanine-Hisui","Sneasler"],["Salamence","Primarina"]]);
  let text=boardText(el("conditions"));
  assert.match(text,/Weather.*Sandstorm/i);
  assert.match(text,/Field.*Trick Room/i);
  assert.match(text,/Your side[:\s]+Tailwind/i);assert.match(text,/Opponent(?: side)?[:\s]+Reflect/i);
  evaluate('renderBoard(boardFixture,"p2")');
  assert.deepEqual(inspect(),[["Salamence","Primarina"],["Arcanine-Hisui","Sneasler"]]);
  text=boardText(el("conditions"));
  assert.match(text,/Your side[:\s]+Reflect/i);assert.match(text,/Opponent(?: side)?[:\s]+Tailwind/i);
  assert.match(boardText(el("boards")),/PAR/i);
  assert.match(boardText(el("boards")),/ATK -1/);
  assert.match(boardText(el("boards")),/SPE \+2/);
});

test("board only renders aligned type evidence, preserves unknown HP, and omits unobserved species",()=>{
  const requests=[];
  const {evaluate,getElementById:el}=frontend(new Map(),(...args)=>{requests.push(args);throw Error("unexpected fetch");});
  requests.length=0; // Startup may request local API metadata; board rendering must not fetch.
  evaluate(`var sparseBoard={turn:2,start:{
    p1a:{species:"Salamence",hp_fraction:.9,status:null,boosts:{}},
    p2a:{species:"Arcanine-Hisui",hp_fraction:null,status:null,boosts:{}},
    p2b:{species:"Sneasler",fainted:true,hp_fraction:0,boosts:{}}
  },start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}},
    mechanics:{boards:[
      {slot:"p1a",species:"Salamence",types:["Dragon","Flying"]},
      {slot:"p1b",species:"Primarina",types:["Water","Fairy"]},
      {slot:"p2a",species:"Tyranitar",types:["Rock","Dark"]}
    ]}};
  renderBoard(sparseBoard,"p1");`);
  const cards=classes(el("boards"),"mon");
  assert.equal(cards.length,4);
  const find=name=>cards.find(c=>classes(c,"mon-name").some(x=>x.textContent===name));
  const salamence=find("Salamence"),arcanine=find("Arcanine-Hisui"),sneasler=find("Sneasler");
  assert.ok(salamence&&arcanine&&sneasler);
  assert.match(boardText(salamence),/Dragon/);assert.match(boardText(salamence),/Flying/);
  assert.doesNotMatch(boardText(arcanine),/Rock|Dark|Tyranitar/);
  assert.doesNotMatch(boardText(el("boards")),/Primarina|Water|Fairy/);
  assert.match(boardText(el("boards")),/Not observed/i);
  assert.match(boardText(arcanine),/—|unknown|not recorded|unavailable/i);
  assert.doesNotMatch(boardText(arcanine),/0\.0%|100\.0%/);
  assert.equal(descendants(arcanine).filter(n=>n.tagName==="PROGRESS").length,0);
  assert.match(boardText(sneasler),/Fainted/i);
  assert.match(boardText(sneasler),/0\.0%|0%/);
  const progress=descendants(salamence).find(n=>n.tagName==="PROGRESS");
  assert.ok(progress);assert.equal(progress.max,1);assert.equal(progress.value,.9);
  assert.match(progress.attributes["aria-label"]||"",/Salamence.*HP/i);
  for(const known of [salamence,arcanine,sneasler]){
    const emblem=classes(known,"mon-emblem")[0];
    assert.ok(emblem);assert.equal(emblem.attributes["aria-hidden"],"true");
    assert.equal(emblem.textContent,"?");
  }
  assert.equal(requests.length,0);
  assert.equal(descendants(el("boards")).filter(n=>n.tagName==="IMG"||n.src||n.attributes.src).length,0);
  evaluate(`renderBoard({turn:3,start:{},start_context:{weather:null,field_effects:[],side_effects:{p1:[],p2:[]}}},"p1")`);
  assert.equal(classes(el("boards"),"mon").length,4);
  assert.doesNotMatch(boardText(el("boards")),/Salamence|Arcanine-Hisui|Sneasler|Dragon|Flying|90\.0%/);
  assert.doesNotMatch(boardText(el("conditions")),/Sandstorm|Trick Room|Tailwind|Reflect/);
});

test("board treats invalid HP as unknown and filters invalid type tokens",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderBoard({turn:1,start:{
    p1a:{species:"Heatran",hp_fraction:1.1},
    p1b:{species:"Raichu",hp_fraction:-.1},
    p2a:{species:"Primarina",hp_fraction:NaN},
    p2b:{species:"Sneasler",hp_fraction:"0.9"}
  },mechanics:{boards:[{slot:"p1a",species:"Heatran",types:["Fire","Steel","bogus-type"]}]}},"p1")`);
  const cards=classes(el("boards"),"mon");
  assert.equal(cards.length,4);
  for(const card of cards){
    assert.match(boardText(card),/HP unknown/);
    assert.equal(descendants(card).some(n=>n.tagName==="PROGRESS"),false);
  }
  assert.match(boardText(el("boards")),/Fire\s+Steel/);
  assert.doesNotMatch(boardText(el("boards")),/bogus-type/);
});

test("Pokédex-style disclosure displays only complete aligned species base stats",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderBoard({turn:1,start:{
    p1a:{species:"Salamence",hp_fraction:.8},
    p1b:{species:"Primarina",hp_fraction:1},
    p2a:{species:"Heatran",hp_fraction:.5}},
    mechanics:{boards:[
      {slot:"p1a",species:"Salamence",base_stats:{hp:95,atk:135,def:80,spa:110,spd:80,spe:100}},
      {slot:"p1b",species:"Primarina",base_stats:{hp:80,atk:74}},
      {slot:"p2a",species:"Tyranitar",base_stats:{hp:100,atk:134,def:110,spa:95,spd:100,spe:61}}
    ]}}, "p1");`);
  const disclosures=classes(el("boards"),"mon-dex");
  assert.equal(disclosures.length,1);
  assert.equal(disclosures[0].tagName,"BUTTON");
  assert.equal(disclosures[0].attributes["aria-expanded"],"false");
  assert.equal(classes(el("boards"),"stat-meter").length,0,"stats never expand the forest");
  disclosures[0].listeners.click();
  assert.equal(el("base-stats-dialog").open,true);
  assert.equal(disclosures[0].attributes["aria-expanded"],"true");
  assert.equal(el("base-stats-title").textContent,"Salamence · Base stats");
  const meters=classes(el("base-stats-bars"),"stat-meter");
  assert.deepEqual(meters.map(x=>x.value),[95,135,80,110,80,100]);
  assert.ok(meters.every(x=>x.max===255&&x.attributes["aria-label"].startsWith("Salamence base ")));
  assert.match(html,/Species base stats, not current battle stats/);
  el("base-stats-close").listeners.click();
  assert.equal(el("base-stats-dialog").open,false);
  assert.equal(disclosures[0].focused,true);
  assert.equal(disclosures[0].attributes["aria-expanded"],"false");
});

test("base stats switch species in place and dismiss on turn changes",()=>{
  const fixture=forestFixture(2);
  for(const t of fixture.turns){
    t.start.p1b={species:"Primarina",hp_fraction:1};
    t.mechanics={boards:[
      {slot:"p1a",species:"Heatran",base_stats:{hp:91,atk:90,def:106,spa:130,spd:106,spe:77}},
      {slot:"p1b",species:"Primarina",base_stats:{hp:80,atk:74,def:74,spa:126,spd:116,spe:60}}
    ]};
  }
  const a=timerFrontend(fixture),{getElementById:el}=a;
  const board=el("boards"),buttons=classes(board,"mon-dex"),panel=el("base-stats-dialog");
  assert.equal(buttons.length,2);
  buttons[0].listeners.click();
  assert.equal(panel.open,true);
  assert.equal(classes(board,"mon-dex")[0],buttons[0],"opening must preserve the original battle nodes");
  buttons[1].listeners.click();
  assert.equal(panel.open,true);
  assert.match(el("base-stats-title").textContent,/Primarina/);
  assert.equal(buttons[0].attributes["aria-expanded"],"false");
  assert.equal(buttons[1].attributes["aria-expanded"],"true");
  el("turn-buttons").children[1].listeners.click();
  assert.equal(panel.open,false);
  assert.equal(buttons[1].attributes["aria-expanded"],"false");
  assert.equal(classes(board,"stat-meter").length,0);
  assert.match(html,/<section[^>]+id="base-stats-dialog"[^>]+popover="manual"/);
  assert.doesNotMatch(html,/<dialog[^>]+id="base-stats-dialog"/);
});

test("nonmodal stats position within a narrow viewport and dismiss without blocking review controls",()=>{
  const a=frontend(),{evaluate:run,getElementById:el,document,window}=a;
  run(`renderBoard({turn:1,start:{p1a:{species:"Heatran",hp_fraction:1}},
    mechanics:{boards:[{slot:"p1a",species:"Heatran",base_stats:{hp:91,atk:90,def:106,spa:130,spd:106,spe:77}}]}},"p1")`);
  const button=classes(el("boards"),"mon-dex")[0],panel=el("base-stats-dialog");
  window.innerWidth=320;window.innerHeight=480;
  button.getBoundingClientRect=()=>({left:200,right:290,top:400,bottom:444,width:90,height:44});
  button.listeners.click();
  assert.equal(panel.open,true);
  assert.equal(panel.style.maxWidth,"304px");
  assert.equal(panel.style.maxHeight,"464px");
  assert.ok(parseFloat(panel.style.left)>=8&&parseFloat(panel.style.left)+260<=312);
  assert.ok(parseFloat(panel.style.top)>=8&&parseFloat(panel.style.top)+232<=472);
  let prevented=false;
  document.listeners.keydown({key:"Escape",preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.equal(panel.open,false);assert.equal(button.focused,true);
  button.focused=false;button.listeners.click();
  document.listeners.click({target:el("next")});
  assert.equal(panel.open,false);assert.equal(button.focused,false,"outside dismissal must not steal focus");
  button.listeners.click();button.listeners.click();assert.equal(panel.open,false);
  button.listeners.click();
  button.getBoundingClientRect=()=>({left:200,right:290,top:-80,bottom:-36,width:90,height:44});
  window.listeners.scroll();assert.equal(panel.open,false,"offscreen anchor closes the popup");
});
test("outcome tag keeps Victory, Defeat, and Tie on one line on narrow viewports",()=>{
  const css = fs.readFileSync(path.join(web, "style.css"), "utf8");
  const block = /\.outcome\s*\{([^}]+)\}/.exec(css)?.[1] ?? "";
  assert.match(block, /white-space:\s*nowrap/);
  assert.match(block, /overflow-wrap:\s*normal/);
});

test("stat inspector supports browsers without native popover controls",()=>{
  const a=frontend(),{evaluate:run,getElementById:el,document}=a;
  run(`renderBoard({turn:1,start:{p1a:{species:"Heatran",hp_fraction:1}},
    mechanics:{boards:[{slot:"p1a",species:"Heatran",base_stats:{hp:91,atk:90,def:106,spa:130,spd:106,spe:77}}]}},"p1")`);
  const panel=el("base-stats-dialog"),button=classes(el("boards"),"mon-dex")[0];
  panel.showPopover=undefined;panel.hidePopover=undefined;panel.hidden=true;
  panel.setAttribute("popover","manual");
  assert.match(html,/<section[^>]+id="base-stats-dialog"[^>]+hidden/);
  assert.match(fs.readFileSync(path.join(web,"style.css"),"utf8"),/\.base-stats-dialog\s*\{[^}]*position:\s*fixed;[^}]*z-index:/);
  button.listeners.click();
  assert.equal(panel.hidden,false);assert.equal(panel.getAttribute("popover"),null);
  assert.equal(button.attributes["aria-expanded"],"true");
  assert.equal(el("base-stats-close").focused,true);
  assert.equal(classes(el("base-stats-bars"),"stat-meter").length,6);
  assert.equal(classes(el("boards"),"stat-meter").length,0);
  document.listeners.keydown({key:"Escape",preventDefault(){}});
  assert.equal(panel.hidden,true);assert.equal(button.focused,true);
  assert.equal(button.attributes["aria-expanded"],"false");
  button.focused=false;button.listeners.click();
  document.listeners.click({target:el("next")});
  assert.equal(panel.hidden,true);assert.equal(button.focused,false);
  button.listeners.click();el("base-stats-close").listeners.click();
  assert.equal(panel.hidden,true);assert.equal(button.focused,true);
});

test("workspace preserves stable replay, team, chart, event and analytical DOM targets",()=>{
  const originalIds=`
    main-content demo upload file analyze analyze-label team-panel team-heading team-badge
    team-text team-file team-preview team-clear team-select team-name team-save team-delete team-status
    team-summary status results source format outcome turn-count drop drop-label jump-drop point-count
    board-title boards conditions chart-title model-tag turn-position prev turn-buttons next turn-outlook
    outlook-title before-prob after-label after-prob turn-delta outlook-note chart-wrap chart no-model chart-footer
    model-note chart-data chart-data-rows review-roadmap roadmap-title roadmap-counts roadmap-order roadmap-turns
    roadmap-more roadmap-more-label roadmap-more-turns review-title points events-title event-count events
    explanation explanation-preview why-before before-factors why-change-wrap why-change change-factors
    alternative-panel alternative-title alternative-status alternative-groups alternative-assumptions alternative-assumption-list
    joint-panel joint-title joint-badge joint-status joint-enumeration joint-choices joint-evidence joint-evidence-status
    joint-evidence-list joint-evidence-assumptions joint-roster joint-roster-list joint-assumptions joint-assumption-list
    mechanics-panel mechanics-title mechanics-status mechanics-content mechanics-incoming mechanics-stats mechanics-pairs
    mechanics-choices mechanics-order limitations untracked
  `.trim().split(/\s+/);
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>id);
  assert.equal(new Set(ids).size,ids.length,"duplicate HTML id");
  const present=new Set(ids);
  for(const id of [...originalIds,"workspace-nav","drop-metric","turn-digest-list","chart-subtitle"])
    assert.ok(present.has(id),"missing preserved workspace target: "+id);
  for(const [,id] of source.matchAll(/\$\("([^"]+)"\)/g))
    assert.ok(present.has(id),"missing JavaScript DOM target: "+id);
  for(const [,id] of html.matchAll(/\bhref="#([^"]+)"/g))
    assert.ok(present.has(id),"missing in-page anchor target: "+id);
  const targets=[];
  for(const [tag,target] of html.matchAll(/<a\b[^>]*data-target="([^"]+)"[^>]*>/g)){
    targets.push(target);
    assert.ok(present.has(target),"missing nav data-target: "+target);
    assert.ok(tag.includes('href="#'+target+'"'),"nav data-target differs from href: "+target);
  }
  assert.ok(targets.length>=3,"expected workspace navigation anchors");
  assert.equal(new Set(targets).size,targets.length,"duplicate workspace navigation target");
});

test("workspace nav hides unavailable sections, reappears when populated, and hides without a report",()=>{
  const {evaluate,getElementById:el,navLinks,missingIds}=frontend();
  assert.ok(navLinks.length>=3);
  const visible=navLinks[0].dataset.target, changing=navLinks[1].dataset.target;
  el(visible).hidden=false;el(changing).hidden=true;
  missingIds.add("intentionally-missing-section");
  navLinks.push({dataset:{target:"intentionally-missing-section"},hidden:false});
  evaluate("report=null;syncWorkspaceNav()");
  assert.equal(el("workspace-nav").hidden,true);
  assert.ok(navLinks.every(link=>link.hidden===true));
  evaluate("report={};syncWorkspaceNav()");
  assert.equal(el("workspace-nav").hidden,false);
  assert.equal(navLinks[0].hidden,false);
  assert.equal(navLinks[1].hidden,true);
  assert.equal(navLinks.at(-1).hidden,true);
  el(visible).hidden=true;el(changing).hidden=false;
  evaluate("syncWorkspaceNav()");
  assert.equal(navLinks[0].hidden,true);
  assert.equal(navLinks[1].hidden,false);
  evaluate("report=null;syncWorkspaceNav()");
  assert.equal(el("workspace-nav").hidden,true);
  assert.ok(navLinks.every(link=>link.hidden===true));
});

test("turn digest prefers first three recorded actions in chronological order, ignoring model estimates",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p2",probability_model:{available:false}};
    renderTurnDigest({turn:6,estimated_win_probability_at_start:.9,events:[
      {kind:"weather",weather:"Rain"},
      {kind:"move",slot:"p2a",species:"Primarina",move:"Moonblast",target_slot:"p1a"},
      {kind:"damage",slot:"p1a",species:"Salamence",previous_hp_fraction:1,hp_fraction:0},
      {kind:"faint",slot:"p1a",species:"Salamence"},
      {kind:"entry",slot:"p1a",species:"Heatran",hp_fraction:.6},
      {kind:"form_change",slot:"p2b",species:"Sneasler"},
      {kind:"move",slot:"p1b",species:"Rillaboom",move:"Protect"}
    ]});`);
  const list=el("turn-digest-list"), rows=list.children;
  assert.deepEqual(rows.map(r=>classes(r,"digest-kind")[0].textContent),["Move","Faint","Entry"]);
  const content=rows.map(r=>classes(r,"digest-event")[0].textContent);
  assert.deepEqual(content,["Your Primarina used Moonblast → p1a","Opponent Salamence fainted","Opponent Heatran entered (60.0% HP)"]);
  assert.doesNotMatch(boardText(list),/Protect|90\.0%|Rain|changed form/);
  evaluate(`renderTurnDigest({turn:7,events:[
    {kind:"form_change",slot:"p2a",species:"Salamence-Mega"},
    {kind:"damage",slot:"p2a",species:"Salamence-Mega",previous_hp_fraction:1,hp_fraction:.9}
  ]})`);
  assert.equal(list.children.length,1);
  assert.match(boardText(list),/Your Salamence-Mega changed form/);
});

test("turn digest falls back to first three recorded non-action events and clears stale rows",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={perspective:"p1",probability_model:{available:true}};
    renderTurnDigest({events:[
      {kind:"weather",weather:"Rain"},
      {kind:"field_effect",effect:"Trick Room",active:true},
      {kind:"status",slot:"p1a",species:"Sneasler",status:"par"},
      {kind:"damage",slot:"p1a",species:"Sneasler",previous_hp_fraction:1,hp_fraction:.9}
    ]});`);
  const list=el("turn-digest-list");
  assert.deepEqual(list.children.map(r=>classes(r,"digest-kind")[0].textContent),["Weather","Field effect","Status"]);
  assert.match(boardText(list),/Rain.*Trick Room began.*Your Sneasler: par/);
  assert.doesNotMatch(boardText(list),/90\.0%/);
  evaluate("renderTurnDigest({events:[]})");
  assert.equal(list.children.length,1);
  assert.match(boardText(list),/No tracked actions on this turn/);
  assert.doesNotMatch(boardText(list),/Rain|Trick Room|Sneasler/);
  evaluate("renderTurnDigest({turn:3})");
  assert.match(boardText(list),/No tracked actions on this turn/);
});

test("turn outlook is hidden instead of filling dashboard with unavailable estimates",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`report={result:"loss",probability_model:{available:true}};
    renderOutlook({turn:1,estimated_win_probability_at_start:.7},{turn:2,estimated_win_probability_at_start:.4})`);
  assert.equal(el("turn-outlook").hidden,false);
  assert.equal(el("before-prob").textContent,"70.0%");
  evaluate("report.probability_model.available=false;renderOutlook({turn:1},{turn:2})");
  assert.equal(el("turn-outlook").hidden,true);
  assert.equal(el("before-prob").textContent,"—");
  assert.equal(el("after-prob").textContent,"—");
  assert.equal(el("turn-delta").textContent,"—");
  evaluate(`report.probability_model.available=true;
    renderOutlook({turn:3,estimated_win_probability_at_start:.2},undefined)`);
  assert.equal(el("turn-outlook").hidden,false);
  assert.equal(el("after-prob").textContent,"Defeat");
  assert.match(el("outlook-note").textContent,/observed, not a model estimate/);
});

test("full replay render keeps observed turn digest while hiding unavailable model metrics",()=>{
  const {evaluate,getElementById:el,navLinks}=frontend();
  evaluate(`report={perspective:"p1",format:"Regulation M-D",result:"win",turn_count:2,
    limitations:["Test limitation"],untracked_mechanic_counts:{},review_point_counts:{},
    probability_model:{available:false,reason:"Unsupported format"},turns:[
      {turn:1,start:{},start_context:{},events:[{kind:"move",slot:"p1a",species:"Sneasler",move:"Protect"}],
        review_points:[],estimated_win_probability_at_start:.8,change_to_next_turn:-.2},
      {turn:2,start:{},start_context:{},events:[],review_points:[],estimated_win_probability_at_start:.6}
    ]};render(false);`);
  assert.equal(el("results").hidden,false);
  assert.equal(el("workspace-nav").hidden,false);
  assert.equal(el("drop-metric").hidden,true);
  assert.equal(el("jump-drop").hidden,true);
  assert.equal(el("turn-outlook").hidden,true);
  assert.equal(el("chart-wrap").hidden,true);
  assert.equal(el("chart-subtitle").hidden,true);
  assert.equal(el("model-tag").hidden,true);
  assert.equal(el("no-model").hidden,false);
  assert.match(el("no-model").textContent,/Unsupported format/);
  assert.match(boardText(el("turn-digest-list")),/Sneasler used Protect/);
  assert.equal(el("turn-buttons").children.length,2);
  assert.equal(el("turn-buttons").children[0].attributes["aria-label"],"Turn 1");
  for(const link of navLinks.filter(l=>["explanation","alternative-panel","joint-panel"].includes(l.dataset.target)))
    assert.equal(link.hidden,true);
  evaluate(`report.probability_model={available:true,domain:"bo1"};render(false)`);
  for(const id of ["drop-metric","turn-outlook","chart-wrap","chart-subtitle","model-tag","jump-drop"])
    assert.equal(el(id).hidden,false,"model element should reappear: "+id);
  assert.equal(el("drop").textContent,"−20.0 pp");
  assert.equal(el("no-model").hidden,true);
  assert.match(el("turn-buttons").children[0].attributes["aria-label"],/80\.0%/);
  assert.match(boardText(el("turn-digest-list")),/Sneasler used Protect/);
});

test("all eighteen canonical type medallions preserve visible labels and original decorative-only marks",()=>{
  const requests=[];
  const {evaluate,getElementById:el}=frontend(new Map(),(...args)=>{requests.push(args);throw Error("unexpected fetch");});
  requests.length=0; // Exclude intentional local application startup fetch.
  const types=["Normal","Fire","Water","Electric","Grass","Ice","Fighting","Poison","Ground",
    "Flying","Psychic","Bug","Rock","Ghost","Dragon","Dark","Steel","Fairy"];
  const symbols=new Set();
  for(const type of types){
    evaluate(`renderBoard({turn:1,start:{p1a:{species:"Fixture",hp_fraction:1}},
      mechanics:{boards:[{slot:"p1a",species:"Fixture",types:[${JSON.stringify(type)}]}]}},"p1")`);
    const board=el("boards"), badges=classes(board,"mon-type"), marks=classes(board,"type-mark");
    const themed=classes(board,"type-theme-"+type.toLowerCase());
    assert.equal(themed.length,1,type+" should apply exactly one theme");
    assert.equal(badges.length,1,type+" badge count");
    assert.equal(marks.length,1,type+" marker count");
    assert.ok(badges[0].className.split(/\s+/).includes("type-"+type.toLowerCase()));
    assert.equal(boardText(badges[0]).trim(),type);
    assert.equal(marks[0].attributes["aria-hidden"],"true");
    assert.equal(marks[0].textContent,"");
    assert.equal(typeof marks[0].attributes["data-symbol"],"string");
    assert.ok(marks[0].attributes["data-symbol"].trim());
    symbols.add(marks[0].attributes["data-symbol"]);
    assert.equal(descendants(board).filter(n=>n.tagName==="IMG"||n.src||n.attributes.src).length,0);
  }
  assert.equal(symbols.size,18,"each allowed type has its own distinct abstract marker");
  assert.equal(requests.length,0,"board rendering must stay local");
});

test("type medallions require aligned catalog evidence, dedupe input, reject invalid tokens and clear between turns",()=>{
  const {evaluate,getElementById:el}=frontend();
  evaluate(`renderBoard({turn:1,start:{
      p1a:{species:"Heatran",hp_fraction:.9},
      p1b:{species:"Sneasler",hp_fraction:.9},
      p2a:{species:"Raichu",hp_fraction:.9},
      p2b:{species:"Primarina",hp_fraction:.9}
    },mechanics:{boards:[
      {slot:"p1a",species:"Heatran",types:["bogus","Steel","Fire","Steel",null,"__proto__","constructor","Fire","fire"]},
      {slot:"p1b",species:"Rillaboom",types:["Grass"]},
      {slot:"p2a",species:"Raichu",types:["invalid",{},"ELECTRIC"]},
      {slot:"p2b",species:"Primarina",types:null}
    ]}},"p2")`);
  const board=el("boards"), badges=classes(board,"mon-type"), marks=classes(board,"type-mark");
  assert.deepEqual(badges.map(n=>boardText(n).trim()),["Steel","Fire"]);
  assert.equal(marks.length,2);
  assert.equal(classes(board,"type-theme-steel").length,1,"first retained canonical type supplies the theme");
  assert.equal(classes(board,"type-theme-fire").length,0,"secondary type must not introduce a second card theme");
  assert.equal(descendants(board).filter(n=>n.className.includes("type-theme-")).length,1);
  assert.doesNotMatch(boardText(board),/bogus|invalid|constructor|__proto__|ELECTRIC/);
  evaluate(`renderBoard({turn:2,start:{p1a:{species:"Heatran",hp_fraction:.5}}},"p2")`);
  assert.equal(classes(board,"type-mark").length,0);
  assert.equal(classes(board,"mon-type").length,0);
  assert.equal(descendants(board).filter(n=>n.className.includes("type-theme-")).length,0);
  assert.doesNotMatch(boardText(board),/Steel|Fire/);
  assert.match(boardText(board),/50\.0%/);
});

const PNG_HEADER=[137,80,78,71,13,10,26,10,0,0,0,13];
const WEBP_HEADER=[82,73,70,70,16,0,0,0,87,69,66,80];
function spriteFile(name,{type="image/png",size=64,header=PNG_HEADER}={}){
  // Header fixtures only: the UI's onerror path covers failed full decoding.
  const bytes=Uint8Array.from(header);
  return {name,type,size,slice(start,end){return {arrayBuffer:async()=>bytes.slice(start,end).buffer};}};
}
function spriteHarness(fixtures=[]){
  const requests=[],created=[],revoked=[],store=new Map();
  const URL={
    createObjectURL(file){const url="blob:local-sprite-"+(created.length+1);created.push({file,url});return url;},
    revokeObjectURL(url){revoked.push(url);}
  };
  const a=frontend(store,(...args)=>{requests.push(args);return new Promise(()=>{});},{URL,spriteFixtures:fixtures});
  requests.length=0; // Exclude application startup's intentional local demo request.
  return {...a,requests,created,revoked,store};
}
function spriteCard(root,species){
  return classes(root,"mon").find(c=>classes(c,"mon-name").some(x=>x.textContent===species));
}
function assertNoExternalSpriteActivity(a){
  assert.equal(a.requests.length,0,"sprite file handling must never call fetch");
  assert.equal(a.store.size,0,"sprite files and object URLs must not be saved");
}
test("local sprite import matches only exact normalized species and form, with accessible fallback",async()=>{
  const a=spriteHarness([
    spriteFile("NIDORAN♀.back.png"),
    spriteFile("Flabébé.back.webp",{type:"image/webp",header:WEBP_HEADER}),
    spriteFile("sal.amence.front.png"),
    spriteFile("Arcanine_Hisui.front.PNG",{type:""})
  ]);
  const {evaluate:run,getElementById:el,created}=a;
  await run("loadLocalSprites(spriteFixtures)");
  assert.equal(created.length,4);
  assert.equal(run('spriteKey("Nidoran♀")'),"nidoranf");
  assert.equal(run('spriteKey("Nidoran♂")'),"nidoranm");
  assert.equal(run('spriteKey("Flabébé")'),"flabebe");
  run(`renderBoard({start:{
      p1a:{species:"Nidoran♀",hp_fraction:1},
      p1b:{species:"Flabébé",hp_fraction:.5},
      p2a:{species:"Arcanine-Hisui",hp_fraction:1},
      p2b:{species:"Salamence-Mega",hp_fraction:1}
    }},"p1")`);
  const board=el("boards");
  for(const [name,index] of [["Nidoran♀",0],["Flabébé",1],["Arcanine-Hisui",3]]){
    const card=spriteCard(board,name),image=classes(card,"mon-sprite")[0];
    assert.ok(image,name+" expected local sprite");
    assert.equal(image.tagName,"IMG");
    assert.equal(image.src,created[index].url);
    assert.equal(image.alt??image.attributes.alt,"");
    assert.equal(image.attributes["aria-hidden"],"true");
    assert.equal(classes(card,"mon-emblem").filter(n=>!n.hidden).length,0);
  }
  const mega=spriteCard(board,"Salamence-Mega");
  assert.equal(classes(mega,"mon-sprite").length,0,"must not borrow a base form image");
  assert.equal(classes(mega,"mon-emblem").length,1);
  run(`renderBoard({start:{
      p1a:{species:"Arcanine",hp_fraction:1},
      p1b:{species:"Salamence",hp_fraction:1},
      p2a:{species:"Nidoran♂",hp_fraction:1}
    }},"p2")`);
  assert.equal(classes(board,"mon-sprite").length,1);
  assert.equal(classes(spriteCard(board,"Salamence"),"mon-sprite")[0].src,created[2].url);
  assert.equal(classes(spriteCard(board,"Arcanine"),"mon-sprite").length,0);
  assert.equal(classes(spriteCard(board,"Nidoran♂"),"mon-sprite").length,0);
  assertNoExternalSpriteActivity(a);
});

test("sprite import rejects unsafe filenames, disallowed formats, invalid headers, duplicates and oversized files",async()=>{
  const a=spriteHarness([
    spriteFile("heatran.back.png"),
    spriteFile("HEAT-RAN.back.PNG"), // duplicate normalized key; first wins
    spriteFile("../salamence.png"),
    spriteFile("https://example.invalid/primarina.back.png"),
    spriteFile("folder\\sneasler.back.png"),
    spriteFile("raichu.svg",{type:"image/svg+xml"}),
    spriteFile("rillaboom.png",{type:"image/webp",header:WEBP_HEADER}),
    spriteFile("sneasler.back.png",{header:WEBP_HEADER}),
    spriteFile("primarina.webp",{type:"image/webp",header:PNG_HEADER}),
    spriteFile("arcanine.png",{size:512*1024+1}),
    spriteFile("dragonite.png",{size:12}),
    spriteFile("garchomp.png",{header:[0,1,2]}),
    spriteFile("gliscor.png",{type:"application/octet-stream"}),
    spriteFile("??? .png")
  ]);
  await a.evaluate("loadLocalSprites(spriteFixtures)");
  assert.equal(a.created.length,1);
  assert.equal(a.created[0].file.name,"heatran.back.png");
  a.evaluate(`renderBoard({start:{p1a:{species:"Heatran",hp_fraction:.5},
    p1b:{species:"Sneasler",hp_fraction:1},p2a:{species:"Arcanine",hp_fraction:1}}},"p1")`);
  const board=a.getElementById("boards");
  assert.equal(classes(board,"mon-sprite").length,1);
  assert.equal(classes(spriteCard(board,"Heatran"),"mon-sprite")[0].src,a.created[0].url);
  assertNoExternalSpriteActivity(a);
});

test("sprite replacement revokes old URLs, all-invalid import preserves prior set, and clear rerenders current board",async()=>{
  const initial=[spriteFile("heatran.back.png")], replacement=[spriteFile("sneasler.back.png")],
    invalid=[spriteFile("x.svg",{type:"image/svg+xml"})];
  const a=spriteHarness(initial);
  const {evaluate:run,getElementById:el}=a;
  run(`report={perspective:"p1",turns:[{start:{p1a:{species:"Heatran",hp_fraction:1},
    p1b:{species:"Sneasler",hp_fraction:1}}}]};selected=0;renderBoard(report.turns[0],report.perspective)`);
  await run("loadLocalSprites(spriteFixtures)");
  const board=el("boards");
  assert.equal(classes(spriteCard(board,"Heatran"),"mon-sprite")[0].src,a.created[0].url);
  const initialURL=a.created[0].url;
  initial.splice(0,initial.length,...invalid);
  await run("loadLocalSprites(spriteFixtures)");
  assert.equal(a.created.length,1);
  assert.deepEqual(a.revoked,[],"invalid import should keep old mapping intact");
  assert.equal(classes(spriteCard(board,"Heatran"),"mon-sprite").length,1);
  initial.splice(0,initial.length,...replacement);
  // Exercise the same UI event entry point that receives selected local files.
  el("sprite-files").files=initial;
  await el("sprite-files").listeners.change();
  assert.equal(a.created.length,2);
  assert.deepEqual(a.revoked,[initialURL]);
  assert.equal(classes(spriteCard(board,"Heatran"),"mon-sprite").length,0);
  assert.equal(classes(spriteCard(board,"Sneasler"),"mon-sprite")[0].src,a.created[1].url);
  el("sprite-clear").listeners.click();
  assert.deepEqual(a.revoked,[initialURL,a.created[1].url]);
  assert.equal(classes(board,"mon-sprite").length,0);
  assert.equal(classes(board,"mon-emblem").filter(n=>!n.hidden).length,4);
  assert.equal(el("sprite-files").value,"");
  assert.ok(el("sprite-status").textContent.trim(),"clear must acknowledge sprite state");
  assertNoExternalSpriteActivity(a);
});

test("sprite file-count and total-size limits prevent any URL allocation",async()=>{
  const fixtures=Array.from({length:513},(_,i)=>spriteFile("mon"+i+".png"));
  const a=spriteHarness(fixtures);
  await a.evaluate("loadLocalSprites(spriteFixtures)");
  assert.equal(a.created.length,0);
  fixtures.splice(0,fixtures.length,...Array.from({length:65},(_,i)=>spriteFile("mon"+i+".png",{size:512*1024})));
  await a.evaluate("loadLocalSprites(spriteFixtures)");
  assert.equal(a.created.length,0);
  assertNoExternalSpriteActivity(a);
});

test("clearing during an in-flight sprite header read prevents stale imports",async()=>{
  let unblock;
  const pending=new Promise(resolve=>{unblock=resolve});
  const sample=spriteFile("heatran.back.png");sample.slice=()=>({arrayBuffer:()=>pending});
  const a=spriteHarness([sample]);
  const task=a.evaluate("loadLocalSprites(spriteFixtures)");
  a.evaluate("clearLocalSprites()");
  unblock(Uint8Array.from(PNG_HEADER).buffer);
  await task;
  a.evaluate(`renderBoard({start:{p1a:{species:"Heatran",hp_fraction:1}}},"p1")`);
  assert.equal(classes(a.getElementById("boards"),"mon-sprite").length,0);
  assert.ok(a.created.every(x=>a.revoked.includes(x.url)),"cancelled import must not leave a live object URL");
  assertNoExternalSpriteActivity(a);
});

test("sprite decode failures restore the original monogram and preserve the species label",async()=>{
  const a=spriteHarness([spriteFile("Heatran.back.png")]);
  await a.evaluate("loadLocalSprites(spriteFixtures)");
  a.evaluate(`renderBoard({start:{p1a:{species:"Heatran",hp_fraction:.9}}},"p1")`);
  const card=spriteCard(a.getElementById("boards"),"Heatran"),image=classes(card,"mon-sprite")[0];
  assert.ok(image);
  const onError=image.listeners.error||image.onerror;
  assert.equal(typeof onError,"function");
  onError.call(image,{target:image});
  assert.equal(classes(card,"mon-sprite").filter(n=>!n.hidden).length,0);
  const fallback=classes(card,"mon-emblem").find(n=>!n.hidden);
  assert.ok(fallback);
  assert.equal(fallback.textContent,"?");
  assert.equal(fallback.attributes["aria-hidden"],"true");
  assert.match(boardText(card),/Heatran/);
  assert.match(boardText(card),/90\.0%/);
  assertNoExternalSpriteActivity(a);
});

test("superseded sprite import revokes its partially created URLs without disturbing the newer mapping",async()=>{
  let unblock,started;
  const readStarted=new Promise(resolve=>{started=resolve});
  const pending=new Promise(resolve=>{unblock=resolve});
  const slow=spriteFile("sneasler.back.png");slow.slice=()=>({arrayBuffer:()=>{started();return pending;}});
  const fixtures=[spriteFile("heatran.back.png"),slow];
  const a=spriteHarness(fixtures),oldTask=a.evaluate("loadLocalSprites(spriteFixtures)");
  await readStarted;
  assert.equal(a.created.length,1);
  const staleURL=a.created[0].url;
  fixtures.splice(0,fixtures.length,spriteFile("primarina.back.png"));
  await a.evaluate("loadLocalSprites(spriteFixtures)");
  assert.equal(a.created.length,2);
  const currentURL=a.created[1].url;
  unblock(Uint8Array.from(PNG_HEADER).buffer);
  await oldTask;
  assert.deepEqual(a.revoked,[staleURL]);
  a.evaluate(`renderBoard({start:{p1a:{species:"Heatran",hp_fraction:1},
    p1b:{species:"Primarina",hp_fraction:1},p2a:{species:"Sneasler",hp_fraction:1}}},"p1")`);
  const board=a.getElementById("boards");
  assert.equal(classes(board,"mon-sprite").length,1);
  assert.equal(classes(spriteCard(board,"Primarina"),"mon-sprite")[0].src,currentURL);
  a.evaluate("clearLocalSprites()");
  assert.deepEqual(a.revoked,[staleURL,currentURL]);
  assertNoExternalSpriteActivity(a);
});

function forestFixture(n=3,available=false){
  return {
    perspective:"p1",format:"Regulation M-D",result:"win",turn_count:n,
    limitations:[],untracked_mechanic_counts:{},review_point_counts:{},
    probability_model:available?{available:true,domain:"bo1"}:{available:false,reason:"No model"},
    preview:{p1:[{species:"Heatran",disclosed:true},{species:"Sneasler",disclosed:false}],
      p2:[{species:"Primarina",disclosed:false},{species:"Salamence-Mega",disclosed:true}]},
    turns:Array.from({length:n},(_,i)=>({
      turn:i+1,start:{p1a:{species:"Heatran",hp_fraction:1-i*.1}},start_context:{},
      events:[{kind:"move",slot:"p1a",species:"Heatran",move:"Protect"}],review_points:[],
      estimated_win_probability_at_start:.8-i*.2,
      ...(i<n-1?{change_to_next_turn:-.2}:{})
    }))
  };
}
test("rejected perspective removes the roster match and hides the old report",async()=>{
  const fixture=forestFixture();fixture.mechanics={team_matched:true};
  let side="p1",resolveRejection;
  const a=frontend(new Map(),async(url,options)=>{
    if(url!=="/api/review")return {ok:false};
    assert.equal(JSON.parse(options.body).side,side);
    if(side==="p1")return {ok:true,json:async()=>fixture};
    return new Promise(resolve=>{resolveRejection=resolve;});
  },{TextEncoder});
  const {getElementById:el,evaluate:run,document}=a;
  document.querySelector=()=>({value:side});
  el("team-text").value="Fixture team";
  await run('submitReplay({format:"log",content:"fixture",demo:false})');
  assert.equal(el("team-badge").textContent,"Roster matched");
  assert.equal(el("results").hidden,false);
  side="p2";
  const pending=run('submitReplay({format:"log",content:"fixture",demo:false})');
  assert.equal(el("team-badge").textContent,"Team ready to validate");
  resolveRejection({ok:false,json:async()=>({error:"Imported team does not match selected player."})});
  await pending;
  assert.equal(el("team-badge").textContent,"Team ready to validate");
  assert.equal(el("results").hidden,true);
  assert.match(el("status").textContent,/does not match/);
  assert.equal(run("report"),null);
  assert.equal(run("current"),null);
});
test("successful replay submission relocates lost setup focus without stealing unrelated focus",async()=>{
  const fixture=forestFixture();
  let reject=false;
  const a=frontend(new Map(),async url=>url==="/api/review"?{ok:!reject,json:async()=>fixture}:{ok:false},{TextEncoder});
  const {getElementById:el,evaluate:run,document}=a;
  document.querySelector=()=>({value:"p1"});
  const setup=el("setup-disclosure"),trigger=el("analyze"),heading=el("format"),other=el("new-replay");
  setup.append(trigger);
  const input='submitReplay({format:"log",content:"fixture",demo:false})';
  // Simulate the browser moving focus to body when loading disables the submit control.
  Object.defineProperty(trigger,"disabled",{set(value){if(value&&document.activeElement===trigger)document.activeElement=document.body;}});
  heading.focus=()=>{document.activeElement=heading;};
  trigger.focus=()=>{document.activeElement=trigger;};
  document.activeElement=trigger;
  await run(input);
  assert.equal(setup.open,false);
  assert.equal(document.activeElement,heading);
  // An automatic/background submission must not move existing external focus.
  document.activeElement=other;
  await run(input);
  assert.equal(document.activeElement,other);
  reject=true;
  setup.open=true;
  document.activeElement=trigger;
  await run(input);
  assert.equal(setup.open,true);
  assert.equal(document.activeElement,trigger);
});
function timerFrontend(fixture=forestFixture()){
  const active=new Map(), scheduled=[], cleared=[];
  let nextTimer=1;
  const setTimeout=(fn,delay)=>{const id=nextTimer++;active.set(id,fn);scheduled.push({id,delay});return id;};
  const clearTimeout=id=>{active.delete(id);cleared.push(id);};
  const a=frontend(new Map(),()=>new Promise(()=>{}),{setTimeout,clearTimeout,forestReport:fixture});
  a.evaluate("report=forestReport;render(false)");
  return {...a,active,scheduled,cleared,tick(){for(const [id,fn] of [...active])if(active.has(id)){active.delete(id);fn();}},drain(){for(let i=0;active.size&&i<100;i++)this.tick();assert.equal(active.size,0);}};
}

test("playback animates recorded actions before advancing, including the final turn",()=>{
  const fixture=forestFixture();
  for(const t of fixture.turns)t.end=t.start;
  const a=timerFrontend(fixture),{getElementById:el,evaluate:run}=a;
  const play=el("play-turns"),click=()=>play.listeners.click();
  assert.equal(run("selected"),0);
  assert.equal(a.active.size,0,"must not autoplay");
  click();
  assert.equal(play.attributes["aria-label"],"Pause turns");
  assert.equal(a.active.size,1);
  a.tick();
  assert.equal(run("selected"),0);
  assert.match(el("battle-action").textContent,/Protect/);
  assert.equal(classes(el("boards"),"battle-move").length,1);
  a.tick();
  assert.equal(run("selected"),1);
  assert.equal(el("coach-turn").textContent,"Turn 2");
  a.drain();
  assert.equal(run("selected"),2);
  assert.equal(play.attributes["aria-pressed"],"false");
  assert.match(el("battle-action").textContent,/Final result: Victory/);
  assert.match(el("board-title").textContent,/After turn 3/);
  click();
  assert.equal(run("selected"),0);
  click();
  assert.equal(a.active.size,0);
  assert.equal(el("battle-action").hidden,true);
});

test("manual next plays a single turn; direct selection and pause cancel pending actions",()=>{
  const a=timerFrontend(),{getElementById:el,evaluate:run}=a;
  el("next").listeners.click();a.tick();
  assert.equal(run("selected"),0);
  a.drain();
  assert.equal(run("selected"),1);
  assert.equal(el("battle-action").hidden,true);
  const play=el("play-turns"),click=()=>play.listeners.click();
  click();a.tick();el("prev").listeners.click();
  assert.equal(a.active.size,0);assert.equal(run("selected"),0);
  click();el("turn-buttons").children[2].listeners.click();
  assert.equal(a.active.size,0);assert.equal(run("selected"),2);
  click();el("new-replay").listeners.click();
  assert.equal(a.active.size,0);assert.equal(el("setup-disclosure").open,true);
  click();run("render(false)");
  assert.equal(a.active.size,0);
  run("busy=true");click();assert.equal(a.active.size,0);run("busy=false");
  run("report.turns=report.turns.slice(0,1);render(false)");
  assert.equal(play.disabled,false,"single-turn replay can animate its last turn");
  click();a.drain();assert.match(el("battle-action").textContent,/Final result/);
});

test("next reaches turns beyond ten and plays the last turn before ending",()=>{
  const fixture=forestFixture(12);
  for(const t of fixture.turns){t.start.p1a.hp_fraction=1;t.end=t.start;}
  const a=timerFrontend(fixture),{getElementById:el,evaluate:run}=a;
  el("turn-buttons").children[9].listeners.click();
  const next=el("next"),play=el("play-turns");
  assert.equal(next.disabled,false);
  next.listeners.click();a.drain();assert.equal(run("selected"),10);
  next.listeners.click();a.drain();assert.equal(run("selected"),11);
  assert.equal(next.disabled,false);
  assert.equal(next.attributes["aria-label"],"Play final turn");
  next.listeners.click();assert.equal(next.disabled,true);
  play.listeners.click();assert.equal(next.disabled,false);
  next.listeners.click();a.drain();
  assert.equal(next.disabled,true);
  assert.match(el("board-title").textContent,/After turn 12/);
  assert.match(el("battle-action").textContent,/Final result: Victory/);
  assert.equal(play.attributes["aria-label"],"Replay from beginning");
  play.listeners.click();assert.equal(run("selected"),0);play.listeners.click();
  assert.equal(next.disabled,false);
});

test("ordered impacts, HP, entry, forms and fainting are observation-only",()=>{
  const fixture=forestFixture(2);
  fixture.turns[0].start={p1a:{species:"Heatran",hp_fraction:1,status:"par",boosts:{atk:2}},p2a:{species:"Primarina",hp_fraction:1}};
  fixture.turns[0].events=[
    {kind:"move",slot:"p1a",species:"Heatran",move:"Earth Power",target_slot:"p2a"},
    {kind:"damage",slot:"p2a",species:"Primarina",previous_hp_fraction:1,hp_fraction:.4},
    {kind:"heal",slot:"p2a",species:"Primarina",previous_hp_fraction:.4,hp_fraction:.6},
    {kind:"damage",slot:"p2a",species:"Primarina",previous_hp_fraction:.6,hp_fraction:0},
    {kind:"faint",slot:"p2a",species:"Primarina"},
    {kind:"entry",slot:"p2a",species:"Salamence",hp_fraction:null},
    {kind:"form_change",slot:"p2a",species:"Salamence-Mega"},
    {kind:"damage",slot:"p2a",species:"Primarina",hp_fraction:.3}, // stale species
    {kind:"signal",slot:"p2a",species:"Salamence-Mega",signal:"miss"}
  ];
  const a=timerFrontend(fixture),{getElementById:el,evaluate:run}=a;
  el("play-turns").listeners.click();a.tick();
  const board=el("boards");
  assert.equal(classes(spriteCard(board,"Heatran"),"battle-move").length,1);
  assert.match(el("battle-action").textContent,/Earth Power.*Primarina/);
  assert.match(boardText(spriteCard(board,"Primarina")),/100.0%/);
  a.tick();assert.match(boardText(spriteCard(board,"Primarina")),/40.0%/);
  assert.equal(classes(spriteCard(board,"Primarina"),"battle-hit").length,1);
  a.tick();assert.match(boardText(spriteCard(board,"Primarina")),/60.0%/);
  assert.equal(classes(spriteCard(board,"Primarina"),"battle-heal").length,1);
  a.tick();a.tick();assert.equal(classes(spriteCard(board,"Primarina"),"battle-faint").length,1);
  a.tick();assert.match(boardText(spriteCard(board,"Salamence")),/HP unknown/);
  a.tick();assert.ok(spriteCard(board,"Salamence-Mega"));
  a.tick();assert.match(boardText(spriteCard(board,"Salamence-Mega")),/HP unknown/);
  a.tick();assert.equal(classes(board,"battle-hit").length,0);
  assert.equal(run("report.turns[0].start.p2a.hp_fraction"),1);
  assert.equal(run("report.turns[0].start.p1a.boosts.atk"),2);
  el("play-turns").listeners.click();
  assert.equal(el("battle-action").hidden,true);
  assert.match(boardText(spriteCard(board,"Heatran")),/PAR/);
  assert.match(boardText(spriteCard(board,"Primarina")),/100.0%/);
});

test("playback retains unchanged sprite and HP nodes through damage, healing, entry and turn boundaries",()=>{
  const fixture=forestFixture(2),t=fixture.turns[0],next=fixture.turns[1];
  t.start={p1a:{species:"Heatran",hp_fraction:1},p1b:{species:"Sneasler",hp_fraction:1},p2a:{species:"Primarina",hp_fraction:1}};
  t.events=[
    {kind:"damage",slot:"p2a",species:"Primarina",hp_fraction:.4},
    {kind:"heal",slot:"p2a",species:"Primarina",hp_fraction:.7},
    {kind:"entry",slot:"p2a",species:"Salamence",hp_fraction:null},
    {kind:"damage",slot:"p2a",species:"Salamence",hp_fraction:.8}];
  next.start={...t.start,p2a:{species:"Salamence",hp_fraction:.8}};next.events=[];
  const a=timerFrontend(fixture),{evaluate:run,getElementById:el}=a;
  run('spritePack=validatedSpritePack({front:["heatran","sneasler","primarina","salamence"],back:["heatran","sneasler"],icon:[]});refreshSpriteBoard()');
  const board=el("boards"),card=s=>spriteCard(board,s),image=s=>classes(card(s),"mon-sprite")[0],hp=s=>classes(card(s),"hp")[0];
  const heatran=image("Heatran"),sneasler=image("Sneasler"),primarina=image("Primarina"),primarinaHP=hp("Primarina");
  assert.ok(heatran&&sneasler&&primarina&&primarinaHP);
  el("play-turns").listeners.click();
  assert.equal(image("Heatran"),heatran);assert.equal(image("Primarina"),primarina);
  a.tick();assert.equal(image("Primarina"),primarina);assert.equal(hp("Primarina"),primarinaHP);assert.equal(primarinaHP.value,.4);
  a.tick();assert.equal(image("Primarina"),primarina);assert.equal(hp("Primarina"),primarinaHP);assert.equal(primarinaHP.value,.7);
  a.tick();const salamence=image("Salamence");assert.ok(salamence);assert.notEqual(salamence,primarina);
  assert.equal(image("Heatran"),heatran);assert.equal(image("Sneasler"),sneasler);assert.equal(hp("Salamence"),undefined);
  a.tick();assert.equal(image("Salamence"),salamence);assert.equal(hp("Salamence").value,.8);
  a.tick();assert.equal(run("selected"),1);
  assert.equal(image("Heatran"),heatran);assert.equal(image("Sneasler"),sneasler);assert.equal(image("Salamence"),salamence);
  a.drain();assert.equal(image("Salamence"),salamence);
});
test("playback updates only changed slot descriptors, including both swap positions",()=>{
  const fixture=forestFixture(1),t=fixture.turns[0];
  t.start={p1a:{species:"Heatran",hp_fraction:1},p1b:{species:"Sneasler",hp_fraction:1},p2a:{species:"Primarina",hp_fraction:1},p2b:{species:"Salamence",hp_fraction:1}};
  t.events=[{kind:"damage",slot:"p1a",species:"Heatran",hp_fraction:.5},
    {kind:"position_swap",slot:"p1a",other_slot:"p1b"},
    {kind:"faint",slot:"p2a",species:"Primarina"}];
  t.end={p1a:t.start.p1b,p1b:{species:"Heatran",hp_fraction:.5},p2a:{species:"Primarina",hp_fraction:0,fainted:true},p2b:t.start.p2b};
  const a=timerFrontend(fixture),{evaluate:run,getElementById:el}=a;
  run('const visitedSlots=[];const originalDescriptor=boardDescriptor;boardDescriptor=(t,slot)=>{visitedSlots.push(slot);return originalDescriptor(t,slot);};');
  const board=el("boards"),visited=()=>Array.from(run("visitedSlots.splice(0)"));
  el("play-turns").listeners.click();assert.equal(visited().length,4);
  a.tick();assert.deepEqual(visited(),["p1a"]);assert.match(boardText(spriteCard(board,"Heatran")),/50.0%/);
  a.tick();assert.deepEqual(visited(),["p1a","p1b"]);
  assert.equal(spriteCard(board,"Heatran").attributes["data-slot"],"p1b");
  assert.equal(spriteCard(board,"Sneasler").attributes["data-slot"],"p1a");
  a.tick();assert.deepEqual(visited(),["p2a"]);assert.match(boardText(spriteCard(board,"Primarina")),/Fainted/);
  a.tick();assert.equal(visited().length,4,"terminal board applies its full observed snapshot");
  assert.match(el("board-title").textContent,/After turn 1/);
});
test("playback keeps exact-form catalog HUD when a replacement species enters",()=>{
  const stats=species=>({hp:80,atk:80,def:80,spa:80,spd:80,spe:80,species});
  const fixture=forestFixture(2),t=fixture.turns[0],next=fixture.turns[1];
  t.start={p1a:{species:"Heatran",hp_fraction:1},p1b:{species:"Sneasler",hp_fraction:1},
    p2a:{species:"Primarina",hp_fraction:1},p2b:{species:"Incineroar",hp_fraction:1}};
  t.mechanics={boards:[
    {slot:"p1a",species:"Heatran",types:["Fire","Steel"],base_stats:stats("Heatran")},
    {slot:"p1b",species:"Sneasler",types:["Fighting","Poison"],base_stats:stats("Sneasler")},
    {slot:"p2a",species:"Primarina",types:["Water","Fairy"],base_stats:stats("Primarina")},
    {slot:"p2b",species:"Incineroar",types:["Fire","Dark"],base_stats:stats("Incineroar")}
  ]};
  t.events=[{kind:"entry",slot:"p2a",species:"Salamence",hp_fraction:1}];
  next.start={...t.start,p2a:{species:"Salamence",hp_fraction:1}};
  next.events=[];
  next.mechanics={boards:[
    {slot:"p1a",species:"Heatran",types:["Fire","Steel"],base_stats:stats("Heatran")},
    {slot:"p1b",species:"Sneasler",types:["Fighting","Poison"],base_stats:stats("Sneasler")},
    {slot:"p2a",species:"Salamence",types:["Dragon","Flying"],base_stats:stats("Salamence")},
    {slot:"p2b",species:"Incineroar",types:["Fire","Dark"],base_stats:stats("Incineroar")}
  ]};
  const a=timerFrontend(fixture),{getElementById:el}=a;
  const board=el("boards"),card=()=>spriteCard(board,"Salamence");
  el("play-turns").listeners.click();
  a.tick();
  const entered=card();
  assert.ok(entered,"replacement species should appear during playback");
  assert.match(boardText(entered),/Dragon/);
  assert.match(boardText(entered),/Flying/);
  assert.doesNotMatch(boardText(entered),/Water|Fairy|Primarina/);
  assert.equal(classes(entered,"mon-dex").length,1,"entering species keeps its base-stat control");
  a.tick();
  assert.equal(card(),entered,"next turn start reuses the catalog-complete replacement slot");
  assert.match(boardText(card()),/Dragon/);
});
test("catalog move animations distinguish casts, lunges, status, spread and unknown moves",()=>{
  const fixture=forestFixture(2),t=fixture.turns[0];
  t.start={p1a:{species:"Heatran",hp_fraction:1},p2a:{species:"Primarina",hp_fraction:1}};
  const move=(name,slot="p1a",species="Heatran",target_slot="p2a")=>({kind:"move",slot,species,move:name,target_slot});
  t.events=[move("Earth Power"),{kind:"damage",slot:"p2a",species:"Primarina",hp_fraction:.75},
    move("Play Rough","p2a","Primarina","p1a"),move("Will-O-Wisp"),move("Mystery"),move("Hyper Voice"),move("Fake Out")];
  const md=(e,move_category,move_type,target_mode=null)=>({...e,move_category,move_type,target_mode});
  t.mechanics={observed_move_order:[
    md(t.events[0],"Special","Ground"),md(t.events[2],"Physical","Fairy"),md(t.events[3],"Status","Fire"),
    md(t.events[4],null,null),md(t.events[5],"Special","Normal","allAdjacentFoes"),
    md({...t.events[6],species:"Wrong form"},"Physical","Normal")]};
  const a=timerFrontend(fixture),{getElementById:el,evaluate:run}=a,board=el("boards");
  el("play-turns").listeners.click();
  const card=(species)=>spriteCard(board,species);
  card("Heatran").getBoundingClientRect=()=>({left:20,top:180,width:50,height:50});
  card("Primarina").getBoundingClientRect=()=>({left:170,top:20,width:50,height:50});
  a.tick();
  assert.equal(classes(card("Heatran"),"battle-special").length,1);
  const projectile=classes(board,"battle-projectile")[0];
  assert.ok(projectile);assert.equal(projectile.attributes["aria-hidden"],"true");
  assert.equal(projectile.style["--projectile-x"],"150px");
  assert.equal(projectile.style["--projectile-y"],"-160px");
  assert.match(boardText(card("Primarina")),/100.0%/);
  a.tick();assert.equal(classes(board,"battle-projectile").length,0);
  assert.match(boardText(card("Primarina")),/75.0%/);
  card("Heatran").getBoundingClientRect=()=>({left:20,top:180,width:50,height:50});
  card("Primarina").getBoundingClientRect=()=>({left:170,top:20,width:50,height:50});
  a.tick();assert.equal(classes(card("Primarina"),"battle-attack").length,1);
  assert.ok(parseFloat(card("Primarina").style["--attack-x"])<0);
  a.tick();assert.equal(classes(card("Heatran"),"battle-move").length,1);
  assert.equal(card("Primarina").style["--attack-x"],undefined);
  a.tick();assert.equal(classes(card("Heatran"),"battle-move").length,1);
  a.tick();assert.equal(classes(card("Heatran"),"battle-special").length,1);
  assert.equal(classes(board,"battle-projectile").length,0,"spread does not invent flight paths");
  a.tick();assert.equal(classes(card("Heatran"),"battle-move").length,1,"mismatched metadata falls back");
  el("play-turns").listeners.click();
  assert.equal(classes(board,"battle-special").length,0);
  assert.equal(classes(board,"battle-projectile").length,0);
  assert.equal(run("report.turns[0].start.p2a.hp_fraction"),1);
});
test("projectiles are suppressed by reduced motion and cleared on a turn jump",()=>{
  const fixture=forestFixture(2),t=fixture.turns[0];
  t.start={p1a:{species:"Heatran",hp_fraction:1},p2a:{species:"Primarina",hp_fraction:1}};
  t.events=[{kind:"move",slot:"p1a",species:"Heatran",move:"Earth Power",target_slot:"p2a"}];
  t.mechanics={observed_move_order:[{...t.events[0],move_category:"Special",move_type:"Ground"}]};
  const a=timerFrontend(fixture),{getElementById:el,window}=a;
  const begin=()=>{
    el("turn-buttons").children[0].listeners.click();el("play-turns").listeners.click();
    spriteCard(el("boards"),"Heatran").getBoundingClientRect=()=>({left:20,top:180,width:50,height:50});
    spriteCard(el("boards"),"Primarina").getBoundingClientRect=()=>({left:170,top:20,width:50,height:50});
    a.tick();
  };
  window.matchMedia=()=>({matches:true});begin();
  assert.equal(classes(el("boards"),"battle-special").length,1);
  assert.equal(classes(el("boards"),"battle-projectile").length,0);
  window.matchMedia=()=>({matches:false});begin();
  assert.equal(classes(el("boards"),"battle-projectile").length,1);
  el("turn-buttons").children[1].listeners.click();
  assert.equal(classes(el("boards"),"battle-projectile").length,0);
  assert.equal(a.active.size,0);
});
test("idle motion can be paused independently from logged actions",()=>{
  const a=timerFrontend(),{getElementById:el,evaluate:run}=a;
  const idle=el("idle-motion");
  assert.equal(idle.attributes["aria-pressed"],"true");
  idle.listeners.click();assert.equal(idle.attributes["aria-pressed"],"false");
  assert.equal(idle.textContent,"Idle off");
  el("play-turns").listeners.click();a.tick();
  assert.equal(classes(el("boards"),"battle-move").length,1);
  assert.equal(run("idleMotion"),false);
  idle.listeners.click();assert.equal(idle.attributes["aria-pressed"],"true");
  assert.equal(run("idleMotion"),true);
  el("play-turns").listeners.click();
});
test("a stale playback callback cannot animate a newly selected turn",()=>{
  const a=timerFrontend(),{getElementById:el,evaluate:run}=a;
  el("play-turns").listeners.click();
  const stale=[...a.active.values()][0];
  el("turn-buttons").children[2].listeners.click();
  stale();
  assert.equal(run("selected"),2);
  assert.equal(el("battle-action").hidden,true);
  assert.equal(a.active.size,0);
});

test("opening the species stat inspector cancels animation without growing battlefield",()=>{
  const fixture=forestFixture(2);
  fixture.turns[0].mechanics={boards:[{slot:"p1a",species:"Heatran",base_stats:{hp:91,atk:90,def:106,spa:130,spd:106,spe:77}}]};
  const a=timerFrontend(fixture),{getElementById:el}=a;
  el("play-turns").listeners.click();a.tick();
  const button=classes(el("boards"),"mon-dex")[0];
  assert.ok(button);
  button.listeners.click();
  assert.equal(a.active.size,0);
  assert.equal(el("base-stats-dialog").open,true);
  assert.equal(classes(el("boards"),"stat-meter").length,0);
  assert.equal(classes(el("base-stats-bars"),"stat-meter").length,6);
  assert.match(el("board-title").textContent,/Before turn 1/);
  el("base-stats-close").listeners.click();
  assert.equal(el("base-stats-dialog").open,false);
});

test("coaching distinguishes observed faints, critical hits, recorded signals and model shifts",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p2",probability_model:{available:true}};
    renderCoach({turn:3,events:[{kind:"faint",slot:"p2a",species:"Heatran"}],
      review_points:[],change_to_next_turn:-.4},{estimated_win_probability_at_start:.2})`);
  assert.equal(el("coach-turn").textContent,"Turn 3");
  assert.match(el("coach-heading").textContent,/exchange/i);
  assert.match(el("coach-text").textContent,/Heatran fainted/);
  assert.doesNotMatch(el("coach-text").textContent,/you misplayed|wrong move|would have won/i);
  assert.equal(el("advantage-meter").hidden,false);
  assert.equal(el("advantage-meter").value/el("advantage-meter").max,.2);
  run(`renderCoach({turn:4,events:[],change_to_next_turn:-.1,
      review_points:[{category:"critical_hit_received",explanation:"Critical hit."}]},{estimated_win_probability_at_start:0})`);
  assert.match(el("coach-heading").textContent,/critical hit/i);
  assert.match(el("coach-text").textContent,/randomness/i);
  assert.equal(el("advantage-meter").hidden,false,"0% is a valid estimate");
  assert.equal(el("advantage-meter").value,0);
  run(`renderCoach({turn:5,events:[],review_points:[
    {category:"missed_move",explanation:"Heatran missed."}]},{estimated_win_probability_at_start:.4})`);
  assert.match(el("coach-text").textContent,/Heatran missed/);
  run(`renderCoach({turn:6,events:[],review_points:[],change_to_next_turn:-.3},undefined)`);
  assert.match(el("coach-heading").textContent,/momentum|shift/i);
  assert.match(el("coach-text").textContent,/not proof of a misplay/i);
  assert.equal(el("advantage-meter").hidden,true,"terminal outcome not an estimated after-turn probability");
  run(`report.probability_model.available=false;renderCoach({turn:7,events:[],
    review_points:[],change_to_next_turn:-.8},{estimated_win_probability_at_start:.1})`);
  assert.doesNotMatch(el("coach-heading").textContent,/momentum|shift|critical|exchange/i);
  assert.doesNotMatch(el("coach-text").textContent,/Heatran|model estimate fell/);
  assert.equal(el("advantage-meter").hidden,true);
});

test("conditional alternatives and detail links open the evidence disclosure without exposing unavailable analysis",()=>{
  const a=timerFrontend(),{evaluate:run,getElementById:el,navLinks}=a;
  const detail=el("deep-review"),alternative=el("coach-alternatives");
  assert.equal(detail.open,false);
  assert.equal(el("probability-details").open,false);
  assert.equal(alternative.hidden,true);
  assert.equal(el("coach-details").hidden,false);
  let prevented=false;
  el("coach-details").listeners.click({preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(detail.open,true);
  assert.equal(el("turn-evidence").focusOptions.preventScroll,true);
  assert.equal(el("turn-evidence").scrolledIntoView.behavior,"smooth");
  detail.open=false;
  run(`renderCoach({turn:2,mechanics:{alternatives:{available:true}}})`);
  assert.equal(alternative.hidden,false);assert.equal(alternative.href,"#alternative-panel");
  // The full renderer exposes the section when scenario data is present.
  el("alternative-panel").hidden=false;
  alternative.listeners.click();assert.equal(detail.open,true);
  assert.equal(el("alternative-panel").focused,true);
  assert.equal(el("alternative-panel").focusOptions.preventScroll,true);
  detail.open=false;
  run(`renderCoach({turn:3,mechanics:{alternatives:{available:false},joint_scenarios:{available:true}}})`);
  assert.equal(alternative.hidden,false);assert.equal(alternative.href,"#joint-panel");
  el("joint-panel").hidden=false;
  alternative.listeners.click();assert.equal(detail.open,true);
  assert.equal(el("joint-panel").focused,true);
  run(`renderCoach({turn:4,mechanics:{joint_scenarios:{available:false}}})`);
  assert.equal(alternative.hidden,true);
  detail.open=false;
  navLinks.find(link=>link.dataset.target==="turn-evidence").listeners.click();
  assert.equal(detail.open,true);
  detail.open=false;
  navLinks.find(link=>link.dataset.target==="battle-workspace").listeners.click();
  assert.equal(detail.open,false);
  assert.equal(el("battle-workspace").focused,true);
  // Reduced motion performs one direct navigation without implicit focus scroll.
  a.window.matchMedia=()=>({matches:true});
  el("coach-details").listeners.click();
  assert.equal(el("turn-evidence").scrolledIntoView.behavior,"auto");
  detail.open=false;
  el("coach-details").listeners.click({ctrlKey:true,preventDefault(){throw Error("modified link suppressed");}});
  assert.equal(detail.open,false);
});

test("turn coach prefers a relevant observed-hit Protect what-if without grading the decision",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    renderCoach({turn:7,events:[{kind:"faint",slot:"p1b",species:"Sneasler"}],review_points:[{category:"critical_hit_received",evidence:{slot:"p1b"}}],mechanics:{alternatives:{available:true,mode:"conditional-same-target",protection_checks:[
      {actor:"Salamence",actor_slot:"p1a",attacker:"Arcanine",move:"Flare Blitz",assumption:"If selectable and successful, the supported direct hit would be blocked."},
      {actor:"Sneasler",actor_slot:"p1b",attacker:"Arcanine-Hisui",move:"Extreme Speed",observed_critical:true,scenarios:[{label:"Neutral scenario",normal:{min:40,max:50},critical:{min:60,max:75}}],assumption:"If legally selectable, activated before the hit and no bypass applied, the hit would be blocked."}
    ]}}});`);
  assert.match(el("coach-text").textContent,/Sneasler fainted.*critical hit/);
  assert.match(el("coach-question").textContent,/Sneasler.*protection while its partner acted.*opponent could choose a different response/);
  assert.equal(el("coach-example-section").hidden,false);
  assert.equal(el("coach-example-title").textContent,"Protect what-if");
  assert.match(el("coach-example").textContent,/Sneasler · Protect against Arcanine-Hisui's Extreme Speed \(recorded critical hit\).*ordinary hit 40.0–50.0%.*critical hit 60.0–75.0%/);
  assert.match(el("coach-example-scope").textContent,/If legally selectable.*no bypass/);
  assert.match(el("coach-example-scope").textContent,/known before the turn.*retrospective/);
  assert.equal(el("coach-example-limits").open,false);
  assert.equal(el("coach-limit").hidden,true);
  assert.equal(el("coach-alternatives").href,"#alternative-panel");
  assert.doesNotMatch(el("coach-question").textContent+" "+el("coach-example").textContent,/should have|best move|misplayed/i);
});

test("coach example shows same-target fixed-hit ranges in report order and actual neutral assumptions",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p2",probability_model:{available:false}};
    renderCoach({turn:8,mechanics:{alternatives:{available:true,groups:[{actor:"Sneasler",actor_slot:"p2a",target:"Heatran",target_slot:"p1a",form:"current",scenario:"Neutral zero-SP scenario",candidates:[
      {move:"Dire Claw",source:"imported team",damage:{min:5,max:8}},
      {move:"Close Combat",source:"earlier observed",damage:{min:90,max:115},ally_risk:true},
      {move:"Fake Out",source:"team sheet",damage:{min:2,max:4}}
    ]}]}}});`);
  assert.equal(el("coach-example-title").textContent,"Same-target damage example");
  assert.match(el("coach-example").textContent,/Dire Claw 5.0–8.0% vs Close Combat 90.0–115.0%/);
  assert.doesNotMatch(el("coach-example").textContent,/Fake Out/);
  assert.match(el("coach-example-scope").textContent,/Neutral zero-SP.*Fixed-hit.*report order.*no.*move grade/i);
  assert.match(el("coach-example-scope").textContent,/Possible ally damage not calculated/);
});

test("coach compares an aligned recorded choice only to pre-turn known options and separates chance",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    renderCoach({turn:3,events:[{kind:"move",slot:"p1a",species:"Sneasler",move:"Close Combat",target_slot:"p2a"},{kind:"move",slot:"p2a",species:"Heatran",move:"Protect"}],
      review_points:[{category:"critical_hit_received",explanation:"Critical hit."},{category:"missed_move",explanation:"A miss."}],
      mechanics:{alternatives:{available:true,mode:"conditional-same-target",groups:[
        {actor:"Sneasler",actor_slot:"p1a",target:"Heatran",target_slot:"p2a",form:"current",target_hp_fraction:.6,candidates:[
          {move:"Mystery",source:"used this turn",damage:{min:100,max:130}},
          {move:"Dire Claw",source:"earlier observed",damage:{min:15,max:25},threshold:"below"},
          {move:"Close Combat",source:"imported team",damage:{min:70,max:90},threshold:"at_or_above"}
        ]}
      ]}}});`);
  assert.equal(el("coach-recorded").hidden,false);
  assert.match(el("coach-recorded-text").textContent,/Sneasler used Close Combat → opponent slot A/);
  assert.doesNotMatch(el("coach-recorded-text").textContent,/Protect/);
  assert.equal(el("coach-risk").hidden,false);
  assert.match(el("coach-risk-text").textContent,/Critical hit recorded.*Miss recorded.*do not grade/);
  assert.equal(el("coach-example-title").textContent,"Recorded choice vs known option");
  assert.match(el("coach-example").textContent,/Close Combat.*recorded choice.*vs Dire Claw/);
  assert.doesNotMatch(el("coach-example").textContent,/Mystery/);
  assert.match(el("coach-example-scope").textContent,/starting occupant, not necessarily the actual recipient.*60.0%.*Accuracy/);
  assert.match(el("coach-question").textContent,/Compare Close Combat and Dire Claw/);
  run(`renderCoach({turn:4,events:[],mechanics:{alternatives:{available:true,groups:[{actor:"Sneasler",actor_slot:"p1a",target:"Heatran",target_slot:"p2a",candidates:[
    {move:"Dire Claw",source:"earlier observed",damage:{min:1,max:2}},
    {move:"Dire Claw",source:"team sheet",damage:{min:1,max:2}},
    {move:"Close Combat",source:"used this turn",damage:{min:20,max:30}},
    {move:"Protect",damage:{min:0,max:0}}
  ]}]}}});`);
  assert.equal(el("coach-example-section").hidden,true);
  assert.equal(el("coach-recorded").hidden,true);
  assert.equal(el("coach-risk").hidden,true);
  assert.equal(el("coach-recorded-text").textContent,"");
  assert.equal(el("coach-risk-text").textContent,"");
});

test("coach paired example distinguishes switches and target slots, then clears when unavailable",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    renderCoach({turn:9,mechanics:{joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",roster:[
      {id:"p1a",slot:"p1a",species:"Sneasler"},{id:"p1b",slot:"p1b",species:"Salamence"},{id:"reserve",slot:null,species:"Heatran"}
    ],choices:[{your_actions:[{kind:"switch",actor_id:"p1a",slot:"p1a",entrant_id:"reserve"},{kind:"attack",actor_id:"p1b",slot:"p1b",move:"Hyper Voice",target_slots:["p2a","p2b"]}],across_supplied_responses:{hp_exchange:{min:-20,max:40},ko_exchange:{min:-1,max:1}}}]}}});`);
  assert.equal(el("coach-example-title").textContent,"Included paired-action example");
  assert.match(el("coach-example").textContent,/Sneasler switches to Heatran.*Salamence · Hyper Voice → slot P2A \+ slot P2B/);
  assert.match(el("coach-example-scope").textContent,/First included pair.*not a recommendation/);
  assert.match(el("coach-example").textContent,/Net HP exchange: −20 to \+40 HP.*Net KO exchange: −1 to \+1 Pokémon/);
  assert.equal(el("coach-alternatives").href,"#joint-panel");
  run(`renderCoach({turn:10,mechanics:{joint_scenarios:{available:false,reason:"Unsupported field effects"}}});`);
  assert.equal(el("coach-example-section").hidden,true);
  assert.equal(el("coach-example").textContent,"");
  assert.equal(el("coach-example-scope").textContent,"");
  assert.equal(el("coach-limit").hidden,false);
  assert.match(el("coach-limit").textContent,/Unsupported field effects/);
  assert.equal(el("coach-limit-detail").hidden,false);
  assert.equal(el("coach-limit-detail").open,false);
  assert.equal(el("coach-alternatives").hidden,true);
  run(`renderCoach({turn:11,events:[{kind:"move"}]})`);
  assert.match(el("coach-limit").textContent,/no supported scenario results/);
  assert.doesNotMatch(el("coach-limit").textContent,/Unsupported field effects/);
  assert.match(el("coach-text").textContent,/does not establish mistake-free play/);
});

test("opening the probability disclosure redraws the chart only from existing model data",()=>{
  const a=timerFrontend(forestFixture(3,true));
  const {getElementById:el,calls,evaluate:run}=a;
  calls.length=0;
  el("probability-details").open=true;el("probability-details").listeners.toggle();
  assert.ok(calls.some(c=>c[0]==="arc"),"canvas redraw should occur when opened");
  assert.deepEqual(el("chart-data-rows").children.map(row=>row.children[1].textContent),["80.0%","60.0%","40.0%"]);
  calls.length=0;
  run("report.probability_model.available=false");
  el("probability-details").listeners.toggle();
  assert.equal(calls.length,0);
});

test("roster strips reflect the actual preview in original order and never invent unseen entries",()=>{
  const a=timerFrontend(),{getElementById:el,evaluate:run}=a;
  const labels=id=>el(id).children.map(n=>n.attributes["aria-label"]);
  assert.equal(el("roster-strips").hidden,false);
  assert.deepEqual(labels("player-roster"),["Heatran","Sneasler"]);
  assert.deepEqual(labels("opponent-roster"),["Primarina","Salamence-Mega"]);
  for(const id of ["player-roster","opponent-roster"])
    for(const mon of el(id).children){
      assert.equal(mon.attributes.role,"img");
      assert.equal(mon.attributes.title,mon.attributes["aria-label"]);
      assert.equal(classes(mon,"roster-initials")[0].attributes["aria-hidden"],"true");
    }
  run('report.perspective="p2";renderRoster()');
  assert.deepEqual(labels("player-roster"),["Primarina","Salamence-Mega"]);
  assert.deepEqual(labels("opponent-roster"),["Heatran","Sneasler"]);
  run('report.preview={p1:[{species:"Sneasler"}],p2:[]};renderRoster()');
  assert.equal(el("roster-strips").hidden,false);
  assert.deepEqual(labels("player-roster"),[]);
  assert.deepEqual(labels("opponent-roster"),["Sneasler"]);
  run("delete report.preview;renderRoster()");
  assert.equal(el("roster-strips").hidden,true);
  assert.deepEqual(labels("player-roster"),[]);
  assert.deepEqual(labels("opponent-roster"),[]);
});

test("roster artwork uses the same local exact form mapping and falls back on decode error or clear",async()=>{
  const a=spriteHarness([spriteFile("Salamence.png"),spriteFile("heatran.png")]);
  const {evaluate:run,getElementById:el}=a;
  run(`report={perspective:"p1",preview:{p1:[{species:"Heatran"}],p2:[{species:"Salamence-Mega"}]},
    turns:[{start:{p1a:{species:"Heatran",hp_fraction:1}}}]};selected=0;renderRoster()`);
  await run("loadLocalSprites(spriteFixtures)");
  assert.equal(classes(el("player-roster"),"roster-sprite").length,1);
  assert.equal(classes(el("opponent-roster"),"roster-sprite").length,0);
  const sprite=classes(el("player-roster"),"roster-sprite")[0];
  assert.equal(sprite.src,a.created[1].url);
  assert.equal(sprite.attributes["aria-hidden"],"true");
  assert.equal(sprite.alt??sprite.attributes.alt,"");
  sprite.listeners.error();
  assert.equal(classes(el("player-roster"),"roster-sprite").length,0);
  assert.equal(classes(el("player-roster"),"roster-initials")[0].textContent,"?");
  run("renderRoster();clearLocalSprites()");
  assert.equal(classes(el("player-roster"),"roster-sprite").length,0);
  assert.equal(classes(el("boards"),"mon-sprite").length,0);
  assert.ok(a.created.every(x=>a.revoked.includes(x.url)));
  assertNoExternalSpriteActivity(a);
});

test("automatic pack loads once, exact forms use correct front/back/icon views",async()=>{
  const requests=[];
  const {evaluate:run,getElementById:el}=frontend(new Map(),(url,options)=>{
    requests.push([url,options]);
    if(url==="/api/sprites")return Promise.resolve({ok:true,json:async()=>({
      front:["salamence","arcaninehisui","sneasler"],back:["salamence"],icon:["sneasler"]})});
    return new Promise(()=>{});
  });
  await run("spritePackReady");
  run(`report={perspective:"p1",preview:{p1:[{species:"Sneasler"},{species:"Salamence"}],p2:[{species:"Arcanine-Hisui"}]},
    turns:[{start:{p1a:{species:"Salamence",hp_fraction:1},p1b:{species:"Sneasler",hp_fraction:1},
    p2a:{species:"Arcanine-Hisui",hp_fraction:1},p2b:{species:"Salamence-Mega",hp_fraction:1}}}]};selected=0;refreshSpriteBoard()`);
  const board=el("boards");
  assert.equal(classes(spriteCard(board,"Salamence"),"mon-sprite")[0].src,"/sprite-pack/back/salamence");
  assert.equal(classes(spriteCard(board,"Sneasler"),"mon-sprite").length,0);
  assert.equal(classes(spriteCard(board,"Arcanine-Hisui"),"mon-sprite")[0].src,"/sprite-pack/front/arcaninehisui");
  assert.equal(classes(spriteCard(board,"Salamence-Mega"),"mon-sprite").length,0);
  assert.deepEqual(classes(el("player-roster"),"roster-sprite").map(x=>x.src),["/sprite-pack/icon/sneasler","/sprite-pack/front/salamence"]);
  assert.equal(requests.filter(([url])=>url==="/api/sprites").length,1);
  assert.ok(requests.every(([url])=>url.startsWith("/")&&!url.startsWith("//")));
  assert.match(el("sprite-pack-status").textContent,/3 species or forms/);
});

test("pack override and decode fallback stay on exact species; clearing uses pack",async()=>{
  const a=spriteHarness([spriteFile("salamence.back.png")]);
  const {evaluate:run,getElementById:el}=a;
  run(`spritePack=validatedSpritePack({front:["salamence"],back:["salamence"],icon:[]});
    report={perspective:"p1",preview:{p1:[{species:"Salamence"}]},turns:[{start:{p1a:{species:"Salamence",hp_fraction:1}}}]};
    selected=0;refreshSpriteBoard()`);
  await run("loadLocalSprites(spriteFixtures)");
  const card=()=>spriteCard(el("boards"),"Salamence");
  let img=classes(card(),"mon-sprite")[0];assert.equal(img.src,a.created[0].url);
  img.listeners.error();img=classes(card(),"mon-sprite")[0];assert.equal(img.src,"/sprite-pack/back/salamence");
  img.listeners.error();assert.equal(classes(card(),"mon-sprite").length,0);
  assert.equal(classes(card(),"mon-emblem").length,1);
  run("clearLocalSprites()");
  assert.equal(classes(card(),"mon-sprite")[0].src,"/sprite-pack/back/salamence");
  assert.equal(classes(el("player-roster"),"roster-sprite")[0].src,"/sprite-pack/front/salamence");
  assertNoExternalSpriteActivity(a);
});

test("battle artwork never substitutes an opposite or unknown view after perspective changes or decode errors",async()=>{
  const a=spriteHarness([spriteFile("heatran.png"),spriteFile("Heatran.back.png"),spriteFile("Heatran.front.png")]);
  const {evaluate:run,getElementById:el}=a;
  run('spritePack=validatedSpritePack({front:["heatran","sneasler"],back:["heatran"],icon:[]})');
  await run("loadLocalSprites(spriteFixtures)");
  const draw=side=>run(`renderBoard({start:{p1a:{species:"Heatran",hp_fraction:1},p2a:{species:"Sneasler",hp_fraction:1}}},"${side}")`);
  const image=species=>classes(spriteCard(el("boards"),species),"mon-sprite")[0];
  const fallback=species=>classes(spriteCard(el("boards"),species),"mon-emblem")[0];
  draw("p1");
  assert.equal(image("Heatran").src,a.created[1].url);
  assert.equal(image("Sneasler").src,"/sprite-pack/front/sneasler");
  image("Heatran").listeners.error();
  assert.equal(image("Heatran").src,"/sprite-pack/back/heatran");
  image("Heatran").listeners.error();
  assert.equal(image("Heatran"),undefined);
  assert.equal(fallback("Heatran").textContent,"?");
  draw("p2");
  assert.equal(image("Heatran").src,a.created[2].url);
  assert.equal(image("Sneasler"),undefined,"missing own back must not show front");
  image("Heatran").listeners.error();
  assert.equal(image("Heatran").src,"/sprite-pack/front/heatran");
  image("Heatran").listeners.error();
  assert.equal(image("Heatran"),undefined,"missing opponent front must not show back");
  run('renderBoard({start:{p1a:{species:"Sneasler",hp_fraction:1}}},"p2")');
  assert.equal(image("Sneasler").src,"/sprite-pack/front/sneasler");
  assertNoExternalSpriteActivity(a);
});

test("battlefield missing artwork is a bare high-contrast glyph, not a circular emblem",()=>{
  const css=fs.readFileSync(path.join(web,"style.css"),"utf8");
  const rule=css.match(/\.mon-emblem\s*\{([^}]+)\}/)[1];
  assert.match(rule,/text-shadow:/);
  assert.doesNotMatch(rule,/(?:background|border|box-shadow):/);
  assert.doesNotMatch(css,/\.mon-emblem::before/);
});

test("invalid or oversized sprite index fails closed",async()=>{
  const {evaluate:run,getElementById:el}=frontend(new Map(),url=>url==="/api/sprites"
    ?Promise.resolve({ok:true,json:async()=>({front:["https://example.invalid/x"],back:[],icon:[]})})
    :new Promise(()=>{}));
  await run("spritePackReady");
  assert.match(el("sprite-pack-status").textContent,/unavailable/i);
  assert.equal(run('spriteCandidates("sneasler","front").length'),0);
  assert.throws(()=>run('validatedSpritePack({front:["../foo"],back:[],icon:[]})'),/Invalid sprite index/);
  assert.throws(()=>run('validatedSpritePack({front:Array(20001).fill("a"),back:[],icon:[]})'),/Invalid sprite index/);
  assert.throws(()=>run('validatedSpritePack({front:["a"],back:[],icon:null})'),/Invalid sprite index/);
});

test("coach compares two distinct own profiles against the exact same opponent response, not extrema or rankings",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const actor=(slot,species)=>({id:slot,slot,species});
    const a=(slot,move,target_slot)=>({kind:target_slot?"attack":"protect",slot,actor_id:slot,move,...(target_slot?{target_slot}:{})});
    const r=(id,actions,min,max)=>({opponent_choice_id:id,opponent_actions:actions,hp_exchange:{min,max},ko_exchange:{min:-1,max:1}});
    const opp=[a("p2a","Earth Power","p1a"),a("p2b","Protect")], wrong=[a("p2a","Earth Power","p1b"),a("p2b","Protect")];
    const first=[a("p1a","Close Combat","p2a"),a("p1b","Protect")];
    const make=(actions,responses)=>({your_actions:actions,responses,across_supplied_responses:{hp_exchange:{min:-999,max:999}}});
    const j={available:true,mode:"replay-neutral-joint-v1",roster:[actor("p1a","Sneasler"),actor("p1b","Salamence"),actor("p2a","Heatran"),actor("p2b","Primarina")],
      choices:[
      make(first,[r("shared",opp,-15,5)]),
      make(first,[r("shared",opp,100,100)]),
      make([a("p1a","Protect"),a("p1b","Hyper Voice","p2a")],[r("shared",opp,-5,25)]),
      make([a("p1a","Dire Claw","p2a"),a("p1b","Protect")],[r("shared",wrong,200,200)]),
      make([a("p1a","Protect"),a("p1b","Protect")],[r("shared",[...opp].reverse(),-10,-10)])
    ]};
    renderCoach({turn:1,mechanics:{joint_scenarios:j}});`);
  assert.equal(el("coach-example-title").textContent,"Same-response paired comparison");
  assert.match(el("coach-example").textContent,/Shared hypothetical opposing response: Heatran · Earth Power → slot P1A.*Primarina · Protect/);
  const rows=el("coach-contrast").children;
  assert.equal(rows.length,2);
  assert.match(boardText(rows[0]),/Sneasler · Close Combat.*Net HP −15 to \+5 HP/);
  assert.match(boardText(rows[1]),/Sneasler · Protect.*Net HP −10 HP/);
  assert.doesNotMatch(boardText(el("coach-contrast")),/999|200|Dire Claw|Hyper Voice/);
  assert.match(el("coach-example-scope").textContent,/not by outcomes.*not probabilities, a ranking/);
  run(`j.choices=[j.choices[0],j.choices[3]];renderCoach({turn:2,mechanics:{joint_scenarios:j}});`);
  assert.equal(el("coach-example-title").textContent,"Included paired-action example");
  assert.equal(el("coach-contrast").hidden,true);
  assert.equal(el("coach-contrast").children.length,0);
  assert.match(el("coach-example-scope").textContent,/No aligned second profile/);
});

test("recorded pair is anchored only to exact pre-turn moves and shared hypothetical response",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const actor=(slot,species)=>({id:slot,slot,species});
    const roster=[actor("p1a","Sneasler"),actor("p1b","Salamence"),actor("p2a","Heatran"),actor("p2b","Primarina")];
    const attack=(slot,move,target_slot)=>({kind:"attack",slot,actor_id:slot,move,target_slot});
    const protect=slot=>({kind:"protect",slot,actor_id:slot,move:"Protect",success_outcomes:[true,false]});
    const opponent=[attack("p2a","Earth Power","p1a"),protect("p2b")];
    const response=(actions,min)=>({opponent_choice_id:"shared",opponent_actions:actions,hp_exchange:{min,max:min+5},ko_exchange:{min:-1,max:1}});
    const alternative={your_actions:[attack("p1a","Dire Claw","p2a"),protect("p1b")],responses:[response(opponent,-10)]};
    const recorded={your_actions:[attack("p1a","Close Combat","p2a"),protect("p1b")],responses:[response(opponent,-20)]};
    const joint={available:true,mode:"replay-neutral-joint-v1",roster,choices:[alternative,recorded]};
    const turn={turn:2,start:Object.fromEntries(roster.map(a=>[a.slot,{species:a.species,hp_fraction:1}])),
      events:[{kind:"move",slot:"p1a",species:"Sneasler",move:"Close Combat",target_slot:"p2a"},
              {kind:"move",slot:"p1b",species:"Salamence",move:"Protect",target_slot:"p1b"}],
      mechanics:{joint_scenarios:joint,action_evidence:{available:true,mode:"preturn-conditional-evidence",actors:[
        {slot:"p1a",species:"Sneasler",actions:[{kind:"attack",move:"Close Combat",target_slot:"p2a",status:"conditional",source:"earlier observed"}]},
        {slot:"p1b",species:"Salamence",actions:[{kind:"protect",move:"Protect",target_slot:"p1b",status:"conditional",source:"team sheet"}]}
      ]}}};
    renderCoach(turn);`);
  assert.equal(el("coach-example-title").textContent,"Recorded pair vs supported pair");
  assert.match(el("coach-example").textContent,/Shared hypothetical opposing response/);
  const rows=el("coach-contrast").children;
  assert.match(boardText(rows[0]),/Sneasler · Close Combat.*recorded move\/target slots.*Net HP −20 to −15 HP/);
  assert.match(boardText(rows[1]),/Sneasler · Dire Claw.*included alternative.*Net HP −10 to −5 HP/);
  assert.match(el("coach-example-scope").textContent,/both.*hypothetical.*not.*actual replay outcome/i);

  const mismatches=[
    "delete x.events[0].target_slot",
    "x.events[0].target_slot='p2b'",
    "x.events.pop()",
    "x.events.push({...x.events[0]})",
    "x.events[0].species='Heatran'",
    "x.start.p1a.species='Heatran'",
    "x.mechanics.joint_scenarios.roster[0].species='Heatran'",
    "x.mechanics.action_evidence.actors[0].actions[0].source='used this turn'",
    "delete x.mechanics.action_evidence",
    "x.events.push({kind:'position_swap',slot:'p1a',other_slot:'p1b'})",
    "x.events.push({kind:'form_change',slot:'p1a',species:'Sneasler'})",
    "x.events.push({kind:'entry',slot:'p2a',species:'Heatran'})",
    "x.events.unshift({kind:'faint',slot:'p2a',species:'Heatran'})",
    "x.mechanics.joint_scenarios.choices.push({...x.mechanics.joint_scenarios.choices[1]})",
    "x.mechanics.joint_scenarios.choices[0].responses[0].opponent_actions[0].target_slot='p1b'",
    "x.mechanics.joint_scenarios.choices[0].responses[0].opponent_choice_id='different'"
  ];
  for(const mutation of mismatches){
    run(`{const x=JSON.parse(JSON.stringify(turn));${mutation};renderCoach(x);}`);
    assert.notEqual(el("coach-example-title").textContent,"Recorded pair vs supported pair",mutation);
    assert.doesNotMatch(boardText(el("coach-contrast")),/recorded move\/target slots/,mutation);
  }
});

test("opponent build sensitivity stays collapsed, distinguishes imported attacker and hypothetical allocation, clears old payload",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`const s={mode:"opponent-build-sensitivity-v1",available:true,assumptions:["Hypothetical opponent items excluded"],comparisons:[{
    attacker_species:"Sneasler",attacker_build:"Matched imported attacker",target_species:"Heatran",move:"Close Combat",target_slot:"p2a",source:"imported team",
    profiles:[{label:"Neutral baseline",nature:"Serious",sp:{hp:0,def:0},min_percent:50,max_percent:60,min_hp:75,max_hp:90,target_max_hp:150},
    {label:"Offense + speed investment",nature:"Timid",sp:{hp:2,spe:32},min_percent:41,max_percent:49},
    {label:"Physical bulk investment",nature:"Impish",sp:{hp:32,def:32},min_percent:32,max_percent:38}]
  }]};renderOpponentSensitivity(s);`);
  assert.equal(el("opponent-sensitivity").hidden,false);
  assert.equal(el("opponent-sensitivity").open,false);
  assert.match(el("opponent-sensitivity-status").textContent,/illustrative opposing stat allocations.*not actual opposing stats.*exhaustive bounds/);
  assert.match(boardText(el("opponent-sensitivity-list")),/Matched imported attacker.*Neutral baseline.*Serious.*50\.0–60\.0% · 75–90 HP of 150.*Offense \+ speed investment.*Physical bulk investment.*32\.0–38\.0%/);
  assert.match(boardText(el("opponent-sensitivity-assumptions")),/Hypothetical opponent items excluded/);
  run(`renderOpponentSensitivity({...s,available:false,reason:"No supported attack"});`);
  assert.equal(el("opponent-sensitivity-status").textContent,"No supported attack");
  assert.equal(el("opponent-sensitivity-list").children.length,0);
  run(`renderOpponentSensitivity(null);`);
  assert.equal(el("opponent-sensitivity").hidden,true);
  assert.equal(el("opponent-sensitivity-status").textContent,"");
});

test("paired scenario labels allied Helping Hand and recorded replacement Fake Out as conditional",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1"}; const r=[{id:"p1a",slot:"p1a",species:"Sneasler"},{id:"p1b",slot:"p1b",species:"Primarina"},{id:"p2a",slot:"p2a",species:"Heatran"}];
    renderJointScenarios({turn:3,mechanics:{joint_scenarios:{mode:"replay-neutral-joint-v1",available:true,roster:r,choices:[{
    your_actions:[{kind:"support",slot:"p1b",actor_id:"p1b",move:"Helping Hand",target_slot:"p1a"},{kind:"attack",slot:"p1a",actor_id:"p1a",move:"Fake Out",target_slot:"p2a",conditional_flinch:true,entry_scope:"recorded replacement"}],
    responses:[{resolved_support:[{slot:"p1b",target_slot:"p1a",recipient_id:"p1a",move:"Helping Hand"}],resolved_attacks:[{slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[5,10],damage_outcomes_with_helping_hand:[9,10]}]}]
    }]}}});`);
  const text=boardText(el("joint-choices"));
  assert.match(text,/Helping Hand → Sneasler.*Conditional allied support/);
  assert.match(text,/first-action-after-recorded-replacement flinch/);
  assert.match(text,/Helping Hand recipient Sneasler.*not guaranteed activation/);
  assert.match(text,/conditional Helping Hand damage values 9 to 10 HP/);
});

test("paralysis labels distinguish possible move interruption from a switch and omit odds",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const scenario={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p1a",slot:"p1a",species:"Sneasler",paralyzed:true,speed:{min:40,max:50}},
      {id:"p1b",slot:"p1b",species:"Primarina"},
      {id:"p2a",slot:"p2a",species:"Heatran"},
      {id:"reserve",slot:null,species:"Salamence",paralyzed:true}
    ],choices:[{your_actions:[
      {kind:"attack",slot:"p1a",actor_id:"p1a",move:"Close Combat",target_slot:"p2a"},
      {kind:"protect",slot:"p1b",actor_id:"p1b",move:"Protect"}
    ]},{your_actions:[
      {kind:"switch",slot:"p1a",actor_id:"p1a",entrant_id:"reserve"},
      {kind:"protect",slot:"p1b",actor_id:"p1b",move:"Protect"}
    ]}]};
    const t={turn:3,mechanics:{joint_scenarios:scenario}};renderJointScenarios(t);renderCoach(t);`);
  assert.match(boardText(el("joint-roster-list")),/Conditional speed: 40 to 50.*Scenario paralysis: recorded.*speed already adjusted.*without odds.*Switches are unaffected/);
  assert.match(boardText(el("joint-roster-list")),/Scenario paralysis: earlier observed/);
  const choices=el("joint-choices").children.filter(n=>n.tagName==="DETAILS");
  assert.match(boardText(choices[0]),/Paralysis: possible move interruption or execution, not weighted/);
  assert.doesNotMatch(boardText(choices[1]),/Paralysis: possible move interruption/);
  assert.match(el("coach-example-scope").textContent,/Recorded paralysis supplies possible move interruption or execution branches without odds/);
});

test("Tailwind labels side targets and conditional dynamic ordering without assigning Pokémon recipients",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p2",probability_model:{available:false}};
    const a=(slot,move,target)=>({kind:move==="Tailwind"?"support":"protect",slot,actor_id:slot,move,...(target?{target_side:target}:{})});
    const your=[a("p2a","Tailwind","p2"),a("p2b","Protect")], opp=[a("p1a","Tailwind","p1"),a("p1b","Protect")];
    const r={opponent_choice_id:"opposing",opponent_actions:opp,hp_exchange:{min:0,max:1},ko_exchange:{min:0,max:0},dynamic_order:true,feasible_move_orders:[["p2b","p1b","p2a","p1a"],["p2b","p1b","p1a","p2a"]],resolved_support:[
      {slot:"p2a",move:"Tailwind",target_side:"p2"},{slot:"p1a",move:"Tailwind",target_side:"p1"}]};
    const j={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p2a",slot:"p2a",species:"Salamence",speed:{min:120,max:120},speed_with_tailwind:240},{id:"p2b",slot:"p2b",species:"Primarina"},{id:"p1a",slot:"p1a",species:"Whimsicott"},{id:"p1b",slot:"p1b",species:"Heatran"}
    ],choices:[{your_actions:your,responses:[r]},{your_actions:[a("p2a","Protect"),a("p2b","Protect")],responses:[r]}]};
    const t={turn:2,mechanics:{joint_scenarios:j,action_evidence:{mode:"preturn-conditional-evidence",actors:[
      {slot:"p2a",species:"Salamence",actions:[{...your[0],status:"conditional",source:"imported team"}]},
      {slot:"p1a",species:"Whimsicott",actions:[{...opp[0],status:"conditional",source:"earlier observed"}]}
    ]}}};renderJointScenarios(t);renderCoach(t);`);
  const scenarios=boardText(el("joint-choices")),evidence=boardText(el("joint-evidence-list"));
  assert.match(scenarios,/Salamence \(A\) · Tailwind → your side/);
  assert.match(scenarios,/Whimsicott \(A\) · Tailwind → opposing side/);
  assert.match(scenarios,/Conditional side support; if executed, may change remaining same-priority action order/);
  assert.match(scenarios,/P2A → Your side · Tailwind side support \(not a Pokémon target\).*not guaranteed activation/);
  assert.match(scenarios,/P1A → Opposing side · Tailwind side support/);
  assert.match(scenarios,/Conditional dynamic speed order · 2 included scheduled orders.*may include skipped actions and do not establish which moves execute/);
  assert.match(boardText(el("joint-roster-list")),/Conditional speed with Tailwind: 240 \(not guaranteed activation\)/);
  assert.doesNotMatch(scenarios,/Tailwind recipient|Tailwind.*Conditional allied support/);
  assert.match(evidence,/Tailwind → your side.*Tailwind → opposing side/);
  assert.match(el("coach-example").textContent,/Whimsicott · Tailwind → opposing side/);
  assert.match(boardText(el("coach-contrast")),/Salamence · Tailwind → your side/);
  assert.match(el("coach-example-scope").textContent,/Tailwind may change the order of remaining same-priority actions if it executes; activation is not guaranteed/);
});

test("pre-upload privacy notice distinguishes server processing from browser storage",()=>{
  const notice=html.match(/<p\b[^>]*id="upload-privacy"[^>]*>([\s\S]*?)<\/p>/)?.[1];
  assert.ok(notice,"privacy notice must appear before uploads");
  assert.ok(html.indexOf('id="upload-privacy"')<html.indexOf('id="file"'));
  assert.match(notice,/replay and team contents.*review server/i);
  assert.match(notice,/hosted remotely.*synthetic example only/i);
  assert.match(html,/Profiles are saved only in this browser; team preview and analysis send your team text to the review server\./);
  assert.doesNotMatch(html,/>Local analysis</);
  assert.doesNotMatch(source,/Replay analyzed locally|Upload your own completed replay to review it/);
});

test("synthetic preview uses example controls and refuses local file or team submission",async()=>{
  const requests=[];
  const {evaluate,getElementById:el}=frontend(new Map(), (...args)=>{
    requests.push(args[0]);return new Promise(()=>{});
  },{},true);
  assert.equal(el("new-replay").textContent,"Example options");
  assert.equal(el("preview-privacy").hidden,false);
  el("new-replay").listeners.click();
  assert.equal(el("demo").focused,true);
  await evaluate('submitReplay({format:"log",content:"synthetic-private-marker",demo:false})');
  await evaluate('previewOrSave(false)');
  await el("upload").listeners.submit({preventDefault(){}});
  assert.ok(!requests.some(url=>url==="/api/review"||url==="/api/team"));
  const css=fs.readFileSync(path.join(web,"style.css"),"utf8");
  assert.match(css,/body\[data-preview="synthetic"\] #upload \.file-field,/);
  assert.match(css,/body\[data-preview="synthetic"\] #team-panel,/);
  assert.match(css,/body\[data-preview="synthetic"\] \.sprite-panel,/);
});
test("Wide Guard is labeled side-wide spread-only support rather than Pokémon targeting",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const wide={kind:"support",slot:"p1a",actor_id:"p1a",move:"Wide Guard",target_side:"p1",effective_priority:3};
    const guard=(slot)=>({kind:"protect",slot,actor_id:slot,move:"Protect"});
    const r={opponent_choice_id:"response",opponent_actions:[guard("p2a")],hp_exchange:{min:0,max:0},ko_exchange:{min:0,max:0},resolved_support:[{slot:"p1a",move:"Wide Guard",target_side:"p1"}]};
    const t={turn:1,mechanics:{joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",roster:[{id:"p1a",slot:"p1a",species:"Garganacl"},{id:"p2a",slot:"p2a",species:"Pelipper"}],choices:[{your_actions:[wide],responses:[r]}]},action_evidence:{mode:"preturn-conditional-evidence",actors:[{slot:"p1a",species:"Garganacl",actions:[{...wide,source:"team sheet",status:"conditional"}]}]}}};
    renderJointScenarios(t);`);
  const scenarios=boardText(el("joint-choices"));
  assert.match(scenarios,/Wide Guard → your side/);
  assert.match(scenarios,/Wide Guard side support \(not a Pokémon target\).*supported spread attacks if executed in time, not direct attacks/);
  assert.doesNotMatch(scenarios,/Wide Guard recipient/);
});
test("Quick Guard is labeled side-wide positive-priority support rather than Pokémon targeting",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const quick={kind:"support",slot:"p1a",actor_id:"p1a",move:"Quick Guard",target_side:"p1",effective_priority:3};
    const guard=(slot)=>({kind:"protect",slot,actor_id:slot,move:"Protect"});
    const r={opponent_choice_id:"response",opponent_actions:[guard("p2a")],hp_exchange:{min:0,max:0},ko_exchange:{min:0,max:0},resolved_support:[{slot:"p1a",move:"Quick Guard",target_side:"p1"}]};
    const t={turn:1,mechanics:{joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",roster:[{id:"p1a",slot:"p1a",species:"Talonflame"},{id:"p2a",slot:"p2a",species:"Dragonite"}],choices:[{your_actions:[quick],responses:[r]}]},action_evidence:{mode:"preturn-conditional-evidence",actors:[{slot:"p1a",species:"Talonflame",actions:[{...quick,source:"team sheet",status:"conditional"}]}]}}};
    renderJointScenarios(t);`);
  const scenarios=boardText(el("joint-choices"));
  assert.match(scenarios,/Quick Guard → your side/);
  assert.match(scenarios,/Quick Guard side support \(not a Pokémon target\).*supported positive-priority attacks if executed in time, not ordinary attacks/);
  assert.doesNotMatch(scenarios,/Quick Guard recipient/);
});
test("Feint paired attack labels protection removal only on a positive hit",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const feint={kind:"attack",slot:"p1a",actor_id:"p1a",move:"Feint",target_slot:"p2a",effective_priority:2,conditional_protection_break:true};
    const r={opponent_choice_id:"response",opponent_actions:[{kind:"protect",slot:"p2a",actor_id:"p2a",move:"Protect"}],hp_exchange:{min:0,max:10},ko_exchange:{min:0,max:0},resolved_attacks:[{slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[0,10],protection_break_on_positive_hit:true}]};
    const t={turn:1,mechanics:{joint_scenarios:{available:true,mode:"replay-neutral-joint-v1",roster:[{id:"p1a",slot:"p1a",species:"Raichu"},{id:"p2a",slot:"p2a",species:"Garchomp"}],choices:[{your_actions:[feint],responses:[r]}]}}};
    renderJointScenarios(t);`);
  const scenarios=boardText(el("joint-choices"));
  assert.match(scenarios,/Conditional Feint: positive hit removes target Protect and target-side Quick\/Wide Guard, not a partner's Protect/);
  assert.match(scenarios,/conditional protection removal only on a positive hit/);
});

test("Scary Face opposing target support never uses allied support wording",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const a=(slot,move,target)=>({kind:move==="Scary Face"?"support":"protect",slot,actor_id:slot,move,...(target?{target_slot:target}:{})});
    const your=[a("p1a","Scary Face","p2a"),a("p1b","Protect")],opp=[a("p2a","Protect"),a("p2b","Protect")];
    const r={opponent_choice_id:"other",opponent_actions:opp,hp_exchange:{min:0,max:0},ko_exchange:{min:0,max:0},dynamic_order:true,
      feasible_move_orders:[["p2a","p1b","p2b","p1a"]],resolved_support:[{slot:"p1a",move:"Scary Face",target_slot:"p2a",recipient_id:"p2a"}]};
    const j={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p1a",slot:"p1a",species:"Salamence"},{id:"p1b",slot:"p1b",species:"Rillaboom"},{id:"p2a",slot:"p2a",species:"Arcanine"},{id:"p2b",slot:"p2b",species:"Milotic"}
    ],choices:[{your_actions:your,responses:[r]},{your_actions:[a("p1a","Protect"),a("p1b","Protect")],responses:[r]}]};
    const t={turn:2,mechanics:{joint_scenarios:j}};renderJointScenarios(t);renderCoach(t);`);
  const text=boardText(el("joint-choices"));
  assert.match(text,/Scary Face → Arcanine.*Conditional opposing-target support/);
  assert.doesNotMatch(text,/Conditional allied support/);
  assert.match(text,/Scary Face recipient Arcanine.*not guaranteed activation/);
  assert.match(el("coach-example-scope").textContent,/Conditional Scary Face may lower the unprotected opposing recipient’s Speed by two stages/);
});

test("Icy Wind disclosure distinguishes per-target guaranteed connected-hit Speed drops from optional secondary effects",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const protect=(slot)=>({kind:"protect",slot,actor_id:slot,move:"Protect"});
    const icy={kind:"attack",slot:"p1a",actor_id:"p1a",move:"Icy Wind",target_slots:["p2a","p2b"],conditional_speed_drop_on_positive_hit:1};
    const r={opponent_choice_id:"other",opponent_actions:[protect("p2a"),protect("p2b")],hp_exchange:{min:0,max:20},ko_exchange:{min:0,max:0},
      dynamic_order:true,feasible_move_orders:[["p2a","p2b","p1b","p1a"]],resolved_attacks:[
        {slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[0,10],speed_stage_drop_on_positive_hit:1},
        {slot:"p1a",target_slot:"p2b",recipient_id:"p2b",damage_outcomes:[0,10],speed_stage_drop_on_positive_hit:1}
      ]};
    const j={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p1a",slot:"p1a",species:"Gengar"},{id:"p1b",slot:"p1b",species:"Rillaboom"},
      {id:"p2a",slot:"p2a",species:"Arcanine"},{id:"p2b",slot:"p2b",species:"Milotic"}
    ],choices:[{your_actions:[icy,protect("p1b")],responses:[r]},{your_actions:[protect("p1a"),protect("p1b")],responses:[r]}]};
    const t={turn:2,mechanics:{joint_scenarios:j}};renderJointScenarios(t);renderCoach(t);`);
  const text=boardText(el("joint-choices"));
  assert.match(text,/Icy Wind → Arcanine.*Milotic.*each surviving unprotected recipient with positive damage loses one Speed stage/);
  assert.match(text,/recipient Arcanine.*conditional Speed drop by one stage on a positive surviving hit/);
  assert.match(text,/recipient Milotic.*conditional Speed drop by one stage on a positive surviving hit/);
  assert.match(el("coach-example-scope").textContent,/Conditional Icy Wind lowers each surviving hit recipient’s Speed by one stage/);
  assert.doesNotMatch(text,/optional secondary|no-secondary-effect/);
});

test("Electroweb disclosure distinguishes per-target guaranteed connected-hit Speed drops from Icy Wind",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const protect=(slot)=>({kind:"protect",slot,actor_id:slot,move:"Protect"});
    const web={kind:"attack",slot:"p1a",actor_id:"p1a",move:"Electroweb",target_slots:["p2a","p2b"],conditional_speed_drop_on_positive_hit:1};
    const r={opponent_choice_id:"other",opponent_actions:[protect("p2a"),protect("p2b")],hp_exchange:{min:0,max:20},ko_exchange:{min:0,max:0},
      dynamic_order:true,feasible_move_orders:[["p2a","p2b","p1b","p1a"]],resolved_attacks:[
        {slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[0,10],speed_stage_drop_on_positive_hit:1},
        {slot:"p1a",target_slot:"p2b",recipient_id:"p2b",damage_outcomes:[0],speed_stage_drop_on_positive_hit:1}
      ]};
    const j={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p1a",slot:"p1a",species:"Rotom-Wash"},{id:"p1b",slot:"p1b",species:"Rillaboom"},
      {id:"p2a",slot:"p2a",species:"Arcanine"},{id:"p2b",slot:"p2b",species:"Garchomp"}
    ],choices:[{your_actions:[web,protect("p1b")],responses:[r]},{your_actions:[protect("p1a"),protect("p1b")],responses:[r]}]};
    const t={turn:2,mechanics:{joint_scenarios:j}};renderJointScenarios(t);renderCoach(t);`);
  const text=boardText(el("joint-choices"));
  assert.match(text,/Electroweb → Arcanine.*Garchomp.*each surviving unprotected recipient with positive damage loses one Speed stage/);
  assert.match(text,/recipient Arcanine.*conditional Speed drop by one stage on a positive surviving hit/);
  assert.match(el("coach-example-scope").textContent,/Conditional Electroweb lowers each surviving hit recipient’s Speed by one stage/);
  assert.doesNotMatch(text,/Conditional Icy Wind/);
  assert.doesNotMatch(text,/optional secondary|no-secondary-effect/);
});

test("Rock Tomb disclosure distinguishes selected-recipient guaranteed connected-hit Speed drops from spread Speed control",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const protect=(slot)=>({kind:"protect",slot,actor_id:slot,move:"Protect"});
    const tomb={kind:"attack",slot:"p1a",actor_id:"p1a",move:"Rock Tomb",target_slot:"p2a",conditional_speed_drop_on_positive_hit:1};
    const r={opponent_choice_id:"other",opponent_actions:[protect("p2a"),protect("p2b")],hp_exchange:{min:0,max:20},ko_exchange:{min:0,max:0},
      dynamic_order:true,feasible_move_orders:[["p2a","p2b","p1b","p1a"]],resolved_attacks:[
        {slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[0,10],speed_stage_drop_on_positive_hit:1}
      ]};
    const j={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p1a",slot:"p1a",species:"Tyranitar"},{id:"p1b",slot:"p1b",species:"Rillaboom"},
      {id:"p2a",slot:"p2a",species:"Arcanine"},{id:"p2b",slot:"p2b",species:"Milotic"}
    ],choices:[{your_actions:[tomb,protect("p1b")],responses:[r]},{your_actions:[protect("p1a"),protect("p1b")],responses:[r]}]};
    const t={turn:2,mechanics:{joint_scenarios:j}};renderJointScenarios(t);renderCoach(t);`);
  const text=boardText(el("joint-choices"));
  assert.match(text,/Rock Tomb → Arcanine.*each surviving unprotected recipient with positive damage loses one Speed stage/);
  assert.match(text,/recipient Arcanine.*conditional Speed drop by one stage on a positive surviving hit/);
  assert.match(el("coach-example-scope").textContent,/Conditional Rock Tomb lowers the surviving hit recipient’s Speed by one stage/);
  assert.doesNotMatch(text,/Conditional Icy Wind|Conditional Electroweb/);
  assert.doesNotMatch(text,/optional secondary|no-secondary-effect/);
});

test("Mud Shot disclosure distinguishes selected-recipient guaranteed connected-hit Speed drops from Rock Tomb",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const protect=(slot)=>({kind:"protect",slot,actor_id:slot,move:"Protect"});
    const shot={kind:"attack",slot:"p1a",actor_id:"p1a",move:"Mud Shot",target_slot:"p2a",conditional_speed_drop_on_positive_hit:1};
    const r={opponent_choice_id:"other",opponent_actions:[protect("p2a"),protect("p2b")],hp_exchange:{min:0,max:20},ko_exchange:{min:0,max:0},
      dynamic_order:true,feasible_move_orders:[["p2a","p2b","p1b","p1a"]],resolved_attacks:[
        {slot:"p1a",target_slot:"p2a",recipient_id:"p2a",damage_outcomes:[0,10],speed_stage_drop_on_positive_hit:1}
      ]};
    const j={mode:"replay-neutral-joint-v1",available:true,roster:[
      {id:"p1a",slot:"p1a",species:"Glimmora"},{id:"p1b",slot:"p1b",species:"Clefable"},
      {id:"p2a",slot:"p2a",species:"Arcanine"},{id:"p2b",slot:"p2b",species:"Pelipper"}
    ],choices:[{your_actions:[shot,protect("p1b")],responses:[r]},{your_actions:[protect("p1a"),protect("p1b")],responses:[r]}]};
    const t={turn:2,mechanics:{joint_scenarios:j}};renderJointScenarios(t);renderCoach(t);`);
  const text=boardText(el("joint-choices"));
  assert.match(text,/Mud Shot → Arcanine.*each surviving unprotected recipient with positive damage loses one Speed stage/);
  assert.match(text,/recipient Arcanine.*conditional Speed drop by one stage on a positive surviving hit/);
  assert.match(el("coach-example-scope").textContent,/Conditional Mud Shot lowers the surviving hit recipient’s Speed by one stage/);
  assert.doesNotMatch(text,/Conditional Icy Wind|Conditional Electroweb|Conditional Rock Tomb/);
  assert.doesNotMatch(text,/optional secondary|no-secondary-effect/);
});

test("same-response interval separation annotates only the already chosen pair and independently verifies displayed units",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p2",probability_model:{available:false}};
    const a=(slot,move,target)=>({kind:target?"attack":"protect",slot,actor_id:slot,move,effective_priority:target?0:4,...(target?{target_slot:target}:{success_outcomes:[true,false]})});
    const opponent=[a("p1a","Dragon Claw","p2a"),a("p1b","Protect")];
    const response=(id,lo,hi,klo,khi)=>({opponent_choice_id:id,opponent_actions:opponent,hp_exchange:{min:lo,max:hi},ko_exchange:{min:klo,max:khi}});
    const roster=[{id:"p2a",slot:"p2a",species:"Salamence"},{id:"p2b",slot:"p2b",species:"Primarina"},
      {id:"p1a",slot:"p1a",species:"Garchomp"},{id:"p1b",slot:"p1b",species:"Heatran"}];
    const j={mode:"replay-neutral-joint-v1",available:true,perspective:"p2",roster,choices:[
      {choice_id:"one",your_actions:[a("p2a","Dragon Claw","p1a"),a("p2b","Protect")],responses:[response("shared",-9,-5,0,1)]},
      {choice_id:"two",your_actions:[a("p2a","Protect"),a("p2b","Protect")],responses:[response("shared",0,7,1,2)]},
      {choice_id:"three",your_actions:[a("p2a","Power Gem","p1a"),a("p2b","Protect")],responses:[response("shared",80,90,3,3)]}
    ],same_response_comparisons:[
      {first_choice_id:"one",second_choice_id:"two",opponent_choice_id:"shared",hp_exchange:{relation:"second_strictly_higher",minimum_gap:5},ko_exchange:{relation:"overlap_or_touch"}},
      {first_choice_id:"one",second_choice_id:"three",opponent_choice_id:"shared",hp_exchange:{relation:"second_strictly_higher",minimum_gap:85},ko_exchange:{relation:"second_strictly_higher",minimum_gap:2}}
    ]};const t={turn:2,mechanics:{joint_scenarios:j}};
    renderCoach(t);`);
  assert.equal(el("coach-example-title").textContent,"Same-response paired comparison");
  assert.match(boardText(el("coach-contrast")),/Salamence · Dragon Claw.*Salamence · Protect/);
  assert.doesNotMatch(boardText(el("coach-contrast")),/Power Gem/);
  const scope=()=>el("coach-example-scope").textContent;
  assert.match(scope(),/Same response only: Second pair’s net HP exchange range lies entirely higher \(minimum separation 5 HP\); net KO exchange ranges overlap or touch; no strict ordering/);
  assert.doesNotMatch(scope(),/85 HP|best move/);
  run(`j.choices[0].responses.push({...j.choices[0].responses[0],opponent_choice_id:"duplicate"});renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/); // identical semantic opposing response, different opaque ID
  run(`j.choices[0].responses.pop();renderCoach(t);`);
  assert.match(scope(),/Same response only:/);
  run(`j.same_response_comparisons[0].PRIVATE_EXTRA="stale";renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/);
  assert.equal(el("coach-example-title").textContent,"Same-response paired comparison");
  assert.equal(el("coach-contrast").hidden,false);
  run(`delete j.same_response_comparisons[0].PRIVATE_EXTRA;renderCoach(t);`);
  assert.match(scope(),/Same response only:/);
  run(`j.choices[0].responses[0].hp_exchange.PRIVATE_EXTRA="malformed interval";renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/);
  assert.equal(el("coach-example-title").textContent,"Same-response paired comparison");
  run(`delete j.choices[0].responses[0].hp_exchange.PRIVATE_EXTRA;renderCoach(t);`);
  assert.match(scope(),/Same response only:/);
  run(`j.choices.push({...j.choices[0],choice_id:"duplicate-own"});renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/);
  run(`j.choices.pop();delete j.choices[0].your_actions[1].success_outcomes;renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/);
  run(`j.choices[0].your_actions[1].success_outcomes=[true,false];renderCoach(t);`);
  assert.match(scope(),/Same response only:/);
  run(`j.same_response_comparisons[0]={first_choice_id:"two",second_choice_id:"one",opponent_choice_id:"shared",
      hp_exchange:{relation:"first_strictly_higher",minimum_gap:5},ko_exchange:{relation:"overlap_or_touch"}};renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/); // reversed stored row is stale, not canonical report order
  run(`j.same_response_comparisons[0]={first_choice_id:"one",second_choice_id:"two",opponent_choice_id:"shared",hp_exchange:{relation:"second_strictly_higher",minimum_gap:5},ko_exchange:{relation:"overlap_or_touch"}};renderCoach(t);`);
  assert.match(scope(),/Second pair’s net HP exchange range lies entirely higher/);
  run(`j.same_response_comparisons[0].hp_exchange.minimum_gap=6;renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/); // stale or malformed evidence is not presented
  run(`j.same_response_comparisons[0].hp_exchange.minimum_gap=5;j.perspective="p1";renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/);
  run(`j.perspective="p2";j.same_response_comparisons.push(j.same_response_comparisons[0]);renderCoach(t);`);
  assert.doesNotMatch(scope(),/Same response only:/);
  run(`j.same_response_comparisons=[];renderCoach(t);`);
  assert.equal(el("coach-example-title").textContent,"Same-response paired comparison");
  assert.doesNotMatch(scope(),/Same response only:/);
});

test("recorded-anchor display may reverse a valid raw-report-order interval row, not a stale reversed row",()=>{
  const {evaluate:run,getElementById:el}=frontend();
  run(`report={perspective:"p1",probability_model:{available:false}};
    const mon=(slot,species)=>({id:slot,slot,species,hp_fraction:1,fainted:false});
    const roster=[mon("p1a","Salamence"),mon("p1b","Primarina"),mon("p2a","Garchomp"),mon("p2b","Heatran")];
    const protect=slot=>({kind:"protect",slot,actor_id:slot,move:"Protect",effective_priority:4,success_outcomes:[true,false]});
    const attack=(slot,target_slot)=>({kind:"attack",slot,actor_id:slot,move:"Dragon Claw",effective_priority:0,target_slot});
    const opp=[attack("p2a","p1a"),protect("p2b")];
    const response=(min,max)=>({opponent_choice_id:"shared",opponent_actions:opp,hp_exchange:{min,max},ko_exchange:{min:0,max:0}});
    const j={mode:"replay-neutral-joint-v1",available:true,perspective:"p1",roster,choices:[
      {choice_id:"alternative",your_actions:[attack("p1a","p2a"),protect("p1b")],responses:[response(-15,-10)]},
      {choice_id:"recorded",your_actions:[protect("p1a"),protect("p1b")],responses:[response(0,3)]}
    ],same_response_comparisons:[{first_choice_id:"alternative",second_choice_id:"recorded",opponent_choice_id:"shared",
      hp_exchange:{relation:"second_strictly_higher",minimum_gap:10},ko_exchange:{relation:"overlap_or_touch"}}]};
    const start=Object.fromEntries(roster.map(r=>[r.slot,r]));
    const events=roster.slice(0,2).map(r=>({kind:"move",slot:r.slot,species:r.species,move:"Protect",target_slot:r.slot}));
    const actorEvidence=roster.slice(0,2).map(r=>({slot:r.slot,species:r.species,actions:[
      {kind:"protect",move:"Protect",target_slot:r.slot,status:"conditional",source:"team sheet"}]}));
    const t={turn:2,start,events,mechanics:{joint_scenarios:j,action_evidence:{mode:"preturn-conditional-evidence",available:true,actors:actorEvidence}}};
    renderCoach(t);`);
  assert.equal(el("coach-example-title").textContent,"Recorded pair vs supported pair");
  assert.match(boardText(el("coach-contrast").children[0]),/recorded move\/target slots/);
  assert.match(el("coach-example-scope").textContent,/Same response only: First pair’s net HP exchange range lies entirely higher \(minimum separation 10 HP\)/);
  run(`j.same_response_comparisons[0]={first_choice_id:"recorded",second_choice_id:"alternative",opponent_choice_id:"shared",
      hp_exchange:{relation:"first_strictly_higher",minimum_gap:10},ko_exchange:{relation:"overlap_or_touch"}};renderCoach(t);`);
  assert.equal(el("coach-example-title").textContent,"Recorded pair vs supported pair");
  assert.doesNotMatch(el("coach-example-scope").textContent,/Same response only:/);
});

"use strict";
// Original analytical sandbox, not a complete Pokémon battle simulator.
// Never infer legal action availability from a public replay. A caller must
// explicitly supply the eligible actions and fixed conditional damage ranges.
const {toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");

const MODE="explicit-fixed-damage";
// Deliberately narrow: ordinary single-target direct attacks without inherent
// stat changes, recoil, healing, multi-hit, flinch or secondary status effects.
// An external scenario must also rule out relevant conditional item/ability,
// terrain and other mechanics; these move names alone do not establish legality.
const DIRECT=new Set(["extremespeed","dragonclaw","aerialace","powergem","hydropump",
  "quickattack","bulletpunch","aquajet","machpunch"]);
const LIMITS=Object.freeze({profiles:128,transitions:250000,states:20000,actions_per_slot:8,
  hp:1000,damage:10000,speed:10000});
const ASSUMPTIONS=Object.freeze([
  "Caller confirms each listed action is eligible in this hypothetical state; not inferred from replay text.",
  "Exactly one supplied action per active Pokémon; no switches, replacement entries, retargeting or Mega choices.",
  "Base move priority and supplied effective speed intervals only; no other priority changes.",
  "Attacks that execute hit once; any integer damage in the supplied range is permitted, with no probability weighting.",
  "Protect succeeds and blocks these direct attacks if executed before the attack; no protection bypass.",
  "Damage ranges remain fixed throughout the turn: unrelated abilities/items, field changes, damage-triggered effects, recoil, healing, flinch, secondary effects and end-of-turn effects are excluded.",
  "A fainted actor cannot act, and attacks on an already fainted target do not retarget in this hypothetical scenario."
]);
class ScenarioError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
function demand(ok,message,code="invalid_scenario"){if(!ok)throw new ScenarioError(code,message);}
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const validSlot=s=>typeof s==="string"&&/^p[12][ab]$/.test(s);
const team=s=>s.slice(0,2);

function normalize(input){
  demand(input?.mode===MODE,"Set explicit-fixed-damage mode; do not pass a raw replay into the simulator.");
  demand(input.perspective==="p1"||input.perspective==="p2","Perspective must be p1 or p2.");
  demand(typeof input.trick_room==="boolean","Specify whether Trick Room is active.");
  demand(Array.isArray(input.combatants)&&input.combatants.length>=2&&input.combatants.length<=4,
    "Supply two to four active combatants.");
  const actors=[...input.combatants];
  for(const a of actors){
    demand(a&&validSlot(a.slot),"Invalid active slot.");
    demand(int(a.max_hp,1,LIMITS.hp)&&int(a.hp,1,a.max_hp),"Every supplied combatant requires exact integer current and maximum HP.");
    demand(int(a.speed?.min,1,LIMITS.speed)&&int(a.speed?.max,a.speed.min,LIMITS.speed),
      "Every combatant requires a positive integer effective speed interval.");
  }
  actors.sort((a,b)=>a.slot.localeCompare(b.slot));
  demand(new Set(actors.map(a=>a.slot)).size===actors.length,"Duplicate active slot.");
  demand(new Set(actors.map(a=>team(a.slot))).size===2,"Both sides must have an active combatant.");
  const index=new Map(actors.map((a,i)=>[a.slot,i]));
  demand(input.actions&&typeof input.actions==="object"&&!Array.isArray(input.actions),"Supply an explicit action list for each active slot.");
  demand(Object.keys(input.actions).length===actors.length&&Object.keys(input.actions).every(s=>index.has(s)),
    "Action lists must match the active slots exactly.");
  const lists=actors.map((a,i)=>{
    const list=input.actions[a.slot];
    demand(Array.isArray(list)&&list.length>=1&&list.length<=LIMITS.actions_per_slot,
      "Each active slot needs one to eight eligible actions.");
    const seen=new Set();
    return list.map(action=>{
      demand(action?.eligible===true,"Explicit caller eligibility is required for every candidate.");
      const id=typeof action.move==="string"?toID(action.move):"";
      const m=gen.moves.get(id);
      demand(m&&(DIRECT.has(id)||id==="protect"),"Move outside the narrow fixed-damage pilot.","unsupported_move");
      if(id==="protect"){
        demand(action.target_slot==null&&action.damage==null,"Protect is self-directed; omit its target and damage range.");
        demand(!seen.has(id),"Duplicate action.");seen.add(id);
        return {actor:i,slot:a.slot,move:m.name,priority:m.priority||0,protect:true};
      }
      demand(validSlot(action.target_slot)&&index.has(action.target_slot)&&team(action.target_slot)!==team(a.slot),
        "An attack requires a specific active enemy slot.");
      demand(int(action.damage?.min_hp,0,LIMITS.damage)&&int(action.damage?.max_hp,action.damage.min_hp,LIMITS.damage),
        "Provide a nonnegative ordered integer damage range for this exact attacker, move and target.");
      const key=id+":"+action.target_slot;demand(!seen.has(key),"Duplicate action.");seen.add(key);
      return {actor:i,slot:a.slot,move:m.name,priority:m.priority||0,protect:false,
        target:index.get(action.target_slot),target_slot:action.target_slot,
        damage:{min_hp:action.damage.min_hp,max_hp:action.damage.max_hp}};
    });
  });
  const profiles=lists.reduce((n,list)=>n*list.length,1);
  demand(profiles<=LIMITS.profiles,"Too many action combinations for the pilot; narrow the hypothetical choices.","limit");
  return {perspective:input.perspective,actors,lists,profiles,trick_room:input.trick_room};
}
function* product(lists,i=0,prefix=[]){
  if(i===lists.length){yield prefix;return;}
  for(const a of lists[i])yield* product(lists,i+1,[...prefix,a]);
}
function* permutations(xs,prefix=[]){
  if(!xs.length){yield prefix;return;}
  for(let i=0;i<xs.length;i++)yield* permutations(xs.filter((_,j)=>j!==i),[...prefix,xs[i]]);
}
function feasibleOrder(order,actors,trickRoom){
  // Find a consistent integer speed assignment within each priority bracket.
  // Greedy monotonic assignment is exact on independent closed intervals:
  // descending speed takes the largest allowed next speed, ascending takes the
  // smallest. Equality is intentionally permitted (either speed-tie order).
  let priority=Infinity,bound=trickRoom?-Infinity:Infinity;
  for(const a of order){
    if(a.priority>priority)return false;
    if(a.priority!==priority){
      priority=a.priority;
      bound=trickRoom?-Infinity:Infinity;
    }
    const {min,max}=actors[a.actor].speed;
    bound=trickRoom?Math.max(bound,min):Math.min(bound,max);
    if(bound<min||bound>max)return false;
  }
  return true;
}
function publicAction(a){
  return {slot:a.slot,move:a.move,priority:a.priority,...(!a.protect?{target_slot:a.target_slot,damage:a.damage}:{})};
}
function summary(actors,outcomes){
  const slots=actors.map((a,i)=>{
    let lo=Infinity,hi=-Infinity;
    for(const hp of outcomes.values()){lo=Math.min(lo,hp[i]);hi=Math.max(hi,hp[i]);}
    return {slot:a.slot,min_hp:lo,max_hp:hi,max_total_hp:a.max_hp,
      ko_possible:lo===0,ko_in_every_scenario:hi===0};
  });
  const active_counts={};
  for(const s of ["p1","p2"]){
    let lo=Infinity,hi=-Infinity;
    for(const hp of outcomes.values()){
      const alive=actors.filter((a,i)=>team(a.slot)===s&&hp[i]>0).length;
      lo=Math.min(lo,alive);hi=Math.max(hi,alive);
    }
    active_counts[s]={min:lo,max:hi};
  }
  return {remaining_hp:slots,active_counts,distinct_hp_outcomes:outcomes.size};
}
function simulateProfile(orderOptions,actors,budget){
  const outcomes=new Map();
  function tick(){
    demand(++budget.transitions<=LIMITS.transitions,
      "Scenario exceeded the transition budget. Narrow the speed/damage intervals or choices; no partial results returned.","limit");
  }
  for(const order of orderOptions){
    const initial={hp:actors.map(a=>a.hp),guard:0};
    let states=new Map([[initial.hp.join(",")+":0",initial]]);
    for(const a of order){
      const next=new Map();
      function push(hp,guard){
        tick();
        next.set(hp.join(",")+":"+guard,{hp,guard});
        demand(next.size<=LIMITS.states,"Scenario exceeded the state budget; narrow the inputs.","limit");
      }
      for(const s of states.values()){
        if(s.hp[a.actor]===0){push(s.hp,s.guard);continue;}
        if(a.protect){push(s.hp,s.guard|(1<<a.actor));continue;}
        const targetHP=s.hp[a.target];
        if(targetHP===0||(s.guard&(1<<a.target))){push(s.hp,s.guard);continue;}
        // Branch across every possible integer damage outcome, collapsing all
        // overkill into the same zero-HP state. Deduplicate identical branches.
        const low=Math.min(targetHP,a.damage.min_hp),high=Math.min(targetHP,a.damage.max_hp);
        for(let damage=low;damage<=high;damage++){
          const hp=[...s.hp];hp[a.target]-=damage;
          push(hp,s.guard);
        }
      }
      states=next;
    }
    for(const s of states.values()){
      tick();outcomes.set(s.hp.join(","),s.hp);
      demand(outcomes.size<=LIMITS.states,"Scenario exceeded the final state budget; narrow the inputs.","limit");
    }
  }
  return summary(actors,outcomes);
}
function compareAlternatives(input){
  try{
    const {actors,lists,profiles,perspective,trick_room}=normalize(input);
    const budget={transitions:0},results=[];
    for(const profile of product(lists)){
      const orderOptions=[...permutations(profile)].filter(order=>feasibleOrder(order,actors,trick_room));
      demand(orderOptions.length>0,"No feasible speed/priority execution order.");
      const result=simulateProfile(orderOptions,actors,budget);
      results.push({
        your_actions:profile.filter(a=>team(a.slot)===perspective).map(publicAction),
        opponent_actions:profile.filter(a=>team(a.slot)!==perspective).map(publicAction),
        feasible_orders:orderOptions.map(order=>order.map(a=>a.slot)),...result
      });
    }
    return {available:true,mode:MODE,perspective,trick_room,assumptions:[...ASSUMPTIONS],
      profile_count:profiles,transitions:budget.transitions,results};
  }catch(e){
    if(!(e instanceof ScenarioError))throw e;
    return {available:false,mode:MODE,code:e.code,reason:e.message,assumptions:[...ASSUMPTIONS],results:[]};
  }
}
// Synthetic demonstration only; no recorded user battle or team data.
function demoScenario(){
  const mon=(slot,hp,speed)=>({slot,hp,max_hp:100,speed:{min:speed,max:speed}});
  const attack=(move,target_slot,min_hp,max_hp)=>({move,target_slot,eligible:true,damage:{min_hp,max_hp}});
  return {mode:MODE,perspective:"p1",trick_room:false,
    combatants:[mon("p1a",55,160),mon("p1b",100,120),mon("p2a",90,95)],
    actions:{p1a:[attack("Dragon Claw","p2a",80,90),{move:"Protect",eligible:true}],
      p1b:[attack("Power Gem","p2a",40,50)],p2a:[attack("Extreme Speed","p1a",55,60)]}};
}
// CLI: node mechanics/alternatives.cjs --demo
// or pipe an explicit synthetic scenario as stdin JSON.
if(require.main===module){
  if(process.argv[2]==="--demo"){
    process.stdout.write(JSON.stringify(compareAlternatives(demoScenario()),null,2)+"\n");
  }else{
    let s="";process.stdin.setEncoding("utf8");process.stdin.on("data",chunk=>s+=chunk);
    process.stdin.on("end",()=>{
      try{process.stdout.write(JSON.stringify(compareAlternatives(JSON.parse(s)),null,2)+"\n");}
      catch{process.stdout.write(JSON.stringify({available:false,reason:"Invalid hypothetical input."})+"\n");process.exitCode=1;}
    });
  }
}
module.exports={compareAlternatives,demoScenario,MODE,DIRECT,LIMITS};

"use strict";
// Explicit hypothetical paired-action scenarios; no replay-derived legality or win estimates.
const {toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {JOINT_DIRECT,NEUTRAL_DIRECT,verifiedNeutralDirect,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,verifiedNeutralSpeedSpread,NEUTRAL_SPEED_DIRECT,verifiedNeutralSpeedDirect}=require("./replay_moves.cjs");
const {sameResponseComparisons}=require("./interval_comparison.cjs");
const MODE="explicit-paired-actions-v1";
// The pinned Champions calculator (generation 0) caps effective Speed at
// 999; a Champions in-game cap has not been independently established.
// Withhold dynamic Speed-stage scenarios beyond agreement with that engine.
const VERIFIED_SPEED_STAGE_MAX=999;
const LIMITS=Object.freeze({choices_per_side:16,profile_pairs:64,roster_per_side:6,rolls:128,
  transitions:250000,states:20000,hp:1000,damage:10000,speed:10000});
const ASSUMPTIONS=Object.freeze([
  "Caller supplies exact hypothetical current/max HP, eligible choices, fixed effective priorities and effective speed intervals. Nothing here certifies legal replay actions.",
  "Voluntary switches happen before moves, simultaneously for this model; no hazards, entry effects, trapping, interception, replacement or other switch mechanics.",
  "Single-target attacks target the supplied opposing active slot after switches; a fainted target is not retargeted. Opponent-only spread attacks target all living opposing occupants. Damage outcomes are supplied separately for every possible recipient identity and, for spread, alive target count.",
  "Each supplied discrete damage outcome is possible; zero can represent a miss or other no-damage outcome. No odds, roll weights, or hit probabilities are inferred.",
  "Protect can succeed or fail as explicitly supplied; a successful Protect blocks supported direct attacks except verified neutral Feint. Neutral Feint at +2 bypasses target Protect and Quick Guard, and a positive hit removes target Protect and target-side Quick/Wide Guard for the turn. Zero damage due to immunity or prevention does not remove them. No consecutive-use odds are inferred. Neutral Wide Guard blocks supported spread attacks against its side after successful execution; it has no direct-attack protection and no stacking. Neutral Quick Guard separately blocks supported opposing attacks with positive effective priority after execution, except verified neutral Feint; ordinary attacks are unaffected.",
  "Speed within each effective priority bracket is ordered by supplied intervals and Trick Room; either tie order is allowed. Tailwind setup in the neutral exact-speed case dynamically reorders remaining actions in the same priority bracket, with Trick Room respected; it does not stack. Neutral priority-0 Scary Face lowers a living unprotected opposing target’s Speed stage by two (floor -6) only with caller-confirmed neutral no-item/no-ability assumptions, exact raw speeds and zero accuracy/evasion stages; remaining order is recalculated including Tailwind and paralysis. Neutral Icy Wind or Electroweb at priority 0 independently uses each opposing recipient’s supplied hit/miss rolls; each positive hit on a surviving target drops Speed by one stage (floor -6). Neutral Rock Tomb or Mud Shot at priority 0 uses the selected recipient’s supplied hit/miss rolls; a positive hit on a surviving target drops that recipient’s Speed by one stage (floor -6). Speed changes apply before the next move, after the whole spread attack. Scheduled order includes skipped action placeholders. Fainted actors do not act. A caller-marked paralyzed actor has already-adjusted effective speed supplied and can fail to execute any attempted move or proceed; no odds. Switches are not prevented by paralysis.",
  "Damage outcome sets stay fixed through a turn except selecting between supplied one-target and two-target spread rolls and Helping Hand boosted rolls. Helping Hand targets a living ally and boosts only its later attack in this turn. Attacks with optional secondary effects are conditioned on not triggering. No recoil, healing, allied-target spread, status, non-Speed stat changes, other dynamic effects, redirection, or end-of-turn mechanics. First-action-entry Fake Out flinches on positive damage under the explicitly neutral, no-flinch-immunity assumptions. Other flinch triggers are not modeled.",
  "Results are conditional HP/KO envelopes over the supplied profiles, not exhaustive game outcomes, win probabilities or move grades. Counts of distinct states are not frequencies. Same-response interval comparisons distinguish strict endpoint separation from overlap/touch for each raw exchange metric independently; omitted ambiguous profiles, independent outcome envelopes and response-specific gaps are not rankings, odds or paired random outcomes."
]);
class ScenarioError extends Error{constructor(code,message){super(message);this.code=code;}}
const requireCondition=(ok,msg,code="invalid_scenario")=>{if(!ok)throw new ScenarioError(code,msg);};
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const side=x=>x==="p1"||x==="p2";
const slot=x=>typeof x==="string"&&/^p[12][ab]$/.test(x);
const identifier=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,48}$/.test(x);
// Champions Scary Face: https://www.smogon.com/dex/champions/moves/scary-face/
// Speed stage first, then Tailwind and paralysis; both rounding points matter.
const stageEffectiveSpeed=(raw,stage,tailwind,paralyzed)=>Math.max(1,Math.floor(Math.max(1,Math.floor(stage>=0?raw*(2+stage)/2:raw*2/(2-stage)))*(tailwind?2:1)/(paralyzed?2:1)));
const speedDropSpreadMove=move=>move==="Icy Wind"||move==="Electroweb";
const speedDropDirectMove=move=>move==="Rock Tomb"||move==="Mud Shot";
const speedDropAttack=move=>speedDropSpreadMove(move)||speedDropDirectMove(move);
const speedStageAction=a=>a.kind==="support"&&a.move==="Scary Face"||a.kind==="attack"&&speedDropAttack(a.move);
const gravityFlag=move=>move==="Electroweb"?"electroweb_gravity_confirmed":move==="Rock Tomb"?"rock_tomb_gravity_confirmed":move==="Mud Shot"?"mud_shot_gravity_confirmed":"icy_wind_gravity_confirmed";
const sortNumbers=xs=>[...new Set(xs)].sort((a,b)=>a-b);
function normalize(input){
  requireCondition(input?.mode===MODE,"Use explicit-paired-actions-v1 mode, not a replay.");
  requireCondition(input.fixed_effects_confirmed===true,"Confirm the fixed-effects assumptions for the hypothetical scenario.");
  requireCondition(side(input.perspective)&&typeof input.trick_room==="boolean","Specify perspective and Trick Room state.");
  requireCondition(Array.isArray(input.roster)&&input.roster.length>=2&&input.roster.length<=12,"Supply two to twelve living roster members.");
  const actors=[],byId=new Map(),active=new Map();
  for(const a of input.roster){
    requireCondition(object(a)&&identifier(a.id)&&side(a.side)&&!byId.has(a.id),"Each roster member needs a unique opaque ID and side.");
    requireCondition(int(a.max_hp,1,LIMITS.hp)&&int(a.hp,1,a.max_hp),"Each roster member must have exact positive integer current and maximum HP.");
    const current=a.slot??null;
    requireCondition(current===null||(slot(current)&&current.startsWith(a.side)&&!active.has(current)),"Invalid or duplicate active slot.");
    if(current!==null)requireCondition(int(a.speed?.min,1,LIMITS.speed)&&int(a.speed?.max,a.speed.min,LIMITS.speed),"Active members require exact effective speed intervals.");
    requireCondition(a.paralyzed===undefined||typeof a.paralyzed==="boolean","Optional paralysis flag must be a boolean.");
    const i=actors.length;actors.push({id:a.id,side:a.side,slot:current,hp:a.hp,max_hp:a.max_hp,speed:a.speed,paralyzed:a.paralyzed===true,speed_with_tailwind:a.speed_with_tailwind,raw_speed:a.raw_speed,speed_stage:a.speed_stage});
    byId.set(a.id,i);if(current!==null)active.set(current,i);
  }
  for(const s of ["p1","p2"]){
    const size=actors.filter(a=>a.side===s).length;
    requireCondition(size>=1&&size<=LIMITS.roster_per_side&&[...active.keys()].some(k=>k.startsWith(s)),"Both sides require one or two active members and up to six living roster members.");
  }
  const readChoices=(list,s)=>{
    requireCondition(Array.isArray(list)&&list.length>=1&&list.length<=LIMITS.choices_per_side,"Supply one to sixteen explicit joint choices per side.");
    const slots=[...active.keys()].filter(x=>x.startsWith(s)).sort(),ids=new Set();
    return list.map(p=>{
      requireCondition(object(p)&&identifier(p.id)&&!ids.has(p.id),"Choices need unique opaque IDs on their side.");ids.add(p.id);
      requireCondition(Array.isArray(p.actions)&&p.actions.length===slots.length,"A joint choice must specify exactly one action for every living active slot.");
      const usedSlots=new Set(),entrants=new Set();
      const actions=p.actions.map(a=>{
        requireCondition(object(a)&&slots.includes(a.slot)&&!usedSlots.has(a.slot)&&a.eligible===true,"Each slot needs one explicitly eligible action.");usedSlots.add(a.slot);
        const actor=active.get(a.slot);
        if(a.kind==="switch"){
          requireCondition(a.target_slot==null&&a.target_slots==null&&a.target_side==null&&a.damage_by_target==null&&a.single_damage_by_target==null&&a.move==null&&a.effective_priority==null&&a.success_outcomes==null&&a.opening_entry_confirmed==null&&a.first_action_entry_confirmed==null&&a.entry_scope==null&&a.helped_damage_by_target==null&&a.helped_single_damage_by_target==null,"Switch specifies an entrant, not move or attack fields.");
          const entrant=byId.get(a.entrant_id);
          requireCondition(entrant!==undefined&&actors[entrant].side===s&&actors[entrant].slot===null&&!entrants.has(entrant),"Switch entrants must be distinct living reserves on the same side.");
          entrants.add(entrant);
          return {kind:"switch",slot:a.slot,actor,entrant};
        }
        requireCondition(a.kind==="attack"||a.kind==="protect"||a.kind==="support","Unsupported action kind.","unsupported_action");
        requireCondition(int(a.effective_priority,-7,7),"Supply the scenario-specific integer effective priority for every move.");
        if(a.kind==="protect"){
          requireCondition(a.move==null||(typeof a.move==="string"&&toID(a.move)==="protect"),"Protect action cannot name another move.");
          requireCondition(a.entrant_id==null,"Protect cannot specify a switch entrant.");
          requireCondition(Array.isArray(a.success_outcomes)&&a.success_outcomes.length>=1&&a.success_outcomes.length<=2&&a.success_outcomes.every(x=>typeof x==="boolean")&&new Set(a.success_outcomes).size===a.success_outcomes.length,"Specify possible Protect success outcomes as distinct true/false values.");
          requireCondition(a.target_slot==null&&a.target_slots==null&&a.target_side==null&&a.damage_by_target==null&&a.single_damage_by_target==null&&a.opening_entry_confirmed==null&&a.first_action_entry_confirmed==null&&a.entry_scope==null&&a.helped_damage_by_target==null&&a.helped_single_damage_by_target==null,"Protect is self-directed and has no damage.");
          return {kind:"protect",slot:a.slot,actor,move:"Protect",priority:a.effective_priority,success:[...a.success_outcomes]};
        }
        if(a.kind==="support"){
          const tailwind=toID(a.move||"")==="tailwind",wideGuard=toID(a.move||"")==="wideguard",quickGuard=toID(a.move||"")==="quickguard";
          requireCondition(a.target_slots==null&&a.entrant_id==null&&a.success_outcomes==null&&a.damage_by_target==null&&a.single_damage_by_target==null&&a.helped_damage_by_target==null&&a.helped_single_damage_by_target==null&&a.opening_entry_confirmed==null&&a.first_action_entry_confirmed==null&&a.entry_scope==null,
            "Support carries no damage or entry fields.");
          if(toID(a.move||"")==="scaryface"){
            const m=gen.moves.get("scaryface");
            requireCondition(m?.category==="Status"&&m.type==="Normal"&&m.basePower===0&&(m.priority??0)===0&&
              a.effective_priority===0&&a.target_side==null&&slot(a.target_slot)&&!a.target_slot.startsWith(s)&&active.has(a.target_slot),
              "Scary Face requires a living opposing target and neutral priority 0.","unsupported_move");
            return {kind:"support",slot:a.slot,actor,move:"Scary Face",priority:0,target_slot:a.target_slot};
          }
          if(tailwind){
            requireCondition(a.effective_priority===0&&a.target_side===s&&a.target_slot==null,
              "Tailwind must target the user's side at neutral base priority 0.","unsupported_move");
            return {kind:"support",slot:a.slot,actor,move:"Tailwind",priority:0,target_side:s};
          }
          if(wideGuard||quickGuard){
            const name=wideGuard?"Wide Guard":"Quick Guard";
            requireCondition(a.effective_priority===3&&a.target_side===s&&a.target_slot==null,
              name+" must target the user's side at neutral base priority +3.","unsupported_move");
            return {kind:"support",slot:a.slot,actor,move:name,priority:3,target_side:s};
          }
          requireCondition(a.target_side==null&&toID(a.move||"")==="helpinghand"&&a.effective_priority===5&&slot(a.target_slot)&&a.target_slot!==a.slot&&a.target_slot.startsWith(s)&&active.has(a.target_slot),
            "Helping Hand must target the distinct living allied slot at base priority 5.","unsupported_move");
          return {kind:"support",slot:a.slot,actor,move:"Helping Hand",priority:5,target_slot:a.target_slot};
        }
        requireCondition(a.target_side==null&&a.entrant_id==null&&a.success_outcomes==null,"Attack cannot specify side, switch or Protect fields.");
        const id=typeof a.move==="string"?toID(a.move):"",m=gen.moves.get(id);
        const icy=NEUTRAL_SPEED_SPREAD.has(id),tomb=NEUTRAL_SPEED_DIRECT.has(id),spread=JOINT_SPREAD.has(id)||icy,fakeOut=id==="fakeout",feint=id==="feint",target_slots=[...active.keys()].filter(k=>!k.startsWith(s)).sort();
        requireCondition(m&&(JOINT_DIRECT.has(id)||NEUTRAL_DIRECT.has(id)&&verifiedNeutralDirect(m)&&a.effective_priority===0||spread&&m.target==="allAdjacentFoes"&&(!icy||verifiedNeutralSpeedSpread(m)&&a.effective_priority===0)||tomb&&verifiedNeutralSpeedDirect(m)&&a.effective_priority===0||fakeOut||feint&&m.breaksProtect===true&&m.priority===2&&a.effective_priority===2),"Attack outside the supported fixed-damage set.","unsupported_move");
        const openingEntry=a.opening_entry_confirmed===true&&a.first_action_entry_confirmed==null&&a.entry_scope==null;
        const replacementEntry=a.opening_entry_confirmed==null&&a.first_action_entry_confirmed===true&&a.entry_scope==="recorded replacement";
        requireCondition(fakeOut?(openingEntry||replacementEntry)&&a.effective_priority===3:a.opening_entry_confirmed==null&&a.first_action_entry_confirmed==null&&a.entry_scope==null,
          "Fake Out requires explicitly confirmed first-action entry eligibility and neutral base priority 3.","unsupported_move");
        if(spread){
          requireCondition(a.target_slot==null&&Array.isArray(a.target_slots)&&JSON.stringify([...a.target_slots].sort())===JSON.stringify(target_slots),"Spread must target every currently occupied opposing slot.");
        }else requireCondition(a.target_slots==null&&a.single_damage_by_target==null&&a.helped_single_damage_by_target==null&&slot(a.target_slot)&&active.has(a.target_slot)&&!a.target_slot.startsWith(s),"Attack must select a currently occupied enemy slot.");
        if(icy||tomb){
          const flag=gravityFlag(m.name);
          requireCondition(input[flag]===undefined||typeof input[flag]==="boolean",
            m.name+" requires explicit boolean fixed-Gravity evidence or miss outcomes.","unsupported_move");
        }
        const readDamage=values=>{
          requireCondition(object(values),"Supply damage outcomes by recipient ID, including relevant switch entrants.");
          const damage=new Map();
          for(const [recipient,rolls] of Object.entries(values)){
            const index=byId.get(recipient);
            requireCondition(index!==undefined&&actors[index].side!==s,"Damage recipient must be a known enemy roster member.");
            requireCondition(Array.isArray(rolls)&&rolls.length>=1&&rolls.length<=LIMITS.rolls&&rolls.every(x=>int(x,0,LIMITS.damage)),"Supply one to 128 nonnegative integer damage outcomes for each recipient.");
            if((icy||tomb)&&input[gravityFlag(m.name)]!==true)requireCondition(rolls.includes(0),
              m.name+" requires a per-recipient zero-damage miss branch without confirmed fixed Gravity.","missing_damage");
            damage.set(index,sortNumbers(rolls));
          }
          requireCondition(damage.size>=1,"Missing recipient damage outcomes.");
          return damage;
        };
        requireCondition(a.helped_single_damage_by_target==null||a.helped_damage_by_target!=null,"Helping Hand spread rolls must be complete.");
        return {kind:"attack",slot:a.slot,actor,move:m.name,priority:a.effective_priority,flinch:fakeOut,feint,icy,tomb,
          ...(fakeOut?{entry_scope:openingEntry?"opening":"recorded replacement"}:{}),
          ...(a.helped_damage_by_target!=null?{helped:readDamage(a.helped_damage_by_target)}:{}),
          ...(a.helped_single_damage_by_target!=null?{helped_single:readDamage(a.helped_single_damage_by_target)}:{}),
          ...(spread?{target_slots,damage:readDamage(a.damage_by_target),single:readDamage(a.single_damage_by_target)}:
            {target_slot:a.target_slot,damage:readDamage(a.damage_by_target)})};
      }).sort((a,b)=>a.slot.localeCompare(b.slot));
      return {id:p.id,actions};
    });
  };
  const own=readChoices(input.own_choices,input.perspective),opp=readChoices(input.opponent_choices,input.perspective==="p1"?"p2":"p1");
  requireCondition(own.length*opp.length<=LIMITS.profile_pairs,"Too many paired profiles; narrow the supplied choices.","limit");
  const dynamic=[...own,...opp].some(c=>c.actions.some(a=>a.kind==="support"&&a.move==="Tailwind"));
  const speedStages=[...own,...opp].some(c=>c.actions.some(speedStageAction));
  const speedDropMoves=[...own,...opp].flatMap(c=>c.actions.filter(a=>a.kind==="attack"&&speedDropAttack(a.move)).map(a=>a.move));
  const uniqueSpeedDrops=[...new Set(speedDropMoves)];
  const stageName=uniqueSpeedDrops.length===1?uniqueSpeedDrops[0]:uniqueSpeedDrops.length>1?"Neutral Speed-drop attack":"Scary Face";
  let initialTailwind=0;
  if(dynamic||speedStages){
    // The interval-order solver cannot safely infer correlated dynamic order.
    // For this narrow branch require exact current and boosted speed values.
    requireCondition(object(input.tailwind_sides)&&["p1","p2"].every(s=>typeof input.tailwind_sides[s]==="boolean"),
      "Dynamic speed control requires explicit starting Tailwind state.","unsupported_dynamic_order");
    for(const s of ["p1","p2"])if(input.tailwind_sides[s])initialTailwind|=s==="p1"?1:2;
    for(const i of active.values()){
      const a=actors[i],base=a.speed.min,b=a.speed_with_tailwind,already=input.tailwind_sides[a.side];
      if(speedStages){
        requireCondition(input.neutral_speed_stages_confirmed===true&&int(a.raw_speed,8,1000)&&int(a.speed_stage,-6,6)&&
          a.speed.min===a.speed.max&&base===stageEffectiveSpeed(a.raw_speed,a.speed_stage,already,a.paralyzed)&&
          b===stageEffectiveSpeed(a.raw_speed,a.speed_stage,true,a.paralyzed)&&int(b,1,LIMITS.speed),
          stageName+" requires exact consistent neutral raw speed, stage and Tailwind/paralysis values; accuracy/evasion stages must be zero.","unsupported_dynamic_order");
        requireCondition(base<=VERIFIED_SPEED_STAGE_MAX&&b<=VERIFIED_SPEED_STAGE_MAX,
          stageName+" exceeds the verified neutral Speed-stage cross-check range.","unsupported_dynamic_order");
        continue;
      }
      const valid=already?b===base:a.paralyzed?(base===1?b>=1&&b<=3:b===2*base||b===2*base+1):b===2*base;
      requireCondition(a.speed.min===a.speed.max&&int(b,1,LIMITS.speed)&&valid,
        "Dynamic Tailwind requires consistent exact current and doubled neutral speed (before paralysis rounding).","unsupported_dynamic_order");
    }
  }
  const {normalizeOpening,isCleanOpening}=require("./neutral_opening.cjs");
  const opening=normalizeOpening(actors,input);
  const actions=[...own,...opp].flatMap(choice=>choice.actions);
  if(actions.some(a=>a.move==="Seed Bomb"))
    requireCondition(isCleanOpening(opening)&&!actions.some(a=>a.kind==="switch"),
      "Seed Bomb needs verified neutral opening occupants without switches.","unsupported_move");
  return {opening,actors,active,own,opp,perspective:input.perspective,trick_room:input.trick_room,initialTailwind};
}
function* permutations(xs,prefix=[]){
  if(!xs.length){yield prefix;return;}
  for(let i=0;i<xs.length;i++)yield* permutations(xs.filter((_,j)=>j!==i),[...prefix,xs[i]]);
}
function feasibleOrder(order,actors,trickRoom){
  let priority=Infinity,bound=trickRoom?-Infinity:Infinity;
  for(const a of order){
    if(a.priority>priority)return false;
    if(a.priority!==priority){priority=a.priority;bound=trickRoom?-Infinity:Infinity;}
    const {min,max}=actors[a.actor].speed;
    bound=trickRoom?Math.max(bound,min):Math.min(bound,max);
    if(bound<min||bound>max)return false;
  }
  return true;
}
const envelope=()=>({min:Infinity,max:-Infinity});
function extend(e,x){e.min=Math.min(e.min,x);e.max=Math.max(e.max,x);}
function merge(e,source){extend(e,source.min);extend(e,source.max);}
function publicAction(a,actors){
  if(a.kind==="switch")return {kind:a.kind,slot:a.slot,actor_id:actors[a.actor].id,entrant_id:actors[a.entrant].id};
  return {kind:a.kind,slot:a.slot,actor_id:actors[a.actor].id,move:a.move,effective_priority:a.priority,
    ...(a.kind==="support"?(a.target_side?{target_side:a.target_side}:{target_slot:a.target_slot}):a.kind==="attack"?(a.target_slots?{target_slots:a.target_slots,...(a.icy?{conditional_speed_drop_on_positive_hit:1}:{})}:{target_slot:a.target_slot,...(a.tomb?{conditional_speed_drop_on_positive_hit:1}:{}),...(a.flinch?{conditional_flinch:true,entry_scope:a.entry_scope}:{}),...(a.feint?{conditional_protection_break:true}:{})}):{success_outcomes:a.success})};
}
function profile(own,opp,scenario,budget){
  const {actors,perspective,trick_room}=scenario;
  const other=perspective==="p1"?"p2":"p1";
  const board=new Map(scenario.active),actions=[...own.actions,...opp.actions];
  const swaps=actions.filter(a=>a.kind==="switch"),moves=actions.filter(a=>a.kind!=="switch");
  for(const a of swaps)board.set(a.slot,a.entrant);
  // Preflight every recipient under this joint choice; never reuse a damage
  // estimate for the outgoing Pokémon, even if Protect might block the attack.
  const helpTargets=new Set(moves.filter(a=>a.kind==="support"&&a.move==="Helping Hand").map(a=>board.get(a.target_slot)));
  const resolved=moves.map(a=>{
    if(a.kind==="support")return a.target_side?a:{...a,target:board.get(a.target_slot)};
    if(a.kind!=="attack")return a;
    const canHelp=helpTargets.has(a.actor);
    if(a.target_slots){
      const targets=a.target_slots.map(slot=>{
        const target=board.get(slot),rolls=a.damage.get(target),single=a.single.get(target);
        requireCondition(rolls!==undefined&&single!==undefined,"Missing target-specific spread damage outcomes for a supplied response or switch entrant.","missing_damage");
        const helped=canHelp?a.helped?.get(target):undefined,helped_single=canHelp?a.helped_single?.get(target):undefined;
        requireCondition(!canHelp||(helped!==undefined&&helped_single!==undefined),"Missing Helping Hand spread damage outcomes for a supplied recipient.","missing_damage");
        return {slot,target,rolls,single,helped,helped_single};
      });
      return {...a,targets};
    }
    const target=board.get(a.target_slot),rolls=a.damage.get(target);
    requireCondition(rolls!==undefined,"Missing target-specific damage outcomes for a supplied response or switch entrant.","missing_damage");
    const helpedRolls=canHelp?a.helped?.get(target):undefined;
    requireCondition(!canHelp||helpedRolls!==undefined,"Missing Helping Hand damage outcomes for a supplied recipient.","missing_damage");
    return {...a,target,rolls,helpedRolls};
  });
  const speedStages=resolved.some(speedStageAction);
  const dynamic=speedStages||resolved.some(a=>a.kind==="support"&&a.move==="Tailwind");
  const orders=[...permutations(resolved)].filter(x=>dynamic?
    x.every((a,i)=>i===0||x[i-1].priority>=a.priority):feasibleOrder(x,actors,trick_room));
  requireCondition(orders.length>0,"No feasible effective-priority/speed order.");
  const bit=s=>s==="p1"?1:2;
  const speed=(a,mask,stages)=>{
    const actor=actors[a.actor],tailwind=!!(mask&bit(actor.side));
    return speedStages?stageEffectiveSpeed(actor.raw_speed,stages[a.actor],tailwind,actor.paralyzed):tailwind?actor.speed_with_tailwind:actor.speed.min;
  };
  const feasibleNext=(order,i,mask,stages)=>{
    const a=order[i],current=speed(a,mask,stages);
    for(let j=i+1;j<order.length&&order[j].priority===a.priority;j++){
      const other=speed(order[j],mask,stages);
      if(trick_room?other<current:other>current)return false;
    }
    return true;
  };
  const completedOrders=[];
  const hp0=actors.map(a=>a.hp),outcomes=new Map();
  const tick=()=>requireCondition(++budget.transitions<=LIMITS.transitions,"Scenario exceeded transition budget; no partial results.","limit");
  for(const order of orders){
    let openingProtector=null,secondProtector=null;
    const initialTailwind=dynamic?scenario.initialTailwind:0;
    // Benched entrants start at zero stages; irrelevant supplied reserve
    // fields are excluded, including malformed values.
    const stages=speedStages?actors.map(a=>a.slot===null?0:a.speed_stage):[];
    let states=new Map([[hp0.join(",")+":0:0:0:"+initialTailwind+":0:"+stages.join(","),{hp:hp0,guard:0,flinch:0,help:0,tailwind:initialTailwind,sideGuards:0,stages}]]);
    for(let index=0;index<order.length;index++){
      const a=order[index],next=new Map();
      for(const s of states.values()){
        if(dynamic&&!feasibleNext(order,index,s.tailwind,s.stages))continue;
        const add=(hp,guard,flinch,help,tailwind=s.tailwind,sideGuards=s.sideGuards,stages=s.stages)=>{tick();next.set(hp.join(",")+":"+guard+":"+flinch+":"+help+":"+tailwind+":"+sideGuards+":"+stages.join(","),{hp,guard,flinch,help,tailwind,sideGuards,stages});requireCondition(next.size<=LIMITS.states,"Scenario exceeded state budget; no partial results.","limit");};
        if(s.hp[a.actor]===0||(s.flinch&(1<<a.actor))){add(s.hp,s.guard,s.flinch,s.help);continue;}
        // Full paralysis is a discrete no-action possibility, independent of
        // the alternate proceeding branch. No probabilities are assigned.
        if(actors[a.actor].paralyzed)add(s.hp,s.guard,s.flinch,s.help);
        if(a.kind==="protect"){
          // One initial state. With no paralysis both successors come only
          // from this executed Protect and differ solely in the guard bit.
          if(index===0&&!actors[a.actor].paralyzed)openingProtector=a.actor;
          // All first-Protect successors have identical HP and status.
          // A guard bit cannot interrupt the second self-directed Protect.
          if(index===1&&openingProtector!==null&&order[0].priority===4&&a.priority===4&&
            !actors[a.actor].paralyzed&&s.hp===hp0&&s.stages===stages)secondProtector=a.actor;
          for(const success of a.success)add(s.hp,success?s.guard|(1<<a.actor):s.guard,s.flinch,s.help);
          continue;
        }
        if(a.kind==="support"){
          if(a.move==="Tailwind")add(s.hp,s.guard,s.flinch,s.help,s.tailwind|bit(a.target_side));
          else if(a.move==="Scary Face"){
            // Neutral 100% accurate opposing-only branch. Protect and a fainted
            // recipient prevent the drop; switched-in reserves have no move
            // to reorder. No end-of-turn state or odds are returned.
            const stages=[...s.stages];
            if(s.hp[a.target]>0&&!(s.guard&(1<<a.target)))stages[a.target]=Math.max(-6,stages[a.target]-2);
            add(s.hp,s.guard,s.flinch,s.help,s.tailwind,s.sideGuards,stages);
          }
          else if(a.move==="Wide Guard"||a.move==="Quick Guard"){
            const mask=bit(a.target_side)<<(a.move==="Quick Guard"?2:0);
            add(s.hp,s.guard,s.flinch,s.help,s.tailwind,
              index===order.length-1?s.sideGuards:s.sideGuards|mask);
          }
          else add(s.hp,s.guard,s.flinch,s.hp[a.target]>0?s.help|(1<<a.target):s.help);
          continue;
        }
        const helped=!!(s.help&(1<<a.actor));
        if(a.targets){
          // Guard the side, not individual slots. Even one remaining target
          // is protected from these intrinsically multi-target moves.
          if((s.sideGuards&bit(actors[a.targets[0].target].side))||(a.priority>0&&(s.sideGuards&(bit(actors[a.targets[0].target].side)<<2)))){add(s.hp,s.guard,s.flinch,s.help);continue;}
          // Determine the spread penalty from all living opposing recipients
          // at the start of the move, including ones with successful Protect.
          // Resolve all recipients as one move; no intervening action effects.
          const living=a.targets.filter(t=>s.hp[t.target]>0);
          const hits=living.filter(t=>!(s.guard&(1<<t.target)));
          const walk=(i,hp,stages)=>{
            if(i===hits.length){add(hp,s.guard,s.flinch,s.help,s.tailwind,s.sideGuards,stages);return;}
            const t=hits[i],rolls=living.length===1?(helped?t.helped_single:t.single):(helped?t.helped:t.rolls);
            for(const remaining of new Set(rolls.map(d=>Math.max(0,s.hp[t.target]-d)))){
              const changed=[...hp];changed[t.target]=remaining;
              // Neutral Speed-drop spreads change only Speed, never fixed
              // damage rolls. Each surviving recipient has its own hit/miss
              // outcome. The next move is scheduled only after all recipients
              // have resolved.
              let nextStages=stages;
              if(a.icy&&remaining>0&&remaining<s.hp[t.target]){
                nextStages=[...stages];nextStages[t.target]=Math.max(-6,nextStages[t.target]-1);
              }
              walk(i+1,changed,nextStages);
            }
          };
          walk(0,s.hp,s.stages);continue;
        }
        if(s.hp[a.target]===0||!a.feint&&((s.guard&(1<<a.target))||(a.priority>0&&(s.sideGuards&(bit(actors[a.target].side)<<2))))){add(s.hp,s.guard,s.flinch,s.help);continue;}
        // All overkill rolls have the same successor. Enumerate that state only
        // once per input state, so the replay adapter's distinct-clipped branch
        // bound is conservative; the damage-outcome evidence remains unchanged.
        let rolls=helped?a.helpedRolls:a.rolls;
        const afterProtect=index===1&&openingProtector!==null&&openingProtector!==a.actor;
        // Only one transition precedes this state. A strict HP decrease
        // proves the pinned direct Seed Bomb actually hit on this branch.
        // Its only effect here is damage to the fourth, still living occupant.
        const prior=order[0];
        const afterSeed=index===1&&prior.move==="Seed Bomb"&&
          prior.kind==="attack"&&prior.priority===0&&s.hp[prior.target]>0&&s.hp[prior.target]<hp0[prior.target]&&
          new Set([prior.actor,prior.target,a.actor,a.target]).size===4;
        // Dragon Pulse requires both Protects to have succeeded on this branch.
        const afterTwo=index===2&&secondProtector!==null&&
          (a.move==="Aura Sphere"||a.move==="Dragon Pulse"&&s.guard===((1<<openingProtector)|(1<<secondProtector)))&&
          s.hp===hp0&&s.stages===stages&&new Set([openingProtector,secondProtector,a.actor,a.target]).size===4;
        if(scenario.opening&&!swaps.length&&(index===0||afterProtect||afterSeed||afterTwo)&&!helped&&a.priority===0&&
          (a.move==="Aura Sphere"||a.move==="Dragon Pulse")){
          if(afterTwo&&require("./neutral_opening.cjs").isCleanOpening(scenario.opening))
            requireCondition(orders.length===1,"Third "+a.move+" has ambiguous order.","unsupported_move");
          const verified=require("./neutral_opening.cjs").firstSpecialRolls(scenario.opening,actors,a);
          if(verified!==undefined){
            requireCondition(verified&&verified.length===rolls.length&&verified.every((v,i)=>v===rolls[i]),
              "Opening "+a.move+" rolls could not be verified.","missing_damage");
            rolls=verified;
          }
        }
        const nextHp=new Set(rolls.map(damage=>Math.max(0,s.hp[a.target]-damage)));
        for(const remaining of nextHp){
          const hp=[...s.hp];hp[a.target]=remaining;
          // Since a living recipient is required, lower HP means positive
          // damage. Immunity/priority prevention produce zero and leave guards
          // intact. Only this recipient's Protect, and its side-wide guards,
          // are removed; a partner's personal Protect is not affected.
          const hit=remaining<s.hp[a.target],breaks=a.feint&&hit,sideBit=bit(actors[a.target].side);
          let nextStages=s.stages;
          if(a.tomb&&remaining>0&&hit){
            nextStages=[...s.stages];nextStages[a.target]=Math.max(-6,nextStages[a.target]-1);
          }
          add(hp,breaks?s.guard&~(1<<a.target):s.guard,a.flinch&&hit?s.flinch|(1<<a.target):s.flinch,s.help,s.tailwind,
            breaks?s.sideGuards&~(sideBit|(sideBit<<2)):s.sideGuards,nextStages);
        }
      }
      states=next;
    }
    if(states.size)completedOrders.push(order);
    for(const s of states.values()){
      tick();outcomes.set(s.hp.join(","),s.hp);
      requireCondition(outcomes.size<=LIMITS.states,"Scenario exceeded final state budget; no partial results.","limit");
    }
  }
  requireCondition(outcomes.size>0,"No feasible dynamic speed order.");
  const total={};for(const s of ["p1","p2"])total[s]={hp_lost:envelope(),kos:envelope(),active_alive:envelope()};
  const hp_exchange=envelope(),ko_exchange=envelope(),remaining=actors.map(a=>({id:a.id,side:a.side,max_hp:a.max_hp,hp:envelope()}));
  for(const hp of outcomes.values()){
    const loss={p1:0,p2:0},ko={p1:0,p2:0},alive={p1:0,p2:0};
    for(let i=0;i<actors.length;i++){
      const a=actors[i];loss[a.side]+=hp0[i]-hp[i];ko[a.side]+=Number(hp[i]===0);extend(remaining[i].hp,hp[i]);
    }
    for(const i of board.values())alive[actors[i].side]+=Number(hp[i]>0);
    for(const s of ["p1","p2"]){extend(total[s].hp_lost,loss[s]);extend(total[s].kos,ko[s]);extend(total[s].active_alive,alive[s]);}
    extend(hp_exchange,loss[other]-loss[perspective]);extend(ko_exchange,ko[other]-ko[perspective]);
  }
  return {opponent_choice_id:opp.id,opponent_actions:opp.actions.map(a=>publicAction(a,actors)),
    active_slots:[...board.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([slot,i])=>({slot,recipient_id:actors[i].id})),
    feasible_move_orders:completedOrders.map(order=>order.map(a=>a.slot)),
    ...(dynamic?{dynamic_order:true}:{}),
    resolved_attacks:resolved.filter(a=>a.kind==="attack").flatMap(a=>a.targets?a.targets.map(t=>({
      slot:a.slot,target_slot:t.slot,recipient_id:actors[t.target].id,
      ...(a.icy?{speed_stage_drop_on_positive_hit:1}:{}),
      damage_outcomes:sortNumbers([...(a.targets.length===1?t.single:[...t.rolls,...t.single]),
        ...(t.helped?(a.targets.length===1?t.helped_single:[...t.helped,...t.helped_single]):[])]),
      ...(t.helped?{damage_outcomes_with_helping_hand:sortNumbers(a.targets.length===1?t.helped_single:[...t.helped,...t.helped_single]),
        helped_damage_outcomes_by_living_target_count:a.targets.length===1?{1:t.helped_single}:{1:t.helped_single,2:t.helped}}:{}),
      damage_outcomes_by_living_target_count:a.targets.length===1?{1:t.single}:{1:t.single,2:t.rolls}
    })):[{slot:a.slot,target_slot:a.target_slot,recipient_id:actors[a.target].id,damage_outcomes:a.helpedRolls?sortNumbers([...a.rolls,...a.helpedRolls]):a.rolls,...(a.helpedRolls?{damage_outcomes_with_helping_hand:a.helpedRolls}:{}),...(a.tomb?{speed_stage_drop_on_positive_hit:1}:{}),...(a.flinch?{flinch_on_positive_hit:true}:{}),...(a.feint?{protection_break_on_positive_hit:true}:{})}]),
    ...(resolved.some(a=>a.kind==="support")?{resolved_support:resolved.filter(a=>a.kind==="support").map(a=>a.target_side?{slot:a.slot,target_side:a.target_side,move:a.move}:{slot:a.slot,target_slot:a.target_slot,recipient_id:actors[a.target].id,move:a.move})}:{}),
    remaining_hp:remaining,by_side:total,
    hp_exchange,ko_exchange,distinct_hp_outcomes:outcomes.size};
}
function compareJointActions(input){
  try{
    const scenario=normalize(input),budget={transitions:0},choices=[];
    for(const own of scenario.own){
      const responses=[],hp_exchange=envelope(),ko_exchange=envelope();
      for(const opp of scenario.opp){
        const r=profile(own,opp,scenario,budget);responses.push(r);merge(hp_exchange,r.hp_exchange);merge(ko_exchange,r.ko_exchange);
      }
      choices.push({choice_id:own.id,your_actions:own.actions.map(a=>publicAction(a,scenario.actors)),responses,
        across_supplied_responses:{hp_exchange,ko_exchange}});
    }
    return {available:true,mode:MODE,perspective:scenario.perspective,trick_room:scenario.trick_room,
      assumptions:[...ASSUMPTIONS],profile_count:scenario.own.length*scenario.opp.length,transitions:budget.transitions,choices,
      same_response_comparisons:sameResponseComparisons(choices,scenario.perspective)};
  }catch(e){if(!(e instanceof ScenarioError))throw e;return {available:false,mode:MODE,code:e.code,reason:e.message,assumptions:[...ASSUMPTIONS],choices:[]};}
}
if(require.main===module){
  let s="";process.stdin.setEncoding("utf8");process.stdin.on("data",chunk=>s+=chunk);
  process.stdin.on("end",()=>{try{process.stdout.write(JSON.stringify(compareJointActions(JSON.parse(s)),null,2)+"\n");}
    catch{process.stdout.write(JSON.stringify({available:false,mode:MODE,reason:"Invalid hypothetical input.",choices:[]})+"\n");process.exitCode=1;}});
}
module.exports={compareJointActions,MODE,LIMITS};

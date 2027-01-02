"use strict";
// Bounded, pre-turn-only neutral replay scenarios; not actual legal decisions.
const {Pokemon,Move,Field,calculate,toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {JOINT_DIRECT,NEUTRAL_DIRECT,verifiedNeutralDirect,neutralWeatherBall,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,verifiedNeutralSpeedSpread,NEUTRAL_SPEED_DIRECT,verifiedNeutralSpeedDirect,MISS,SPREAD_MISS,RAIN_ACCURATE,GRAVITY_ACCURATE}=require("./replay_moves.cjs");
const {compareJointActions,MODE:ENGINE_MODE,LIMITS}=require("./joint_actions.cjs");
const {selectBudgetedProfiles}=require("./profile_selection.cjs");
const MODE="replay-neutral-joint-v1";
const MIXED_MODE="replay-imported-vs-neutral-joint-v1";
const PROFILE_CAP=4;
const TRANSITION_CAP=20000; // conservative upper bound, per replay turn
const SOURCES=new Set(["imported team","team sheet","earlier observed"]);
const STATS=["atk","def","spa","spd","spe"];
const ZERO={hp:0,atk:0,def:0,spa:0,spd:0,spe:0};
const WEATHER={SunnyDay:"Sun",RainDance:"Rain",Sandstorm:"Sand",Snowscape:"Snow",Hail:"Hail"};
const TERRAIN={"Electric Terrain":"Electric","Grassy Terrain":"Grassy","Misty Terrain":"Misty","Psychic Terrain":"Psychic"};
const SIDE=new Set(["Tailwind","Reflect","Light Screen","Aurora Veil"]);
const STATUS=new Set(["","brn","psn","tox","par"]);
const ASSUMPTIONS=Object.freeze([
  "Hypothetical neutral builds on both sides: level 50, Serious nature, zero Stat Points, no held items or abilities, in the observed current species/form. Actual sets (even imported or revealed ones), ability/item effects, including redirection and activation, are deliberately NOT used.",
  "Each observed HP fraction is rounded to hypothetical maximum HP (minimum one HP for a living actor). These are assumed integers, not exact replay HP or actual set calculations.",
  "Only supported attacks (including neutral Icy Wind, Electroweb, Rock Tomb and Mud Shot), Protect, neutral Feint, verified first-entry Fake Out, Helping Hand, neutral Scary Face, Tailwind, Wide Guard, Quick Guard and narrow reserve switches from conditional pre-turn evidence are included; PP, move legality and new Mega Evolution choices are not reconstructed. A narrow hypothetical switch is considered only for a previously observed living reserve with stable identity, known displayed HP and last known supported status.",
  "Uses observed standard stat stages, ordinary weather, one recorded terrain, supported screens, Tailwind, Trick Room and already-recorded Gravity in the neutral variant. Damage and grounded terrain interactions use neutral species typing and no ability/item. Grassy Glide uses +1 priority only with recorded Grassy Terrain and grounded neutral typing, and requires agreement with known pre-turn priority evidence. Other recorded field effects, incomplete persistent-effect context, sleep and freeze are withheld. Recorded paralysis halves neutral effective speed and each attempted move can either fail to execute due to paralysis or proceed, without odds. Hidden effects remain unknown.",
  "Fixed single-target and opponent-only spread attacks use discrete normal and critical rolls. Named inaccurate attacks include a no-damage miss branch unless a supported weather or field effect makes them accurate. Other attacks assume connection. Moves with optional secondary effects are conditioned on NO proc (including no flinch, status, or stat changes). Secondary-trigger outcomes are NOT evaluated. Protect may succeed or fail. No likelihood is supplied.",
  "Fake Out requires pre-turn move evidence and a verified first-action entry (observed living opening actor or narrowly verified prior-turn replacement). Its positive hit on a living unprotected target causes flinch in this neutral scenario; flinch prevents only a later action this turn. Abilities/items that prevent flinch are not included. Other later entry eligibility is not inferred. Helping Hand targets a distinct living ally and increases only its later attack in this turn under neutral assumptions. Boosted rolls are separately calculated using the pinned calculator; no effect on Protect, a switch, or another Helping Hand. Neutral Tailwind dynamically doubles effective speed before paralysis rounding for the remaining actions in its side this turn; it does not stack. Exact speeds, priority brackets, Trick Room and interrupted setup branches are required. Neutral Wide Guard at +3 shields its whole side from supported spread damage after execution this turn; it does not block direct attacks, does not stack, and can be interrupted. Neutral Quick Guard at +3 instead shields that side from supported opposing positive-effective-priority attacks after execution, except verified neutral Feint. Ordinary attacks and support moves are unaffected by the modeled guard; activation odds are not inferred. Neutral Feint at +2 bypasses modeled Protect and Quick Guard, and a positive hit clears the target's Protect and both Quick/Wide Guard effects on the target's side for the remainder of this turn; immunity or no-hit leaves protection intact. Ordinary priority prevention still applies.",
  "Spread attacks target all living opposing occupants when the action begins, using the pinned doubles spread modifier when two are alive and single-target damage when one is alive. Protect blocks only its recipient; independent rolls/misses per recipient. No friendly fire or spread redirection.",
  "Reserve entries assume their last publicly known status and HP fraction are unchanged while benched, zero stat stages, and no hazards, trapping, entry/exit effects or interception. Attack rolls are recalculated for each possible incoming recipient.",
  "No recoil, healing, redirection, retargeting, forced replacement, item/ability triggers, or end-of-turn effects. Future damage rolls remain fixed; these are not predictions of the actual next turn.",
  "At most four deterministically sampled paired choices per side, possibly fewer for the computation bound. Omitted choices and all unknown/unsupported actions are unexamined, not ranked; no opponent response is inferred from this turn's events.",
  "Blizzard has no accuracy miss branch in recorded snow/hail; Thunder and Hurricane have none in rain. Neutral pre-turn Gravity grounds every recipient, removes Flying's Ground immunity, and eliminates accuracy misses for explicitly verified attacks with at least 60% accuracy and zero stages, except Thunder/Hurricane in sun. No Gravity activation, expiration, trapping, entry hazards or new actions are simulated; the observed field is held fixed.",
  "Neutral Body Press uses the user's hypothetical Defense stat with the observed Defense stage, not Attack. Neutral Foul Play instead uses the opposing recipient's hypothetical Attack stat and recorded Attack stage (zero for a hypothetical reserve entrant); the user's burn applies, not the recipient's. Normal and critical rolls use the pinned Champions calculator. Neutral Psyshock remains a Special attack using the user's hypothetical Sp. Atk and the recipient's hypothetical Defense stat and observed Defense stage, not Sp. Def; Light Screen (not Reflect) applies and there is no physical burn modifier. Imported-build and standalone opponent-sensitivity Body Press, Foul Play and Psyshock are not simulated.",
  "Neutral Scary Face is a 100%-accurate opposing-target status move at priority 0 with zero accuracy/evasion stages. A successful execution on a living unprotected target drops Speed by two stages to a minimum of -6; recomputes remaining same-priority order from exact neutral raw Speed including Tailwind, paralysis and Trick Room. No later-turn state, ally-target use or item/ability interaction is simulated. Scary Face scenarios above the pinned calculator cross-check range (999 current or potentially Tailwind-boosted Speed) are withheld; no in-game cap is asserted. Mixed and standalone sensitivity omit it.",
  "Neutral Icy Wind uses verified priority-0 Ice Special 55 BP opponent-only spread damage, separate normal/critical and one-/two-living-recipient rolls, independently possible misses (95% base accuracy; fixed Gravity with zero stages removes the miss branch), and a guaranteed one-stage Speed decrease on every positive surviving recipient (floor -6). Protect, Wide Guard, zero damage and KO do not create a Speed drop; all targets resolve before remaining order is recomputed. It shares Scary Face’s exact neutral Speed/Tailwind/paralysis and 999 cross-check boundary; no items, abilities, post-turn stages, mixed builds or separate sensitivity are simulated.",
  "Neutral Electroweb uses verified priority-0 Electric Special 55 BP opponent-only spread damage with the same miss, Speed-drop, Gravity and exact-speed rules as Icy Wind. It is not a wind move. Ground-type immunity is retained as a zero-damage outcome and does not drop Speed. Known Lightning Rod, Motor Drive, Volt Absorb or Electromorphosis on a current target or known eligible reserve are withheld, as are uncertain ability reports and observed ability changes on that reserve. Publicly unknown abilities are treated as absent under the neutral no-item/no-ability assumption; that is not confirmed absence or reconstructed legality. Mixed builds and standalone sensitivity are withheld.",
  "Neutral Rock Tomb uses verified priority-0 Rock Physical 60 BP single-target damage, independently possible misses (95% base accuracy; fixed Gravity with zero stages removes the miss branch), and a guaranteed one-stage Speed decrease on a positive surviving recipient (floor -6). Protect, zero damage and KO do not create a Speed drop. Known Weak Armor, Stamina, Clear Body-style prevention, Competitive, White Herb and related trigger/prevention effects on the current target or a known eligible reserve are withheld, as are uncertain ability or item reports and observed ability or item changes on that reserve. Publicly unknown abilities and items are treated as absent under the neutral no-item/no-ability assumption; that is not confirmed absence or reconstructed legality. It shares Scary Face’s exact neutral Speed/Tailwind/paralysis and 999 cross-check boundary; mixed builds or separate sensitivity are not simulated.",
  "Neutral Mud Shot uses verified priority-0 Ground Special 55 BP single-target damage, independently possible misses (95% base accuracy; fixed Gravity with zero stages removes the miss branch), and a guaranteed one-stage Speed decrease on a positive surviving recipient (floor -6). Flying-type Ground immunity is retained as a zero-damage outcome and does not drop Speed; recorded Gravity grounds Flying recipients. Protect, zero damage and KO do not create a Speed drop. Known Levitate, Earth Eater, Air Balloon, Assault Vest, Stamina, Clear Body-style prevention, Competitive, White Herb, Friend Guard, Berserk, Disguise, Shuca Berry, Focus Sash and related Ground, special-damage, survival or trigger/prevention effects on the current target or a known eligible reserve are withheld, as are uncertain ability or item reports and observed ability or item changes on that reserve. Publicly unknown abilities and items are treated as absent under the neutral no-item/no-ability assumption; that is not confirmed absence or reconstructed legality. It shares Scary Face’s exact neutral Speed/Tailwind/paralysis and 999 cross-check boundary; mixed builds or separate sensitivity are not simulated.",
  "Neutral Freeze-Dry is verified Champions 70 BP Special Ice at ordinary priority, 100% accuracy with zero accuracy/evasion stages and no freeze secondary. The pinned calculator applies super-effective damage against Water typing instead of resisted Ice damage; other recipient typing combines normally. Imported-build and standalone sensitivity are withheld.",
  "Neutral Weather Ball uses the verified fixed pre-turn ordinary weather: Normal and 50 base power without weather, Fire/Water/Rock/Ice and 100 base power in Sun/Rain/Sandstorm/Snow respectively. No weather changes, item or ability effects, Hail or extreme weather are simulated for Weather Ball; imported-build and standalone opponent sensitivity are withheld."
]);
const MIXED_ASSUMPTIONS=Object.freeze([
  "Conditional mixed-build scenario: matched complete imported active player builds with supported static item/ability effects and pre-turn observations; opponents use hypothetical neutral Serious level-50 zero-SP builds with no held item or ability. Opponent real sets are not inferred.",
  ASSUMPTIONS[1],
  "Supported attacks and Protect are from conditional pre-turn evidence. New Mega Evolution, Body Press, Foul Play, Psyshock, Freeze-Dry, Seed Bomb, Weather Ball, Icy Wind, Electroweb, Rock Tomb, Mud Shot, Feint, Fake Out, Helping Hand, Scary Face, Tailwind, Wide Guard, Quick Guard, Grassy Glide, own reserve switches, Gravity, and unknown/unverified effects are not simulated. Opponent reserve switch recipients, when supported, use neutral builds.",
  "Uses observed stat stages, ordinary weather, one recorded terrain, supported screens, Tailwind and Trick Room. Unsupported persistent context, active builds and dynamic effects withhold the mixed variant.",
  ASSUMPTIONS[4], "Blizzard has no accuracy miss branch in recorded snow/hail; Thunder and Hurricane have none in rain.",ASSUMPTIONS[6],ASSUMPTIONS[7],
  "No recoil, healing, redirection, retargeting, forced replacement, dynamic item/ability triggers, or end-of-turn effects. Supported static build effects are fixed for this hypothetical turn.",
  ASSUMPTIONS[9]
]);
const emptyEnumeration=()=>({own_total:0,opponent_total:0,own_included:0,opponent_included:0,omitted_own:0,omitted_opponent:0});
const isInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const slot=s=>typeof s==="string"&&/^p[12][ab]$/.test(s);
const id=s=>typeof s==="string"?toID(s):"";
const arrayOfStrings=x=>Array.isArray(x)&&x.every(e=>typeof e==="string");
const validBoosts=m=>STATS.every(k=>isInt(m.boosts?.[k],-6,6))&&
  ["evasion","accuracy"].every(k=>m.boosts?.[k]===0);
function contextOf(turn,mixed=false){
  const c=turn?.start_context;
  if(!c||c.mechanics_context_complete===false||!(c.weather===null||c.weather===" "||c.weather===""||
    (typeof c.weather==="string"&&Object.hasOwn(WEATHER,c.weather)))||
    !arrayOfStrings(c.field_effects)||c.field_effects.some(e=>e!=="Trick Room"&&(e!=="Gravity"||mixed)&&!Object.hasOwn(TERRAIN,e))||
    c.field_effects.filter(e=>Object.hasOwn(TERRAIN,e)).length>1||
    !["p1","p2"].every(s=>arrayOfStrings(c.side_effects?.[s])&&c.side_effects[s].every(e=>SIDE.has(e))))return null;
  return c;
}
function makeMon(actor){
  if(actor.build)return require("./joint_builds.cjs").jointBuildPokemon(actor);
  return new Pokemon(gen,actor.species,{level:50,nature:"Serious",evs:{...ZERO},
    ability:"No Ability",item:"",boosts:{...actor.boosts},status:actor.status});
}
function sideField(effects){
  return {isReflect:effects.includes("Reflect"),isLightScreen:effects.includes("Light Screen"),
    isAuroraVeil:effects.includes("Aurora Veil"),isTailwind:effects.includes("Tailwind")};
}
function outcomes(attacker,defender,move,context,spreadCount=null,helped=false){
  if(id(move)==="freezedry"&&(!verifiedNeutralDirect(gen.moves.get("freezedry"))||attacker.build||defender.build))return null;
  const weatherBall=id(move)==="weatherball"?neutralWeatherBall(context.weather):null;
  if(id(move)==="weatherball"&&(!weatherBall||attacker.build||defender.build))return null;
  const rolls=[];
  for(const critical of [false,true]){
    const a=makeMon(attacker),d=makeMon(defender);
    const attack=new Move(gen,move,{isCrit:critical});
    // Preserve doubles screen/other field mechanics; only the targeting
    // modifier changes when one opposing target is living.
    if(spreadCount!==null&&attack.target!=="allAdjacentFoes")return null;
    const damageMove=spreadCount===1?new Move(gen,move,{isCrit:critical,overrides:{target:"any"}}):attack;
    const field=new Field({gameType:"Doubles",weather:WEATHER[context.weather],isGravity:context.field_effects.includes("Gravity"),
        terrain:TERRAIN[context.field_effects.find(e=>Object.hasOwn(TERRAIN,e))],
        attackerSide:{...sideField(context.side_effects[attacker.side]),isHelpingHand:helped},defenderSide:sideField(context.side_effects[defender.side])});
    const result=attacker.build||defender.build?require("./joint_builds.cjs").jointBuildDamage(a,d,damageMove,field):
      calculate(gen,a,d,damageMove,field);
    if(!result)return null;
    const values=Array.isArray(result.damage)?result.damage:[result.damage];
    if(!values.length||!values.every(v=>isInt(v,0,LIMITS.damage)))return null;
    if(weatherBall&&(result.rawDesc?.moveType!==weatherBall.type||values.some(x=>x>0)&&result.rawDesc?.moveBP!==weatherBall.power))return null;
    // A type immunity is zero in either case. For nonzero outcomes verify the
    // calculator actually honored the requested critical-hit branch.
    if(values.some(x=>x>0)&&!!result.rawDesc?.isCritical!==critical)return null;
    rolls.push(...values);
  }
  const mid=id(move);
  const weatherAccurate=(RAIN_ACCURATE.has(mid)&&context.weather==="RainDance")||
    (mid==="blizzard"&&["Snowscape","Hail"].includes(context.weather));
  const gravityAccurate=context.field_effects.includes("Gravity")&&GRAVITY_ACCURATE.has(mid)&&
    !(RAIN_ACCURATE.has(mid)&&context.weather==="SunnyDay");
  if(!weatherAccurate&&!gravityAccurate&&(MISS.has(mid)||SPREAD_MISS.has(mid)))rolls.push(0);
  const distinct=[...new Set(rolls)].sort((a,b)=>a-b);
  return distinct.length<=LIMITS.rolls?distinct:null;
}
function* product(lists,i=0,prefix=[]){
  if(i===lists.length){yield prefix;return;}
  for(const a of lists[i])yield* product(lists,i+1,[...prefix,a]);
}
function sampled(profiles,n){
  if(n===1)return [profiles[0]];
  return Array.from({length:n},(_,i)=>profiles[Math.floor(i*(profiles.length-1)/(n-1))]);
}
function profileBound(p,q,board,roster){
  // Fixed exact-speed order uncertainty only comes from ties; dynamic
  // Tailwind may reorder any same-priority group after a successful setup.
  // Each prefix of a feasible order has no more states than its branch product.
  const all=[...p.actions,...q.actions],actions=all.filter(a=>a.kind!=="switch"),ties=new Map();
  const dynamic=actions.some(a=>a.kind==="support"&&["Tailwind","Scary Face"].includes(a.move)||a.kind==="attack"&&(a.move==="Icy Wind"||a.move==="Electroweb"||a.move==="Rock Tomb"||a.move==="Mud Shot"));
  const recipients=new Map([...board.keys()].map(k=>[k,k]));
  for(const a of all)if(a.kind==="switch")recipients.set(a.slot,a.entrant_id);
  for(const a of actions){
    const k=dynamic?String(a.effective_priority):a.effective_priority+":"+board.get(a.slot).speed.min;
    ties.set(k,(ties.get(k)||0)+1);
  }
  let orders=1;for(const n of ties.values())for(let i=2;i<=n;i++)orders*=i;
  const clipped=(rolls,rid)=>new Set(rolls.map(x=>Math.max(0,roster.get(rid).hp-x))).size;
  const helpedSlots=new Set(actions.filter(a=>a.kind==="support"&&a.move==="Helping Hand").map(a=>a.target_slot));
  const branches=actions.map(a=>{
    if(a.kind==="protect")return a.success_outcomes.length;
    if(a.kind==="support")return 1;
    const helped=helpedSlots.has(a.slot);
    if(a.target_slots){
      const ids=a.target_slots.map(s=>recipients.get(s));
      const single=Math.max(...ids.map(r=>clipped(a.single_damage_by_target[r],r)));
      const spread=ids.length===2?ids.reduce((n,r)=>n*clipped(a.damage_by_target[r],r),1):1;
      // Two targets alive, one alive, or none; protecting a recipient
      // never raises the max branch product.
      const hs=helped?Math.max(...ids.map(r=>clipped(a.helped_single_damage_by_target[r],r))):1;
      const hm=helped&&ids.length===2?ids.reduce((n,r)=>n*clipped(a.helped_damage_by_target[r],r),1):1;
      return Math.max(1,single,spread,hs,hm);
    }
    const rid=recipients.get(a.target_slot);
    return Math.max(clipped(a.damage_by_target[rid],rid),helped?clipped(a.helped_damage_by_target[rid],rid):1);
  }).map((n,i)=>n+(board.get(actions[i].slot).paralyzed?1:0)).sort((a,b)=>b-a);
  let product=1,prefixSum=0;
  for(const n of branches){product*=n;prefixSum+=product;}
  return orders*(prefixSum+product);
}
// Internal, already constructed neutral profiles only. Protect executes first,
// then Rock Slide into two living slots, then one or two plain direct attacks
// into the protector. A switch resolves before all moves. No speed effects,
// paralysis, guard removal, flinch or intervening state changes are allowed.
function protectedWork(p,q,board,roster){
  if(p.actions.length!==2||q.actions.length!==2||board.size!==4)return;
  const guard=q.actions.find(a=>a.kind==="protect"&&a.move==="Protect");
  const slide=q.actions.find(a=>a.kind==="attack"&&a.move==="Rock Slide");
  const hits=p.actions.filter(a=>a.kind!=="switch");
  if(!guard||!slide||!hits.length||guard.effective_priority!==4||slide.effective_priority!==0||
     !guard.success_outcomes.includes(true)||!guard.success_outcomes.includes(false)||
     !hits.every(a=>a.kind==="attack"&&["Flamethrower","Dragon Claw"].includes(a.move)&&
       a.effective_priority===0&&a.target_slot===guard.slot))return;
  const speed=a=>board.get(a.slot).speed.min;
  if([...board.values()].some(a=>a.paralyzed||a.speed.min!==a.speed.max))return;
  hits.sort((a,b)=>speed(b)-speed(a));
  if(speed(slide)<=speed(hits[0])||hits.length===2&&speed(hits[0])===speed(hits[1]))return;
  let spread=1;
  for(const a of p.actions){
    if(!slide.target_slots.includes(a.slot))return;
    const id=a.kind==="switch"?a.entrant_id:a.slot;
    const rolls=slide.damage_by_target[id];
    if(!rolls?.length||Math.max(...rolls)>=roster.get(id).hp)return;
    spread*=new Set(rolls).size; // includes zero (miss or immunity)
  }
  // Two Protect edges. Per spread outcome: two spread edges, one blocked
  // edge per hit, and one blocked final. On failure the largest possible
  // remaining HP bounds both clipped roll count and successor state count.
  let work=2+hits.length+1,states=1,hp=board.get(guard.slot).hp;
  for(const hit of hits){
    const rolls=hit.damage_by_target[guard.slot];
    if(!rolls?.length)return;
    const edges=states*new Set(rolls.map(d=>Math.max(0,hp-d))).size;
    work+=edges; // charge every incoming edge before merging equal HP
    hp=Math.max(0,hp-Math.min(...rolls));
    states=Math.min(edges,hp+1);
  }
  return 2+spread*(work+states);
}
function workBound(own,opp,board,roster){
  let n=0;for(const p of own)for(const q of opp){n+=profileBound(p,q,board,roster);if(n>TRANSITION_CAP)return n;}
  return n;
}
function buildReplayJoint(turn,actionEvidence,perspective,options={}){
  const mixed=options.mixed===true,mode=mixed?MIXED_MODE:MODE,assumptions=mixed?MIXED_ASSUMPTIONS:ASSUMPTIONS;
  let enumeration=emptyEnumeration();
  const unavailable=reason=>({available:false,mode,reason,assumptions:[...assumptions],
    roster:[],choices:[],enumeration});
  try{
    if(turn?.start_context?.mechanics_context_complete===false)
      return unavailable("Unknown or unsupported recorded weather, field or side effect in this turn.");
    if(!["p1","p2"].includes(perspective)||!turn?.start||!actionEvidence?.available||
      actionEvidence.mode!=="preturn-conditional-evidence"||!Array.isArray(actionEvidence.actors))
      return unavailable("No aligned conditional pre-turn action evidence.");
    const context=contextOf(turn,mixed);
    if(!context)return unavailable("Unknown or unsupported recorded weather, field or side effect in this turn.");
    const board=new Map(),builds=mixed?require("./joint_builds.cjs"):null;
    for(const [s,m] of Object.entries(turn.start)){
      if(!slot(s)||!m)return unavailable("Incomplete active board.");
      if(m.fainted===true||m.hp_fraction===0)continue;
      if(typeof m.hp_fraction!=="number"||!(m.hp_fraction>0&&m.hp_fraction<=1))
        return unavailable("Missing active Pokémon HP fraction.");
      if(!validBoosts(m))return unavailable("Missing or unsupported stat, accuracy or evasion stages.");
      if(!STATUS.has(m.status??"")||mixed&&m.status==="par")return unavailable("A recorded status condition can interrupt actions or alter speed; unsupported.");
      const dex=gen.species.get(id(m.species));
      if(!dex)return unavailable("An active species or form is absent from the Champions catalog.");
      const side=s.slice(0,2),actor={id:s,slot:s,side,species:dex.name,hp_fraction:m.hp_fraction,
        boosts:Object.fromEntries(STATS.map(k=>[k,m.boosts[k]])),status:m.status??""};
      if(mixed){
        const result=builds.jointBuildFor(actor,m,perspective,options.imported,context);
        if(!result.ok)return unavailable(result.reason||"A complete supported matched player build is unavailable.");
        actor.build=result.build;
        actor.build_source=side===perspective?"matched imported":"neutral opponent";
      }
      const neutral=makeMon(actor);
      if(!neutral)return unavailable("A complete supported matched player build is unavailable.");
      const max_hp=neutral.maxHP();
      const hp=Math.max(1,Math.round(max_hp*m.hp_fraction));
      const b=actor.boosts.spe;
      const stageSpeed=Math.max(1,Math.floor(b>=0?neutral.rawStats.spe*(2+b)/2:neutral.rawStats.spe*2/(2-b)));
      const unmodified=mixed?builds.jointBuildSpeed(actor,context):stageSpeed*
        (context.side_effects[side].includes("Tailwind")?2:1);
      const effective=m.status==="par"?Math.max(1,Math.floor(unmodified/2)):unmodified;
      // Pre-paralysis exact stage speed is retained because doubling an odd
      // already-halved speed loses a point. Do not expose unless selected.
      if(!mixed){actor.speed_with_tailwind=m.status==="par"?stageSpeed:stageSpeed*2;actor.raw_speed=neutral.rawStats.spe;actor.speed_stage=b;}
      if(m.status==="par")actor.paralyzed=true;
      if(!isInt(max_hp,1,LIMITS.hp)||!isInt(hp,1,max_hp)||!isInt(effective,1,LIMITS.speed))
        return unavailable("Neutral HP or speed could not be constructed.");
      board.set(s,{...actor,hp,max_hp,speed:{min:effective,max:effective}});
    }
    if(!["p1","p2"].every(s=>[...board.keys()].some(k=>k.startsWith(s))))
      return unavailable("Both sides require a living active Pokémon.");
    // Reserve identity and status come solely from the strictly-earlier history
    // processed by action_evidence. No preview-only or current-turn entrants.
    const rosterById=new Map(board),eligibleReserves=new Map();
    const activeSpecies=new Set([...board.values()].map(a=>a.side+":"+id(a.species)));
    for(const a of board.values()){
      if(mixed&&a.side===perspective)continue; // own benched item/ability state cannot be established
      const aligned=actionEvidence.actors.filter(e=>e.slot===a.slot&&id(e.species)===id(a.species));
      if(aligned.length!==1||!Array.isArray(aligned[0].actions)||aligned[0].actions.length>128)continue;
      const switches=aligned[0].actions.filter(e=>e?.kind==="switch"&&e.status==="conditional"&&e.source==="earlier observed reserve");
      const known=aligned[0].reserve_evidence||[];
      if(!Array.isArray(known)||known.length>4)continue;
      for(const sw of switches){
        const sid=id(sw.entrant_species),rid=a.side+"-reserve-"+sid;
        const matches=known.filter(r=>id(r.species)===sid);
        if(matches.length!==1||activeSpecies.has(a.side+":"+sid)||!sid||rid.length>48)continue;
        const r=matches[0],dex=gen.species.get(sid);
        if(!dex||r.source!=="earlier observed reserve"||typeof r.hp_fraction!=="number"||!(r.hp_fraction>0&&r.hp_fraction<=1)||
          !isInt(r.last_seen_turn,1,turn.turn-1)||!isInt(r.switched_out_turn,r.last_seen_turn,turn.turn-1)||
          !(r.last_known_status===null||STATUS.has(r.last_known_status))||mixed&&r.last_known_status==="par")continue;
        const candidate={id:rid,slot:null,side:a.side,species:dex.name,hp_fraction:r.hp_fraction,
          last_seen_turn:r.last_seen_turn,switched_out_turn:r.switched_out_turn,
          boosts:Object.fromEntries(STATS.map(k=>[k,0])),status:r.last_known_status??""};
        if(candidate.status==="par")candidate.paralyzed=true;
        if(mixed){
          const result=builds.jointBuildFor(candidate,null,perspective,options.imported,context);
          if(!result.ok)continue;
          candidate.build=result.build;candidate.build_source="neutral opponent";
        }
        const nm=makeMon(candidate);if(!nm)continue;
        const max_hp=nm.maxHP(),hp=Math.max(1,Math.round(max_hp*candidate.hp_fraction));
        if(!isInt(max_hp,1,LIMITS.hp)||!isInt(hp,1,max_hp))continue;
        const record={...candidate,hp,max_hp};
        const existing=rosterById.get(rid);
        if(existing&&JSON.stringify(existing)!==JSON.stringify(record))
          return unavailable("Conflicting earlier reserve evidence; no switch scenario inferred.");
        rosterById.set(rid,record);
        if(!eligibleReserves.has(a.slot))eligibleReserves.set(a.slot,new Set());
        eligibleReserves.get(a.slot).add(rid);
      }
    }
    if([...rosterById.values()].some(a=>[...rosterById.values()].filter(x=>x.side===a.side).length>4))
      return unavailable("An observed active/reserve identity exceeds the four-Pokémon battle roster.");
    const lists=new Map();let withheldSpread=0;
    const possibleHelp=new Set(),incompleteHelp=new Set();
    if(!mixed)for(const actor of actionEvidence.actors){
      if(!board.has(actor.slot)||id(board.get(actor.slot).species)!==id(actor.species)||!Array.isArray(actor.actions)||actor.actions.length>128)continue;
      for(const e of actor.actions)if(e?.kind==="support"&&id(e.move)==="helpinghand"&&e.status==="conditional"&&SOURCES.has(e.source)&&
        board.has(e.target_slot)&&e.target_slot!==actor.slot&&e.target_slot.slice(0,2)===actor.slot.slice(0,2))possibleHelp.add(e.target_slot);
    }
    for(const a of [...board.values()].sort((a,b)=>a.slot.localeCompare(b.slot))){
      const aligned=actionEvidence.actors.filter(e=>e.slot===a.slot&&id(e.species)===id(a.species));
      if(aligned.length!==1||!Array.isArray(aligned[0].actions)||aligned[0].actions.length>128)
        return unavailable("Missing or oversized action evidence for an active Pokémon.");
      const seen=new Set(),actions=[];
      for(const e of aligned[0].actions){
        if(e?.status!=="conditional"||!SOURCES.has(e.source))continue;
        const mid=id(e.move),m=gen.moves.get(mid);
        const icy=NEUTRAL_SPEED_SPREAD.has(mid),tomb=NEUTRAL_SPEED_DIRECT.has(mid),spread=JOINT_SPREAD.has(mid)||icy,fakeOut=mid==="fakeout",feint=mid==="feint",help=mid==="helpinghand",tailwind=mid==="tailwind",scary=mid==="scaryface",sideGuard=mid==="wideguard"||mid==="quickguard",targets=[...board.keys()].filter(k=>!k.startsWith(a.side)).sort();
        if(!m||((e.kind!=="protect"||mid!=="protect")&&(e.kind!=="support"||!help&&!tailwind&&!scary&&!sideGuard)&&(e.kind!=="attack"||!JOINT_DIRECT.has(mid)&&!NEUTRAL_DIRECT.has(mid)&&!spread&&!tomb&&!fakeOut&&!feint)))continue;
        const openingFake=turn.turn===1&&e.source!=="earlier observed"&&e.opening_entry===true;
        const replacementFake=turn.turn>1&&e.first_action_entry===true&&e.entry_evidence==="recorded replacement"&&e.entry_turn===turn.turn;
        if(fakeOut&&(mixed||!openingFake&&!replacementFake))continue;
        if(mid==="seedbomb"&&(e.conditional_priority!==0||e.source!=="team sheet"||turn.turn!==1))continue;
        if(NEUTRAL_DIRECT.has(mid)&&(mixed||!verifiedNeutralDirect(m)))continue;
        if(icy&&(mixed||e.conditional_priority!==0||!verifiedNeutralSpeedSpread(m)))continue;
        if(tomb&&(mixed||e.conditional_priority!==0||!verifiedNeutralSpeedDirect(m)))continue;
        if(mid==="weatherball"&&!neutralWeatherBall(context.weather))continue;
        if(feint&&(mixed||m.breaksProtect!==true||m.priority!==2))continue;

        if(scary&&(mixed||e.conditional_priority!==0||m.category!=="Status"||m.type!=="Normal"||m.basePower!==0||(m.priority??0)!==0||e.target_side!=null||e.target_slots!=null||!board.has(e.target_slot)||e.target_slot.startsWith(a.side)))continue;
        if(help&&(mixed||e.target_side!=null||e.target_slots!=null||!board.has(e.target_slot)||e.target_slot===a.slot||!e.target_slot.startsWith(a.side)))continue;
        if(tailwind&&(mixed||e.target_side!==a.side||e.target_slot!=null||e.target_slots!=null||
          context.side_effects[a.side].includes("Tailwind")||(m.priority??0)!==0))continue;
        if(sideGuard&&(mixed||e.target_side!==a.side||e.target_slot!=null||e.target_slots!=null||(m.priority??0)!==3))continue;
        if(!tailwind&&!sideGuard&&e.target_side!=null)continue;
        if(e.kind==="attack"){
          if(spread){
            if(e.target_slot!=null||!Array.isArray(e.target_slots)||JSON.stringify([...e.target_slots].sort())!==JSON.stringify(targets))continue;
          }else if(e.target_slots!=null||!board.has(e.target_slot)||e.target_slot.startsWith(a.side))continue;
        }
        if(e.kind==="protect"&&(e.target_slots!=null||e.target_slot!=null&&e.target_slot!==a.slot))continue;
        const key=mid+":"+(e.kind==="attack"?(spread?targets.join(","):e.target_slot):help||scary?e.target_slot:a.slot);
        if(seen.has(key))continue;
        seen.add(key);
        let priority=m.priority??0;
        if(mid==="grassyglide"){
          // Only the neutral scenario is certified; require exact agreement
          // between observed grounding evidence and the no-item/no-ability model.
          if(mixed)continue;
          const types=gen.species.get(id(a.species))?.types;
          if(!Array.isArray(types))continue;
          priority=context.field_effects.includes("Grassy Terrain")&&(context.field_effects.includes("Gravity")||!types.includes("Flying"))?1:0;
          if(e.conditional_priority!==priority)continue;
        }
        if(!isInt(priority,-7,7))continue;
        const action={slot:a.slot,eligible:true,kind:e.kind,move:m.name,effective_priority:priority};
        if(help||scary){actions.push({...action,target_slot:e.target_slot});continue;}
        if(tailwind||sideGuard){actions.push({...action,target_side:e.target_side});continue;}
        if(e.kind==="protect"){
          actions.push({...action,success_outcomes:[true,false]});continue;
        }
        if(spread){
          const damage_by_target={},single_damage_by_target={},helped_damage_by_target={},helped_single_damage_by_target={};
          let complete=true;
          try{
            outer:for(const target of targets){
              for(const rid of [target,...(eligibleReserves.get(target)||[])]){
                const defender=rosterById.get(rid);
                const single=outcomes(a,defender,m.name,context,1),reduced=outcomes(a,defender,m.name,context,2);
                if(!single||!reduced){complete=false;break outer;}
                single_damage_by_target[rid]=single;damage_by_target[rid]=reduced;
                if(possibleHelp.has(a.slot)&&!incompleteHelp.has(a.slot)){
                  try{
                    const hs=outcomes(a,defender,m.name,context,1,true),hm=outcomes(a,defender,m.name,context,2,true);
                    if(!hs||!hm)incompleteHelp.add(a.slot);
                    else {helped_single_damage_by_target[rid]=hs;helped_damage_by_target[rid]=hm;}
                  }catch{incompleteHelp.add(a.slot);}
                }
              }
            }
          }catch{complete=false;}
          // An incomplete spread candidate is never simulated. The independent
          // direct/protect/switch scenarios can still be supported.
          if(!complete){withheldSpread++;continue;}
          actions.push({...action,target_slots:targets,damage_by_target,single_damage_by_target,
            ...(possibleHelp.has(a.slot)&&!incompleteHelp.has(a.slot)?{helped_damage_by_target,helped_single_damage_by_target}:{})});continue;
        }
        const damage=outcomes(a,board.get(e.target_slot),m.name,context);
        if(!damage)continue;
        const damage_by_target={[e.target_slot]:damage};
        for(const rid of eligibleReserves.get(e.target_slot)||[]){
          const rolls=outcomes(a,rosterById.get(rid),m.name,context);
          if(!rolls)return unavailable("A possible reserve recipient lacks supported target-specific damage; no partial assumption.");
          damage_by_target[rid]=rolls;
        }
        const helped_damage_by_target={};
        if(possibleHelp.has(a.slot)&&!incompleteHelp.has(a.slot)){
          try{
            for(const rid of Object.keys(damage_by_target)){
              const rolls=outcomes(a,rosterById.get(rid),m.name,context,null,true);
              if(!rolls){incompleteHelp.add(a.slot);break;}
              helped_damage_by_target[rid]=rolls;
            }
          }catch{incompleteHelp.add(a.slot);}
        }
        actions.push({...action,target_slot:e.target_slot,damage_by_target,
          ...(possibleHelp.has(a.slot)&&!incompleteHelp.has(a.slot)?{helped_damage_by_target}:{}),
          ...(fakeOut?openingFake?{opening_entry_confirmed:true}:{first_action_entry_confirmed:true,entry_scope:"recorded replacement"}:{})});
      }
      for(const rid of eligibleReserves.get(a.slot)||[])actions.push({slot:a.slot,eligible:true,kind:"switch",entrant_id:rid});
      actions.sort((x,y)=>(x.kind==="switch"?"~"+x.entrant_id:id(x.move)+":"+(x.target_slot??""))
        .localeCompare(y.kind==="switch"?"~"+y.entrant_id:id(y.move)+":"+(y.target_slot??"")));
      if(!actions.length)return unavailable("At least one living active Pokémon has no supported conditional attack, Protect, Helping Hand, Tailwind, Wide Guard, Quick Guard, Scary Face, Icy Wind, Electroweb, Rock Tomb, Mud Shot or verified reserve switch.");
      lists.set(a.slot,actions);
    }
    // A support action cannot be compared if any supported partner attack
    // lacked a complete boosted roll set. Preserve unrelated base choices.
    for(const [s,actions] of lists){
      const kept=actions.filter(a=>a.kind!=="support"||a.move!=="Helping Hand"||!incompleteHelp.has(a.target_slot));
      if(!kept.length)return unavailable("A candidate Helping Hand lacks supported boosted recipient damage; no partial assumption.");
      lists.set(s,kept);
    }
    const opp=perspective==="p1"?"p2":"p1";
    const profiles=s=>[...product([...lists].filter(([k])=>k.startsWith(s)).map(([,a])=>a))]
      .filter(actions=>{const entrants=actions.filter(a=>a.kind==="switch").map(a=>a.entrant_id);return new Set(entrants).size===entrants.length;})
      .map((actions,i)=>({id:s+"-choice-"+(i+1),actions}));
    const allOwn=profiles(perspective),allOpp=profiles(opp);
    enumeration={...enumeration,own_total:allOwn.length,opponent_total:allOpp.length,
      omitted_own:allOwn.length,omitted_opponent:allOpp.length};
    if(allOwn.length<2)return unavailable("Fewer than two supported paired choices are known for the selected side.");
    if(!allOpp.length)return unavailable("No supported paired opponent response is known before the turn.");
    const choose=(ownPool,oppPool)=>{
      if(ownPool.length<2||!oppPool.length)return null;
      let n=Math.min(PROFILE_CAP,ownPool.length),m=Math.min(PROFILE_CAP,oppPool.length);
      for(;;){
        const own=sampled(ownPool,n),other=sampled(oppPool,m);
        if(workBound(own,other,board,rosterById)<=TRANSITION_CAP)return {own,other,n,m};
        if(m>1&&(m>=n||n===2))m--;
        else if(n>2)n--;
        else return null;
      }
    };
    const nonSpread=p=>p.actions.every(a=>!a.target_slots);
    let selected=choose(allOwn,allOpp),budgetFallback=null;
    if(!selected&&(!allOwn.every(nonSpread)||!allOpp.every(nonSpread))){
      // Reuse the original ordering and sampling on the direct/protect/switch
      // subset; count omitted profiles against the full expanded pools.
      selected=choose(allOwn.filter(nonSpread),allOpp.filter(nonSpread));
      budgetFallback=selected?"non_spread":null;
    }
    if(!selected){
      selected=selectBudgetedProfiles(allOwn,allOpp,(p,q)=>profileBound(p,q,board,rosterById),TRANSITION_CAP);
      // Preserve every previous selection. Refine the same bounded pool only
      // after refusal, with one shared response (at most 16 extra bounds).
      if(!selected&&!mixed&&allOpp.length===1&&!context.field_effects.includes("Trick Room")){
        selected=selectBudgetedProfiles(allOwn,allOpp,(p,q)=>
          protectedWork(p,q,board,rosterById)??profileBound(p,q,board,rosterById),TRANSITION_CAP);
      }
      if(selected)budgetFallback="bounded_diverse";
    }
    if(!selected)return unavailable("Conditional damage branches exceed the bounded per-turn scenario budget; no partial result.");
    const {own,other,n,m}=selected;
    const dynamic=[...own,...other].some(p=>p.actions.some(a=>a.kind==="support"&&a.move==="Tailwind"));
    const icyIncluded=[...own,...other].some(p=>p.actions.some(a=>a.kind==="attack"&&a.move==="Icy Wind"));
    const electrowebIncluded=[...own,...other].some(p=>p.actions.some(a=>a.kind==="attack"&&a.move==="Electroweb"));
    const rockTombIncluded=[...own,...other].some(p=>p.actions.some(a=>a.kind==="attack"&&a.move==="Rock Tomb"));
    const mudShotIncluded=[...own,...other].some(p=>p.actions.some(a=>a.kind==="attack"&&a.move==="Mud Shot"));
    const speedStages=icyIncluded||electrowebIncluded||rockTombIncluded||mudShotIncluded||[...own,...other].some(p=>p.actions.some(a=>a.kind==="support"&&a.move==="Scary Face"));
    const tailwind_sides=Object.fromEntries(["p1","p2"].map(s=>[s,context.side_effects[s].includes("Tailwind")]));
    const roster=[...rosterById.values()].sort((a,b)=>a.id.localeCompare(b.id))
      .map(({boosts,status,build,speed_with_tailwind,raw_speed,speed_stage,...a})=>({...a,...((dynamic||speedStages)&&a.slot!==null?{speed_with_tailwind}:{}),...(speedStages&&a.slot!==null?{raw_speed,speed_stage}:{})}));
    const scenario={mode:ENGINE_MODE,fixed_effects_confirmed:true,
      perspective,trick_room:context.field_effects.includes("Trick Room"),roster,
      ...((dynamic||speedStages)?{tailwind_sides}:{}),...(speedStages?{neutral_speed_stages_confirmed:true}:{}),
      ...(icyIncluded?{icy_wind_gravity_confirmed:context.field_effects.includes("Gravity")}:{}),
      ...(electrowebIncluded?{electroweb_gravity_confirmed:context.field_effects.includes("Gravity")}:{}),
      ...(rockTombIncluded?{rock_tomb_gravity_confirmed:context.field_effects.includes("Gravity")}:{}),
      ...(mudShotIncluded?{mud_shot_gravity_confirmed:context.field_effects.includes("Gravity")}:{}),
      own_choices:own,opponent_choices:other};
    if(!mixed)require("./neutral_opening.cjs").bindOpening(scenario,turn,actionEvidence);
    const compared=compareJointActions(scenario);
    if(!compared.available)return unavailable(compared.reason||"Joint engine declined these scenarios.");
    if(compared.transitions>TRANSITION_CAP)return unavailable("Conditional scenario exceeded the replay transition cap; no partial result.");
    enumeration={...enumeration,own_included:n,opponent_included:m,
      omitted_own:allOwn.length-n,omitted_opponent:allOpp.length-m,
      ...(budgetFallback?{budget_fallback:budgetFallback}:{}),
      ...(dynamic?{dynamic_tailwind_included:true}:{}),
      ...(speedStages?{dynamic_speed_stage_included:true}:{}),
      ...(icyIncluded?{icy_wind_included:true}:{}),
      ...(electrowebIncluded?{electroweb_included:true}:{}),
      ...(rockTombIncluded?{rock_tomb_included:true}:{}),
      ...(mudShotIncluded?{mud_shot_included:true}:{}),
      ...(withheldSpread?{withheld_spread_candidates:withheldSpread}:{})};
    return {...compared,mode,...((dynamic||speedStages)?{tailwind_sides}:{}),assumptions:[...assumptions,
      ...(budgetFallback==="non_spread"?["Spread-inclusive sample exceeded the computation budget. Retried the deterministically sampled non-spread profiles only; omitted counts refer to all eligible profiles. This is computational filtering, not an action ranking."]:[]),
      ...(budgetFallback==="bounded_diverse"?["Original deterministic samples exceeded the computation budget. Bounded diverse fallback searches at most 16 spaced profiles per side for a feasible shared response set, selecting by work and action diversity, not outcomes or likelihood. Omitted profiles are not evaluated."]:[]),
      ...(withheldSpread?["A spread candidate lacking complete recipient-specific rolls was withheld; its incomplete profiles are not included in eligible totals."]:[]),
      ...(mixed?[...compared.assumptions.slice(0,4),
        "Protect can succeed or fail; the mixed variant has no protection bypass. Speed uses supplied effective priorities and speed with Trick Room, including either tie order and skipped fainted actors.",
        "Supplied fixed damage outcomes use one- versus two-target spread rolls; optional secondary effects are conditioned on not triggering.",
        compared.assumptions.at(-1)]:compared.assumptions)],roster,enumeration};
  }catch{return unavailable("Conditional scenario construction or calculation failed; no result inferred.");}
}
module.exports={buildReplayJoint,MODE,MIXED_MODE,PROFILE_CAP,TRANSITION_CAP};

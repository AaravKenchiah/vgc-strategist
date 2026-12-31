"use strict";
// Preturn evidence only, never a reconstructed legal action list or simulation.
const {toID}=require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const {JOINT_DIRECT,NEUTRAL_DIRECT,verifiedNeutralDirect,neutralWeatherBall,JOINT_SPREAD,NEUTRAL_SPEED_SPREAD,verifiedNeutralSpeedSpread,NEUTRAL_SPEED_DIRECT,verifiedNeutralSpeedDirect,NO_SECONDARY,SPREAD_NO_SECONDARY}=require("./replay_moves.cjs");
const {priorityDetail,priorityPrevention}=require("./priority.cjs");

const MODE="preturn-conditional-evidence";
const LIMITS={prior_turns:500,prior_events:24000,moves_per_actor:24,team_members:6};
const SIDES=["p1","p2"],CHOICE=new Set(["choiceband","choicespecs","choicescarf"]);
const LOCKS=new Set(["encore","disable","torment"]);
const TRAPS=new Set(["meanlook","block","spiderweb","jawlock","fairylock","wrap","bind",
  "clamp","firespin","sandtomb","whirlpool","infestation","magmastorm"]);
const ASSUMPTIONS=Object.freeze([
  "Candidates use only pre-turn imported, sheet or earlier public move evidence. Earlier executed moves are not proof that they are currently selectable.",
  "No candidate is certified legal. Unknown PP, move locks, effects, trapping, random action failure and hidden battle state are not reconstructed.",
  "Unknown items and abilities are explicitly treated as absent or neutral in a hypothetical scenario, not as confirmed absent. Known and suspected restrictions are withheld.",
  "Previously revealed reserves require a prior observed entry and subsequent living switch-out with stable identity. Preview-only members are not assumed brought.",
  "Only the fixed-hit single-target and opponent-only spread attack allowlists (optional secondary effects conditioned on not triggering) and Protect are enumerated, plus neutral Icy Wind and Electroweb with a guaranteed Speed drop on a positive surviving hit, neutral Rock Tomb and Mud Shot with the same Speed-drop rule on the selected recipient, neutral direct Feint, conditional Helping Hand for a living partner, ordinary-priority Scary Face and Tailwind and base-priority Wide Guard/Quick Guard for its own side, and Fake Out for a living opening actor or narrowly proven prior switch-in; other moves are not modeled. Switch evidence may support a separate neutral scenario, not a reconstructed legal action.",
  "The current turn's events, later turns and the completed battle outcome are not consulted."
]);
const id=x=>typeof x==="string"?toID(x):"";
const validSlot=x=>typeof x==="string"&&/^p[12][ab]$/.test(x);
const validHp=x=>typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=1;
const activeLiving=m=>m&&id(m.species)&&m.fainted!==true&&m.hp_fraction!==0;
const knownLiving=m=>activeLiving(m)&&validHp(m.hp_fraction)&&m.hp_fraction>0;
const identity=(side,s)=>side+":"+id(s);
const members=(sheets,side)=>Array.isArray(sheets?.[side])?sheets[side]:[];
const actorOrder=(a,b)=>a.slot.localeCompare(b.slot);
function uniqueMember(sheets,side,species){
  const rows=members(sheets,side).filter(x=>id(x?.species)===id(species));
  return rows.length===1?rows[0]:null;
}
function setEvidence(m,side,sheets,imported,perspective){
  const own=side===perspective?imported?.get(id(m.species)):null;
  const sheet=uniqueMember(sheets,side,m.species);
  const exact=own&&id(own.species)===id(m.species)?own:null;
  const observed=m.observed||{};
  const item=observed.item!=null?observed.item:exact?.item??sheet?.item??null;
  const sheetAbility=gen.abilities.get(id(sheet?.ability))?.name||null;
  const ability=observed.ability_uncertain?null:observed.ability||exact?.ability||sheetAbility;
  return {set:exact,sheet,item,ability,
    item_source:observed.item_uncertain?"uncertain":observed.item!=null?"observed":exact?.item!=null?"imported assumption":sheet?.item!=null?"sheet/form assumption":"unknown",
    ability_source:observed.ability_uncertain?"uncertain":observed.ability?"observed":exact?.ability?"imported/form assumption":sheetAbility?"sheet/form assumption":"unknown"};
}
// First selectable action after an entry is not inferred from snapshots. Only
// a distinct, explicit non-drag switch in the previous turn's opening switch
// phase or a replacement of a recorded faint after its final action qualifies.
// Mid-turn pivots, drag, repeated entry, form/swap ambiguity and any later
// action/cant signal from the entrant invalidate the proof. The caller passes
// only strictly-earlier turns. Champions Fake Out resets on a new entry:
// https://www.smogon.com/dex/champions/moves/fake-out/
function provedPriorEntrants(prior){
  const result=new Map();
  if(!prior?.start||!Array.isArray(prior.events))return result;
  const occupants=new Map(),changed=new Set(),invalidSlots=new Set(),invalidSides=new Set();
  for(const [s,m] of Object.entries(prior.start))if(validSlot(s)&&id(m?.species))
    occupants.set(s,{species:m.species,live:knownLiving(m),explicitFaint:false});
  const action=e=>e?.kind==="move"||e?.kind==="signal"&&e.signal==="cant";
  const first=prior.events.findIndex(action),last=prior.events.findLastIndex(action);
  for(let i=0;i<prior.events.length;i++){
    const e=prior.events[i];
    if(!validSlot(e?.slot)){
      if(["entry","faint","position_swap","form_change","move"].includes(e?.kind)||action(e))return new Map();
      continue;
    }
    const s=e.slot,side=s.slice(0,2),prev=occupants.get(s);
    if(e.kind==="position_swap"){invalidSides.add(side);continue;}
    if(e.kind==="form_change"){invalidSlots.add(s);result.delete(s);continue;}
    if(e.kind==="entry"){
      result.delete(s);
      const openingSwitch=(first===-1||i<first)&&prev?.live;
      const finalReplacement=i>last&&prev?.explicitFaint;
      if(!changed.has(s)&&!invalidSlots.has(s)&&prev&&id(prev.species)!==id(e.species)&&id(e.species)&&
         e.forced_drag===false&&validHp(e.hp_fraction)&&e.hp_fraction>0&&(openingSwitch||finalReplacement))
        result.set(s,e.species);
      changed.add(s);
      occupants.set(s,{species:e.species,live:validHp(e.hp_fraction)&&e.hp_fraction>0,explicitFaint:false});
    }else if(e.kind==="faint"){
      if(!prev||id(prev.species)!==id(e.species)){invalidSlots.add(s);result.delete(s);continue;}
      prev.live=false;prev.explicitFaint=true;result.delete(s);
    }else if(["damage","heal","sethp"].includes(e.kind)){
      if(!prev||id(prev.species)!==id(e.species)){invalidSlots.add(s);result.delete(s);continue;}
      prev.live=validHp(e.hp_fraction)&&e.hp_fraction>0;
      if(!prev.live)result.delete(s);
    }else if(action(e)){
      if(!prev||id(prev.species)!==id(e.species))invalidSlots.add(s);
      result.delete(s);
    }
  }
  for(const [s,name] of result)if(invalidSlots.has(s)||invalidSides.has(s.slice(0,2))||!occupants.get(s)?.live||
      id(occupants.get(s).species)!==id(name))result.delete(s);
  return result;
}
function buildHistory(priorTurns,turnNo){
  const moves=new Map(),roster=new Map(),slots=new Map(),unsafeSides=new Set();
  const unstable=new Set();
  const earlier=[];
  if(!Array.isArray(priorTurns))return {error:"Prior-turn evidence is not an array."};
  // Inspect only turn numbers until strictly-earlier membership is established.
  for(const p of priorTurns)if(Number.isInteger(p?.turn)&&p.turn>0&&p.turn<turnNo)earlier.push(p);
  if(earlier.length>LIMITS.prior_turns)return {error:"Prior-turn evidence exceeds the bounded history limit."};
  earlier.sort((a,b)=>a.turn-b.turn);
  if(earlier.some((p,i)=>i>0&&p.turn===earlier[i-1].turn))
    return {error:"Prior-turn identity is ambiguous (duplicate turn numbers)."};
  let eventCount=0,fairyLockAttempt=-1;
  const record=(slot,species)=>roster.get(identity(slot.slice(0,2),species));
  function establish(slot,species,hp,fainted,turn,status=undefined){
    const key=identity(slot.slice(0,2),species),old=roster.get(key);
    if(old?.fainted&&knownLiving({species,hp_fraction:hp,fainted}))unstable.add(key);
    if([...slots].some(([other,s])=>other!==slot&&other.slice(0,2)===slot.slice(0,2)&&id(s)===id(species))){
      unstable.add(key);unsafeSides.add(slot.slice(0,2));
    }
    const r={species,hp_fraction:validHp(hp)?hp:null,fainted:fainted===true||hp===0,
      last_seen_turn:turn,benched:false,switched_out_turn:null,status,
      suspects:old?.suspects||new Set(),entry_restrictions:old?.entry_restrictions||new Set()};
    roster.set(key,r);slots.set(slot,species);
    return r;
  }
  for(const t of earlier){
    // Earlier snapshots establish observed entry/health, but a snapshot mismatch
    // alone is not proof of a living switch-out. Only explicit entry events do.
    const snap=Object.entries(t.start||{}).filter(([s,m])=>validSlot(s)&&id(m?.species));
    const previous=new Map(slots);slots.clear();
    for(const [slot,m] of snap){
      const old=previous.get(slot);
      if(old&&id(old)!==id(m.species)){
        const r=record(slot,old);if(r){r.benched=false;unstable.add(identity(slot.slice(0,2),old));}
      }
      establish(slot,m.species,m.hp_fraction,m.fainted,t.turn,m.status);
    }
    if(!Array.isArray(t.events))continue;
    eventCount+=t.events.length;
    if(eventCount>LIMITS.prior_events)return {error:"Prior-turn evidence exceeds the bounded event limit."};
    for(const e of t.events){
      if(!validSlot(e?.slot))continue;
      const s=e.slot,side=s.slice(0,2),name=e.species,key=identity(side,name);
      if(e.kind==="entry"&&id(name)){
        const prev=slots.get(s);
        if(prev&&id(prev)!==id(name)){
          const old=record(s,prev);
          if(old&&knownLiving(old)&&!unstable.has(identity(side,prev))){
            old.benched=true;old.switched_out_turn=t.turn;old.suspects.clear();old.entry_restrictions.clear();
          }
        }
        const r=establish(s,name,e.hp_fraction,e.hp_fraction===0,t.turn);
        r.suspects.clear();r.entry_restrictions.clear();
      }else if(e.kind==="form_change"&&id(name)){
        const prev=slots.get(s);
        if(prev)unstable.add(identity(side,prev));else unsafeSides.add(side);
        unstable.add(key);
        const old=prev&&record(s,prev);if(old)old.benched=false;
        establish(s,name,old?.hp_fraction,old?.fainted,t.turn,old?.status);
      }else if(e.kind==="position_swap"){
        const other=e.other_slot;
        if(!validSlot(other)||other.slice(0,2)!==side||!slots.has(s)||!slots.has(other))unsafeSides.add(side);
        else {const x=slots.get(s);slots.set(s,slots.get(other));slots.set(other,x);}
      }else if(id(name)&&["damage","heal","sethp","faint"].includes(e.kind)){
        const r=record(s,name);
        if(r&&id(slots.get(s))===id(name)){
          r.hp_fraction=e.kind==="faint"?0:validHp(e.hp_fraction)?e.hp_fraction:null;
          r.fainted=e.kind==="faint"||r.hp_fraction===0;
          r.last_seen_turn=t.turn;if(r.fainted)r.benched=false;
        }
      }else if(e.kind==="status"&&id(name)){
        const r=record(s,name);if(r&&id(slots.get(s))===id(name))r.status=e.status;
      }else if(e.kind==="move"&&id(name)&&id(e.move)){
        // The explicit earlier actor/species log is evidence of execution,
        // even if missing snapshot evidence precludes tracking restrictions.
        if(!moves.has(key))moves.set(key,new Map());
        moves.get(key).set(id(e.move),e.move);
        const r=record(s,name),mid=id(e.move);
        if(r&&id(slots.get(s))===id(name)){
          if(mid==="imprison")r.entry_restrictions.add("Imprison");
          if(mid==="ingrain")r.entry_restrictions.add("Ingrain");
          if(mid==="fairylock")fairyLockAttempt=t.turn;
        }
        if(validSlot(e.target_slot)&&e.target_slot.slice(0,2)!==side){
          const tn=slots.get(e.target_slot),target=tn&&record(e.target_slot,tn);
          if(target&&(LOCKS.has(mid)||mid==="taunt"||TRAPS.has(mid)))target.suspects.add(mid);
        }
      }
    }
  }
  const completePrefix=earlier.length===turnNo-1&&earlier.every((p,i)=>p.turn===i+1);
  const firstEntry=completePrefix&&earlier.every(p=>p.start&&typeof p.start==="object"&&Array.isArray(p.events))?
    provedPriorEntrants(earlier.at(-1)):new Map();
  return {moves,roster,slots,unstable,unsafeSides,earlier_count:earlier.length,completePrefix,fairyLockAttempt,firstEntry};
}
function buildActionEvidence(turn,sheets,imported,perspective,priorTurns=[]){
  const unavailable=reason=>({available:false,mode:MODE,assumptions:ASSUMPTIONS,actors:[],reason});
  if(!SIDES.includes(perspective)||!Number.isInteger(turn?.turn)||turn.turn<1||
    !turn?.start||typeof turn.start!=="object"||!turn.start_context)return unavailable("No aligned turn-start evidence.");
  if(!(imported instanceof Map)||SIDES.some(s=>members(sheets,s).length>LIMITS.team_members))
    return unavailable("Roster evidence outside the bounded team shape.");
  const history=buildHistory(priorTurns,turn.turn);
  if(history.error)return unavailable(history.error);
  const start=Object.entries(turn.start).filter(([s,m])=>validSlot(s)&&activeLiving(m));
  const context=turn.start_context;
  const evidence=start.map(([slot,mon])=>({slot,mon,dex:gen.species.get(id(mon.species)),
    state:setEvidence(mon,slot.slice(0,2),sheets,imported,perspective)})).sort(actorOrder);
  const activeIds=new Set(Object.entries(turn.start).filter(([s,m])=>validSlot(s)&&id(m?.species))
    .map(([s,m])=>identity(s.slice(0,2),m.species)));
  const actors=[],result={available:false,mode:MODE,assumptions:ASSUMPTIONS,actors};
  const {captureOpening,cleanOpening}=require("./neutral_opening.cjs");
  const opening=captureOpening(turn,result,sheets);
  const seedBombOpening=opening&&evidence.length===4&&cleanOpening(turn,evidence.map(a=>a.state))&&
    evidence.every(a=>knownLiving(a.mon)&&!a.state.set&&a.state.sheet?.ability==null&&a.state.sheet?.item==null);
  for(const a of evidence){
    const {slot,mon,state}=a,side=slot.slice(0,2),key=identity(side,mon.species),opposing=evidence.filter(x=>!x.slot.startsWith(side));
    // Flower Veil protects its side's Grass targets against stat drops, not
    // just the bearer. See https://www.smogon.com/dex/champions/pokemon/florges/.
    // Do not infer unobserved abilities or preview-only reserve participation.
    // A known Grass reserve in the earlier stable roster can enter a different
    // slot while the known living protector remains active; such a profile is
    // conservatively omitted even when the current target is not Grass.
    const protectors=opposing.filter(x=>knownLiving(x.mon)&&id(x.state.ability)==="flowerveil"&&x.state.ability_source!=="uncertain");
    const other=side==="p1"?"p2":"p1",opponentStableSeen=[...history.roster.keys()].filter(k=>k.startsWith(other+":")&&!history.unstable.has(k)).length;
    const possibleGrassReserve=protectors.length>0&&history.completePrefix&&opponentStableSeen<=4&&!history.unsafeSides.has(other)&&
      [...history.roster].some(([rkey,r])=>rkey.startsWith(other+":")&&!activeIds.has(rkey)&&!history.unstable.has(rkey)&&
        r.benched&&knownLiving(r)&&gen.species.get(id(r.species))?.types?.includes("Grass")&&
        (!members(sheets,other).length||uniqueMember(sheets,other,r.species)));
    const flowerVeilMayProtect=target=>protectors.length>0&&
      (!Array.isArray(target.dex?.types)||target.dex.types.includes("Grass")||
       possibleGrassReserve&&protectors.some(p=>p.slot!==target.slot));
    // Known Electric immunity/redirection/Charge on an eligible reserve can
    // enter after a hypothetical switch. Do not infer unknown reserve abilities.
    const ELECTROWEB_RESERVE_EFFECTS=new Set(["lightningrod","motordrive","voltabsorb","electromorphosis"]);
    const reserveElectricEffect=species=>{
      // Sticky observed evidence: a later label cannot clear an earlier known
      // Electric conflict or certify the reserve's return-state ability.
      let uncertain=false,changed=false;const known=new Set();
      const remember=abilityName=>{
        const ability=id(abilityName);
        if(!ability||!gen.abilities.get(ability)){uncertain=true;return;}
        if([...known].some(prev=>prev!==ability))changed=true;
        known.add(ability);
      };
      const sheetAbility=gen.abilities.get(id(uniqueMember(sheets,other,species)?.ability))?.name;
      if(sheetAbility)remember(sheetAbility);
      for(const prior of priorTurns){
        if(!Number.isInteger(prior?.turn)||prior.turn<1||prior.turn>=turn.turn)continue;
        if(prior.start&&typeof prior.start==="object"){
          for(const [slot,mon] of Object.entries(prior.start)){
            if(!validSlot(slot)||!slot.startsWith(other)||id(mon?.species)!==id(species))continue;
            if(mon.observed?.ability_uncertain)uncertain=true;
            else if(mon.observed?.ability)remember(mon.observed.ability);
          }
        }
        if(!Array.isArray(prior.events))continue;
        for(const event of prior.events){
          if(event?.kind==="form_change"&&validSlot(event.slot)&&event.slot.startsWith(other)&&
            id(event.species)===id(species)){uncertain=true;continue;}
          if(event?.kind==="ability_uncertain"){
            if(event.ability_unresolved===true||validSlot(event.slot)&&event.slot.startsWith(other)&&
              (!event.species||id(event.species)===id(species)))uncertain=true;
            continue;
          }
          if(event?.kind!=="public_reveal"||event.reveal_type!=="ability")continue;
          if(event.ability_unresolved===true||!validSlot(event.slot)||!event.slot.startsWith(other)||
            !event.species||!event.ability){
            if(!validSlot(event?.slot)||event.slot.startsWith(other))uncertain=true;
            continue;
          }
          if(id(event.species)!==id(species))continue;
          remember(event.ability);
        }
      }
      return {uncertain:uncertain||changed,known};
    };
    const electrowebReserveBlocked=history.completePrefix&&opponentStableSeen<=4&&!history.unsafeSides.has(other)&&
      [...history.roster].some(([rkey,r])=>{
        if(!rkey.startsWith(other+":")||activeIds.has(rkey)||history.unstable.has(rkey)||
          !r.benched||!knownLiving(r)||!gen.species.get(id(r.species))||
          members(sheets,other).length&&!uniqueMember(sheets,other,r.species))return false;
        const evidence=reserveElectricEffect(r.species);
        return evidence.uncertain||[...evidence.known].some(ability=>ELECTROWEB_RESERVE_EFFECTS.has(ability));
      });
    // Physical Rock Tomb can hit a switched-in reserve. Known Weak Armor,
    // Stamina, Clear Body-style prevention, Competitive/White Herb and related
    // effects change Speed or later Defense and are not simulated. Unknown
    // abilities/items stay a neutral hypothetical assumption, not inferred.
    const ROCK_TOMB_CONFLICT_ABILITIES=new Set(["clearbody","whitesmoke","fullmetalbody","mirrorarmor","contrary","simple",
      "defiant","competitive","shielddust","weakarmor","stamina"]);
    const ROCK_TOMB_CONFLICT_ITEMS=new Set(["clearamulet","whiteherb","ejectpack","covertcloak"]);
    const reserveRockTombEffect=species=>{
      let uncertain=false,changed=false;const abilities=new Set(),items=new Set();
      const rememberAbility=abilityName=>{
        const ability=id(abilityName);
        if(!ability||!gen.abilities.get(ability)){uncertain=true;return;}
        if([...abilities].some(prev=>prev!==ability))changed=true;
        abilities.add(ability);
      };
      const rememberItem=itemName=>{
        const item=id(itemName);
        if(!item)return;
        if(!gen.items.get(item)){uncertain=true;return;}
        if([...items].some(prev=>prev!==item))changed=true;
        items.add(item);
      };
      const sheet=uniqueMember(sheets,other,species);
      const sheetAbility=gen.abilities.get(id(sheet?.ability))?.name;
      if(sheetAbility)rememberAbility(sheetAbility);
      if(sheet?.item)rememberItem(sheet.item);
      for(const prior of priorTurns){
        if(!Number.isInteger(prior?.turn)||prior.turn<1||prior.turn>=turn.turn)continue;
        if(prior.start&&typeof prior.start==="object"){
          for(const [slot,mon] of Object.entries(prior.start)){
            if(!validSlot(slot)||!slot.startsWith(other)||id(mon?.species)!==id(species))continue;
            if(mon.observed?.ability_uncertain)uncertain=true;
            else if(mon.observed?.ability)rememberAbility(mon.observed.ability);
            if(mon.observed?.item_uncertain)uncertain=true;
            else if(mon.observed?.item)rememberItem(mon.observed.item);
          }
        }
        if(!Array.isArray(prior.events))continue;
        for(const event of prior.events){
          if(event?.kind==="form_change"&&validSlot(event.slot)&&event.slot.startsWith(other)&&
            id(event.species)===id(species)){uncertain=true;continue;}
          if(event?.kind==="ability_uncertain"){
            if(event.ability_unresolved===true||validSlot(event.slot)&&event.slot.startsWith(other)&&
              (!event.species||id(event.species)===id(species)))uncertain=true;
            continue;
          }
          if(event?.kind==="item_uncertain"){
            if(event.item_unresolved===true||validSlot(event.slot)&&event.slot.startsWith(other)&&
              (!event.species||id(event.species)===id(species)))uncertain=true;
            continue;
          }
          if(event?.kind==="public_reveal"&&(event.reveal_type==="item"||event.reveal_type==="enditem")){
            if(event.item_unresolved===true||!validSlot(event.slot)||!event.slot.startsWith(other)||
              !event.species||event.reveal_type==="item"&&!event.item){
              if(!validSlot(event?.slot)||event.slot.startsWith(other))uncertain=true;
              continue;
            }
            if(id(event.species)!==id(species))continue;
            if(event.reveal_type==="enditem"||event.item_lost===true||!event.item){uncertain=true;changed=true;continue;}
            rememberItem(event.item);
            continue;
          }
          if(event?.kind!=="public_reveal"||event.reveal_type!=="ability")continue;
          if(event.ability_unresolved===true||!validSlot(event.slot)||!event.slot.startsWith(other)||
            !event.species||!event.ability){
            if(!validSlot(event?.slot)||event.slot.startsWith(other))uncertain=true;
            continue;
          }
          if(id(event.species)!==id(species))continue;
          rememberAbility(event.ability);
        }
      }
      return {uncertain:uncertain||changed,abilities,items};
    };
    const rockTombReserveBlocked=history.completePrefix&&opponentStableSeen<=4&&!history.unsafeSides.has(other)&&
      [...history.roster].some(([rkey,r])=>{
        if(!rkey.startsWith(other+":")||activeIds.has(rkey)||history.unstable.has(rkey)||
          !r.benched||!knownLiving(r)||!gen.species.get(id(r.species))||
          members(sheets,other).length&&!uniqueMember(sheets,other,r.species))return false;
        const evidence=reserveRockTombEffect(r.species);
        return evidence.uncertain||[...evidence.abilities].some(ability=>ROCK_TOMB_CONFLICT_ABILITIES.has(ability))||
          [...evidence.items].some(item=>ROCK_TOMB_CONFLICT_ITEMS.has(item));
      });
    // Special Ground Mud Shot can hit a switched-in reserve. Known Levitate,
    // Earth Eater, Air Balloon, Assault Vest, Stamina, Friend Guard, Berserk,
    // Disguise, Shuca Berry, Focus Sash and related Ground, special-damage,
    // survival or stage-prevention effects are not simulated.
    // Weak Armor is physical-only and is not a Mud Shot conflict. Unknown
    // abilities/items stay a neutral hypothetical assumption, not inferred.
    const MUD_SHOT_CONFLICT_ABILITIES=new Set(["clearbody","whitesmoke","fullmetalbody","mirrorarmor","contrary","simple",
      "defiant","competitive","shielddust","stamina","levitate","eartheater","wellbakedbody","icescales","filter",
      "solidrock","prismarmor","multiscale","friendguard","sandspit","seedsower","berserk","disguise"]);
    const MUD_SHOT_CONFLICT_ITEMS=new Set(["clearamulet","whiteherb","ejectpack","covertcloak","airballoon","assaultvest",
      "shucaberry","focussash"]);
    const mudShotReserveBlocked=history.completePrefix&&opponentStableSeen<=4&&!history.unsafeSides.has(other)&&
      [...history.roster].some(([rkey,r])=>{
        if(!rkey.startsWith(other+":")||activeIds.has(rkey)||history.unstable.has(rkey)||
          !r.benched||!knownLiving(r)||!gen.species.get(id(r.species))||
          members(sheets,other).length&&!uniqueMember(sheets,other,r.species))return false;
        const evidence=reserveRockTombEffect(r.species);
        return evidence.uncertain||[...evidence.abilities].some(ability=>MUD_SHOT_CONFLICT_ABILITIES.has(ability))||
          [...evidence.items].some(item=>MUD_SHOT_CONFLICT_ITEMS.has(item));
      });
    const mudShotFriendGuard=opposing.some(x=>knownLiving(x.mon)&&id(x.state?.ability)==="friendguard"&&x.state?.ability_source!=="uncertain");
    const seen=history.moves.get(key)||new Map(),record=history.roster.get(key);
    const ambiguous=history.unstable.has(key)||evidence.filter(x=>x.slot.startsWith(side)&&id(x.mon.species)===id(mon.species)).length!==1||
      members(sheets,side).filter(x=>id(x?.species)===id(mon.species)).length>1;
    const known=new Map();
    for(const [items,source] of [[state.set?.moves,"imported team"],[state.sheet?.moves,"team sheet"],[[...seen.values()],"earlier observed"]]){
      for(const name of Array.isArray(items)?items:[])if(id(name)&&!known.has(id(name)))known.set(id(name),{name,source});
      // Four validated imported/sheet moves are the authoritative reported set.
      if(known.size===4&&source!=="earlier observed")break;
    }
    const actions=[],unsupported_moves=[],reserve_evidence=[];
    const ownItem=id(state.item),ownAbility=id(state.ability);
    const magic=context.field_effects?.includes("Magic Room");
    const itemDisabled=magic||ownAbility==="klutz";
    const actorReasons=[];
    const contextIncomplete=context.mechanics_context_complete===false;
    if(contextIncomplete)actorReasons.push("Recorded persistent-effect context is incomplete; move and switch comparisons are withheld.");
    if(!a.dex||ambiguous)actorReasons.push("Actor identity or pinned species data is uncertain.");
    if(known.size>4)actorReasons.push("More than four distinct move candidates indicate possible copied or changed moves.");
    if(state.item_source==="uncertain"||state.ability_source==="uncertain")actorReasons.push("Current held-item or ability evidence is uncertain.");
    if(ownItem&& !gen.items.get(ownItem))actorReasons.push("Reported current item is not recognized.");
    if(ownAbility&& !gen.abilities.get(ownAbility))actorReasons.push("Reported current ability is not recognized.");
    if(CHOICE.has(ownItem))actorReasons.push("A reported Choice item may lock the holder into another move; current lock and reset state are not reconstructed.");
    if(["slp","frz"].includes(mon.status))actorReasons.push("Recorded sleep/freeze may prevent execution; wake/thaw timing is unknown.");
    if(mon.status!=null&&mon.status!==""&&!["brn","psn","tox","slp","frz","par"].includes(mon.status))
      actorReasons.push("Unrecognized recorded status; conditional action evidence is withheld.");
    if(record&&[...record.suspects].some(m=>LOCKS.has(m)))
      actorReasons.push("Earlier directed Encore/Disable/Torment attempt may restrict moves; duration and success are unknown.");
    if(opposing.some(x=>history.roster.get(identity(x.slot.slice(0,2),x.mon.species))?.entry_restrictions.has("Imprison")))
      actorReasons.push("Earlier Imprison attempt by an active opponent may restrict moves.");
    const general=["PP and current selectable move list are not reconstructed."];
    if(mon.status==="par")general.push("Recorded paralysis: neutral non-switch action may proceed or be interrupted; no branch odds asserted.");
    if(state.item==null)general.push("Unknown held item is treated as absent for this hypothetical scenario; actual Choice/Assault Vest restrictions may differ.");
    if(state.ability==null)general.push("Unknown ability is treated as neutral for this hypothetical scenario.");
    const offered=[...known.entries()].slice(0,LIMITS.moves_per_actor);
    for(const [mid,k] of offered){
      const md=gen.moves.get(mid),protect=mid==="protect",icy=NEUTRAL_SPEED_SPREAD.has(mid),tomb=mid==="rocktomb",shot=mid==="mudshot",speedDirect=tomb||shot,spread=JOINT_SPREAD.has(mid)||icy,fakeOut=mid==="fakeout",feint=mid==="feint",helpingHand=mid==="helpinghand",tailwind=mid==="tailwind",scary=mid==="scaryface",wideGuard=mid==="wideguard",quickGuard=mid==="quickguard",sideGuard=wideGuard||quickGuard;
      const speedDropName=icy||speedDirect?(md?.name||k.name):null;
      if(!protect&&!JOINT_DIRECT.has(mid)&&!NEUTRAL_DIRECT.has(mid)&&!spread&&!speedDirect&&!fakeOut&&!feint&&!helpingHand&&!tailwind&&!scary&&!sideGuard){
        unsupported_moves.push({move:k.name,source:k.source,reason:"Outside the fixed-hit direct-attack/Protect/Feint/Helping Hand/Tailwind/Scary Face/Icy Wind/Electroweb/Rock Tomb/Mud Shot/Wide Guard/Quick Guard allowlist."});continue;
      }
      const allies=helpingHand?evidence.filter(x=>x.slot!==slot&&x.slot.startsWith(side)&&knownLiving(x.mon)):[];
      if(helpingHand&&(!knownLiving(mon)||allies.length!==1)){
        unsupported_moves.push({move:k.name,source:k.source,reason:"Helping Hand requires exactly one known living adjacent partner."});continue;
      }
      const firstEntry=fakeOut&&knownLiving(mon)&&(turn.turn===1?"opening":
        history.completePrefix&&!ambiguous&&!history.unsafeSides.has(side)&&id(history.firstEntry.get(slot))===id(mon.species)&&
        id(history.slots.get(slot))===id(mon.species)&&knownLiving(record)?"recorded replacement":null);
      const reasons=[...actorReasons];
      let blocked=false;
      if(!md)reasons.push("Move is absent from the pinned Champions data.");
      if(fakeOut&&!firstEntry)reasons.push("Fake Out first-action entry eligibility is not established by a living opening actor or proven prior switch-in.");
      if((protect||helpingHand||tailwind||scary||sideGuard)&&ownItem==="assaultvest"&&!itemDisabled&&!contextIncomplete){
        const name=protect?"Protect":helpingHand?"Helping Hand":tailwind?"Tailwind":scary?"Scary Face":wideGuard?"Wide Guard":"Quick Guard";
        if(state.ability&&state.ability_source!=="uncertain"){blocked=true;reasons.push("Reported active Assault Vest prevents selecting "+name+".");}
        else reasons.push("Assault Vest may prevent "+name+"; ability/item suppression is unresolved.");
      }
      if((protect||helpingHand||tailwind||scary||sideGuard)&&record?.suspects.has("taunt"))reasons.push("Earlier directed Taunt attempt may prevent "+(protect?"Protect":helpingHand?"Helping Hand":tailwind?"Tailwind":scary?"Scary Face":wideGuard?"Wide Guard":"Quick Guard")+"; success/duration are unknown.");
      if(k.source==="earlier observed")reasons.push(...(seen.size>4?["Earlier executed moves exceed a normal four-move set."]:[]));
      const detail=priorityDetail(md,mon,a.dex,state,context,evidence);
      if(NEUTRAL_DIRECT.has(mid)&&(!verifiedNeutralDirect(md)||detail.base!==0||detail.effective!==0))
        reasons.push("Neutral "+k.name+" requires the pinned move metadata and ordinary priority.");
      const weatherBall=mid==="weatherball"?neutralWeatherBall(context.weather):null;
      if(mid==="seedbomb"&&!seedBombOpening)
        reasons.push("Seed Bomb requires an uninterrupted neutral opening with no indicated ability or item effects.");
      if(mid==="weatherball"&&!weatherBall)reasons.push("Weather Ball requires a verified pre-turn ordinary Champions weather state.");
      if(feint&&(md?.breaksProtect!==true||detail.base!==2||detail.effective!==2))
        reasons.push("Neutral Feint requires verified protection-breaking priority +2.");
      if(icy&&(!verifiedNeutralSpeedSpread(md)||detail.base!==0||detail.effective!==0))
        reasons.push("Neutral "+speedDropName+" requires pinned spread damage metadata and ordinary priority.");
      if(icy&&(!knownLiving(mon)||!Number.isInteger(mon.boosts?.spe)||Math.abs(mon.boosts.spe)>6||mon.boosts?.accuracy!==0))
        reasons.push(speedDropName+" requires living actor, known Speed stage and zero accuracy stage.");
      if(icy&&ownAbility==="sheerforce")reasons.push(speedDropName+" user secondary-effect suppression is not simulated.");
      if(speedDirect&&(!verifiedNeutralSpeedDirect(md)||detail.base!==0||detail.effective!==0))
        reasons.push("Neutral "+speedDropName+" requires pinned direct damage metadata and ordinary priority.");
      if(speedDirect&&(!knownLiving(mon)||!Number.isInteger(mon.boosts?.spe)||Math.abs(mon.boosts.spe)>6||mon.boosts?.accuracy!==0))
        reasons.push(speedDropName+" requires living actor, known Speed stage and zero accuracy stage.");
      if(speedDirect&&ownAbility==="sheerforce")reasons.push(speedDropName+" user secondary-effect suppression is not simulated.");
      if(scary&&(!md||md.category!=="Status"||md.type!=="Normal"||md.basePower!==0||detail.base!==0||detail.effective!==0))
        reasons.push("Neutral Scary Face requires pinned status metadata and ordinary priority.");
      if(scary&&(!knownLiving(mon)||!Number.isInteger(mon.boosts?.spe)||Math.abs(mon.boosts.spe)>6||mon.boosts?.accuracy!==0))
        reasons.push("Scary Face requires living actor, known Speed stage and zero accuracy stage.");
      if(mid==="grassyglide"&&![0,1].includes(detail.effective))
        reasons.push("Grassy Glide priority is unresolved because terrain or user grounding is uncertain.");
      // Tailwind affects the user's side, not an individual target. The neutral
      // dynamic-order engine supports only the ordinary priority-0 branch.
      if(tailwind){
        if(!knownLiving(mon))reasons.push("Tailwind requires a known living actor.");
        if(!Array.isArray(context.field_effects)||!Array.isArray(context.side_effects?.[side]))
          reasons.push("Tailwind side/field context is incomplete.");
        else if(context.side_effects[side].includes("Tailwind"))
          reasons.push("Tailwind is already recorded active on this side; refresh/duration is not simulated.");
        if(detail.base!==0||detail.effective!==0)
          reasons.push("Neutral Tailwind requires an ordinary priority-0 bracket; reported, unknown or suppressed ability modifiers are not simulated.");
        actions.push({kind:"support",move:md?.name||k.name,target_side:side,source:k.source,
          status:contextIncomplete?"unsupported":blocked?"blocked":reasons.length?"unsupported":"conditional",
          reasons:reasons.concat(general,["Neutral Tailwind: if executed, doubles effective speed for remaining unacted allies this turn; duration and subsequent turns are not simulated."])});
        continue;
      }
      if(sideGuard){
        const guardName=wideGuard?"Wide Guard":"Quick Guard";
        if(!knownLiving(mon)||!Array.isArray(context.field_effects)||!Array.isArray(context.side_effects?.[side]))
          reasons.push(guardName+" requires complete living actor and side context.");
        if(detail.base!==3||detail.effective!==3)
          reasons.push("Neutral "+guardName+" requires base priority +3; ability modifiers are not simulated.");
        actions.push({kind:"support",move:md?.name||k.name,target_side:side,source:k.source,
          status:contextIncomplete?"unsupported":blocked?"blocked":reasons.length?"unsupported":"conditional",
          reasons:reasons.concat(general,["Neutral "+guardName+": if executed, shields the side from supported "+(wideGuard?"spread attacks for this turn, not direct attacks.":"positive-priority attacks for this turn, not ordinary attacks.")+" Last-action or duplicate activation does not create additional protection."])});
        continue;
      }
      // Spread attacks are one action against all current opposing occupants,
      // not one selectable move per target. No priority-modifying spread moves
      // are supported; any uncertain/blocked target prevents this comparison.
      if(spread){
        const local=[...reasons];let definitelyBlocked=blocked;
        if(md?.target!=="allAdjacentFoes")local.push("Pinned targeting differs from the opponent-only spread allowlist.");
        if(!contextIncomplete)for(const target of opposing){
          if(icy&&(!knownLiving(target.mon)||!Number.isInteger(target.mon.boosts?.spe)||Math.abs(target.mon.boosts.spe)>6||target.mon.boosts?.evasion!==0))
            local.push(speedDropName+" requires living targets, known Speed stages and zero evasion stages.");
          if(icy&&flowerVeilMayProtect(target))
            local.push("Known opposing Flower Veil may protect a Grass target or previously observed Grass switch recipient; Speed drop is withheld.");
          if(icy&&(target.state?.ability_source==="uncertain"||target.state?.item_source==="uncertain"||
            ["clearbody","whitesmoke","fullmetalbody","mirrorarmor","contrary","simple","defiant","competitive","shielddust",
              ...(mid==="icywind"?["windrider","windpower"]:["lightningrod","motordrive","voltabsorb","electromorphosis"])].includes(id(target.state?.ability))||
            ["clearamulet","whiteherb","ejectpack","covertcloak"].includes(id(target.state?.item))))
            local.push(speedDropName+" target stat-drop prevention, immunity, reflection or triggered effects are not simulated.");
          if(mid==="electroweb"&&electrowebReserveBlocked)
            local.push("Electroweb known eligible reserve Electric immunity, redirection, Charge or uncertain ability is not simulated.");
          const prevention=priorityPrevention(md,detail,a,target,context,evidence,true);
          if(prevention.status==="blocked"){definitelyBlocked=true;local.push(...prevention.reasons);}
          else if(prevention.status==="uncertain")local.push(...prevention.reasons);
        }
        if(opposing.length)actions.push({kind:"attack",move:md?.name||k.name,target_slots:opposing.map(t=>t.slot).sort(),source:k.source,
          ...(icy&&detail.effective===0?{conditional_priority:0}:{}),
          status:contextIncomplete?"unsupported":definitelyBlocked?"blocked":local.length?"unsupported":"conditional",
          reasons:local.concat(general,["Conditional opponent-only spread attack."],
            icy?["Neutral "+speedDropName+": each positive hit on a surviving opposing recipient necessarily lowers Speed by one stage (minimum -6); miss/protection/no-damage outcomes do not drop Speed. No item/ability effect or branch odds are modeled."]:[],
            SPREAD_NO_SECONDARY.has(mid)?["Conditional no-secondary-effect branch; outcomes with a triggered effect are not evaluated."]:[])});
        continue;
      }
      for(const target of protect?[a]:helpingHand?allies:opposing){
        const local=[...reasons];let definitelyBlocked=blocked;
        if(scary&&(!knownLiving(target.mon)||!Number.isInteger(target.mon.boosts?.spe)||Math.abs(target.mon.boosts.spe)>6||target.mon.boosts?.evasion!==0))
          local.push("Scary Face requires living target, known Speed stage and zero evasion stage.");
        if(scary&&flowerVeilMayProtect(target))
          local.push("Known opposing Flower Veil may protect a Grass target or previously observed Grass switch recipient; Speed drop is withheld.");
        if(scary&&(target.state?.ability_source==="uncertain"||["goodasgold","magicbounce","clearbody","whitesmoke","fullmetalbody","mirrorarmor","contrary","simple","defiant","competitive"].includes(id(target.state?.ability))||["clearamulet","whiteherb","ejectpack"].includes(id(target.state?.item))))
          local.push("Scary Face target stat-drop prevention, reflection or triggered effects are not simulated.");
        if(speedDirect&&(!knownLiving(target.mon)||!Number.isInteger(target.mon.boosts?.spe)||Math.abs(target.mon.boosts.spe)>6||target.mon.boosts?.evasion!==0))
          local.push(speedDropName+" requires living target, known Speed stage and zero evasion stage.");
        if(speedDirect&&flowerVeilMayProtect(target))
          local.push("Known opposing Flower Veil may protect a Grass target or previously observed Grass switch recipient; Speed drop is withheld.");
        if(tomb&&(target.state?.ability_source==="uncertain"||target.state?.item_source==="uncertain"||
          ["clearbody","whitesmoke","fullmetalbody","mirrorarmor","contrary","simple","defiant","competitive","shielddust","weakarmor","stamina"].includes(id(target.state?.ability))||
          ["clearamulet","whiteherb","ejectpack","covertcloak"].includes(id(target.state?.item))))
          local.push("Rock Tomb target stat-drop prevention, immunity, reflection or triggered effects are not simulated.");
        if(tomb&&rockTombReserveBlocked)
          local.push("Rock Tomb known eligible reserve Weak Armor, stat-drop prevention, reflection, item or uncertain ability/item is not simulated.");
        if(shot&&(target.state?.ability_source==="uncertain"||target.state?.item_source==="uncertain"||
          MUD_SHOT_CONFLICT_ABILITIES.has(id(target.state?.ability))||
          MUD_SHOT_CONFLICT_ITEMS.has(id(target.state?.item))))
          local.push("Mud Shot target stat-drop prevention, Ground immunity, special-damage, reflection or triggered effects are not simulated.");
        if(shot&&mudShotFriendGuard)
          local.push("Mud Shot known Friend Guard special-damage reduction is not simulated.");
        if(shot&&mudShotReserveBlocked)
          local.push("Mud Shot known eligible reserve Ground immunity, special-damage, stat-drop prevention, reflection, item or uncertain ability/item is not simulated.");
        if(helpingHand&&(target.state?.ability_source==="uncertain"||id(target.state?.ability)==="goodasgold"||
           evidence.some(x=>id(x.state?.ability)==="neutralizinggas")))
          local.push("Helping Hand target status-move immunity or suppression is unresolved.");
        if(!protect&&!helpingHand&&!contextIncomplete){
          const prevention=priorityPrevention(md,detail,a,target,context,evidence,true);
          if(prevention.status==="blocked"){definitelyBlocked=true;local.push(...prevention.reasons);}
          else if(prevention.status==="uncertain")local.push(...prevention.reasons);
        }
        actions.push({kind:protect?"protect":helpingHand||scary?"support":"attack",move:md?.name||k.name,target_slot:target.slot,source:k.source,
          ...((mid==="grassyglide"&&[0,1].includes(detail.effective)||scary&&detail.effective===0||(speedDirect||mid==="seedbomb")&&detail.effective===0)?{conditional_priority:detail.effective}:{}),
          ...(firstEntry?{first_action_entry:true,entry_evidence:firstEntry,entry_turn:turn.turn,conditional_flinch:true,
            ...(firstEntry==="opening"?{opening_entry:true}:{})}:{}),
          status:contextIncomplete?"unsupported":definitelyBlocked?"blocked":local.length?"unsupported":"conditional",
          reasons:local.concat(general,
            firstEntry?["First-action-entry Fake Out ("+firstEntry+"): conditional flinch if a positive hit reaches an unprotected target without flinch immunity; actual item/ability immunity is not simulated."]:[],
            scary?["Neutral Scary Face: opposing-only ordinary priority 0, lowers Speed by two stages if it reaches a living unprotected target; zero accuracy/evasion stages, no item/ability effects."]:[],
            tomb?["Neutral Rock Tomb: 60 BP Rock Physical, 95% accuracy, ordinary priority 0. A positive hit on a surviving unprotected recipient necessarily lowers Speed by one stage (minimum -6); miss/protection/no-damage outcomes do not drop Speed. No item/ability effect or branch odds are modeled."]:[],
            shot?["Neutral Mud Shot: 55 BP Ground Special, 95% accuracy, ordinary priority 0. A positive hit on a surviving unprotected recipient necessarily lowers Speed by one stage (minimum -6); miss/protection/immunity/no-damage outcomes do not drop Speed. No item/ability effect or branch odds are modeled."]:[],
            helpingHand?["Neutral Helping Hand: conditional 1.5× ally attack-power modifier only if it executes before that ally's supported attack; no boost if ally switches, protects or uses support. Ability effects are not simulated."]:[],
            NO_SECONDARY.has(mid)?["Conditional no-secondary-effect branch; outcomes with a triggered effect are not evaluated."]:[],
            mid==="seedbomb"?["Neutral Seed Bomb: one opposing target, physical Grass, 80 BP, priority 0, 100% accuracy at zero stages. Protect applies. Assumes no items or abilities, including Bulletproof and Sap Sipper."]:[],
            mid==="freezedry"?["Neutral Freeze-Dry: 70 BP Ice Special, super effective against Water typing rather than resisted; other typing combines normally. No freeze secondary in Champions. Imported builds and standalone opponent sensitivity are withheld."]:[],
            weatherBall?["Neutral Weather Ball: "+weatherBall.type+" / "+weatherBall.power+" base power under fixed pre-turn weather, with no items, abilities or weather changes. Imported builds and separate opponent sensitivity are withheld."]:[],
            mid==="psyshock"?["Neutral Psyshock: a Special attack using the recipient's hypothetical Defense stat and recorded Defense stage, not Special Defense. Light Screen (not Reflect) applies; no physical burn modifier. Imported builds and separate opponent sensitivity are withheld."]:[],
            mid==="foulplay"?["Neutral Foul Play: pinned calculator uses the opposing recipient's hypothetical Attack stat with its recorded Attack stage, and the user's burn. Imported builds and separate opponent sensitivity are withheld."]:[],
            mid==="bodypress"?["Neutral Body Press: pinned calculator uses the user's recorded Defense stage and hypothetical neutral Defense stat; imported builds and separate opponent sensitivity are withheld."]:[],
            mid==="grassyglide"?["Grassy Glide priority uses pre-turn grounding and terrain; paired neutral scenarios require agreement with neutral typing."]:[],
            feint?["Neutral Feint: a positive hit bypasses and removes the target's modeled Protect and its side's Quick/Wide Guard for the remainder of this turn; immunity or prevented execution leaves protection intact."]:[])});
      }
    }
    // Switch evidence requires explicit earlier living switch-out, stable identity,
    // no later entry still active, and no preview-only or inferred reserve.
    const stableSeen=[...history.roster.keys()].filter(k=>k.startsWith(side+":")&&!history.unstable.has(k)).length;
    if(history.completePrefix&&stableSeen<=4&&!history.unsafeSides.has(side)&&!ambiguous){
      for(const [rkey,r] of history.roster){
        if(!rkey.startsWith(side+":")||activeIds.has(rkey)||history.unstable.has(rkey)||
           !r.benched||!knownLiving(r)||!gen.species.get(id(r.species))||
          (members(sheets,side).length&&!uniqueMember(sheets,side,r.species)))continue;
        const reason=[];
        if(contextIncomplete)reason.push("Recorded persistent-effect context is incomplete; move and switch comparisons are withheld.");
        if(record&&([...record.suspects].some(m=>TRAPS.has(m))||record.entry_restrictions.has("Ingrain")||
          record.entry_restrictions.has("Fairy Lock")))reason.push("Earlier trapping attempt may restrict switching; duration and success are unknown.");
        if(history.fairyLockAttempt===turn.turn-1)reason.push("Fairy Lock was attempted in the prior turn; current switching restriction is uncertain.");
        if(opposing.some(x=>id(x.state.ability)==="shadowtag"||id(x.state.ability)==="arenatrap"||id(x.state.ability)==="magnetpull"))
          reason.push("Reported opposing trapping ability may restrict this switch; bypass conditions are not reconstructed.");
        reserve_evidence.push({species:r.species,hp_fraction:r.hp_fraction,last_seen_turn:r.last_seen_turn,switched_out_turn:r.switched_out_turn,
          ...(r.status===undefined?{}:{last_known_status:r.status}),source:"earlier observed reserve"});
        actions.push({kind:"switch",entrant_species:r.species,source:"earlier observed reserve",
          status:reason.length?"unsupported":"conditional",
          reasons:reason.concat(["Previously observed living reserve; current trapping, switch eligibility and effects on entry remain unknown."])});
      }
    }
    actors.push({slot,species:mon.species,actions,unsupported_moves,reserve_evidence,
      item_source:state.item_source,ability_source:state.ability_source,
      ...(reserve_evidence.length?{}:{reserve_reason:"No previously entered, observed living, identity-stable reserve can be established."})});
  }
  result.available=actors.some(a=>a.actions.some(x=>x.status==="conditional"));
  if(!result.available)result.reason="No bounded conditional candidates are supported by the available pre-turn evidence.";
  return result;
}
module.exports={buildActionEvidence,MODE};

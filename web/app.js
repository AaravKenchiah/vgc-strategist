"use strict";
const $ = id => document.getElementById(id);
const syntheticPreview = document.body?.dataset?.preview === "synthetic";
if(syntheticPreview){
  $("new-replay").textContent = "Example options";
  $("preview-privacy").hidden = false;
  $("upload").setAttribute("aria-describedby","preview-privacy");
}
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
const percent = x => typeof x === "number" ? (x * 100).toFixed(1) + "%" : "—";
const pp = x => (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x * 100).toFixed(1) + " pp";
const human = x => String(x).replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
let report = null, selected = 0, current = null, busy = false, pointsOnCanvas = [], largestDrop = null, roadmapButtons = new Map();
let playbackTimer = null, playbackSession = null, playbackFrame = null, playbackFinished = false;
let boardSlots = new Map(), playbackProjectile = null, activePlaybackEffect = null;
let boardViews = new Map(), boardPerspective = null;
let idleMotion = true;
const PLAYBACK_SLOTS=new Set(["p1a","p1b","p2a","p2b"]);
const PLAYBACK_EFFECTS=["battle-attack","battle-special","battle-hit","battle-faint","battle-entry","battle-heal","battle-move"];
const PLAYBACK_KINDS=new Set(["move","damage","heal","sethp","faint","entry","form_change","position_swap","status","signal","boost_change","weather","side_effect","field_effect"]);
const resultLabel = result => result === "win" ? "Victory" : result === "loss" ? "Defeat" : "Tie";
function setStatus(text, error = false) { $("status").textContent = text; $("status").classList.toggle("error", error); }
function loading(flag, reviewing = false) {
  busy = flag; $("analyze").disabled = flag; $("demo").disabled = flag;
  $("analyze-label").textContent=flag&&reviewing?"Analyzing…":"Analyze replay";
  document.querySelectorAll('input[name="side"],#file,#team-text,#team-file,#team-name,#team-select,#team-preview,#team-save,#team-delete,#team-clear').forEach(n => n.disabled = flag);
}
const getSide = () => document.querySelector('input[name="side"]:checked').value;
// File and example reads happen before the review locks the controls.
// Only the latest replay selection or request may complete that handoff.
let replayIntent = 0;
async function submitReplay(input) {
  if (busy || (syntheticPreview && !input.demo)) return;
  ++replayIntent; // includes perspective changes on an existing review
  // Disabling a focused form control can move focus to the document body.
  // Remember setup focus before loading so closing it cannot strand users.
  const setup=$("setup-disclosure"),setupFocus=document.activeElement,setupHadFocus=setup.contains(setupFocus);
  closeSpeciesStats();
  stopPlayback();
  loading(true,true); setStatus("Analyzing completed replay…");
  // A roster match belongs to a successful report and selected perspective.
  resetRosterBadge();
  try {
    const team = input.demo ? "" : $("team-text").value.trim();
    const body = JSON.stringify({side:getSide(), format:input.format, content:input.content,...(team?{team}:{})});
    if (new TextEncoder().encode(body).length > 8 * 1024 * 1024) throw new Error("Replay request exceeds the 8 MiB limit.");
    const response = await fetch("/api/review",{method:"POST",headers:{"Content-Type":"application/json"},body});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Review unavailable.");
    current = input;
    report = data;
    selected = 0;
    render(input.demo);
    const moveFocus=setup.contains(document.activeElement)||(setupHadFocus&&document.activeElement===document.body);
    setup.open=false;
    if(moveFocus)$("format").focus();
    setStatus(input.demo ? "Synthetic example loaded without your team." : data.mechanics?.team_matched ? "Replay analyzed. Imported roster matches the selected player. Verify this is the same team version." : "Replay analyzed.");
    if(data.mechanics?.team_matched)$("team-badge").textContent="Roster matched";
    else if(input.demo&&$("team-text").value?.trim())$("team-badge").textContent="Team not used in example";
  } catch (e) {
    rejectReplay(e instanceof Error ? e.message : "Review unavailable.");
  } finally {
    loading(false);
    if(!report&&setupHadFocus&&setupFocus.isConnected!==false&&document.activeElement===document.body)setupFocus.focus();
  }
}
function clearReplay(){
  closeSpeciesStats();
  stopPlayback();
  report = null; current = null; $("results").hidden = true; syncWorkspaceNav();
  resetRosterBadge();
}
function rejectReplay(message){
  clearReplay();
  setStatus(message,true);
}
// Perspective changes reanalyze current. Retire it when a replacement is
// chosen, before any new file contents are read or submitted.
if(!syntheticPreview)$("file").addEventListener("change",()=>{
  ++replayIntent;
  if(!$("file").files.length)return;
  clearReplay();
  setStatus("");
});
$("upload").addEventListener("submit",async e => {
  e.preventDefault();
  if(syntheticPreview)return;
  const intent=++replayIntent;
  const file = $("file").files[0];
  if (!file) {setStatus("Choose a completed replay file first.",true);return;}
  if (file.size > 8 * 1024 * 1024) {rejectReplay("Replay file exceeds the 8 MiB limit.");return;}
  const ext = file.name.toLowerCase().split(".").pop();
  const format = ext === "json" ? "json" : ["html","htm"].includes(ext) ? "html" : "log";
  try {
    const content=await file.text();
    if(intent===replayIntent&&$("file").files[0]===file)await submitReplay({format,content,demo:false});
  } catch {
    if(intent===replayIntent&&$("file").files[0]===file)rejectReplay("Could not read this file.");
  }
});
async function loadDemo(){
  if (busy) return;
  const intent=++replayIntent;
  try {
    const r=await fetch("/demo.log");
    if(intent!==replayIntent)return;
    if(!r.ok)throw new Error();
    const content=await r.text();
    if(intent!==replayIntent||busy)return;
    $("file").value="";
    await submitReplay({format:"log",content,demo:true});
  } catch {
    if(intent===replayIntent)setStatus("Example unavailable.",true);
  }
}
$("demo").addEventListener("click",loadDemo);
$("new-replay").addEventListener("click",()=>{
  closeSpeciesStats();
  stopPlayback();$("setup-disclosure").open=true;$(syntheticPreview?"demo":"file").focus();
});
// A separate, presentation-only frame. Never mutate the analysis report or
// infer damage from a move target. Unsupported interim facts remain unknown.
function copyPlaybackBoard(snapshot){
  return Object.fromEntries(Object.entries(snapshot||{}).filter(([slot,m])=>PLAYBACK_SLOTS.has(slot)&&m&&typeof m.species==="string").map(([slot,m])=>[slot,{...m,boosts:{}}]));
}
function syncPlaybackControls(){
  const last=selected===((report?.turns?.length||0)-1);
  const nextDisabled=!report?.turns?.length||playbackFinished||(last&&!!playbackSession);
  if(nextDisabled&&document.activeElement===$("next"))$("play-turns").focus({preventScroll:true});
  $("next").disabled=nextDisabled;
  const label=playbackFinished?"End of replay":last?"Play final turn":playbackSession?"Skip to next turn":"Play selected turn and advance";
  $("next").setAttribute("aria-label",label);
  $("next").setAttribute("title",label);
}
function playbackButton(playing){
  $("play-turns").setAttribute("aria-pressed",String(playing));
  const label=playing?"Pause turns":playbackFinished?"Replay from beginning":"Play turns";
  $("play-turns").setAttribute("aria-label",label);
  $("play-turns").setAttribute("title",label);
  syncPlaybackControls();
  $("play-turns").textContent=playing?"Ⅱ":"▶";
}
function clearPlaybackEffects(){
  if(playbackProjectile){playbackProjectile.remove();playbackProjectile=null;}
  if(activePlaybackEffect){
    const {card,effect}=activePlaybackEffect;
    card.className=card.className.split(/\s+/).filter(c=>!PLAYBACK_EFFECTS.includes(c)).join(" ");
    if(effect==="battle-attack"){
      card.style.removeProperty("--attack-x");card.style.removeProperty("--attack-y");
    }
    activePlaybackEffect=null;
  }
}
const reducedMotion=window.matchMedia?.("(prefers-reduced-motion: reduce)");
function syncIdleMotion(){
  const enabled=idleMotion&&!reducedMotion?.matches;
  $("boards").classList.toggle("idle-loop",enabled);
  $("boards").classList.toggle("motion-paused",!enabled);
  $("idle-motion").disabled=!!reducedMotion?.matches;
  $("idle-motion").setAttribute("aria-pressed",String(enabled));
  $("idle-motion").textContent=enabled?"Idle on":"Idle off";
}
reducedMotion?.addEventListener?.("change",syncIdleMotion);
$("idle-motion").addEventListener("click",()=>{idleMotion=!idleMotion;syncIdleMotion();});
syncIdleMotion();
// Type colors are illustrative visual cues for the catalog's nominal move
// type, not effective battle typing or evidence of a successful hit.
const PROJECTILE_COLORS=Object.freeze({Normal:"#ece0c7",Fire:"#ff983f",Water:"#60bce8",Electric:"#f6da58",Grass:"#9adb69",Ice:"#bcefff",Fighting:"#e19b78",Poison:"#c89ae9",Ground:"#cba66e",Flying:"#b9d1ff",Psychic:"#f7a7cf",Bug:"#c1d65e",Rock:"#d7b98b",Ghost:"#b9a0f4",Dragon:"#a9a3ff",Dark:"#9ea6c3",Steel:"#bccbd3",Fairy:"#ffaedb"});
function alignedMoveMetadata(event,row){
  return row&&row.slot===event.slot&&row.species===event.species&&row.move===event.move?row:null;
}
function explicitOpponentTarget(event,frame,metadata){
  const slot=event.target_slot;
  if(!PLAYBACK_SLOTS.has(slot)||slot.slice(0,2)===event.slot.slice(0,2)||!frame[slot]||frame[slot].fainted||frame[slot].hp_fraction===0)return null;
  // A spread or field move is shown as an in-place cast rather than inventing
  // where every projectile travels. A logged single target may still miss.
  if(metadata?.target_mode&&!["normal","adjacentFoe","any"].includes(metadata.target_mode))return null;
  return slot;
}
function spriteCenter(card){
  const r=(card.querySelector?.(".mon-sprite, .mon-emblem")||card).getBoundingClientRect();
  return {x:r.left+r.width/2,y:r.top+r.height/2};
}
function aimPlaybackEffect(card,targetSlot,effect,moveType){
  const target=boardSlots.get(targetSlot);
  if(!target)return;
  const from=spriteCenter(card),to=spriteCenter(target),dx=to.x-from.x,dy=to.y-from.y;
  const distance=Math.hypot(dx,dy);
  if(!Number.isFinite(distance)||distance<1)return;
  if(effect==="battle-attack"){
    const length=Math.min(42,distance*.22);
    card.style.setProperty("--attack-x",dx/distance*length+"px");
    card.style.setProperty("--attack-y",dy/distance*length+"px");
  }else if(effect==="battle-special"&&!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches){
    const board=$("boards"),area=board.getBoundingClientRect();
    if(!Number.isFinite(area.left)||!Number.isFinite(area.top))return;
    const projectile=el("span",undefined,"battle-projectile");
    projectile.setAttribute("aria-hidden","true");
    projectile.style.left=from.x-area.left+"px";
    projectile.style.top=from.y-area.top+"px";
    projectile.style.setProperty("--projectile-x",dx+"px");
    projectile.style.setProperty("--projectile-y",dy+"px");
    projectile.style.setProperty("--projectile-color",PROJECTILE_COLORS[moveType]||PROJECTILE_COLORS.Normal);
    board.append(projectile);playbackProjectile=projectile;
  }
}
function stopPlayback(restore=true){
  if(playbackTimer!==null){clearTimeout(playbackTimer);playbackTimer=null;}
  const hadFrame=!!playbackFrame;
  playbackSession=null;playbackFrame=null;playbackFinished=false;
  clearPlaybackEffects();playbackButton(false);
  $("battle-action").hidden=true;$("battle-action").textContent="";
  if(restore&&hadFrame&&report?.turns?.[selected]){
    const t=report.turns[selected];
    $("board-title").textContent="Before turn "+t.turn;
    $("turn-position").textContent="Turn "+t.turn+" · "+(selected+1)+" of "+report.turns.length;
    renderBoard(t,report.perspective);
  }
}
function playbackCaption(text){
  $("battle-action").hidden=false;$("battle-action").textContent=text;
}
function matchPlaybackActor(e,frame){
  return PLAYBACK_SLOTS.has(e.slot)&&frame[e.slot]&&frame[e.slot].species===e.species;
}
function validPlaybackHP(value){return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1?value:null;}
function playbackFrameEvent(e,frame,metadata=null){
  // All intermediate statuses/boosts are intentionally omitted: HP and entry
  // events do not carry every change to status, boosts, or volatile effects.
  const match=matchPlaybackActor(e,frame), slot=e.slot;
  let changed=false,effect=null,targetSlot=null;
  if(e.kind==="entry"&&PLAYBACK_SLOTS.has(slot)&&typeof e.species==="string"&&e.species){
    const hp=validPlaybackHP(e.hp_fraction);
    frame[slot]={species:e.species,hp_fraction:hp,fainted:hp===0,boosts:{}};
    changed=true;effect="battle-entry";
  }else if(e.kind==="form_change"&&PLAYBACK_SLOTS.has(slot)&&frame[slot]&&typeof e.species==="string"&&e.species){
    frame[slot]={...frame[slot],species:e.species};changed=true;effect="battle-entry";
  }else if(e.kind==="position_swap"&&PLAYBACK_SLOTS.has(slot)&&PLAYBACK_SLOTS.has(e.other_slot)&&slot!==e.other_slot&&frame[slot]&&frame[e.other_slot]){
    [frame[slot],frame[e.other_slot]]=[frame[e.other_slot],frame[slot]];changed=true;
  }else if(match){
    if(e.kind==="move"){
      if(!frame[slot].fainted&&frame[slot].hp_fraction!==0){
        targetSlot=explicitOpponentTarget(e,frame,metadata);
        effect=metadata?.move_category==="Special"?"battle-special":metadata?.move_category==="Physical"&&targetSlot?"battle-attack":"battle-move";
      }
    }else if(["damage","heal","sethp"].includes(e.kind)){
      const hp=validPlaybackHP(e.hp_fraction),prior=validPlaybackHP(frame[slot].hp_fraction);
      frame[slot]={...frame[slot],hp_fraction:hp,fainted:hp===null?frame[slot].fainted:hp===0};
      changed=true;
      if(hp!==null&&prior!==null&&hp<prior)effect="battle-hit";
      else if(hp!==null&&prior!==null&&hp>prior)effect="battle-heal";
    }else if(e.kind==="faint"){
      frame[slot]={...frame[slot],hp_fraction:0,fainted:true};changed=true;effect="battle-faint";
    }else if(["status","signal","boost_change"].includes(e.kind)&&!frame[slot].fainted&&frame[slot].hp_fraction!==0){
      effect="battle-move";
    }
  }
  return {changed,effect,slot,targetSlot};
}
function renderPlaybackFrame(force=false,changedSlots=null){
  const t=report?.turns?.[selected];
  if(!t||!playbackFrame)return;
  renderBoard({...t,start:playbackFrame.state,start_context:t.start_context},report.perspective,!playbackFrame.complete,force,changedSlots);
  setBoardText($("board-title"),playbackFrame.complete?"After turn "+t.turn:"Recorded actions during turn "+t.turn);
  setBoardText($("turn-position"),(playbackFrame.complete?"After turn ":"Playing turn ")+t.turn+" · "+(selected+1)+" of "+report.turns.length);
}
function schedulePlayback(session,fn,delay){
  playbackTimer=setTimeout(()=>{
    if(playbackSession!==session)return;
    playbackTimer=null;fn();
  },delay);
}
function finishPlaybackTurn(session,t){
  if(playbackSession!==session)return;
  clearPlaybackEffects();
  if(selected<report.turns.length-1){
    playbackFrame=null;
    selectTurn(selected+1,true);
    if(session.continuous){playbackCaption("Before turn "+report.turns[selected].turn);schedulePlayback(session,()=>startPlaybackTurn(session),playbackDelay(280,500));}
    else stopPlayback(false);
  }else{
    playbackSession=null;playbackFinished=true;playbackButton(false);
    if(t.end){playbackFrame={state:t.end,complete:true};renderPlaybackFrame();playbackCaption("Final result: "+resultLabel(report.result));}
    else {playbackFrame=null;selectTurn(selected,true);playbackCaption("Final result: "+resultLabel(report.result));}
  }
}
function playbackDelay(normal,reduced){return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches?reduced:normal;}
function startPlaybackTurn(session){
  if(playbackSession!==session||!report)return;
  const t=report.turns[selected];
  playbackFrame={state:copyPlaybackBoard(t.start),complete:false};
  renderPlaybackFrame();
  const events=(t.events||[]).filter(e=>e&&PLAYBACK_KINDS.has(e.kind));
  let index=0,moveIndex=0;
  const step=()=>{
    if(playbackSession!==session)return;
    const previousEffect=activePlaybackEffect;
    clearPlaybackEffects();
    if(index>=events.length){finishPlaybackTurn(session,t);return;}
    const event=events[index++];
    const metadata=event.kind==="move"?alignedMoveMetadata(event,t.mechanics?.observed_move_order?.[moveIndex++]):null;
    const result=playbackFrameEvent(event,playbackFrame.state,metadata);
    // HP, entries and forms change only their slot; swaps change two.
    if(result.changed)renderPlaybackFrame(false,event.kind==="position_swap"?[event.slot,event.other_slot]:[event.slot]);
    const card=boardSlots.get(result.slot);
    if(card&&result.effect){
      // A repeated identical cue on the same retained node needs an
      // animation restart. Distinct cues already restart without a layout read.
      if(previousEffect?.card===card&&previousEffect.effect===result.effect)void card.offsetWidth;
      if(result.targetSlot&&["battle-attack","battle-special"].includes(result.effect))aimPlaybackEffect(card,result.targetSlot,result.effect,metadata?.move_type);
      card.className+=" "+result.effect;
      activePlaybackEffect={card,effect:result.effect};
    }
    const target=event.kind==="move"&&PLAYBACK_SLOTS.has(event.target_slot)?playbackFrame.state[event.target_slot]?.species:null;
    const description=event.kind==="move"&&target?event.species+" used "+event.move+" → "+target:describe(event);
    playbackCaption(description);
    schedulePlayback(session,step,event.kind==="move"?playbackDelay(630,850):result.effect?playbackDelay(490,650):playbackDelay(340,450));
  };
  playbackCaption("Turn "+t.turn+" · recorded action playback");
  schedulePlayback(session,step,playbackDelay(300,500));
}
function beginPlayback(continuous){
  if(!report||busy||!report.turns.length)return;
  closeSpeciesStats();
  if(playbackSession){stopPlayback();return;}
  const restart=playbackFinished&&continuous;
  stopPlayback();
  if(restart)selectTurn(0);
  const session={continuous};playbackSession=session;
  playbackButton(true);
  startPlaybackTurn(session);
}
$("play-turns").addEventListener("click",()=>beginPlayback(true));
// Evidence links are explicit navigation, not a page reload/hash update. Open
// disclosures first, move focus without its implicit scroll, then issue ONE
// intentional scroll to the selected section (instant for reduced motion).
function navigateSection(event,targetId){
  if(event?.metaKey||event?.ctrlKey||event?.altKey||event?.shiftKey)return;
  event?.preventDefault();
  const target=$(targetId);
  if(!target||target.hidden)return;
  // Stop an active playback before reading evidence so its timer cannot
  // advance the selected turn or rebuild the section while someone reads it.
  if(playbackSession)stopPlayback();
  if(targetId!=="battle-workspace")$("deep-review").open=true;
  if(targetId==="explanation")target.open=true;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:"start",inline:"nearest",behavior:
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches?"auto":"smooth"});
}
for(const id of ["coach-details","coach-alternatives","digest-evidence"]){
  $(id).addEventListener("click",event=>{
    const target=id==="coach-alternatives"?$(id).getAttribute("href")?.slice(1)||($(id).href||"").split("#")[1]:"turn-evidence";
    navigateSection(event,target);
  });
}
document.querySelectorAll("#workspace-nav [data-target]").forEach(link=>{
  link.addEventListener("click",event=>navigateSection(event,link.dataset.target));
});
$("probability-details").addEventListener("toggle",draw);
$("deep-review").addEventListener("toggle",()=>{if($("deep-review").open&&$("probability-details").open)draw();});
document.querySelectorAll('input[name="side"]').forEach(n=>n.addEventListener("change",()=>{if(current)submitReplay(current);}));
$("prev").addEventListener("click",()=>selectTurn(selected-1));
$("next").addEventListener("click",()=>{
  if(!report||busy||playbackFinished)return;
  if(playbackSession){if(selected<report.turns.length-1)selectTurn(selected+1);return;}
  beginPlayback(false);
});
$("jump-drop").addEventListener("click",()=>{if(largestDrop!==null)selectTurnInPlace(largestDrop,$("jump-drop"));});
$("turn-buttons").addEventListener("keydown",e=>{
  if(!report||!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
  e.preventDefault();
  const target=e.key==="Home"?0:e.key==="End"?report.turns.length-1:
    selected+(e.key==="ArrowRight"?1:-1);
  const i=Math.max(0,Math.min(report.turns.length-1,target));
  selectTurn(i);$("turn-buttons").children[i]?.focus({preventScroll:true});
});
function render(demo) {
  stopPlayback(false);
  $("results").hidden = false;
  $("deep-review").open=false;$("probability-details").open=false;
  renderRoster();
  $("drop-metric").hidden = !report.probability_model.available;
  $("source").textContent = demo ? "Synthetic example · not a real battle" : "Uploaded replay";
  $("format").textContent = report.format;
  $("outcome").textContent = resultLabel(report.result);
  $("outcome").className = "tag outcome "+report.result;
  $("turn-count").textContent = report.turn_count;
  $("point-count").textContent = Object.values(report.review_point_counts).reduce((a,b)=>a+b,0);
  const changes = report.turns.map((t,i)=>({t,i})).filter(({t})=>report.probability_model.available && Number.isFinite(t.change_to_next_turn) && t.change_to_next_turn<0).sort((a,b)=>a.t.change_to_next_turn-b.t.change_to_next_turn);
  largestDrop=changes.length?changes[0].i:null;
  $("jump-drop").hidden=largestDrop===null;
  if(largestDrop!==null)$("jump-drop").textContent="Select turn "+report.turns[largestDrop].turn;
  $("drop").textContent = changes.length ? pp(changes[0].t.change_to_next_turn) : "—";
  $("drop-label").textContent = changes.length ? "During turn "+changes[0].t.turn : report.probability_model.available?"No estimated drop across turns":"Model unavailable";
  $("model-tag").textContent = report.probability_model.available ? "Extended logistic · "+report.probability_model.domain.toUpperCase() : "No model";
  $("model-tag").hidden = !report.probability_model.available;
  $("chart-title").textContent = report.probability_model.available ? "Win probability" : "Turn analysis";
  $("chart-subtitle").hidden = !report.probability_model.available;
  $("chart-wrap").hidden = !report.probability_model.available;
  $("probability-details").hidden = !report.probability_model.available;
  renderChartData(report.turns,report.probability_model.available);
  if(!report.probability_model.available)pointsOnCanvas=[];
  $("chart-footer").hidden = !report.probability_model.available;
  $("no-model").hidden = report.probability_model.available;
  $("no-model").textContent = report.probability_model.reason || "Probability estimates are unavailable for this replay.";
  $("model-note").hidden = !report.probability_model.available;
  $("limitations").replaceChildren(...report.limitations.map(x=>el("li",x)));
  const untracked = Object.entries(report.untracked_mechanic_counts);
  $("untracked").textContent = untracked.length ? "Untracked event counts: "+untracked.map(([k,v])=>k+" ("+v+")").join(", ") : "No untracked events reported by this parser. This does not imply full mechanics coverage.";
  $("turn-buttons").replaceChildren(...report.turns.map((t,i)=>{
    const button=el("button","T"+t.turn,"turn-button");
    button.type="button";button.tabIndex=-1;button.setAttribute("aria-label","Turn "+t.turn+(report.probability_model.available?", "+percent(t.estimated_win_probability_at_start):""));
    button.addEventListener("click",()=>selectTurn(i));
    return button;
  }));
  renderRoadmap(report.turns,largestDrop,report.probability_model.available);
  selectTurn(changes.length ? changes[0].i : 0);
}
function selectTurn(i,fromPlayback=false){
  if(!report || i<0 || i>=report.turns.length)return;
  if(!fromPlayback)stopPlayback(false);
  // Keep keyboard activation on the current turn without pulling focus
  // away from playback controls or evidence elsewhere on the page.
  const followTurn=fromPlayback&&document.activeElement===$("turn-buttons").children[selected];
  selected=i;
  $("jump-drop").setAttribute("aria-pressed",String(i===largestDrop));
  updateRoadmapSelection(i);
  const t=report.turns[i];
  [...$("turn-buttons").children].forEach((b,j)=>{
    b.classList.toggle("active",i===j);b.setAttribute("aria-pressed",String(i===j));b.tabIndex=i===j?0:-1;
  });
  const b=$("turn-buttons").children[i];
  if(b){
    if(followTurn)b.focus({preventScroll:true});
    const container=$("turn-buttons");
    // Scroll only the turn strip; the review workspace should not jump vertically.
    const item=b.getBoundingClientRect(),bounds=container.getBoundingClientRect();
    if(item.left<bounds.left+4)container.scrollLeft+=item.left-bounds.left-8;
    else if(item.right>bounds.right-4)container.scrollLeft+=item.right-bounds.right+8;
  }
  $("turn-position").textContent="Turn "+t.turn+" · "+(i+1)+" of "+report.turns.length;
  [...$("chart-data-rows").children].forEach((row,j)=>{
    row.classList.toggle("is-selected",i===j);row.setAttribute("aria-current",String(i===j));
  });
  if(i===0&&document.activeElement===$("prev"))$("play-turns").focus({preventScroll:true});
  $("prev").disabled=i===0;syncPlaybackControls();$("play-turns").disabled=report.turns.length===0;
  $("board-title").textContent="Before turn "+t.turn;
  $("events-title").textContent="Turn "+t.turn+" events";
  $("event-count").textContent=t.events.length+" events";
  renderOutlook(t, report.turns[i+1]);
  renderTurnDigest(t);
  renderCoach(t,report.turns[i+1]);
  renderExplanation(t);
  renderMechanics(t);
  renderAlternatives(t);
  renderJointScenarios(t);
  renderBoard(t,report.perspective);
  $("events").replaceChildren(...(t.events.length?t.events.map(e=>{
    const row=el("div",undefined,"event"), k=el("span",human(e.kind),"kind "+e.kind);
    row.append(k,el("p",describe(e)));return row;
  }):[el("p","No tracked events on this turn.","empty")]));
  renderReviewPoints(t,report.probability_model.available);
  syncWorkspaceNav();
  if($("deep-review").open&&$("probability-details").open)draw();else pointsOnCanvas=[];
}
// Sidebar anchors correspond only to populated sections of the current review.
function syncWorkspaceNav(){
  $("workspace-nav").hidden=!report;
  document.querySelectorAll("#workspace-nav [data-target]").forEach(link=>{
    const section=document.getElementById(link.dataset.target);
    link.hidden=!report||!section||section.hidden;
  });
}
// Show a short recorded action sequence even when no model is loaded. Never
// substitute a model estimate for observed replay events or imply a move grade.
function renderTurnDigest(t){
  const observed=t.events||[];
  const actions=observed.filter(e=>["move","faint","entry","form_change"].includes(e.kind));
  const displayed=(actions.length?actions:observed).slice(0,3);
  $("turn-digest-title").textContent=actions.length?"First recorded actions":"Recorded events";
  $("turn-digest-list").replaceChildren(...(displayed.length?displayed.map(e=>{
    const row=el("li",undefined,"digest-row");
    row.append(el("span",human(e.kind),"digest-kind"),el("span",describe(e),"digest-event"));return row;
  }):[el("li","No tracked actions on this turn.","hint")]));
}
// Original abstract geometric type marks; no game art, external assets or
// inference from species names. The text type remains the accessible label.
const TYPE_MARKS = Object.freeze({
  Normal:"○", Fire:"▲", Water:"≈", Electric:"↯", Grass:"◈", Ice:"✳",
  Fighting:"≋", Poison:"∴", Ground:"▰", Flying:"⌁", Psychic:"⊙", Bug:"✣",
  Rock:"⬡", Ghost:"◌", Dragon:"◇", Dark:"◑", Steel:"□", Fairy:"✧"
});
// Authorized artwork: the loopback server advertises an optional local pack.
// User-selected object URLs override it and remain in this tab; their contents,
// names and URLs are not sent to the review API or persisted.
const MAX_SPRITE_FILES=512, MAX_SPRITE_BYTES=512*1024, MAX_SPRITE_TOTAL=32*1024*1024;
let localSprites=new Map(), spriteGeneration=0;
const SPRITE_VIEWS=Object.freeze(["front","back","icon"]), MAX_PACK_KEYS=20000;
let spritePack={front:new Set(),back:new Set(),icon:new Set()};
function validatedSpritePack(data){
  if(!data||typeof data!=="object"||Array.isArray(data))throw new Error("Invalid sprite index");
  const result={};
  for(const view of SPRITE_VIEWS){
    const keys=data[view];
    if(!Array.isArray(keys)||keys.length>MAX_PACK_KEYS||keys.some(k=>typeof k!=="string"||!/^[a-z0-9]{1,100}$/.test(k)))throw new Error("Invalid sprite index");
    result[view]=new Set(keys);
  }
  return result;
}
async function loadSpritePack(){
  try{
    const response=await fetch("/api/sprites",{method:"GET",credentials:"same-origin",cache:"no-cache"});
    if(!response.ok)throw new Error("Sprite index unavailable");
    spritePack=validatedSpritePack(await response.json());
    const count=new Set(SPRITE_VIEWS.flatMap(view=>[...spritePack[view]])).size;
    $("sprite-pack-status").textContent=count?count+" species or forms available in the local sprite pack.": "No local sprite pack found. You can import authorized files below.";
    refreshSpriteBoard();
  }catch{
    $("sprite-pack-status").textContent="Local sprite pack unavailable. You can still import your own authorized files.";
  }
}
// A pack URL is constructed only from an exact advertised normalized key.
// Never borrow a base-form image when the recorded form is missing.
function spriteCandidates(species, preference){
  const key=spriteKey(species);
  if(!key)return [];
  const urls=[];
  // A battle view is directional: neither a front image nor an unlabelled
  // browser import is a substitute for a missing back (or vice versa).
  const views=preference==="icon"?["icon","front"]:[preference];
  for(const view of views){
    const manual=localSprites.get(view+":"+key);
    if(manual)urls.push(manual);
  }
  for(const view of views)if(spritePack[view]?.has(key))urls.push("/sprite-pack/"+view+"/"+key);
  return urls;
}
function mountSpeciesSprite(container,species,preference,cls,fallback,...tail){
  const candidates=spriteCandidates(species,preference);
  let next=0;
  const renderNext=()=>{
    if(next>=candidates.length){container.replaceChildren(fallback,...tail);return;}
    const src=candidates[next++], img=el("img",undefined,cls);
    let failed=false;
    img.setAttribute("alt","");
    img.setAttribute("aria-hidden","true");
    img.addEventListener("error",()=>{if(!failed&&container.isConnected!==false&&img.parentNode===container){failed=true;renderNext();}});
    container.replaceChildren(img,...tail);
    img.src=src;
  };
  renderNext();
}
function spriteKey(value){
  return typeof value==="string"?value.normalize("NFKD").toLowerCase()
    .replace(/♀/g,"f").replace(/♂/g,"m").replace(/[^a-z0-9]/g,""):"";
}
function spriteName(file){
  const match=typeof file?.name==="string"&&file.name.match(/^([\p{L}\p{N} ._'’♀♂-]{1,100})\.(png|webp)$/iu);
  if(!match||!Number.isInteger(file.size)||file.size<=12||file.size>MAX_SPRITE_BYTES)return null;
  const extension=match[2].toLowerCase(), mime=file.type||"";
  if(mime&&mime!=="image/"+extension)return null;
  const explicit=match[1].match(/^(.+)\.(front|back|icon)$/i);
  const view=explicit?explicit[2].toLowerCase():"icon";
  const key=spriteKey(explicit?explicit[1]:match[1]);
  return key?{key:view+":"+key,extension}:null;
}
async function validSpriteHeader(file,extension){
  try{
    const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
    return extension==="png"?[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v):
      [82,73,70,70].every((v,i)=>b[i]===v)&&[87,69,66,80].every((v,i)=>b[i+8]===v);
  }catch{return false;}
}
function refreshSpriteBoard(){
  if(report?.turns?.[selected]){if(playbackFrame)renderPlaybackFrame(true);else renderBoard(report.turns[selected],report.perspective,false,true);renderRoster();}
}
function renderRoster(){
  const other=report?.perspective==="p1"?"p2":"p1";
  let total=0;
  for(const [id,side] of [["player-roster",report?.perspective],["opponent-roster",other]]){
    const entries=report?.preview?.[side]||[];
    $(id).replaceChildren(...entries.filter(m=>typeof m.species==="string"&&m.species.trim()).map(m=>{
      total++;
      const item=el("span",undefined,"roster-mon");item.setAttribute("title",m.species);item.setAttribute("aria-label",m.species);item.setAttribute("role","img");
      const fallback=el("span","?","roster-initials");fallback.setAttribute("aria-hidden","true");
      mountSpeciesSprite(item,m.species,"icon","roster-sprite",fallback);
      return item;
    }));
  }
  $("roster-strips").hidden=total===0;
}
// A compact comparison is evidence, not a best-action search. Show only
// pre-turn move provenance (or a backend scenario mode with that contract).
const COACH_KNOWN_SOURCES=new Set(["imported team","team sheet","earlier observed"]);
// Compare only profiles with matching response identity AND opposing actions.
// Report-order selection is independent of the simulated outcome metrics.
function supportSideTarget(action,perspective){
  return action?.kind==="support"&&["p1","p2"].includes(action.target_side)?
    (action.target_side===perspective?"your side":"opposing side"):null;
}
// A report-order pair may only be labeled recorded when both logged moves
// match explicit pre-turn actor, move, provenance and target-slot evidence.
// This intentionally leaves spread, side targets, switches and support other
// than self-Protect unanchored; the replay does not establish these choices.
function matchesRecordedPair(profile,t,roster,own){
  const events=t?.events,evidence=t?.mechanics?.action_evidence;
  if(!Array.isArray(events)||!t?.start||evidence?.available!==true||
      evidence.mode!=="preturn-conditional-evidence"||!Array.isArray(evidence.actors))return false;
  if(events.some(e=>["entry","switch","drag","position_swap","form_change"].includes(e?.kind)))return false;
  const moves=events.filter(e=>e?.kind==="move"&&e.slot?.startsWith(own));
  if(moves.length!==2||new Set(moves.map(e=>e.slot)).size!==2)return false;
  const aligned=slot=>{
    const start=t.start[slot],rows=roster.filter(r=>r?.slot===slot&&r.id===slot);
    return start&&start.fainted!==true&&Number.isFinite(start.hp_fraction)&&start.hp_fraction>0&&
      start.hp_fraction<=1&&typeof start.species==="string"&&rows.length===1&&
      rows[0].species===start.species?start:null;
  };
  return profile.actions.every(a=>{
    const before=aligned(a.slot),recorded=moves.find(e=>e.slot===a.slot);
    if(!before||a.actor_id!==a.slot||!recorded||recorded.species!==before.species||
        recorded.move!==a.move||a.target_slots!=null||a.target_side!=null)return false;
    const target=a.kind==="attack"&&/^p[12][ab]$/.test(a.target_slot||"")&&
      !a.target_slot.startsWith(own)?a.target_slot:
      a.kind==="protect"&&a.move==="Protect"&&(a.target_slot==null||a.target_slot===a.slot)?a.slot:null;
    if(!target||recorded.target_slot!==target||!aligned(target))return false;
    if(events.slice(0,events.indexOf(recorded)).some(e=>e?.kind==="faint"&&
      (e.slot===a.slot||e.slot===target)))return false;
    const actors=evidence.actors.filter(x=>x?.slot===a.slot&&x.species===before.species);
    return actors.length===1&&Array.isArray(actors[0].actions)&&
      actors[0].actions.filter(x=>x?.kind===a.kind&&x.move===a.move&&x.target_slot===target&&
        x.target_slots==null&&x.target_side==null&&x.status==="conditional"&&COACH_KNOWN_SOURCES.has(x.source)).length===1;
  });
}
// BEGIN comparison annotation contract (pure browser mirror).
// Keep emitted public-action shape and closed canonical move names aligned
// with mechanics/interval_comparison.cjs. Parity is regression-tested using
// the pinned catalog; a new verified move must update this contract too.
const intervalComparisonContract=(()=>{
const directNames=new Set(["Aerial Ace","Aqua Jet","Aura Sphere","Bullet Punch","Dark Pulse","Dragon Claw","Dragon Pulse","Earth Power","Energy Ball","Extreme Speed","Fake Out","Feint","Fire Punch","Flamethrower","Flash Cannon","Focus Blast","Grassy Glide","High Horsepower","Hurricane","Hydro Pump","Ice Beam","Ice Punch","Ice Shard","Iron Head","Kowtow Cleave","Liquidation","Mach Punch","Moonblast","Play Rough","Poison Jab","Power Gem","Psychic","Quick Attack","Sacred Sword","Scald","Shadow Ball","Shadow Sneak","Sludge Bomb","Smart Strike","Stone Edge","Thunder","Thunder Punch","Thunderbolt","Vacuum Wave"]);
const neutralNames=new Set(["Body Press","Foul Play","Psyshock","Weather Ball","Freeze-Dry","Seed Bomb","Rock Tomb","Mud Shot"]);
const spreadNames=new Set(["Air Cutter","Blizzard","Dazzling Gleam","Electroweb","Heat Wave","Hyper Voice","Icy Wind","Muddy Water","Rock Slide"]);
const MAX=Object.freeze({choices:16,profiles:64,hp:6000,ko:6});
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const opaqueId=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,48}$/.test(x);
const slot=x=>typeof x==="string"&&/^p[12][ab]$/.test(x);
const side=x=>x==="p1"||x==="p2";
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const common=["kind","slot","actor_id"],moveFields=[...common,"move","effective_priority"];
const exactKeys=(a,keys)=>Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
const distinct=xs=>new Set(xs).size===xs.length;
function profileKey(actions,own){
  if(!side(own)||!Array.isArray(actions)||actions.length<1||actions.length>2||
    !actions.every(a=>object(a)&&slot(a.slot)&&a.slot.startsWith(own)&&opaqueId(a.actor_id))||
    !distinct(actions.map(a=>a.slot))||!distinct(actions.map(a=>a.actor_id)))return null;
  const entrants=actions.filter(a=>a.kind==="switch").map(a=>a.entrant_id);
  if(!distinct(entrants)||entrants.some(id=>actions.some(a=>a.actor_id===id)))return null;
  // Public actions already have engine-verified moves/targets. Revalidate only
  // the emitted shape and normalize set-like arrays and slot/object key order
  // for identity; do not reconstruct eligibility or compare raw damage maps.
  const sorted=[...actions].sort((a,b)=>a.slot.localeCompare(b.slot)),keys=[],decisions=[];
  for(const a of sorted){
    const enemy=s=>slot(s)&&!s.startsWith(own);
    let fields,normalized={...a};
    if(a.kind==="switch"){
      fields=[...common,"entrant_id"];
      if(!opaqueId(a.entrant_id)||a.entrant_id===a.actor_id)return null;
    }else{
      if(typeof a.move!=="string"||!a.move.length||a.move.length>64||
         !integer(a.effective_priority,-7,7))return null;
      if(a.kind==="protect"){
        fields=[...moveFields,"success_outcomes"];
        if(a.move!=="Protect"||!Array.isArray(a.success_outcomes)||a.success_outcomes.length<1||
          a.success_outcomes.length>2||!a.success_outcomes.every(v=>typeof v==="boolean")||
          !distinct(a.success_outcomes))return null;
        normalized.success_outcomes=[...a.success_outcomes].sort();
      }else if(a.kind==="support"){
        if(["Tailwind","Wide Guard","Quick Guard"].includes(a.move)){
          fields=[...moveFields,"target_side"];if(a.target_side!==own||a.effective_priority!==(a.move==="Tailwind"?0:3))return null;
        }else if(a.move==="Helping Hand"||a.move==="Scary Face"){
          fields=[...moveFields,"target_slot"];
          if(!slot(a.target_slot)||a.target_slot===a.slot||a.effective_priority!==(a.move==="Helping Hand"?5:0)||
            (a.move==="Helping Hand"? !a.target_slot.startsWith(own): !enemy(a.target_slot)))return null;
        }else return null;
      }else if(a.kind==="attack"){
        const isSpread=spreadNames.has(a.move);
        if(!isSpread&&!directNames.has(a.move)&&!neutralNames.has(a.move)||neutralNames.has(a.move)&&a.effective_priority!==0)return null;
        if(isSpread){
          fields=[...moveFields,"target_slots"];
          if(!Array.isArray(a.target_slots)||a.target_slots.length<1||a.target_slots.length>2||
            !a.target_slots.every(enemy)||!distinct(a.target_slots))return null;
          normalized.target_slots=[...a.target_slots].sort();
          if(a.move==="Icy Wind"||a.move==="Electroweb"){
            fields.push("conditional_speed_drop_on_positive_hit");
            if(a.conditional_speed_drop_on_positive_hit!==1||a.effective_priority!==0)return null;
          }
        }else{
          fields=[...moveFields,"target_slot"];if(!enemy(a.target_slot))return null;
          if(a.move==="Fake Out"){
            fields.push("conditional_flinch","entry_scope");
            if(a.conditional_flinch!==true||a.effective_priority!==3||!["opening","recorded replacement"].includes(a.entry_scope))return null;
          }else if(a.move==="Feint"){
            fields.push("conditional_protection_break");if(a.conditional_protection_break!==true||a.effective_priority!==2)return null;
          }else if(a.move==="Rock Tomb"||a.move==="Mud Shot"){
            fields.push("conditional_speed_drop_on_positive_hit");
            if(a.conditional_speed_drop_on_positive_hit!==1||a.effective_priority!==0)return null;
          }
        }
      }else return null;
    }
    if(!exactKeys(a,fields))return null;
    const canonical=fields.slice().sort();
    keys.push(JSON.stringify(Object.fromEntries(canonical.map(k=>[k,normalized[k]]))));
    // Two identical action selections with different branch assumptions or
    // priorities are not two decisions. Exact alignment still includes those
    // assumptions for opposing response identity.
    const decisionFields=canonical.filter(k=>[...common,"move","target_slot","target_slots","target_side","entrant_id"].includes(k));
    decisions.push(JSON.stringify(Object.fromEntries(decisionFields.map(k=>[k,normalized[k]]))));
  }
  return {exact:JSON.stringify(keys),decision:JSON.stringify(decisions),board:JSON.stringify(sorted.map(a=>[a.slot,a.actor_id]))};
}
function uniqueProfiles(rows,own,idField,actionsField){
  const ids=new Map(),profiles=new Map(),records=[];
  for(const row of rows){
    if(!object(row)||!opaqueId(row[idField]))continue;
    const id=row[idField],key=profileKey(row[actionsField],own);
    ids.set(id,(ids.get(id)||0)+1);
    if(key!==null)profiles.set(key.decision,(profiles.get(key.decision)||0)+1);
    records.push({row,id,key});
  }
  return records.filter(r=>r.key!==null&&ids.get(r.id)===1&&profiles.get(r.key.decision)===1);
}
function compareBounds(first,second,limit){
  const valid=r=>object(r)&&exactKeys(r,["min","max"])&&integer(r.min,-limit,limit)&&integer(r.max,r.min,limit);
  if(!valid(first)||!valid(second))return {relation:"unavailable"};
  if(first.min>second.max)return {relation:"first_strictly_higher",minimum_gap:first.min-second.max};
  if(second.min>first.max)return {relation:"second_strictly_higher",minimum_gap:second.min-first.max};
  return {relation:"overlap_or_touch"};
}
function sameResponseComparisons(choices,perspective){
  if(!side(perspective)||!Array.isArray(choices)||choices.length<2||choices.length>MAX.choices||
    choices.some(c=>!object(c)||!Array.isArray(c.responses)||c.responses.length>MAX.choices)||
    choices.reduce((n,c)=>n+c.responses.length,0)>MAX.profiles)return [];
  const other=perspective==="p1"?"p2":"p1";
  const own=uniqueProfiles(choices,perspective,"choice_id","your_actions")
    .map(p=>({...p,responses:uniqueProfiles(p.row.responses,other,"opponent_choice_id","opponent_actions")}));
  // A row set describes one starting board. A switch changes the hypothetical
  // entrant, not the identity of the actor making that supplied choice.
  const ownBoards=choices.map(c=>profileKey(c.your_actions,perspective)).filter(Boolean).map(k=>k.board);
  const oppBoards=choices.flatMap(c=>c.responses.map(r=>profileKey(r?.opponent_actions,other))).filter(Boolean).map(k=>k.board);
  if(new Set(ownBoards).size!==1||new Set(oppBoards).size!==1)return [];
  const startingBoard=[...JSON.parse(ownBoards[0]),...JSON.parse(oppBoards[0])];
  const slots=new Set(startingBoard.map(([slot])=>slot)),activeIds=new Set(startingBoard.map(([,id])=>id));
  if(slots.size!==startingBoard.length||activeIds.size!==startingBoard.length)return [];
  // Closed public-action shape alone cannot establish that a target slot is
  // occupied. Check the one common starting board, not hypothetical entrants.
  const validTargets=(actions,own)=>actions.every(a=>{
    if(a.kind==="switch")return !activeIds.has(a.entrant_id);
    if(Object.hasOwn(a,"target_slot"))return slots.has(a.target_slot);
    if(Object.hasOwn(a,"target_slots")){
      const enemy=[...slots].filter(s=>!s.startsWith(own));
      return a.target_slots.length===enemy.length&&a.target_slots.every(s=>enemy.includes(s));
    }
    return true;
  });
  if(choices.some(c=>profileKey(c.your_actions,perspective)&&!validTargets(c.your_actions,perspective)||
    c.responses.some(r=>profileKey(r?.opponent_actions,other)&&!validTargets(r.opponent_actions,other))))return [];
  const rows=[];
  for(let i=0;i<own.length;i++)for(let j=i+1;j<own.length;j++){
    const first=own[i],second=own[j],right=new Map(second.responses.map(r=>[r.id,r]));
    for(const l of first.responses){
      const r=right.get(l.id);if(!r||r.key.exact!==l.key.exact)continue;
      rows.push({first_choice_id:first.id,second_choice_id:second.id,opponent_choice_id:l.id,
        hp_exchange:compareBounds(l.row.hp_exchange,r.row.hp_exchange,MAX.hp),
        ko_exchange:compareBounds(l.row.ko_exchange,r.row.ko_exchange,MAX.ko)});
    }
  }
  return rows;
}
return {profileKey,sameResponseComparisons,directNames,neutralNames,spreadNames};
})();
// END comparison annotation contract.

function jointCoachExample(joint,own,t){
  if(!joint?.available||!supportedJointMode(joint.mode))return null;
  const roster=Array.isArray(joint.roster)?joint.roster:[], other=own==="p1"?"p2":"p1";
  const name=(id,slot)=>roster.find(r=>r&&(id?r.id===id:slot&&r.slot===slot))?.species;
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?
    Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
  function profile(actions,side){
    if(!Array.isArray(actions)||actions.length!==2||!actions.every(a=>a&&[side+"a",side+"b"].includes(a.slot))||new Set(actions.map(a=>a.slot)).size!==2)return null;
    const sorted=[...actions].sort((a,b)=>a.slot.localeCompare(b.slot));
    const keys=sorted.map(a=>JSON.stringify(canonical(a)));
    const labels=sorted.map(a=>{
      const actor=name(a.actor_id,a.slot);
      if(!actor)return null;
      if(a.kind==="switch"){const entrant=name(a.entrant_id);return entrant?actor+" switches to "+entrant:null;}
      const slots=Array.isArray(a.target_slots)&&a.target_slots.length?a.target_slots:a.target_slot?[a.target_slot]:[];
      const targetSide=supportSideTarget(a,own);
      const target=targetSide?" → "+targetSide:slots.length?" → "+slots.map(slot=>"slot "+slot.toUpperCase()).join(" + "):"";
      return a.move?actor+" · "+a.move+target:null;
    });
    return labels.every(Boolean)?{keys,labels,actions:sorted}:null;
  }
  const validExchange=r=>Number.isFinite(r?.min)&&Number.isFinite(r?.max)&&r.min<=r.max;
  const metrics=r=>"Net HP "+jointRange(r.hp_exchange,"HP",true)+" · Net KOs "+jointRange(r.ko_exchange,"Pokémon",true);
  const assumptions=joint.mode===JOINT_IMPORTED_MODE?"imported player vs neutral opponent assumptions":"neutral assumptions";
  const paralysisScope=actions=>actions.some(a=>a.kind!=="switch"&&roster.some(r=>r.paralyzed===true&&(a.actor_id?r.id===a.actor_id:r.slot===a.slot)))?
    " Recorded paralysis supplies possible move interruption or execution branches without odds.":"";

  const tailwindScope=actions=>(actions.some(a=>a?.kind==="support"&&a.move==="Tailwind"&&supportSideTarget(a,own))?
    " Conditional Tailwind may change the order of remaining same-priority actions if it executes; activation is not guaranteed.":"")+
    (actions.some(a=>a?.kind==="support"&&a.move==="Wide Guard"&&supportSideTarget(a,own))?
    " Conditional Wide Guard shields its side from supported spread attacks if it executes in time, not direct attacks.":"")+
    (actions.some(a=>a?.kind==="support"&&a.move==="Quick Guard"&&supportSideTarget(a,own))?
    " Conditional Quick Guard shields its side from supported positive-priority attacks if it executes in time, not ordinary attacks.":"")+
    (actions.some(a=>a?.kind==="support"&&a.move==="Scary Face")?
    " Conditional Scary Face may lower the unprotected opposing recipient’s Speed by two stages (minimum -6) and reorder remaining same-priority actions; no activation odds or later-turn effect is inferred.":"")+
    (actions.some(a=>a?.kind==="attack"&&a.move==="Icy Wind"&&a.conditional_speed_drop_on_positive_hit===1)?
    " Conditional Icy Wind lowers each surviving hit recipient’s Speed by one stage (minimum -6); protected, missed or zero-damage recipients do not drop. Remaining order may change; execution and hit outcomes are not weighted.":"")+
    (actions.some(a=>a?.kind==="attack"&&a.move==="Electroweb"&&a.conditional_speed_drop_on_positive_hit===1)?
    " Conditional Electroweb lowers each surviving hit recipient’s Speed by one stage (minimum -6); protected, missed, immune or zero-damage recipients do not drop. Remaining order may change; execution and hit outcomes are not weighted.":"")+
    (actions.some(a=>a?.kind==="attack"&&a.move==="Rock Tomb"&&a.conditional_speed_drop_on_positive_hit===1)?
    " Conditional Rock Tomb lowers the surviving hit recipient’s Speed by one stage (minimum -6); a protected, missed or zero-damage recipient does not drop. Remaining order may change; execution and hit outcomes are not weighted.":"")+
    (actions.some(a=>a?.kind==="attack"&&a.move==="Mud Shot"&&a.conditional_speed_drop_on_positive_hit===1)?
    " Conditional Mud Shot lowers the surviving hit recipient’s Speed by one stage (minimum -6); a protected, missed, immune or zero-damage recipient does not drop. Remaining order may change; execution and hit outcomes are not weighted.":"");
  const choices=(joint.choices||[]).map(c=>({choice:c,own:profile(c?.your_actions,own)})).filter(c=>c.own);
  // Annotate only the already selected report-order pair and aligned response.
  // Recheck the additive server evidence against the actual displayed bounds;
  // old payloads or malformed/stale evidence retain the original raw display.
  function separationScope(first,second,left,right){
    const rows=joint.same_response_comparisons,firstId=first.choice.choice_id,secondId=second.choice.choice_id;
    const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,48}$/.test(v);
    if(joint.perspective!==own||!Array.isArray(rows)||rows.length>480||!id(firstId)||!id(secondId)||
      firstId===secondId||choices.filter(c=>c.choice.choice_id===firstId).length!==1||
      choices.filter(c=>c.choice.choice_id===secondId).length!==1)return "";
    const aligned=rows.filter(r=>r?.opponent_choice_id===left.opponent_choice_id&&
      (r.first_choice_id===firstId&&r.second_choice_id===secondId||r.first_choice_id===secondId&&r.second_choice_id===firstId));
    if(aligned.length!==1)return "";
    const row=aligned[0],rowKeys=["first_choice_id","second_choice_id","opponent_choice_id","hp_exchange","ko_exchange"];
    if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).length!==rowKeys.length||
       !rowKeys.every(k=>Object.hasOwn(row,k)))return "";
    const reversed=row.first_choice_id!==firstId;
    // Revalidate exact emitted public-action profiles and semantic uniqueness
    // across raw choices, not only the displayable pair. Stored row orientation
    // is always report order even when a recorded anchor reverses display.
    const expected=intervalComparisonContract.sameResponseComparisons(joint.choices,own).filter(r=>
      r.opponent_choice_id===left.opponent_choice_id&&
      (r.first_choice_id===firstId&&r.second_choice_id===secondId||r.first_choice_id===secondId&&r.second_choice_id===firstId));
    if(expected.length!==1||row.first_choice_id!==expected[0].first_choice_id||row.second_choice_id!==expected[0].second_choice_id)return "";
    const exactMetric=(reported,computed)=>reported!==null&&typeof reported==="object"&&!Array.isArray(reported)&&
      Object.keys(reported).length===Object.keys(computed).length&&
      Object.keys(computed).every(k=>Object.hasOwn(reported,k)&&reported[k]===computed[k]);
    if(!["hp_exchange","ko_exchange"].every(k=>exactMetric(row[k],expected[0][k])))return "";
    function metric(key,label,unit,limit){
      const l=left[key],r=right[key],item=row[key];
      const valid=x=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===2&&
        Object.hasOwn(x,"min")&&Object.hasOwn(x,"max")&&Number.isSafeInteger(x.min)&&Number.isSafeInteger(x.max)&&x.min>=-limit&&x.max<=limit&&x.min<=x.max;
      if(!valid(l)||!valid(r)||!item||typeof item!=="object"||Array.isArray(item))return null;
      const firstHigher=l.min>r.max,secondHigher=r.min>l.max;
      const relation=firstHigher?(reversed?"second_strictly_higher":"first_strictly_higher"):
        secondHigher?(reversed?"first_strictly_higher":"second_strictly_higher"):"overlap_or_touch";
      if(item.relation!==relation)return null;
      if(!firstHigher&&!secondHigher)return Object.keys(item).length===1?label+" ranges overlap or touch; no strict ordering":null;
      const gap=firstHigher?l.min-r.max:r.min-l.max;
      if(Object.keys(item).length!==2||item.minimum_gap!==gap)return null;
      return (firstHigher?"First":"Second")+" pair’s "+label+" range lies entirely higher (minimum separation "+gap+" "+unit+")";
    }
    const hp=metric("hp_exchange","net HP exchange","HP",6000),ko=metric("ko_exchange","net KO exchange","Pokémon",6);
    return hp&&ko?" Same response only: "+hp+"; "+ko+". This is interval separation, not a paired-outcome difference or a move grade.":"";
  }
  function findComparison(pairs){
    let comparison=null;
    for(const [first,second] of pairs){
      const differences=first.own.labels.filter((label,n)=>label!==second.own.labels[n]).length;
      if(!differences||comparison&&differences>=comparison.differences)continue;
      const firstResponses=Array.isArray(first.choice.responses)?first.choice.responses:[];
      const secondResponses=Array.isArray(second.choice.responses)?second.choice.responses:[];
      for(const left of firstResponses){
        if(typeof left?.opponent_choice_id!=="string"||!left.opponent_choice_id||!validExchange(left.hp_exchange)||!validExchange(left.ko_exchange)||
           firstResponses.filter(r=>r?.opponent_choice_id===left.opponent_choice_id).length!==1||
           secondResponses.filter(r=>r?.opponent_choice_id===left.opponent_choice_id).length!==1)continue;
        const opponent=profile(left.opponent_actions,other);if(!opponent)continue;
        const right=secondResponses.find(r=>{
          if(r?.opponent_choice_id!==left.opponent_choice_id||!validExchange(r.hp_exchange)||!validExchange(r.ko_exchange))return false;
          const candidate=profile(r.opponent_actions,other);
          return candidate&&candidate.keys.every((key,n)=>key===opponent.keys[n]);
        });
        if(right){comparison={first,second,left,right,opponent,differences};break;}
      }
      if(comparison?.differences===1)break;
    }
    return comparison;
  }
  const matching=choices.filter(c=>matchesRecordedPair(c.own,t,roster,own));
  const anchored=matching.length===1?findComparison(choices.filter(c=>c!==matching[0]).map(c=>[matching[0],c])):null;
  const comparison=anchored||findComparison(choices.flatMap((first,i)=>choices.slice(i+1).map(second=>[first,second])));
  if(comparison){
    const {first,second,left,right,opponent}=comparison;
    return {type:anchored?"Recorded pair vs supported pair":"Same-response paired comparison",recorded:!!anchored,
      text:"Shared hypothetical opposing response: "+opponent.labels.join(" + "),
      contrast:[{label:first.own.labels.join(" + ")+(anchored?" (recorded move/target slots)":""),text:metrics(left)},
        {label:second.own.labels.join(" + ")+(anchored?" (included alternative)":""),text:metrics(right)}],
      scope:(anchored?"Two recorded moves and explicit target slots match one included pre-turn pair on unchanged slot identities. Both envelopes are hypothetical, not the actual replay outcome. ":"")+
        "One included opposing response, under "+assumptions+". "+(anchored?"Alternative":"Pairs")+" selected in report order, preferring a one-slot change, not by outcomes. Net = opposing loss minus your loss. Envelopes are not probabilities, a ranking, or a prediction of the opponent's choice."+separationScope(first,second,left,right)+paralysisScope([...first.own.actions,...second.own.actions,...opponent.actions])+tailwindScope([...first.own.actions,...second.own.actions,...opponent.actions]),
      question:anchored?"How do the HP and KO ranges change if the opponent responds the same way?":
        "Neither pair is confirmed as your recorded play. How do their HP and KO ranges differ?",
      target:"joint-panel"};
  }
  const first=choices[0];if(!first)return null;
  const hp=first.choice.across_supplied_responses?.hp_exchange,ko=first.choice.across_supplied_responses?.ko_exchange;
  const outcomes=(validExchange(hp)?" Net HP exchange: "+jointRange(hp,"HP",true)+".":"")+(validExchange(ko)?" Net KO exchange: "+jointRange(ko,"Pokémon",true)+".":"");
  return {type:"Included paired-action example",text:first.own.labels.join(" + ")+outcomes,
    scope:"First included pair in report order under "+assumptions+"."+(first.own.actions.some(a=>a.conditional_flinch===true)?" Conditional Fake Out flinch requires a positive hit before the target acts, assuming no flinch immunity.":"")+" No aligned second profile to compare. Check the limited opposing responses; extrema are not probabilities. This is not a recommendation."+paralysisScope([...first.own.actions,...(first.choice.responses||[]).flatMap(r=>r.opponent_actions||[])])+tailwindScope([...first.own.actions,...(first.choice.responses||[]).flatMap(r=>r.opponent_actions||[])]),
    question:"Review this pair against another included pair and inspect their response-specific outcomes. Switch recipients and opposing responses are hypothetical, not guaranteed.",target:"joint-panel"};
}
function coachComparison(t,focusSlots){
  const alt=t.mechanics?.alternatives, joint=preferredJoint(t);
  const own=report.perspective, other=own==="p1"?"p2":"p1";
  const pairedExample=jointCoachExample(joint,own,t);
  if(pairedExample?.recorded)return pairedExample;
  const ownMoves=(t.events||[]).filter(e=>e?.kind==="move"&&e.slot?.startsWith(own));
  const range=d=>Number.isFinite(d?.min)&&Number.isFinite(d?.max)&&d.min>=0&&d.max>=d.min;
  const rangeText=d=>d.min.toFixed(1)+"–"+d.max.toFixed(1)+"%";
  if(alt?.available){
    // Protect checks contain a retrospective opponent hit, but the option
    // itself comes from the server's pre-turn known move filter.
    const checks=alt.mode==="conditional-same-target"?(alt.protection_checks||[]).filter(c=>c?.actor&&c.actor_slot?.startsWith(own)&&c.attacker&&c.move&&c.assumption):[];
    const protection=checks.find(c=>focusSlots.includes(c.actor_slot))||(!focusSlots.length?checks[0]:null);
    const protectExample=c=>{
      const scenario=(c.scenarios||[]).find(s=>range(s?.normal)&&range(s?.critical));
      const comparison=scenario?" "+(scenario.label||"Conditional scenario")+": ordinary hit "+rangeText(scenario.normal)+", critical hit "+rangeText(scenario.critical)+" of full HP.":"";
      return {type:"Protect what-if",text:c.actor+" · Protect against "+c.attacker+"'s "+c.move+(c.observed_critical?" (recorded critical hit)":"")+comparison,
        scope:"Protect was known before the turn. The incoming hit is retrospective, not a prediction. "+c.assumption,
        question:"Could "+c.actor+" use protection while its partner acted? Check selectability and the partner’s options; the opponent could choose a different response.",
        target:"alternative-panel"};
    };
    if(protection)return protectExample(protection);
    if(pairedExample?.contrast)return pairedExample;
    const candidates=g=>{
      const seen=new Set();
      return (g.candidates||[]).filter(c=>{
        if(!c?.move||seen.has(c.move)||!COACH_KNOWN_SOURCES.has(c.source)||!range(c.damage))return false;
        seen.add(c.move);return true;
      });
    };
    const groups=(alt.groups||[]).filter(g=>g?.actor&&g.actor_slot?.startsWith(own)&&g.target&&g.target_slot?.startsWith(other)&&candidates(g).length>=2);
    // Match actual logged actor, species, named target slot and move only
    // against current-form pre-turn scenarios. Never relabel a newly revealed
    // move as an option the player could have compared from known evidence.
    const usedMove=g=>g.form==="current"?ownMoves.find(e=>e.slot===g.actor_slot&&e.species===g.actor&&e.target_slot===g.target_slot&&candidates(g).some(c=>c.move===e.move&&c.spread!==true)):null;
    const group=groups.find(g=>focusSlots.includes(g.actor_slot)&&usedMove(g))||groups.find(g=>usedMove(g))||groups.find(g=>focusSlots.includes(g.actor_slot))||groups[0];
    if(group){
      const used=usedMove(group), options=candidates(group);
      const moves=used?[options.find(c=>c.move===used.move),options.find(c=>c.move!==used.move)]:options.slice(0,2);
      const values=moves.map((c,i)=>c.move+" "+rangeText(c.damage)+(used&&i===0?" (recorded choice)":""));
      const hp=Number.isFinite(group.target_hp_fraction)&&group.target_hp_fraction>=0&&group.target_hp_fraction<=1?percent(group.target_hp_fraction):null;
      const bounds=hp?" Target displayed HP before turn: "+hp+".":" Displayed target HP unknown.";
      const thresholdText={below:"below",overlap:"overlaps",at_or_above:"reaches"};
      const thresholds=hp?moves.filter(c=>thresholdText[c.threshold]).map(c=>c.move+" "+thresholdText[c.threshold]+" displayed HP").join("; "):"";
      return {type:used?"Recorded choice vs known option":"Same-target damage example",text:group.actor+" → "+group.target+": "+values.join(" vs "),
        scope:(group.form==="mega"?"Conditional Mega form. ":"")+(group.scenario?group.scenario+". ":"")+"Fixed-hit ranges as % of full target HP."+(used?" Recorded choice listed first; the other option is in report order. Both ranges use the target slot’s starting occupant, not necessarily the actual recipient.":" In report order.")+bounds+(thresholds?" In this scenario: "+thresholds+".":"")+" Known sources: "+moves.map(c=>c.source).join(" / ")+". Accuracy, retaliation, switches and legal selection are unresolved; no overall outcome or move grade."+(moves.some(c=>c.spread)?" Spread ranges describe the named target only.":"")+(moves.some(c=>c.ally_risk)?" Possible ally damage not calculated.":""),
        question:"Compare "+moves[0].move+" and "+moves[1].move+" on the starting target. Check damage, speed and the partner’s plan; damage alone cannot grade a decision.",
        target:"alternative-panel"};
    }
    if(checks.length)return protectExample(checks[0]);
  }
  return pairedExample;
}
function coachRecordedActions(t){
  const side=report.perspective;
  return (t.events||[]).filter(e=>e?.kind==="move"&&e.slot?.startsWith(side)&&e.species&&e.move).slice(0,2).map(e=>{
    const target=/^p[12][ab]$/.test(e.target_slot||"")?" → "+(e.target_slot.startsWith(side)?"your":"opponent")+" slot "+e.target_slot.at(-1).toUpperCase():"";
    return e.species+" used "+e.move+target;
  });
}
function renderCoach(t,next){
  $("coach-turn").textContent="Turn "+t.turn;
  const opponent=report.perspective==="p1"?"p2":"p1";
  const ownFaints=(t.events||[]).filter(e=>e?.kind==="faint"&&e.slot?.slice(0,2)===report.perspective);
  const enemyFaints=(t.events||[]).filter(e=>e?.kind==="faint"&&e.slot?.slice(0,2)===opponent);
  const points=(t.review_points||[]).filter(Boolean);
  const drop=report.probability_model.available&&Number.isFinite(t.change_to_next_turn)&&t.change_to_next_turn<0;
  const critical=points.find(p=>p.category==="critical_hit_received");
  const missed=points.find(p=>p.category==="missed_move");
  const interrupted=points.find(p=>p.category==="action_interrupted");
  const observedHp=points.find(p=>p.category==="large_observed_hp_loss");
  const focalSlots=[...ownFaints.map(e=>e.slot),...points.map(p=>p.evidence?.slot)].filter(s=>typeof s==="string"&&s.startsWith(report.perspective));
  let title="Review the turn", body="Explore the recorded actions and board state.";
  let question="What did the visible board tell you before choosing a move?";
  if(ownFaints.length>enemyFaints.length){
    title="A difficult exchange";
    body=(ownFaints.length===1&&ownFaints[0].species?ownFaints[0].species+" fainted.":"Your side lost "+ownFaints.length+" Pokémon.")+(enemyFaints.length?" The opponent lost "+enemyFaints.length+".":" No opposing Pokémon fainted.")+(critical?" A critical hit was also recorded against your side.":"");
    question="What led to the exchange? Check supported defensive options before judging the decision."+(critical?" Account for critical-hit context.":"");
  }else if(critical){
    title="Critical hit";body=critical.explanation||"A critical hit was recorded against your side.";
    if(!/randomness/i.test(body))body+=" Consider randomness before judging the decision.";
    question="Was your position vulnerable to an ordinary hit as well? Some critical hits are guaranteed; inspect the available evidence.";
  }else if(missed){
    title="Missed move";body=missed.explanation||"Your side had a recorded miss.";
    question="What was known about the move's accuracy and other effects before acting? A miss alone does not establish a poor decision.";
  }else if(interrupted){
    title="Action interrupted";body=interrupted.explanation||"The replay reports a prevented action.";
    question="Which effects and possible action restrictions were known before the turn? Review the actual sequence for context.";
  }else if(observedHp){
    title="Large observed HP loss";body=observedHp.explanation||"A large displayed HP loss was recorded.";
    question="Which effects were recorded before the HP loss? A supported defensive comparison is conditional, not proof that a different move would have helped.";
  }else if(points.length){
    title="Worth reviewing";body=points[0].explanation||"Inspect the recorded events before judging the decision.";
  }else if(drop){
    title="Momentum shifted";body="The model estimate fell across this turn. Review the intervening events; this is not proof of a misplay.";
    question="Which recorded actions or board changes occurred between the two estimates?";
  }else if(enemyFaints.length>ownFaints.length){
    title="A favorable exchange";body="The opponent lost "+enemyFaints.length+" Pokémon; your side lost "+ownFaints.length+".";
    question="Which recorded actions preceded this exchange, and what changed on the board?";
  }else if(t.events?.length){
    title="Battle in progress";body="No flagged observations on this turn. This does not establish mistake-free play.";
  }
  $("coach-heading").textContent=title;$("coach-text").textContent=body;
  const actions=coachRecordedActions(t);
  $("coach-recorded").hidden=!actions.length;
  $("coach-recorded-text").textContent=actions.join(" · ");
  const risk=[];
  if(critical)risk.push("Critical hit recorded (some are guaranteed).");
  if(missed)risk.push("Miss recorded; accuracy and evasion matter.");
  if(interrupted)risk.push("Action prevented; check its restriction.");
  $("coach-risk").hidden=!risk.length;
  $("coach-risk-text").textContent=risk.join(" ") + (risk.length?" These outcomes alone do not grade the decision.":"");
  const alternative=!!t.mechanics?.alternatives?.available, paired=!!preferredJoint(t)?.available;
  const example=coachComparison(t,focalSlots);
  $("coach-question").textContent=example?.question||question;
  $("coach-example-section").hidden=!example;
  // Reset the long, turn-specific details on turn change. Keep the concise
  // comparison and its uncertainty label visible; assumptions are one tap away.
  $("coach-example-limits").open=false;
  $("coach-limit-detail").open=false;
  $("coach-example-title").textContent=example?.type||"Conditional comparison";
  $("coach-example").textContent=example?.text||"";
  $("coach-contrast").hidden=!example?.contrast?.length;
  $("coach-contrast").replaceChildren(...(example?.contrast||[]).map(row=>{
    const item=el("li");item.append(el("strong",row.label),el("p",row.text,"hint"));return item;
  }));
  $("coach-example-scope").textContent=example?.scope||"";
  $("coach-limit-detail").hidden=!!example;
  $("coach-limit").hidden=!!example;
  $("coach-limit-title").textContent=alternative||paired?"No compact comparison · Why?":"No supported comparison · Why?";
  $("coach-limit").textContent=example?"":alternative||paired?"No compact pre-turn comparison in this report; inspect the detailed scenario evidence.":
    "No supported comparison: "+(preferredJoint(t)?.reason||t.mechanics?.alternatives?.reason||"this turn has no supported scenario results.")+" An imported team or earlier move observations may improve evidence, but hidden sets and unresolved mechanics still limit evaluation.";
  $("coach-alternatives").hidden=!alternative&&!paired;
  $("coach-alternatives").href="#"+(example?.target||(alternative?"alternative-panel":"joint-panel"));
  $("coach-alternatives").textContent=example?.target==="joint-panel"||!alternative&&paired?"See paired scenarios":"Compare scenarios";
  const value=report.probability_model.available?next?.estimated_win_probability_at_start:null;
  const meter=$("advantage-meter");meter.hidden=!(Number.isFinite(value)&&value>=0&&value<=1);
  if(!meter.hidden){meter.max=1;meter.value=value;}
}
function spriteStatus(text){$("sprite-status").textContent=text;}
function revokeSprites(map){for(const url of map.values())URL.revokeObjectURL(url);}
async function loadLocalSprites(files){
  const generation=++spriteGeneration;
  const list=Array.from(files||[]);
  if(!list.length||list.length>MAX_SPRITE_FILES||list.reduce((n,f)=>n+(Number.isFinite(f?.size)?f.size:0),0)>MAX_SPRITE_TOTAL){
    spriteStatus("Choose 1–512 small PNG or WebP files (32 MiB total). Existing sprites unchanged.");return;
  }
  const accepted=new Map();
  for(const file of list){
    const info=spriteName(file);
    if(!info||accepted.has(info.key)||!(await validSpriteHeader(file,info.extension)))continue;
    if(generation!==spriteGeneration){revokeSprites(accepted);return;}
    try{accepted.set(info.key,URL.createObjectURL(file));}catch{}
  }
  if(generation!==spriteGeneration){revokeSprites(accepted);return;}
  if(!accepted.size){spriteStatus("No valid sprite files selected. Existing sprites unchanged.");return;}
  revokeSprites(localSprites);localSprites=accepted;
  spriteStatus(accepted.size+" local sprite"+(accepted.size===1?"":"s")+" loaded"+(list.length>accepted.size?" · "+(list.length-accepted.size)+" skipped":"")+". This tab only.");
  refreshSpriteBoard();
}
function clearLocalSprites(){
  ++spriteGeneration;revokeSprites(localSprites);localSprites=new Map();
  $("sprite-files").value="";spriteStatus("Imported sprites cleared. Local pack images remain available.");refreshSpriteBoard();
}
$("sprite-files").addEventListener("change",()=>loadLocalSprites($("sprite-files").files));
$("sprite-clear").addEventListener("click",clearLocalSprites);
// The profile is a display of the public turn-start state, not a reconstructed
// game scene. The optional mechanics catalog supplies species types/stat data.
// Retain sprite and HUD nodes across snapshots whenever species and catalog
// identity are unchanged. Only changed slots replace their artwork.
const BASE_STAT_LABELS=[["hp","HP"],["atk","Attack"],["def","Defense"],["spa","Sp. Atk"],["spd","Sp. Def"],["spe","Speed"]];
function catalogRecord(boards,slot,species){
  if(!Array.isArray(boards)||typeof species!=="string"||!species)return null;
  return boards.find(b=>b&&b.slot===slot&&b.species===species)
    ||boards.find(b=>b&&b.species===species)
    ||null;
}
function observedCatalog(t,slot,species){
  // Turn-start boards describe the occupants at the beginning of the turn.
  // After a recorded switch or form change, reuse an exact species/form catalog
  // from this report rather than dropping types and base stats mid-playback.
  const local=catalogRecord(t?.mechanics?.boards,slot,species);
  if(local)return local;
  for(const turn of report?.turns||[]){
    const found=catalogRecord(turn?.mechanics?.boards,slot,species);
    if(found)return found;
  }
  return null;
}
function boardDescriptor(t,slot){
  const m=t.start?.[slot],seen=!!(m&&typeof m.species==="string"&&m.species.trim());
  const catalog=seen?observedCatalog(t,slot,m.species):null;
  const types=Array.isArray(catalog?.types)?[...new Set(catalog.types.filter(x=>Object.hasOwn(TYPE_MARKS,x)))]:[];
  const stats=catalog?.base_stats;
  const completeStats=stats&&BASE_STAT_LABELS.every(([key])=>Number.isInteger(stats[key])&&stats[key]>0&&stats[key]<=255)?stats:null;
  const key=JSON.stringify([seen?m.species:null,types,completeStats?BASE_STAT_LABELS.map(([k])=>completeStats[k]):null]);
  return {m,seen,types,stats:completeStats,key};
}
function buildBoardSlot(slot,desc,perspective){
  const {m,seen,types,stats,key}=desc;
  const box=el("article",undefined,"mon");
  box.setAttribute("data-slot",slot);
  const identity=el("div",undefined,"mon-identity"),label=el("div",undefined,"mon-text");
  const emblem=el("span","?","mon-emblem");emblem.setAttribute("aria-hidden","true");
  label.append(el("strong",seen?m.species:"Not observed","mon-name"),el("small","Slot "+slot.slice(-1).toUpperCase(),"mon-slot"));
  if(seen)mountSpeciesSprite(identity,m.species,slot.startsWith(perspective)?"back":"front","mon-sprite",emblem,label);
  else identity.append(emblem,label);
  box.append(identity);
  const view={box,key,meta:null,status:null,hpText:null,bar:null,boostNode:null,statButton:null};
  if(!seen)return view;
  if(types.length){
    const typeRow=el("div",undefined,"mon-types");
    for(const type of types){
      const badge=el("span",undefined,"mon-type type-"+type.toLowerCase()),mark=el("span",undefined,"type-mark");
      mark.setAttribute("aria-hidden","true");mark.setAttribute("data-symbol",TYPE_MARKS[type]);
      badge.append(mark,el("span",type));typeRow.append(badge);
    }
    box.append(typeRow);
  }
  view.meta=el("div",undefined,"mon-meta");view.status=el("span");view.hpText=el("span");
  view.meta.append(view.status,view.hpText);box.append(view.meta);
  if(stats){
    const button=el("button","Base stats","mon-dex");
    button.type="button";button.setAttribute("aria-haspopup","dialog");
    button.setAttribute("aria-controls","base-stats-dialog");button.setAttribute("aria-expanded","false");
    button.setAttribute("data-species",m.species);button.setAttribute("aria-label","View "+m.species+" base stats");
    button.addEventListener("click",()=>openSpeciesStats(m.species,BASE_STAT_LABELS,stats,button,slot));
    view.statButton=button;box.append(button);
  }
  return view;
}
function setBoardText(node,value){if(node.textContent!==value)node.textContent=value;}
function updateBoardSlot(view,desc,partial){
  const {m,seen,types}=desc,{box}=view;
  const cls="mon"+(!seen?" is-unknown":m.fainted?" is-fainted":"")+(types.length?" type-theme-"+types[0].toLowerCase():"");
  if(box.className!==cls)box.className=cls;
  if(!seen)return;
  const hp=validPlaybackHP(m.hp_fraction);
  setBoardText(view.status,m.fainted?"Fainted":partial?"Status —":m.status?m.status.toUpperCase():"No status");
  setBoardText(view.hpText,hp===null?"HP unknown":percent(hp));
  if(hp===null){
    if(view.bar){view.bar.remove();view.bar=null;}
  }else{
    if(!view.bar){
      const bar=el("progress",undefined,"hp");bar.max=1;
      bar.setAttribute("aria-label",m.species+" reported HP");
      box.insertBefore(bar,view.boostNode||view.statButton||null);view.bar=bar;
    }
    if(view.bar.value!==hp)view.bar.value=hp;
    const barClass="hp"+(hp<.35?" low":"");
    if(view.bar.className!==barClass)view.bar.className=barClass;
  }
  const boosts=Object.entries(partial?{}:m.boosts||{}).filter(([,n])=>n!==0).map(([stat,n])=>stat.toUpperCase()+" "+(n===null?"?":n>0?"+"+n:n)).join(" · ");
  if(boosts){
    if(!view.boostNode){view.boostNode=el("div",boosts,"boosts");box.insertBefore(view.boostNode,view.statButton||null);}
    else setBoardText(view.boostNode,boosts);
  }else if(view.boostNode){view.boostNode.remove();view.boostNode=null;}
}
function renderBoard(t,perspective,partial=false,force=false,changedSlots=null){
  closeSpeciesStats();
  clearPlaybackEffects();
  const boards=$("boards"),reset=force||boardPerspective!==perspective||boardViews.size!==4;
  const ariaLabel=partial?"Recorded intermediate species and HP; other mechanics may be unavailable":"Active battle roster; observed state";
  if(boards.getAttribute("aria-label")!==ariaLabel)boards.setAttribute("aria-label",ariaLabel);
  if(reset){
    boards.replaceChildren();boardSlots=new Map();boardViews=new Map();boardPerspective=perspective;
    const other=perspective==="p1"?"p2":"p1";
    for(const side of [other,perspective]){
      if(side===perspective){const divider=el("div","VS","board-divider");divider.setAttribute("aria-hidden","true");boards.append(divider);}
      const group=el("section",undefined,"board-side "+(side===perspective?"own-side":"opponent-side"));
      group.append(el("h3",side===perspective?"Your active Pokémon":"Opponent active Pokémon","side-label"));
      const grid=el("div",undefined,"mon-grid");
      for(const slot of [side+"a",side+"b"]){
        const desc=boardDescriptor(t,slot),view=buildBoardSlot(slot,desc,perspective);
        boardViews.set(slot,view);boardSlots.set(slot,view.box);
        updateBoardSlot(view,desc,partial);grid.append(view.box);
      }
      group.append(grid);boards.append(group);
    }
  }else{
    for(const slot of partial&&changedSlots?changedSlots:PLAYBACK_SLOTS){
      const desc=boardDescriptor(t,slot);
      let view=boardViews.get(slot);
      if(view.key!==desc.key){
        const replacement=buildBoardSlot(slot,desc,perspective);
        view.box.replaceWith(replacement.box);view=replacement;
        boardViews.set(slot,view);boardSlots.set(slot,view.box);
      }
      updateBoardSlot(view,desc,partial);
    }
  }
  if(partial)return;
  const ctx=t.start_context||{},effects=ctx.side_effects||{};
  const other=perspective==="p1"?"p2":"p1";
  const list=x=>Array.isArray(x)&&x.length?x.join(" · "):"None recorded";
  $("conditions").replaceChildren(el("div","Weather: "+(ctx.weather||"Not recorded")),
    el("div","Field: "+list(ctx.field_effects)),el("div","Your side: "+list(effects[perspective])),
    el("div","Opponent: "+list(effects[other])));
}
// The nonmodal top-layer inspector is positioned beside the observed species.
let baseStatsOpener=null;
function supportsNativePopover(panel){
  return typeof panel.showPopover==="function"&&typeof panel.hidePopover==="function";
}
function closeSpeciesStats(restoreFocus=false){
  const opener=baseStatsOpener;
  if(!opener)return;
  baseStatsOpener=null;
  opener.setAttribute("aria-expanded","false");
  const panel=$("base-stats-dialog");
  if(supportsNativePopover(panel))panel.hidePopover();
  panel.hidden=true;
  if(restoreFocus)(opener.isConnected!==false?opener:$("play-turns")).focus({preventScroll:true});
}
function positionSpeciesStats(){
  if(!baseStatsOpener)return;
  if(baseStatsOpener.isConnected===false){closeSpeciesStats();return;}
  const popover=$("base-stats-dialog"),viewport=window.visualViewport;
  const width=viewport?.width||window.innerWidth||document.documentElement?.clientWidth||1024;
  const height=viewport?.height||window.innerHeight||document.documentElement?.clientHeight||768;
  const x0=viewport?.offsetLeft||0,y0=viewport?.offsetTop||0,pad=8,gap=8;
  const left=x0+pad,top=y0+pad,right=x0+width-pad,bottom=y0+height-pad;
  const anchor=baseStatsOpener.getBoundingClientRect();
  if(anchor.right<x0||anchor.left>x0+width||anchor.bottom<y0||anchor.top>y0+height){closeSpeciesStats();return;}
  popover.style.maxWidth=Math.max(0,width-pad*2)+"px";
  popover.style.maxHeight=Math.max(0,height-pad*2)+"px";
  const {width:w,height:h}=popover.getBoundingClientRect();
  let x=anchor.right+gap,y=anchor.top;
  if(x+w>right){
    if(anchor.left-gap-w>=left)x=anchor.left-gap-w;
    else {x=anchor.left;y=anchor.bottom+gap;if(y+h>bottom)y=anchor.top-gap-h;}
  }
  const clamp=(n,min,max)=>Math.min(Math.max(n,min),Math.max(min,max));
  popover.style.left=clamp(x,left,right-w)+"px";
  popover.style.top=clamp(y,top,bottom-h)+"px";
}
function openSpeciesStats(species,labels,stats,opener,slot){
  if(baseStatsOpener===opener){closeSpeciesStats(true);return;}
  // Freeze active playback without resetting an already displayed final board.
  if(playbackSession)stopPlayback();
  if(opener.isConnected===false){
    const replacement=boardSlots.get(slot)?.querySelector(".mon-dex");
    if(!replacement||replacement.getAttribute("data-species")!==species){$("play-turns").focus({preventScroll:true});return;}
    opener=replacement;
  }
  const wasOpen=!!baseStatsOpener;
  if(baseStatsOpener)baseStatsOpener.setAttribute("aria-expanded","false");
  baseStatsOpener=opener;
  opener.setAttribute("aria-expanded","true");
  $("base-stats-title").textContent=species+" · Base stats";
  $("base-stats-bars").replaceChildren(...labels.map(([key,name])=>{
    const row=el("div",undefined,"mon-stat-row"),bar=el("progress",undefined,"stat-meter");
    bar.max=255;bar.value=stats[key];bar.setAttribute("aria-label",species+" base "+name);
    row.append(el("span",name),bar,el("strong",String(stats[key])));return row;
  }));
  if(!wasOpen){
    const panel=$("base-stats-dialog");
    if(!supportsNativePopover(panel))panel.removeAttribute("popover");
    panel.hidden=false;
    if(supportsNativePopover(panel))panel.showPopover();
  }
  positionSpeciesStats();
  if(baseStatsOpener)$("base-stats-close").focus({preventScroll:true});
}
$("base-stats-close").addEventListener("click",()=>closeSpeciesStats(true));
document.addEventListener?.("keydown",e=>{
  if(baseStatsOpener&&e.key==="Escape"){e.preventDefault();closeSpeciesStats(true);}
});
document.addEventListener?.("click",e=>{
  if(!baseStatsOpener||$("base-stats-dialog").contains?.(e.target)||baseStatsOpener.contains?.(e.target)||e.target?.closest?.(".mon-dex"))return;
  closeSpeciesStats();
});
window.addEventListener("resize",positionSpeciesStats);
window.addEventListener("scroll",positionSpeciesStats,true);
window.visualViewport?.addEventListener("resize",positionSpeciesStats);
window.visualViewport?.addEventListener("scroll",positionSpeciesStats);
// Parser flags are evidence categories. These prompts are review questions, not
// inferred causal mistakes, legal actions, or labels produced by the model.
const REVIEW_GROUPS={
  decision:{label:"Decision review",prompt:"Inspect the positions and actions before the faint exchange. Could a known move, switch or defensive option change the risk? Legality and outcome are not established."},
  randomness:{label:"Critical-hit context",prompt:"Check whether the hit was guaranteed to be critical or could have been random. Compare normal and critical scenario ranges when available."},
  observed:{label:"Observed HP loss",prompt:"Review the logged HP readings and surrounding effects. Supported defensive alternatives are conditional; the HP change alone does not establish the cause or grade the decision."},
  uncertain:{label:"Uncertain outcome",prompt:"Inspect the surrounding events. The recorded signal alone does not establish why the action failed or whether a different action would have helped."},
  model:{label:"Estimated shift",prompt:"Check all intervening events and the model contributions. The estimate is not a causal explanation or a move grade."}
};
function reviewGroup(category){
  if(category==="unfavorable_faint_exchange")return "decision";
  if(category==="critical_hit_received")return "randomness";
  if(category==="large_observed_hp_loss")return "observed";
  return "uncertain";
}
function reviewTag(group){
  return el("span",REVIEW_GROUPS[group].label,"review-tag review-"+group);
}
// Selecting a turn from detailed evidence is not a navigation action. Retain
// the source control's focus and viewport position even if coaching above it
// changes height. The separate Back to battle link is deliberate navigation.
function selectTurnInPlace(i,source){
  const top=source?.getBoundingClientRect().top;
  selectTurn(i);
  if(Number.isFinite(top)){
    const delta=source.getBoundingClientRect().top-top;
    if(Math.abs(delta)>1)window.scrollBy?.(0,delta);
  }
}
function updateRoadmapSelection(i){
  for(const [index,b] of roadmapButtons){
    b.setAttribute("aria-pressed",String(i===index));
    b.classList.toggle("is-selected",i===index);
  }
}
function renderRoadmap(turns,largest,hasModel){
  roadmapButtons=new Map();
  const first=$("roadmap-turns"), rest=$("roadmap-more-turns");
  first.replaceChildren();rest.replaceChildren();$("roadmap-more").open=false;
  const flagged=turns.map((t,i)=>({t,i,groups:[...new Set((t.review_points||[]).map(p=>reviewGroup(p.category)))]}))
    .filter(x=>x.groups.length||hasModel&&x.i===largest);
  const countGroups=["decision","randomness","uncertain"];
  if(flagged.some(x=>x.groups.includes("observed")))countGroups.push("observed");
  const counts=Object.fromEntries(countGroups.map(g=>[g,flagged.filter(x=>x.groups.includes(g)).length]));
  $("roadmap-counts").replaceChildren(...Object.entries(counts).map(([g,n])=>{
    const item=el("span",undefined,"roadmap-count review-"+g);
    item.append(el("strong",String(n)),el("span",REVIEW_GROUPS[g].label+(n===1?" turn":" turns")));return item;
  }));
  // Only the largest available modeled drop is singled out; other evidence
  // turns remain chronological, avoiding an invented severity ranking.
  if(hasModel&&largest!==null)flagged.sort((a,b)=>Number(b.i===largest)-Number(a.i===largest)||a.i-b.i);
  $("roadmap-order").textContent=flagged.length
    ?(hasModel&&largest!==null?"Largest estimated drop first; other flagged turns in replay order.":"Flagged turns in replay order.")+" Categories can overlap."
    :"No flagged events or estimated drop to surface. This is not evidence of mistake-free play.";
  $("roadmap-more").hidden=flagged.length<=3;
  $("roadmap-more-label").textContent="Show "+Math.max(0,flagged.length-3)+" more flagged turns";
  for(const [rank,x] of flagged.entries()){
    const b=el("button",undefined,"roadmap-card");
    b.type="button";
    const headline=el("span",undefined,"roadmap-card-head");
    headline.append(el("strong","Turn "+x.t.turn));
    if(hasModel&&Number.isFinite(x.t.change_to_next_turn)){
      headline.append(el("span",pp(x.t.change_to_next_turn)+" estimate change",x.t.change_to_next_turn<0?"negative":"hint"));
    }
    const tags=el("span",undefined,"roadmap-tags");
    if(hasModel&&x.i===largest)tags.append(reviewTag("model"));
    for(const g of x.groups)tags.append(reviewTag(g));
    const reasons=[...new Set((x.t.review_points||[]).map(p=>human(p.category)))];
    b.append(headline,tags,el("span",reasons.join(" · ")||"Largest estimate drop across logged turns","roadmap-card-text"),
      el("span","Select turn","roadmap-action"));
    b.setAttribute("aria-pressed","false");
    b.addEventListener("click",()=>selectTurnInPlace(x.i,b));
    roadmapButtons.set(x.i,b);
    (rank<3?first:rest).append(b);
  }
}
function renderReviewPoints(t,hasModel){
  const container=$("points");
  container.replaceChildren();$("review-title").textContent="Turn "+t.turn+" · review opportunities";
  const shownPrompts=new Set();
  function card(group,title,body){
    const box=el("article",undefined,"point point-"+group);
    box.append(reviewTag(group),el("strong",title),el("p",body));
    // Preserve every recorded observation, but give the same coaching prompt
    // only once per evidence group on this turn.
    if(!shownPrompts.has(group)){
      box.append(el("p",REVIEW_GROUPS[group].prompt,"review-prompt"));
      shownPrompts.add(group);
    }
    return box;
  }
  if(hasModel&&Number.isFinite(t.change_to_next_turn)&&t.change_to_next_turn<0){
    container.append(card("model",pp(t.change_to_next_turn)+" during turn "+t.turn,"The estimated change spans all logged events and replacements; it is not attributable to one action."));
  }
  for(const p of t.review_points||[]){
    const group=reviewGroup(p.category);
    container.append(card(group,human(p.category),p.explanation));
  }
  if(!container.children.length)container.append(el("p","No flagged observations for this turn. Unflagged turns can still contain decisions worth reviewing.","empty"));
  if(t.mechanics?.alternatives?.available){
    const link=el("a","Inspect conditional move comparisons →","review-link");
    link.href="#alternative-panel";
    link.addEventListener("click",event=>navigateSection(event,"alternative-panel"));
    container.append(link);
  }
  if(preferredJoint(t)?.available){
    const link=el("a","Inspect paired-action scenarios →","review-link");
    link.href="#joint-panel";
    link.addEventListener("click",event=>navigateSection(event,"joint-panel"));
    container.append(link);
  }
}
function renderChartData(turns,available){
  $("chart-data").hidden=!available;
  $("chart-data-rows").replaceChildren(...(available?turns.map(t=>{
    const row=el("tr"),change=t.change_to_next_turn;
    const heading=el("th",String(t.turn));heading.scope="row";
    row.append(heading,el("td",percent(t.estimated_win_probability_at_start)),
      el("td",typeof change==="number"?pp(change):"—"));
    return row;
  }):[]));
}
function renderOutlook(t, next){
  $("outlook-title").textContent="Turn "+t.turn+" outlook";
  const available=report.probability_model.available;
  $("turn-outlook").hidden = !available;
  const before=available?t.estimated_win_probability_at_start:null;
  const after=available?next?.estimated_win_probability_at_start:null;
  const delta=typeof before==="number" && typeof after==="number"?after-before:null;
  $("before-prob").textContent=percent(before);
  $("after-label").textContent=next?"After turn":"Final result";
  $("after-prob").textContent=next?percent(after):resultLabel(report.result);
  $("after-prob").className=next?"":"actual-result "+report.result;
  $("turn-delta").textContent=typeof delta==="number"?pp(delta):"—";
  $("turn-delta").className=delta===null?"":delta>0?"positive":delta<0?"negative":"neutral";
  $("outlook-note").textContent=!next
    ?"Battle ended. The final result is observed, not a model estimate. Earlier estimates are exploratory."
    :available?"Exploratory estimate, not a move grade. After = start of turn "+next.turn+", including intervening events and replacements."
    :"Probability estimates are unavailable for this replay.";
}
function renderFactors(container, factors, change){
  const visible=factors.filter(f=>Math.abs(f.contribution)>=.0005);
  container.replaceChildren();
  for(const f of visible){
    const row=el("div",undefined,"factor");
    const heading=el("div",undefined,"factor-heading");
    heading.append(el("strong",f.label),el("strong",pp(f.contribution),f.contribution>0?"positive":"negative"));
    row.append(heading);
    const details=f.inputs.map(input=>{
      const format=n=>Number(n.toFixed(2)).toString();
      return input.label+": "+(change?format(input.from)+" → ":"")+format(input.to);
    });
    row.append(el("p",details.join(" · "),"hint"));
    container.append(row);
  }
  if(!visible.length)container.append(el("p","No material model contribution at this precision.","hint"));
}
function renderExplanation(t){
  const explain=t.probability_explanation;
  $("explanation").hidden=!explain;
  $("before-factors").replaceChildren();
  $("change-factors").replaceChildren();
  $("explanation-preview").textContent="";
  if(!explain)return;
  const factors=(Array.isArray(explain.change)?explain.change:explain.before)||[];
  const largest=factors.filter(f=>Math.abs(f.contribution)>=.0005)
    .slice().sort((a,b)=>Math.abs(b.contribution)-Math.abs(a.contribution))[0];
  if(largest)$("explanation-preview").textContent="Largest "+(explain.change?"change":"estimate")+" contribution: "+largest.label+" ("+pp(largest.contribution)+")";
  $("why-before").textContent="Why "+percent(t.estimated_win_probability_at_start)+" before turn "+t.turn+"?";
  renderFactors($("before-factors"),explain.before,false);
  $("why-change-wrap").hidden=!Array.isArray(explain.change);
  if(Array.isArray(explain.change)){
    $("why-change").textContent="Why "+pp(t.change_to_next_turn)+" during turn "+t.turn+"?";
    renderFactors($("change-factors"),explain.change,true);
  }
}
function renderAlternatives(t){
  const alt=t.mechanics?.alternatives, groups=$("alternative-groups");
  $("alternative-panel").hidden=!alt;
  $("alternative-title").textContent="Turn "+t.turn+" · conditional move comparison";
  $("alternative-status").textContent="";
  groups.replaceChildren();
  $("alternative-assumption-list").replaceChildren();
  $("alternative-assumptions").hidden=!alt?.assumptions?.length;
  if(!alt)return;
  $("alternative-assumption-list").replaceChildren(...(alt.assumptions||[]).map(x=>el("li",x)));
  $("alternative-status").textContent=alt.available
    ?"Compare known pre-turn moves against the same target, assuming they hit. This is not a best-move recommendation."
    :alt.reason||"No supported conditional comparisons.";
  if(!alt.available)return;
  const threshold={below:"Below displayed HP",overlap:"Overlaps displayed HP",at_or_above:"Reaches displayed HP",unknown:"Displayed HP unknown"};
  const range=d=>Number.isFinite(d?.min)&&Number.isFinite(d?.max)
    ?d.min.toFixed(1)+"–"+d.max.toFixed(1)+"% of full target HP":"Unavailable";
  const speed=s=>s?s.min===s.max?String(s.min):s.min+"–"+s.max:"unknown";
  for(const g of alt.groups||[]){
    const card=el("article",undefined,"mechanics-card alternative-group");
    card.append(el("h3",g.actor+" → "+g.target,"alternative-group-head"));
    card.append(el("p",(g.form==="mega"?"Conditional Mega form · ":"Current form · ")+g.scenario,"hint"));
    card.append(el("p","Target HP before turn: "+percent(g.target_hp_fraction)+" · Scenario max HP: "+g.target_scenario_max_hp,"hint"));
    card.append(el("p","Conditional speed: "+speed(g.actor_speed)+" vs "+speed(g.target_speed),"hint"));
    for(const c of g.candidates||[]){
      const row=el("div",undefined,"move-option alternative-move");
      const heading=el("div",undefined,"factor-heading");
      heading.append(el("strong",c.move),el("strong",range(c.damage),"conditional-range"));
      row.append(heading);
      row.append(el("p",c.source+" · base priority "+(c.base_priority??"?")+(c.damage?.effective_type?" · "+c.damage.effective_type:""),"hint"));
      const notes=[threshold[c.threshold]||"HP comparison unavailable"];
      if(c.spread)notes.push("Named target only");
      if(c.ally_risk)notes.push("Possible ally damage not calculated");
      row.append(el("p",notes.join(" · "),"hint"));
      card.append(row);
    }
    if(g.separated_damage?.length){
      const d=el("details",undefined,"inline-disclosure");
      d.append(el("summary","Non-overlapping damage ranges"));
      const list=el("ul");
      list.append(...g.separated_damage.map(x=>el("li",x.higher+" exceeds "+x.lower+" in this fixed hit scenario.")));
      d.append(list);card.append(d);
    }
    groups.append(card);
  }
  for(const c of alt.protection_checks||[]){
    const card=el("article",undefined,"mechanics-card alternative-group protection-check");
    card.append(el("h3",c.actor+" · Protect what-if","alternative-group-head"));
    card.append(el("p","Recorded incoming hit: "+c.attacker+" · "+c.move+(c.observed_critical?" (critical)":"")));
    if(c.state_basis)card.append(el("p",c.state_basis,"hint"));
    card.append(el("p",c.assumption,"hint"));
    const d=el("details",undefined,"inline-disclosure");
    d.append(el("summary","Conditional unprotected hit ranges"));
    for(const scenario of c.scenarios||[]){
      const row=el("div",undefined,"move-option");
      row.append(el("strong",scenario.label),el("p","Normal: "+range(scenario.normal)),el("p","Critical: "+range(scenario.critical)));
      d.append(row);
    }
    if(c.scenarios?.length)card.append(d);
    groups.append(card);
  }
}
// Replay-driven joint scenarios are an opt-in restricted calculation. Keep
// all unavailable states explicit and never sort choices by outcome metrics.
function jointRange(r,unit="",signed=false){
  if(!Number.isFinite(r?.min)||!Number.isFinite(r?.max))return "Unavailable";
  const number=n=>signed&&n>0?"+"+n:n<0?"−"+Math.abs(n):String(n);
  return (r.min===r.max?number(r.min):number(r.min)+" to "+number(r.max))+(unit?" "+unit:"");
}
function renderJointEvidence(evidence,hasJoint,perspective){
  const detail=$("joint-evidence"),list=$("joint-evidence-list"), assumptions=$("joint-evidence-assumptions");
  detail.hidden=true;detail.open=false;list.replaceChildren();assumptions.replaceChildren();
  $("joint-evidence-status").textContent="";
  if(!hasJoint||evidence?.mode!=="preturn-conditional-evidence")return;
  detail.hidden=false;
  $("joint-evidence-status").textContent=(evidence.reason?evidence.reason+" ":"")+
    "These are reported or earlier-observed candidates, not confirmed selectable actions. Conditional candidates may still be omitted from joint scenarios. Earlier reserve observations are not current HP or legality guarantees.";
  assumptions.replaceChildren(...(evidence.assumptions||[]).map(x=>el("li",x)));
  const actors=evidence.actors||[];
  const bySlot=new Map(actors.map(a=>[a.slot,a.species]));
  const label={conditional:"Conditional candidate",blocked:"Conditionally blocked",unsupported:"Unsupported candidate"};
  for(const actor of actors){
    const card=el("article",undefined,"mechanics-card joint-evidence-actor");
    card.append(el("strong",(actor.slot?.startsWith(perspective)?"Your ":"Opponent ")+actor.species));
    card.append(el("p","Ability evidence: "+(actor.ability_source||"unknown")+" · Item evidence: "+(actor.item_source||"unknown"),"hint"));
    for(const action of actor.actions||[]){
      const box=el("div",undefined,"move-option");
      const name=action.kind==="switch"?"Switch to "+action.entrant_species:action.move||human(action.kind);
      const slots=["attack","support"].includes(action.kind)?(Array.isArray(action.target_slots)&&action.target_slots.length?action.target_slots:action.target_slot?[action.target_slot]:[]):[];
      const targetSide=supportSideTarget(action,perspective);
      const target=targetSide?" → "+targetSide:slots.length?" → "+slots.map(slot=>(bySlot.get(slot)||slot)+" ("+slot.toUpperCase()+")").join(" + "):"";
      box.append(el("strong",name+target),el("p",(label[action.status]||"Unresolved candidate")+" · "+action.source,"hint"));
      for(const reason of action.reasons||[])box.append(el("p",reason,"hint"));
      card.append(box);
    }
    for(const move of actor.unsupported_moves||[]){
      const box=el("div",undefined,"move-option");
      box.append(el("strong",move.move),el("p","Unsupported move · "+move.source,"hint"),el("p",move.reason,"hint"));card.append(box);
    }
    if(!(actor.actions||[]).length&&!(actor.unsupported_moves||[]).length)
      card.append(el("p","No supported pre-turn move or switch candidates identified.","hint"));
    if(actor.reserve_reason)card.append(el("p",actor.reserve_reason,"hint"));
    for(const r of actor.reserve_evidence||[])
      card.append(el("p","Previously observed reserve: "+r.species+" · previous HP "+percent(r.hp_fraction)+" · switched out turn "+r.switched_out_turn+"; no switch outcome inferred here.","hint"));
    list.append(card);
  }
}
const JOINT_NEUTRAL_MODE="replay-neutral-joint-v1", JOINT_IMPORTED_MODE="replay-imported-vs-neutral-joint-v1";
const supportedJointMode=mode=>[JOINT_NEUTRAL_MODE,JOINT_IMPORTED_MODE].includes(mode);
function preferredJoint(t){
  const neutral=t.mechanics?.joint_scenarios, imported=t.mechanics?.joint_imported_scenarios;
  return neutral?.available?neutral:imported?.available?imported:neutral||imported;
}
let jointTurn=null;
$("joint-build-mode").addEventListener("change",e=>{if(jointTurn)renderJointScenarios(jointTurn,e.target.value);});
function renderJointScenarios(t,requested=null){
  jointTurn=t;
  const neutral=t.mechanics?.joint_scenarios, imported=t.mechanics?.joint_imported_scenarios;
  const scenario=(requested==="neutral"?neutral:requested==="imported"?imported:null)||preferredJoint(t);
  const isImported=scenario?.mode===JOINT_IMPORTED_MODE, choices=$("joint-choices"), rosterList=$("joint-roster-list");
  $("joint-build-picker").hidden=!(neutral&&imported);
  $("joint-build-mode").value=scenario===imported&&imported?"imported":"neutral";
  $("joint-panel").hidden=!scenario;
  $("joint-title").textContent="Turn "+t.turn+" · conditional joint-action scenarios";
  $("joint-badge").textContent="";
  $("joint-status").textContent="";
  $("joint-enumeration").hidden=true;$("joint-enumeration").replaceChildren();
  choices.replaceChildren();rosterList.replaceChildren();$("joint-roster").hidden=true;$("joint-roster").open=false;
  $("joint-assumptions").hidden=true;$("joint-assumptions").open=false;$("joint-assumption-list").replaceChildren();
  renderJointEvidence(t.mechanics?.action_evidence,!!scenario,report?.perspective||scenario?.perspective);
  if(!scenario)return; // Older payloads don't show a nonfunctional panel.
  if(!supportedJointMode(scenario.mode)){
    $("joint-badge").textContent="Unsupported format";
    $("joint-status").textContent="This report uses an unsupported joint-scenario format.";
    return;
  }
  $("joint-badge").textContent=scenario.available?(isImported?"Imported player build":"Neutral build scenarios"):"Unavailable";
  $("joint-status").textContent=scenario.available
    ?(isImported?"Imported player builds vs neutral opposing builds; hidden sets, legal selection and unmodeled effects remain unresolved.":"Neutral level-50 zero-SP assumptions on both sides, even with an imported team.")+" Replay HP is rounded to hypothetical integer HP. Opposing profiles use pre-turn known action evidence and a bounded computational selection, not a likelihood model. Ranges are possible outcomes, not probabilities, move grades, or recommendations."
     : (isImported?"Imported-player scenario: ":"")+(scenario.reason||"No supported conditional paired-action scenarios for this turn.");
  $("joint-assumptions").hidden=!scenario.assumptions?.length;
  $("joint-assumption-list").replaceChildren(...(scenario.assumptions||[]).map(a=>el("li",a)));
  const enumeration=scenario.enumeration;
  if(enumeration){
    const counts=el("div",undefined,"joint-counts");
    for(const [label,included,total,omitted] of [
      ["Your paired choices",enumeration.own_included,enumeration.own_total,enumeration.omitted_own],
      ["Opposing response profiles",enumeration.opponent_included,enumeration.opponent_total,enumeration.omitted_opponent]
    ]){
      if(!Number.isFinite(total)||!Number.isFinite(included))continue;
      const item=el("div",undefined,"joint-count");
      item.append(el("span",label,"hint"),el("strong",included+" of "+total+(scenario.available?" included":" selected for attempted evaluation")));
      if(Number.isFinite(omitted)&&omitted>0)item.append(el("p",omitted+" omitted","hint"));
      counts.append(item);
    }
    if(counts.children.length){
      $("joint-enumeration").append(counts);
      if(!scenario.available)$("joint-enumeration").append(el("p","No outcomes were calculated for this turn.","hint"));
      if(enumeration.omitted_own>0||enumeration.omitted_opponent>0)
        $("joint-enumeration").append(el("p","The evaluated subset is not exhaustive. Omitted profiles have no inferred outcomes.","hint"));
      if(enumeration.budget_fallback==="bounded_diverse")
        $("joint-enumeration").append(el("p","A bounded diverse profile sample was selected to fit the computation budget, not according to likelihood or move quality.","hint"));
      $("joint-enumeration").hidden=false;
    }
  }
  const roster=Array.isArray(scenario.roster)?scenario.roster:[];
  const byId=new Map(roster.map(x=>[x.id,x]));
  const bySlot=new Map(roster.map(x=>[x.slot,x]));
  const perspective=report?.perspective||scenario.perspective;
  const opposite=perspective==="p1"?"p2":"p1";
  const sideLabel=side=>side===perspective?"Your side":"Opposing side";
  const monLabel=(id,slot)=>{
    const r=byId.get(id)||bySlot.get(slot);
    return r?.species?(r.species+(r.slot?" ("+r.slot.slice(-1).toUpperCase()+")":"")):(slot||id||"Unknown");
  };
  for(const mon of roster){
    const box=el("div",undefined,"mechanics-card");
    box.append(el("strong",sideLabel(mon.side)+" · "+monLabel(mon.id,mon.slot)));
    if(typeof mon.build_source==="string"&&mon.build_source)box.append(el("p","Scenario build: "+mon.build_source,"hint"));
    if(mon.slot===null&&Number.isInteger(mon.last_seen_turn))box.append(el("p","Previously observed reserve · last seen turn "+mon.last_seen_turn+(Number.isInteger(mon.switched_out_turn)?" · switched out turn "+mon.switched_out_turn:""),"hint"));
    box.append(el("p","Starting scenario HP: "+mon.hp+" / "+mon.max_hp+(Number.isFinite(mon.hp_fraction)?" · replay "+percent(mon.hp_fraction):"")));
    if(mon.speed)box.append(el("p","Conditional speed: "+jointRange(mon.speed),"hint"));
    if(Number.isFinite(mon.speed_with_tailwind))box.append(el("p","Conditional speed with Tailwind: "+mon.speed_with_tailwind+" (not guaranteed activation)","hint"));
    if(mon.paralyzed===true)box.append(el("p","Scenario paralysis: "+(mon.slot?"recorded":"earlier observed")+" · speed already adjusted; attempted moves may proceed or be interrupted, without odds. Switches are unaffected.","hint"));
    rosterList.append(box);
  }
  $("joint-roster").hidden=!roster.length;
  if(!scenario.available)return;
  function describeAction(a){
    const actor=monLabel(a.actor_id,a.slot);
    if(a.kind==="switch")return actor+" switches to "+monLabel(a.entrant_id);
    const slots=Array.isArray(a.target_slots)&&a.target_slots.length?a.target_slots:a.target_slot?[a.target_slot]:[];
    const targetSide=supportSideTarget(a,perspective);
    const target=targetSide?" → "+targetSide:slots.length?" → "+slots.map(slot=>monLabel(undefined,slot)+" (starting occupant of "+slot.toUpperCase()+")").join(" + "):"";
    return actor+" · "+(a.move||(a.kind==="protect"?"Protect":human(a.kind)))+target;
  }
  function actionList(actions){
    const list=el("ul",undefined,"joint-actions");
    for(const a of actions||[]){
      const item=el("li");
      item.append(el("strong",describeAction(a)));
      const notes=[];
      if(Number.isFinite(a.effective_priority))notes.push("conditional priority "+formatPriority(a.effective_priority));
      if(a.kind!=="switch"&&(byId.get(a.actor_id)||bySlot.get(a.slot))?.paralyzed===true)notes.push("Paralysis: possible move interruption or execution, not weighted");
      if(a.kind==="protect"&&Array.isArray(a.success_outcomes))notes.push("included Protect branches: "+a.success_outcomes.map(x=>x?"success":"failure").join(" / "));
      if(a.kind==="support")notes.push(a.move==="Tailwind"&&supportSideTarget(a,perspective)?
        "Conditional side support; if executed, may change remaining same-priority action order (not guaranteed activation)":
        a.move==="Wide Guard"&&supportSideTarget(a,perspective)?"Conditional side support; shields against supported spread attacks if executed in time, not direct attacks":
        a.move==="Quick Guard"&&supportSideTarget(a,perspective)?"Conditional side support; shields against supported positive-priority attacks if executed in time, not ordinary attacks":
        a.move==="Scary Face"?"Conditional opposing-target support; lowers Speed by two stages if executed on a living unprotected target (minimum -6), potentially changing remaining same-priority order":
        "Conditional allied support; activation and effect depend on the response");
      if(a.conditional_flinch===true)notes.push("Conditional "+(a.entry_scope==="recorded replacement"?"first-action-after-recorded-replacement":"opening-turn")+" flinch on positive damage before the target acts, assuming no flinch immunity");
      if(a.conditional_speed_drop_on_positive_hit===1)notes.push("Conditional "+a.move+": each surviving unprotected recipient with positive damage loses one Speed stage; misses and zero damage do not drop Speed (minimum -6)");
      if(a.conditional_protection_break===true)notes.push("Conditional Feint: positive hit removes target Protect and target-side Quick/Wide Guard, not a partner's Protect");
      if(notes.length)item.append(el("p",notes.join(" · "),"hint"));
      list.append(item);
    }
    return list;
  }
  function exchanges(hp,ko){
    const row=el("div",undefined,"joint-exchanges");
    for(const [label,range,unit] of [["Net HP exchange",hp,"HP"],["Net KO exchange",ko,"Pokémon"]]){
      const metric=el("div",undefined,"joint-exchange");
      metric.append(el("span",label,"hint"),el("strong",jointRange(range,unit,true)));row.append(metric);
    }
    return row;
  }
  // A positive exchange is neither an expected value nor a move-quality score.
  choices.append(el("p","Net exchange = opposing loss minus your loss, in absolute simulated HP or Pokémon. Different max HP values limit interpretation; extrema do not imply frequency.","hint joint-exchange-note"));
  for(const [i,choice] of (scenario.choices||[]).entries()){
    const group=el("details",undefined,"joint-choice");
    group.open=i===0;
    const summary=el("summary");
    summary.append(el("strong",(choice.your_actions||[]).map(describeAction).join(" + ")||"Paired choice"),
      el("span",jointRange(choice.across_supplied_responses?.hp_exchange,"HP",true)+" · "+jointRange(choice.across_supplied_responses?.ko_exchange,"KOs",true)+" net exchange across included responses","hint joint-summary-metrics"));
    group.append(summary);
    const body=el("div",undefined,"joint-choice-body");
    body.append(actionList(choice.your_actions),exchanges(choice.across_supplied_responses?.hp_exchange,choice.across_supplied_responses?.ko_exchange));
    body.append(el("p","Response-specific outcomes","joint-response-heading"));
    for(const [j,response] of (choice.responses||[]).entries()){
      const r=el("details",undefined,"joint-response"), rs=el("summary");
      r.open=j===0;
      rs.append(el("strong",(response.opponent_actions||[]).map(describeAction).join(" + ")||"Opposing profile"),
        el("span",jointRange(response.hp_exchange,"HP",true)+" · "+jointRange(response.ko_exchange,"KOs",true)+" net exchange","hint joint-summary-metrics"));
      r.append(rs);
      const rb=el("div",undefined,"joint-response-body");
      rb.append(actionList(response.opponent_actions),exchanges(response.hp_exchange,response.ko_exchange));
      if(response.dynamic_order===true){
        const count=Array.isArray(response.feasible_move_orders)?response.feasible_move_orders.length:null;
        rb.append(el("p","Conditional dynamic speed order"+(count!==null?" · "+count+" included scheduled orders":"")+". Orders may include skipped actions and do not establish which moves execute.","hint"));
      }
      const sides=el("div",undefined,"joint-side-metrics");
      for(const side of [perspective,opposite]){
        const v=response.by_side?.[side];if(!v)continue;
        const card=el("div",undefined,"joint-side-card");
        card.append(el("strong",sideLabel(side)),el("p","HP lost: "+jointRange(v.hp_lost,"HP")),el("p","Pokémon fainted: "+jointRange(v.kos)),el("p","Active survivors: "+jointRange(v.active_alive)));sides.append(card);
      }
      rb.append(sides);
      if(response.active_slots?.length||response.resolved_attacks?.length||response.resolved_support?.length){
        const routing=el("details",undefined,"inline-disclosure joint-routing");
        routing.append(el("summary","Target routing after switch choices"),el("p","Assignments are hypothetical; they do not guarantee a hit or action execution.","hint"));
        const list=el("ul");
        for(const a of response.active_slots||[])list.append(el("li",a.slot.toUpperCase()+" · "+monLabel(a.recipient_id)));
        for(const a of response.resolved_support||[]){
          if(!a?.slot)continue;
          if(a.move==="Tailwind"&&["p1","p2"].includes(a.target_side)){
            list.append(el("li",a.slot.toUpperCase()+" → "+sideLabel(a.target_side)+" · Tailwind side support (not a Pokémon target) · remaining same-priority action order may change if it executes; hypothetical assignment, not guaranteed activation"));
          }else if(a.move==="Wide Guard"&&["p1","p2"].includes(a.target_side)){
            list.append(el("li",a.slot.toUpperCase()+" → "+sideLabel(a.target_side)+" · Wide Guard side support (not a Pokémon target) · shields supported spread attacks if executed in time, not direct attacks"));
          }else if(a.move==="Quick Guard"&&["p1","p2"].includes(a.target_side)){
            list.append(el("li",a.slot.toUpperCase()+" → "+sideLabel(a.target_side)+" · Quick Guard side support (not a Pokémon target) · shields supported positive-priority attacks if executed in time, not ordinary attacks"));
          }else if(a.target_slot)list.append(el("li",a.slot.toUpperCase()+" → "+a.target_slot.toUpperCase()+" · "+(a.move||"Support")+" recipient "+monLabel(a.recipient_id)+" · hypothetical assignment, not guaranteed activation"));
        }
        for(const a of response.resolved_attacks||[]){
          const rolls=(a.damage_outcomes||[]).filter(Number.isFinite);
          const helped=(a.damage_outcomes_with_helping_hand||[]).filter(Number.isFinite);
          list.append(el("li",a.slot.toUpperCase()+" → "+a.target_slot.toUpperCase()+" · recipient "+monLabel(a.recipient_id)+(rolls.length?" · included damage values "+jointRange({min:Math.min(...rolls),max:Math.max(...rolls)},"HP"):"")+(helped.length?" · conditional Helping Hand damage values "+jointRange({min:Math.min(...helped),max:Math.max(...helped)},"HP"):"")+(a.flinch_on_positive_hit===true?" · conditional flinch if a positive hit occurs before the target acts":"")+(a.protection_break_on_positive_hit===true?" · conditional protection removal only on a positive hit":"")+(a.speed_stage_drop_on_positive_hit===1?" · conditional Speed drop by one stage on a positive surviving hit, minimum -6":"")));
        }
        routing.append(list);rb.append(routing);
      }
      if(response.remaining_hp?.length){
        const table=el("table",undefined,"data-table joint-hp-table");
        table.append(el("caption","Ending HP envelopes for this response","joint-table-caption"));
        const head=el("thead"),header=el("tr");
        for(const text of ["Pokémon","Scenario HP remaining","Scenario max HP"]){const th=el("th",text);th.scope="col";header.append(th);}
        head.append(header);table.append(head);
        const tbody=el("tbody");
        for(const h of response.remaining_hp){
          const row=el("tr"),name=el("th",sideLabel(h.side)+" · "+monLabel(h.id));name.scope="row";
          row.append(name,el("td",jointRange(h.hp,"HP")),el("td",Number.isFinite(h.max_hp)?String(h.max_hp):"Unavailable"));tbody.append(row);
        }
        table.append(tbody);rb.append(table);
      }
      if(Number.isFinite(response.distinct_hp_outcomes))rb.append(el("p",response.distinct_hp_outcomes+" distinct ending HP vectors in this calculation, not weighted outcomes.","hint"));
      r.append(rb);body.append(r);
    }
    group.append(body);choices.append(group);
  }
}
function formatPriority(value){
  return Number.isFinite(value)?(value>0?"+":"")+value:"unresolved";
}
function renderPriorityDetail(container,d,prefix=""){
  if(!d)return;
  const label=prefix+"Base priority "+formatPriority(d.base)+" · Conditional effective priority "+formatPriority(d.effective);
  const details=el("div",undefined,"priority-evidence");
  details.append(el("p",label,"priority-bracket"));
  if(d.modifiers?.length)
    details.append(el("p",d.modifiers.map(m=>m.name+" "+formatPriority(m.delta)).join(" · "),"hint"));
  if(d.basis||d.ability_source)
    details.append(el("p",["State: "+(d.basis||"unknown"),"Ability evidence: "+(d.ability_source||"unknown")].join(" · "),"hint"));
  for(const note of d.notes||[])details.append(el("p",note,"hint"));
  if(d.assumption)details.append(el("p",d.assumption,"hint"));
  container.append(details);
}
function renderPriorityPrevention(container,p,target){
  if(!p||p.status==="not_applicable")return;
  const message={
    blocked:"Priority prevention conditionally indicated",
    uncertain:"Priority prevention unresolved",
    not_identified:"No prevention identified by supported checks"
  }[p.status];
  if(!message)return;
  // No "safe"/"legal" badge: not_identified does not establish eligibility.
  const details=el("div",undefined,"priority-prevention "+(p.status==="blocked"?"priority-blocked":p.status==="uncertain"?"priority-uncertain":""));
  details.append(el("p",(target?target+" · ":"")+message,"priority-bracket"));
  for(const reason of p.reasons||[])details.append(el("p",reason,"hint"));
  if(p.assumption)details.append(el("p",p.assumption,"hint"));
  container.append(details);
}
function renderOpponentSensitivity(s){
  const detail=$("opponent-sensitivity"),status=$("opponent-sensitivity-status"),list=$("opponent-sensitivity-list"),assumptions=$("opponent-sensitivity-assumptions");
  detail.hidden=!s;detail.open=false;status.textContent="";list.replaceChildren();assumptions.replaceChildren();
  if(!s)return;
  if(s.mode!=="opponent-build-sensitivity-v1"){status.textContent="Unsupported opponent build sensitivity format.";return;}
  status.textContent=s.available?"Same attacker build and move for each comparison, across three illustrative opposing stat allocations. These fixed-hit damage ranges are percentages of full target HP; not actual opposing stats, likelihoods or exhaustive bounds.":s.reason||"No supported hypothetical build comparisons.";
  assumptions.replaceChildren(...(Array.isArray(s.assumptions)?s.assumptions:[]).filter(a=>typeof a==="string").map(a=>el("li",a)));
  if(!s.available)return;
  for(const c of s.comparisons||[]){
    const profiles=(c?.profiles||[]).filter(p=>typeof p.label==="string"&&Number.isFinite(p.min_percent)&&Number.isFinite(p.max_percent)&&p.min_percent>=0&&p.max_percent>=p.min_percent);
    if(!profiles.length)continue;
    const card=el("article",undefined,"mechanics-card sensitivity-comparison");
    card.append(el("strong",c.attacker_species+" · "+c.move+" → "+c.target_species),el("p",(c.attacker_build||"Attacker build unknown")+" · Known source: "+(c.source||"Unknown")+" · starting target slot "+(c.target_slot||"unknown").toUpperCase(),"hint"));
    const rows=el("ul",undefined,"sensitivity-profiles");
    for(const p of profiles){
      const item=el("li");
      const hp=Number.isFinite(p.min_hp)&&Number.isFinite(p.max_hp)&&Number.isFinite(p.target_max_hp)?" · "+p.min_hp+"–"+p.max_hp+" HP of "+p.target_max_hp:"";
      const profile=el("div");profile.append(el("strong",p.label));
      if(p.nature&&p.sp)profile.append(el("p",p.nature+" · SP "+Object.entries(p.sp).map(([k,v])=>k.toUpperCase()+" "+v).join(" / "),"hint"));
      item.append(profile,el("span",p.min_percent.toFixed(1)+"–"+p.max_percent.toFixed(1)+"%"+hp));rows.append(item);
    }
    card.append(rows);list.append(card);
  }
}
function renderMechanics(t){
  const meta=report.mechanics,m=t.mechanics;
  $("mechanics-panel").hidden=!meta;
  $("mechanics-content").hidden=!m;
  renderOpponentSensitivity(meta?m?.opponent_build_sensitivity:null);
  if(!meta)return;
  $("mechanics-title").textContent="Turn "+t.turn+" matchup and move analysis";
  $("mechanics-status").textContent=meta.available?(meta.team_matched?"Imported roster matched · opponent set unknown · separate from win model":"Champions calculator · separate from the win-probability model"):meta.reason;
  if(!m)return;
  const stats=$("mechanics-stats"),pairs=$("mechanics-pairs"),choices=$("mechanics-choices"),order=$("mechanics-order"),incoming=$("mechanics-incoming");
  stats.replaceChildren();pairs.replaceChildren();choices.replaceChildren();order.replaceChildren();incoming.replaceChildren();
  for(const x of m.boards){
    const card=el("div",undefined,"mechanics-card");
    card.append(el("strong",(x.slot.startsWith(report.perspective)?"Your ":"Opponent ")+x.species));
    card.append(el("p",x.types?.join(" / ")||"Species unavailable in pinned data","hint"));
    if(x.base_stats){
      card.append(el("p",Object.entries(x.base_stats).map(([k,v])=>k.toUpperCase()+" "+v).join(" · "),"hint"));
      card.append(el("p",x.speed?"Conditional speed: "+(x.speed.min===x.speed.max?x.speed.min:x.speed.min+"–"+x.speed.max):"Speed unavailable"));
      if(x.speed_modifiers){
        const modifiers=(x.speed_modifiers.modifiers||[]).filter(m=>m?.name&&Number.isFinite(m.multiplier)&&m.multiplier>0);
        if(x.speed_modifiers.available===false)card.append(el("p","Speed withheld: "+(x.speed_modifiers.reason||"Unresolved modifier evidence."),"hint"));
        else if(modifiers.length)card.append(el("p","Conditional speed factors: "+modifiers.map(m=>m.name+" ×"+m.multiplier).join(" · "),"hint"));
      }else if(x.speed_condition?.reason)card.append(el("p","Weather/terrain speed factor: "+(Number.isFinite(x.speed_condition.multiplier)?x.speed_condition.multiplier+"×":"unresolved")+" · "+x.speed_condition.reason,"hint"));
      if(x.imported_set){const set=x.imported_set;card.append(el("p","Imported: "+set.ability+" · "+(set.item||"No item")+" · "+(set.nature||"Nature unknown"),"hint"));if(set.stats)card.append(el("p","Set stats: "+Object.entries(set.stats).map(([k,v])=>k.toUpperCase()+" "+v).join(" · "),"hint"));else card.append(el("p","Incomplete stat allocation; damage assumes zero SP if missing.","hint"));}
      if(x.mega_preview){const m=x.mega_preview;
        card.append(el("p","If Mega evolves: "+m.species+" · "+m.types.join(" / ")+" · "+m.ability,"hint"));
        card.append(el("p","Mega base stats: "+Object.entries(m.base_stats).map(([k,v])=>k.toUpperCase()+" "+v).join(" · "),"hint"));
        if(m.stats)card.append(el("p","Mega set stats: "+Object.entries(m.stats).map(([k,v])=>k.toUpperCase()+" "+v).join(" · "),"hint"));
        if(m.speed)card.append(el("p","Mega conditional speed: "+(m.speed.min===m.speed.max?m.speed.min:m.speed.min+"–"+m.speed.max),"hint"));
      }
      if(x.battle_state){const b=x.battle_state;
        card.append(el("p","Held item: "+(b.item===null?"Unknown":b.item||"None")+" ("+b.item_source+") · Ability: "+(b.ability||"Unknown")+" ("+b.ability_source+")","hint"));
        if(b.unburden&&!x.speed_modifiers)card.append(el("p","Unburden scenario: item lost during this entry; 2× speed before other effects.","hint"));
      }
    }stats.append(card);
  }
  const coverage=types=>types.map(x=>x.type+" ×"+(x.multiplier??"?")).join(" · ");
  for(const x of m.pairs){
    const card=el("div",undefined,"mechanics-card");
    card.append(el("strong",x.attacker+" vs "+x.defender),el("p","Your STAB types: "+coverage(x.your_types)),el("p","Opponent STAB types: "+coverage(x.opposing_types)),el("p","Conditional same-priority speed: "+x.speed_order,"hint"));
    pairs.append(card);
  }
  if(!m.pairs.length)pairs.append(el("p","No supported active matchup.","hint"));
  for(const [i,a] of (m.observed_move_order||[]).entries()){
    order.append(el("p",(i+1)+". "+(a.slot.startsWith(report.perspective)?"Your ":"Opponent ")+a.species+" · "+a.move+" · base priority "+(a.base_priority??"?"),"hint"));
    renderPriorityDetail(order,a.priority_detail);
  }
  if(!m.observed_move_order?.length)order.append(el("p","No logged moves in this turn.","hint"));
  for(const attack of m.incoming||[]){
    const card=el("div",undefined,"mechanics-card");
    card.append(el("strong",attack.attacker+" · "+attack.move+" → "+attack.defender));
    card.append(el("p",(attack.state_basis||"Turn-start scenario")+(Number.isFinite(attack.hp_fraction)?" · Defender HP: "+(attack.hp_fraction*100).toFixed(1)+"%":""),"hint"));
    if(attack.observed_critical===true)card.append(el("p","Critical hit recorded in the associated damage evidence.","hint"));
    if(attack.observed_damage&&Number.isFinite(attack.observed_damage.before)&&Number.isFinite(attack.observed_damage.after))
      card.append(el("p","Recorded HP: "+(attack.observed_damage.before*100).toFixed(1)+"% → "+(attack.observed_damage.after*100).toFixed(1)+"%","hint"));
    if(attack.attacker_item!==undefined||attack.attacker_ability!==undefined){
      card.append(el("p","Attacker scenario: "+(attack.attacker_ability||"no ability modifier")+" · "+(attack.attacker_item||"no item modifier"),"hint"));
    }
    if(attack.defender_assumption)card.append(el("p",attack.defender_assumption,"hint"));
    renderPriorityDetail(card,attack.priority_detail);
    renderPriorityPrevention(card,attack.priority_prevention,attack.defender);
    if(attack.unavailable)card.append(el("p",attack.unavailable,"hint"));
    for(const scenario of attack.scenarios||[]){
      const line=el("div",undefined,"move-option");
      line.append(el("strong",scenario.label));
      const comparison={below:"range below displayed HP",overlap:"range overlaps displayed HP",at_or_above:"range reaches displayed HP",unknown:"HP comparison unavailable"};
      const range=(label,d)=>{
        if(!d)return label+": unavailable";
        return label+": "+d.min.toFixed(1)+"–"+d.max.toFixed(1)+"% of full HP"+(comparison[d.ko]?" · "+comparison[d.ko]:"");
      };
      line.append(el("p",range("Normal hit",scenario.normal)),el("p",range("Critical hit",scenario.critical)));
      if(scenario.assumptions)line.append(el("p",scenario.assumptions,"hint"));
      card.append(line);
    }
    incoming.append(card);
  }
  if(!m.incoming?.length)incoming.append(el("p","No supported explicitly targeted opponent attack recorded in this turn.","hint"));
  for(const x of m.choices){
    const card=el("div",undefined,"mechanics-card mechanics-option");
    card.append(el("strong",x.species));
    if(x.off_set_moves?.length)card.append(el("p","Observed outside imported move list: "+x.off_set_moves.join(", ")+". Check the profile version or a called/copied move.","hint"));
    if(!x.options.length)card.append(el("p","No move known before this turn or observed in it. Upload a replay with an open team sheet for more options.","hint"));
    for(const o of x.options){
      const line=el("div",undefined,"move-option");
      line.append(el("strong",o.name+(o.used?" · used this turn":"")),el("p",o.source+(o.type?" · "+o.type+" · "+o.category+" · BP "+o.power+" · base priority "+(o.priority??"?"):""),"hint"));
      renderPriorityDetail(line,o.priority_detail);
      renderPriorityDetail(line,o.mega_priority_detail,"If Mega evolves · ");
      if(o.restriction)line.append(el("p",o.restriction,"hint"));
      if(o.unavailable)line.append(el("p",o.unavailable,"hint"));
      if(o.ally_risk)line.append(el("p","May also hit your partner; ally damage not calculated.","hint"));
      const shownPriorityTargets=new Set();
      for(const target of o.targets){
        const d=target.damage;
        line.append(el("p",target.species+" · base type ×"+(target.type_multiplier??"?")+" · "+(d?d.min.toFixed(1)+"–"+d.max.toFixed(1)+"% scenario damage"+(d.effective_type&&d.effective_type!==o.type?" · effective type "+d.effective_type:"")+(d.scenario?" ("+d.scenario+")":""):"damage unavailable")));
        if(target.priority_prevention){renderPriorityPrevention(line,target.priority_prevention,target.species);shownPriorityTargets.add(target.slot);}
        if(target.mega_species){const md=target.mega_damage;
          line.append(el("p","If "+target.mega_species+" · "+target.species+" · "+(md?md.min.toFixed(1)+"–"+md.max.toFixed(1)+"% scenario damage · "+md.effective_type:"damage unavailable"),"hint"));
          renderPriorityPrevention(line,target.mega_priority_prevention,"If "+target.mega_species+" vs "+target.species);
        }
      }
      for(const target of o.priority_targets||[]){
        if(!shownPriorityTargets.has(target.slot))renderPriorityPrevention(line,target.priority_prevention,target.species);
      }
      if(!o.targets.length&&!o.unavailable)line.append(el("p","No direct damage estimate for this move.","hint"));
      for(const c of o.priority_comparisons||[]){
        line.append(el("p","Vs observed "+c.opponent+" "+c.move+" ("+(c.priority??"?")+"): "+c.comparison+" base priority.","hint"));
        if("effective_comparison" in c){
          const comparison=c.effective_comparison==="unknown"?"unresolved":c.effective_comparison+" conditional effective priority";
          line.append(el("p","Vs observed "+c.move+" ("+formatPriority(c.effective_priority)+"): "+comparison+". "+(c.scope||"Not a prediction of action order."),"hint"));
        }
      }
      card.append(line);
    }
    choices.append(card);
  }
  if(!m.choices.length)choices.append(el("p","No supported active Pokémon.","hint"));
}
function describe(e){
  const side=e.slot?.slice(0,2)===report.perspective?"Your ":"Opponent ";
  const who=e.species?side+e.species:e.slot?side+e.slot.slice(-1):"";
  switch(e.kind){
    case "move":return who+" used "+e.move+(e.target_slot?" → "+e.target_slot:"");
    case "damage":case "heal":case "sethp":return who+": "+percent(e.previous_hp_fraction)+" → "+percent(e.hp_fraction)+" HP";
    case "entry":return who+(e.forced_drag?" was dragged in":" entered")+" ("+percent(e.hp_fraction)+" HP)";
    case "faint":return who+" fainted";
    case "status":return who+": "+(e.status||"status cleared");
    case "form_change":return who+" changed form";
    case "signal":return who+": "+human(e.signal);
    case "weather":return e.weather||"Weather cleared";
    case "side_effect":return (e.side===report.perspective?"Your side":"Opponent side")+": "+e.effect+(e.active?" began":" ended");
    case "field_effect":return e.effect+(e.active?" began":" ended");
    case "public_reveal":return who+": "+human(e.reveal_type)+" observed";
    default:return Object.entries(e).filter(([k,v])=>k!=="kind"&&v!==null&&typeof v!=="object").map(([k,v])=>human(k)+": "+String(v)).join(" · ")||human(e.kind);
  }
}
function draw(){
  if(!report?.probability_model.available){pointsOnCanvas=[];return;}
  const canvas=$("chart"), rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);
  const c=canvas.getContext("2d");c.scale(dpr,dpr);
  const W=rect.width,H=rect.height,l=45,r=16,top=14,bottom=30,h=H-top-bottom,w=W-l-r;
  const y=p=>top+(1-p)*h,x=i=>l+(report.turns.length===1?w/2:i*w/(report.turns.length-1));
  c.font="12px system-ui";c.textBaseline="middle";
  if(selected<report.turns.length-1){
    c.fillStyle="#efddcc";
    c.fillRect(x(selected),top,x(selected+1)-x(selected),h);
  }
  for(const p of [0,.25,.5,.75,1]){
    c.strokeStyle=p===.5?"#776c61":"#c7bcae";c.setLineDash(p===.5?[4,5]:[]);c.beginPath();c.moveTo(l,y(p));c.lineTo(W-r,y(p));c.stroke();c.fillStyle="#554b41";c.textAlign="right";c.fillText(Math.round(p*100)+"%",l-8,y(p));
  }
  c.setLineDash([]);pointsOnCanvas=report.turns.map((t,i)=>[x(i),y(t.estimated_win_probability_at_start)]);
  if(pointsOnCanvas.length>1){
    const gradient=c.createLinearGradient(0,top,0,H);gradient.addColorStop(0,"#b83b2028");gradient.addColorStop(1,"#b83b2000");
    c.beginPath();c.moveTo(pointsOnCanvas[0][0],H-bottom);for(const [a,b] of pointsOnCanvas)c.lineTo(a,b);c.lineTo(pointsOnCanvas.at(-1)[0],H-bottom);c.closePath();c.fillStyle=gradient;c.fill();
  }
  c.beginPath();pointsOnCanvas.forEach(([a,b],i)=>i?c.lineTo(a,b):c.moveTo(a,b));c.strokeStyle="#a8321a";c.lineWidth=2.5;c.stroke();
  c.lineWidth=1;c.strokeStyle="#554b41";c.setLineDash([3,4]);
  for(const boundary of [pointsOnCanvas[selected],pointsOnCanvas[selected+1]].filter(Boolean)){
    c.beginPath();c.moveTo(boundary[0],top);c.lineTo(boundary[0],H-bottom);c.stroke();
  }
  c.setLineDash([]);
  if(pointsOnCanvas[selected+1]){
    c.strokeStyle="#70301f";c.lineWidth=3.5;c.beginPath();
    c.moveTo(...pointsOnCanvas[selected]);c.lineTo(...pointsOnCanvas[selected+1]);c.stroke();
  }
  for(const [i,[a,b]] of pointsOnCanvas.entries()){
    const boundary=i===selected||i===selected+1;
    c.fillStyle=boundary?"#70301f":"#a8321a";c.beginPath();c.arc(a,b,boundary?5:3,0,Math.PI*2);c.fill();
    if(i===0||i===pointsOnCanvas.length-1||i%Math.ceil(pointsOnCanvas.length/Math.max(2,Math.floor(w/48)))===0){c.fillStyle="#554b41";c.textAlign="center";c.fillText("T"+report.turns[i].turn,a,H-10);}
  }
}
$("chart").addEventListener("click",e=>{
  if(!pointsOnCanvas.length)return;
  const x=e.clientX-$("chart").getBoundingClientRect().left;
  const i=pointsOnCanvas.reduce((best,p,j)=>Math.abs(p[0]-x)<Math.abs(pointsOnCanvas[best][0]-x)?j:best,0);
  selectTurn(i);
});
new ResizeObserver(draw).observe($("chart-wrap"));
loadDemo();

// Explicitly saved profiles live only in local browser storage. No server file writes.
const PROFILE_KEY="vgc.review.teams.v1";
const MAX_PROFILES=20, MAX_TEAM_TEXT=24000;
function readProfiles(){
  try {
    const data=JSON.parse(localStorage.getItem(PROFILE_KEY)||"[]");
    return Array.isArray(data)?data.filter(p=>p&&typeof p.name==="string"&&p.name.length<=80&&typeof p.text==="string"&&p.text.length<=MAX_TEAM_TEXT).slice(0,MAX_PROFILES):[];
  }catch{return [];}
}
function writeProfiles(profiles){
  localStorage.setItem(PROFILE_KEY,JSON.stringify(profiles));
}
function refreshProfiles(name=""){
  const select=$("team-select");
  const blank=el("option","New team / no profile");blank.value="";
  select.replaceChildren(blank,...readProfiles().map(p=>{const option=el("option",p.name);option.value=p.name;return option;}));
  select.value=name;
}
function teamStatus(message,error=false){
  $("team-status").textContent=message;
  $("team-status").className=error?"hint error":"hint";
}
function resetRosterBadge(){
  $("team-badge").textContent=$("team-text").value?.trim()?"Team ready to validate":"No team selected";
}
function markTeamEdited(){
  resetRosterBadge();
  $("team-summary").replaceChildren();
  teamStatus("");
  // A previous report must not be presented as if it used the newly edited team.
  if(report&&!current?.demo){stopPlayback();report=null;current=null;$("results").hidden=true;syncWorkspaceNav();setStatus("Team changed. Analyze the replay again.");}
}
function selectProfile(name){
  const p=readProfiles().find(x=>x.name===name);
  $("team-text").value=p?.text||"";
  $("team-name").value=p?.name||"";
  $("team-file").value="";
  markTeamEdited();
  if(p)teamStatus("Profile loaded. Analyze a replay to verify the team matches.");
}
function renderTeamPreview(team){
  const summary=$("team-summary");
  summary.replaceChildren(...team.map(m=>{
    const card=el("div",undefined,"mechanics-card");
    card.append(el("strong",m.species),
      el("p",m.ability+" · "+(m.item||"No item"),"hint"),
      el("p",m.nature||"Nature unknown","hint"),
      el("p",m.stats?Object.entries(m.stats).map(([k,v])=>k.toUpperCase()+" "+v).join(" · "):"Stat allocation incomplete","hint"),
      el("p",m.moves.join(" · "),"hint"));
    return card;
  }));
  $("team-badge").textContent="6 Pokémon imported";
}
async function checkTeam(text){
  if(!text||text.length>MAX_TEAM_TEXT)throw new Error("Paste six Showdown sets (24,000 characters maximum).");
  const response=await fetch("/api/team",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({team:text})});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Team could not be imported.");
  return data.team;
}
async function previewOrSave(save=false){
  if(busy||syntheticPreview)return;
  const content=$("team-text").value.trim(),name=$("team-name").value.trim();
  if(save&&(!name||name.length>80)){teamStatus("Enter a profile name (1–80 characters).",true);return;}
  loading(true);teamStatus("Validating team…");
  try {
    const team=await checkTeam(content);
    renderTeamPreview(team);
    if(save){
      const profiles=readProfiles(),index=profiles.findIndex(p=>p.name===name);
      if(index<0&&profiles.length>=MAX_PROFILES)throw new Error("Up to 20 profiles can be saved. Delete one before adding another.");
      if(index>=0)profiles[index]={name,text:content};else profiles.push({name,text:content});
      try{writeProfiles(profiles);}catch{throw new Error("Browser storage is unavailable. The team is imported but was not saved.");}
      refreshProfiles(name);teamStatus("Profile saved on this browser.");
    }else teamStatus("Team validated. Choose a completed battle to match this roster.");
  }catch(e){teamStatus(e instanceof Error?e.message:"Team import failed.",true);}
  finally{loading(false);}
}
$("team-text").addEventListener("input",markTeamEdited);
$("team-file").addEventListener("change",async()=>{
  const file=$("team-file").files[0];
  if(!file)return;
  if(file.size>MAX_TEAM_TEXT*4){teamStatus("Team file is too large.",true);return;}
  try{const content=await file.text();if(content.length>MAX_TEAM_TEXT)throw new Error();
    $("team-text").value=content;markTeamEdited();await previewOrSave(false);}
  catch{teamStatus("Could not read the team text file.",true);}
});
$("team-preview").addEventListener("click",()=>previewOrSave(false));
$("team-save").addEventListener("click",()=>previewOrSave(true));
$("team-select").addEventListener("change",()=>selectProfile($("team-select").value));
$("team-clear").addEventListener("click",()=>{refreshProfiles();selectProfile("");});
$("team-delete").addEventListener("click",()=>{
  const name=$("team-select").value;
  if(!name){teamStatus("Select a saved profile first.",true);return;}
  try{writeProfiles(readProfiles().filter(p=>p.name!==name));refreshProfiles();selectProfile("");teamStatus("Saved profile deleted.");}
  catch{teamStatus("Could not delete profile from browser storage.",true);}
});
if(!syntheticPreview)refreshProfiles();
const spritePackReady=loadSpritePack();

"use strict";
// Parse a Champions Showdown text export, never execute or fetch imported text.
const {Pokemon, toID} = require("@smogon/calc");
const {gen}=require("./review_catalog.cjs");
const STATS={hp:"hp",atk:"atk",def:"def",spa:"spa",spd:"spd",spe:"spe"};
const stat=(s)=>STATS[s.toLowerCase().replace(/[.\s]/g,"")];
const zeros=()=>({hp:0,atk:0,def:0,spa:0,spd:0,spe:0});
class TeamError extends Error {}
function parseTeam(text){
  if(typeof text!=="string"||text.length>24000)throw new TeamError("Use a Showdown team text export (24,000 characters maximum).");
  const blocks=[];
  // Extra blank lines inside copied sets (e.g. before Level) are harmless.
  for(const chunk of text.trim().replace(/\r\n?/g,"\n").split(/\n[ \t]*\n+/)){
    const part=chunk.trim();
    if(!part)continue;
    if(blocks.length&&/^(?:[-~]\s+|(?:Ability|Level|EVs|SPs?|Stat Points|IVs|Shiny|Happiness|Pokeball|Tera Type|Dynamax Level|Gigantamax):|[^\n]+ Nature(?:\n|$))/i.test(part)){
      blocks[blocks.length-1]+="\n"+part;
    }else blocks.push(part);
  }
  if(blocks.length!==6)throw new TeamError("Import all six Pokémon, separated by blank lines.");
  const team=blocks.map((block,i)=>{
    const fail=msg=>{throw new TeamError("Pokémon "+(i+1)+": "+msg);};
    const lines=block.split("\n").map(s=>s.trim()).filter(Boolean);
    let header=lines.shift();
    const parts=header.split(/\s+@\s+/);
    if(parts.length>2)fail("Invalid held item line.");
    let name=parts[0],item=parts[1]?gen.items.get(toID(parts[1])):null;
    if(parts[1]&&!item)fail("Unknown held item in Champions data.");
    const genderMatch=name.match(/\s+\(([MF])\)$/);
    const gender=genderMatch?.[1]||null;
    name=name.replace(/\s+\([MF]\)$/,"");
    // A nickname is optional; use the species in parentheses, never the nickname.
    const nickname=name.match(/\s+\(([^()]+)\)$/);
    if(nickname)name=nickname[1];
    const dex=gen.species.get(toID(name));
    if(!dex)fail("Unknown species in Champions data.");
    let ability=null,nature=null,sp=null,level=50;
    const moves=[],seen=new Set();
    const field=(key)=>{if(seen.has(key))fail("Duplicate "+key+" field.");seen.add(key);};
    for(const line of lines){
      if(/^[-~]\s+/.test(line)){
        const move=gen.moves.get(toID(line.replace(/^[-~]\s+/,"")));
        if(!move)fail("Unknown move in Champions data.");
        if(moves.includes(move.name))fail("Duplicate move.");
        moves.push(move.name);continue;
      }
      const natureMatch=line.match(/^(.+) Nature$/);
      if(natureMatch){field("nature");nature=gen.natures.get(toID(natureMatch[1]));if(!nature)fail("Unknown nature.");continue;}
      const entry=line.match(/^([^:]+):\s*(.*)$/);
      if(!entry)fail("Unsupported set line. Use Showdown's text export.");
      const key=entry[1].toLowerCase(),value=entry[2];
      if(key==="ability"){field("ability");ability=gen.abilities.get(toID(value));if(!ability)fail("Unknown ability in Champions data.");}
      else if(["evs","sps","sp","stat points"].includes(key)){
        field("stat points");sp=zeros();const used=new Set();
        for(const part of value.split("/")){
          const m=part.trim().match(/^(\d+)\s+([A-Za-z. ]+)$/),s=m&&stat(m[2]);
          if(!m||!s||used.has(s)||Number(m[1])>32)fail("Champions Stat Points must be 0–32 per stat (not standard EVs).");
          used.add(s);sp[s]=Number(m[1]);
        }
        if(Object.values(sp).reduce((a,b)=>a+b,0)>66)fail("Champions allows at most 66 total Stat Points.");
      }
      else if(key==="level"){field(key);if(value!=="50")fail("Only level 50 Champions sets are supported.");}
      else if(key==="ivs"){
        field(key);for(const part of value.split("/")){const m=part.trim().match(/^31\s+([A-Za-z. ]+)$/);if(!m||!stat(m[1]))fail("Champions does not support non-31 IVs.");}
      }
      else if(["shiny","happiness","pokeball","tera type","dynamax level","gigantamax"].includes(key)){field(key);/* cosmetic or unsupported metadata not used */}
      else fail("Unsupported set field. Use Showdown's text export.");
    }
    if(moves.length!==4)fail("Include exactly four distinct moves.");
    if(!ability)fail("Include the Ability line.");
    // Missing allocation/nature is unknown, not a claim of zero investment.
    const info={species:dex.name,item:item?.name||"",ability:ability.name,nature:nature?.name||null,sp,level,gender,moves};
    if(sp&&nature)info.stats=new Pokemon(gen,dex.name,{level,nature:nature.name,evs:sp,ability:ability.name,item:info.item}).rawStats;
    return info;
  });
  if(new Set(team.map(m=>toID(m.species))).size!==6)throw new TeamError("Team species must be unique.");
  return team;
}
function matchTeam(team,sheet){
  const map=new Map(team.map(m=>[toID(m.species),m]));
  if(sheet.length!==6||sheet.some(m=>!map.has(toID(m.species))))throw new TeamError("Imported team does not match this player's six preview Pokémon. Check Player 1 / Player 2 and the team version.");
  for(const m of sheet){
    const set=map.get(toID(m.species));
    if(m.moves?.length&& (m.moves.length!==set.moves.length||m.moves.some(n=>!set.moves.some(x=>toID(x)===toID(n)))))throw new TeamError("Imported moves conflict with the replay's open team sheet. Choose the correct team version.");
    if(m.item&&toID(m.item)!==toID(set.item))throw new TeamError("Imported held item conflicts with the replay's open team sheet.");
    // Packed abilities may be slot markers; compare only recognized names.
    if(m.ability&&gen.abilities.get(toID(m.ability))&&toID(m.ability)!==toID(set.ability))throw new TeamError("Imported ability conflicts with the replay's open team sheet.");
  }
  return map;
}
module.exports={parseTeam,matchTeam,TeamError};

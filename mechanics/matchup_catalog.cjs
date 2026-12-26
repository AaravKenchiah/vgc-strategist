"use strict";
// Static pinned Champions metadata only, for the offline probability experiment.
// The request contains species names, never replay logs or move observations.
const {toID, Stats}=require("@smogon/calc");
const {gen}=require("./champions.cjs");
const TYPES=["Normal","Fire","Water","Electric","Grass","Ice","Fighting","Poison",
  "Ground","Flying","Psychic","Bug","Rock","Ghost","Dragon","Dark","Steel","Fairy"];
function catalog(names){
  if(!Array.isArray(names)||names.length>2000||
      names.some(n=>typeof n!=="string"||n.length>100))throw new Error("Invalid species request");
  const species=Object.create(null);
  for(const name of [...new Set(names)].sort()){
    const row=gen.species.get(toID(name));
    if(!row||!row.types.every(t=>TYPES.includes(t)))continue;
    species[name]={types:row.types,base_stats:row.baseStats,
      speed_min:Stats.calcStat(gen,"spe",row.baseStats.spe,31,0,50,"Brave"),
      speed_max:Stats.calcStat(gen,"spe",row.baseStats.spe,31,32,50,"Timid")};
  }
  const effectiveness=Object.fromEntries(TYPES.map(t=>[t,Object.fromEntries(
    TYPES.map(d=>[d,gen.types.get(toID(t)).effectiveness[d]]))]));
  return {schema:1,generation:gen.num,species,effectiveness};
}
module.exports={catalog};
if(require.main===module){
  let data="";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data",c=>data+=c);
  process.stdin.on("end",()=>{try{process.stdout.write(JSON.stringify(catalog(JSON.parse(data))));}
    catch{process.stderr.write("Static matchup catalog unavailable\n");process.exitCode=1;}});
}

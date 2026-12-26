"use strict";
// Small, auditable Regulation M-D supplement for the pinned 0.12.0 calculator.
// Never fall back to all Gen 9 entries or switch the calculation generation.
const {Generations,toID}=require("@smogon/calc");
const base=Generations.get(0),reference=Generations.get(9);
const md = {
  items:["Assault Vest","Choice Band","Choice Specs","Weakness Policy","Mirror Herb","Adrenaline Orb","Toxic Orb","Flame Orb","Heatranite"],
  species:["Heatran","Heatran-Mega"],
  moves:["Magma Storm"],
  abilities:["Water Compaction"]
};
function supplement(key,names){
  const added=new Map(names.map(name=>{
    const id=toID(name),entry=reference[key].get(id);
    if(!entry)throw new Error("Missing pinned reference entry: "+name);
    // The general catalog lists Flash Fire for Mega Heatran. Champions M-D
    // Mega Heatran instead has Water Compaction.
    return [id,key==="species"&&name==="Heatran-Mega"?{...entry,abilities:{"0":"Water Compaction"}}:entry];
  }));
  return {get(id){return base[key].get(id)||added.get(id);}};
}
const gen={...base};
for(const [key,names] of Object.entries(md))gen[key]=supplement(key,names);
module.exports={gen,md};

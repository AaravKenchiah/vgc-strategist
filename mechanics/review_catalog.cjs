"use strict";
// Review-only M-D additions. Do not import this from the frozen matchup
// catalog or model: those must retain the prospective holdout feature schema.
// Champions-specific verification (2026-12-28):
// https://gamewith.ai/pokemon-champions/en/pokemon?reg=md
// https://championsbattledata.com/pokemon/latias-mega/
// https://championsbattledata.com/pokemon/latios-mega/
// https://www.serebii.net/attackdex-champions/mistball.shtml
// https://www.serebii.net/attackdex-champions/lusterpurge.shtml
// The pinned Gen 9 reference agrees with the relevant static species, stone,
// and damage-move attributes. Keep Gen 0 mechanics and Stat Points formulas.
// Signature move stat-drop secondaries are NOT implemented in paired scenarios.
const {Generations,toID}=require("@smogon/calc");
const {gen:sealed}=require("./champions.cjs");
const reference=Generations.get(9);
const additions=Object.freeze({
  species:Object.freeze(["Latias","Latias-Mega","Latios","Latios-Mega"]),
  items:Object.freeze(["Latiasite","Latiosite"]),
  moves:Object.freeze(["Mist Ball","Luster Purge"])
});
const gen={...sealed};
for(const [key,names] of Object.entries(additions)){
  const added=new Map(names.map(name=>{
    const id=toID(name),entry=reference[key].get(id);
    if(!entry)throw new Error("Missing pinned review reference entry: "+name);
    return [id,entry];
  }));
  gen[key]={get(id){return sealed[key].get(id)||added.get(id);}};
}
module.exports={gen,additions};

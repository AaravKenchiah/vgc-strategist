"use strict";
// Computational selection only. Never uses outcomes, labels, or a learned
// policy. Only pre-turn candidate profiles and supplied work bounds.
const POOL_CAP=16;
const PROFILE_CAP=4;
function spaced(profiles){
  const n=Math.min(POOL_CAP,profiles.length);
  if(n<=1)return profiles.slice(0,n);
  return Array.from({length:n},(_,i)=>profiles[Math.floor(i*(profiles.length-1)/(n-1))]);
}
function signatures(profile){
  return new Set(profile.actions.map(a=>JSON.stringify([a.slot,a.kind,a.move??null,
    a.target_slot??null,[...(a.target_slots??[])].sort(),a.entrant_id??null])));
}
function extra(profile,selected){
  const seen=new Set(selected.flatMap(p=>[...signatures(p)]));
  return [...signatures(profile)].filter(s=>!seen.has(s)).length;
}
function selectBudgetedProfiles(ownPool,oppPool,bound,budget){
  if(!Array.isArray(ownPool)||!Array.isArray(oppPool)||ownPool.length<2||!oppPool.length||
     typeof bound!=="function"||!Number.isSafeInteger(budget)||budget<1)return null;
  const own=spaced(ownPool),opp=spaced(oppPool);
  // Cache at most 16x16 bounds. Any invalid cost is unavailable.
  const matrix=own.map(p=>opp.map(q=>{
    const cost=bound(p,q);
    return Number.isSafeInteger(cost)&&cost>=0&&cost<=budget?cost:Infinity;
  }));
  // Start with the least computationally expensive feasible two-own/one-opp
  // rectangle. Resolve ties by source order, not estimated damage/utility.
  let best=null;
  for(let i=0;i<own.length;i++)for(let j=i+1;j<own.length;j++)for(let k=0;k<opp.length;k++){
    const cost=matrix[i][k]+matrix[j][k];
    if(cost<=budget&&(!best||cost<best.cost))best={oi:[i,j],qi:[k],cost};
  }
  if(!best)return null;
  // Grow the rectangle using action diversity and then work cost; every own
  // action must be compared against the exact same supplied opponent profiles.
  for(;;){
    let next=null;
    const consider=(side,index,cost,diversity)=>{
      if(best.cost+cost>budget)return;
      // Prefer adding to the smaller side, then novel action signatures,
      // then inexpensive computation. Stable source order resolves ties.
      const balance=side==="own"?best.qi.length-best.oi.length:best.oi.length-best.qi.length;
      if(!next||balance>next.balance||(balance===next.balance&&(diversity>next.diversity||
          (diversity===next.diversity&&cost<next.cost))))next={side,index,cost,diversity,balance};
    };
    if(best.oi.length<PROFILE_CAP)for(let i=0;i<own.length;i++)if(!best.oi.includes(i))
      consider("own",i,best.qi.reduce((s,k)=>s+matrix[i][k],0),extra(own[i],best.oi.map(j=>own[j])));
    if(best.qi.length<PROFILE_CAP)for(let k=0;k<opp.length;k++)if(!best.qi.includes(k))
      consider("opp",k,best.oi.reduce((s,i)=>s+matrix[i][k],0),extra(opp[k],best.qi.map(j=>opp[j])));
    if(!next)break;
    (next.side==="own"?best.oi:best.qi).push(next.index);
    best.cost+=next.cost;
  }
  const ownSelected=best.oi.sort((a,b)=>a-b).map(i=>own[i]);
  const oppSelected=best.qi.sort((a,b)=>a-b).map(i=>opp[i]);
  return {own:ownSelected,other:oppSelected,n:ownSelected.length,m:oppSelected.length,
    work_bound:best.cost,selection:"bounded_diverse_fallback"};
}
module.exports={selectBudgetedProfiles,POOL_CAP};

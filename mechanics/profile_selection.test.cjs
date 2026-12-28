"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {selectBudgetedProfiles,POOL_CAP}=require("./profile_selection.cjs");
const profiles=(side,n)=>Array.from({length:n},(_,i)=>({id:side+i,actions:[
  {slot:side+"a",kind:i%2?"protect":"attack",move:"move"+i,target_slot:i%2?null:(side==="p1"?"p2a":"p1a")}]}));
test("budgeted fallback retains a feasible middle rectangle and compares same responses",()=>{
  const a=profiles("p1",5),b=profiles("p2",5);
  const cost=(p,q)=>["p11","p12","p13"].includes(p.id)&&["p21","p22"].includes(q.id)?3:1000;
  const r=selectBudgetedProfiles(a,b,cost,18);
  assert.ok(r);assert.equal(r.n,3);assert.equal(r.m,2);
  assert.equal(r.work_bound,18);
  assert.deepEqual(r.own.map(p=>p.id),["p11","p12","p13"]);
  assert.deepEqual(r.other.map(p=>p.id),["p21","p22"]);
  assert.deepEqual(r,selectBudgetedProfiles(a,b,cost,18));
});
test("strict cap and invalid costs refuse without partial comparisons",()=>{
  const a=profiles("p1",3),b=profiles("p2",2);
  assert.equal(selectBudgetedProfiles(a,b,()=>6,11),null);
  assert.equal(selectBudgetedProfiles(a,b,()=>NaN,100),null);
  assert.equal(selectBudgetedProfiles(a.slice(0,1),b,()=>1,100),null);
});
test("large candidate pool uses at most 16x16 bounds and four profiles each",()=>{
  let calls=0;const a=profiles("p1",100),b=profiles("p2",100);
  const r=selectBudgetedProfiles(a,b,()=>{calls++;return 1},1000);
  assert.equal(calls,POOL_CAP**2);assert.equal(r.n,4);assert.equal(r.m,4);
  assert.equal(r.work_bound,16);
});
test("no source arrays or profile actions modified by selection",()=>{
  const a=profiles("p1",3),b=profiles("p2",3),before=JSON.stringify([a,b]);
  selectBudgetedProfiles(a,b,()=>1,5);
  assert.equal(JSON.stringify([a,b]),before);
});

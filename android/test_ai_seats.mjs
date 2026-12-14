// Exercise the real setup actions with minimal DOM stubs. No browser save is used.
import fs from 'node:fs';import assert from 'node:assert/strict';
const el=()=>({style:{},classList:{add(){},remove(){},toggle(){},contains:()=>false},setAttribute(){},addEventListener(){},removeEventListener(){},appendChild(){},querySelector:()=>null,querySelectorAll:()=>[],dataset:{}});
globalThis.window??=globalThis;globalThis.addEventListener??=()=>{};globalThis.removeEventListener??=()=>{};
globalThis.document??={createElement:el,getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},body:el(),documentElement:el()};
globalThis.Audio??=class{play(){return Promise.resolve()}pause(){}};globalThis.Image??=class{};globalThis.navigator??={};globalThis.matchMedia??=()=>({matches:false,addEventListener(){}});
const store=new Map();globalThis.localStorage??={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const T=await import('./web/cpu-tournament.js'),S=await import('./web/sandbox-setup.js');

const {CPUViewer}=await import('./web/cpu-viewer.js');
const {advancedFor}=await import('./web/ai-settings.js');
const content=JSON.parse(fs.readFileSync(new URL('./web/content.json',import.meta.url)));
const root=el(),watch=new CPUViewer({content,root});
const pick=(viewer,side)=>viewer.action('side',{dataset:{side}});
assert.match(root.innerHTML,/data-cpu="advanced-ai" role="switch" aria-checked="false"/);
await watch.action('advanced-ai');
await pick(watch,1);
assert.equal(watch.advancedAI[1],false);
await watch.action('tier',{dataset:{tier:1}});
await pick(watch,0);
assert.match(root.innerHTML,/data-cpu="advanced-ai" role="switch" aria-checked="true"/);
watch.tournament=T.newTournament(4);
watch.showTournament=()=>{};
await watch.tournamentAction('t-slot',{dataset:{slot:0}});
await watch.tournamentAction('t-ai');
await watch.tournamentAction('t-pick',{dataset:{id:watch.ids[0],tier:0}});
await watch.tournamentAction('t-slot',{dataset:{slot:1}});
assert.equal(watch.tournament.pickAI,false);
assert.equal(watch.tournament.slots[0].advancedAI,true);
let config;
const free=new S.SandboxSetup({root,content,onDuel:setup=>{config=setup}});
await pick(free,0);
assert.doesNotMatch(root.innerHTML,/data-cpu="advanced-ai"/);
await free.action('tag');
for(const seat of [1,2]){
 await pick(free,seat);
 await free.action('advanced-ai');
}
await free.begin();
assert.deepEqual(config.advancedAI,[false,true,true,false]);
const engine={advancedAI:config.advancedAI,activeSeats:[0,0]};
assert.deepEqual([0,1].map(p=>advancedFor(engine,p)),[false,true]);
engine.activeSeats=[1,1];
assert.deepEqual([0,1].map(p=>advancedFor(engine,p)),[true,false]);
console.log('PASS independent CPU seats, tournament slots and rotating tag partners');

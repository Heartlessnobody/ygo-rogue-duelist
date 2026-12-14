// Regression tests with opaque IDs, invented cards, and runtime relics.
// Run at the repo root with a Python interpreter as the first argument.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {MobileDuel,M,L} from './web/duel.js';
import {smartContext} from './web/smart_policy.js';
import {cardProfile,offeredEffect} from './web/card-knowledge.js';
import {actionPlan,rulesFor} from './web/effect-model.js';
import {observeShield,sequenceEffects} from './web/rogue-policy.js';
const load=n=>JSON.parse(fs.readFileSync(new URL('./web/'+n+'.json',import.meta.url)));
const cards=load('content').cards,data=load('engine-data'),scripts=load('scripts');
const id=name=>cards.find(c=>c.name===name).id;
const build=fs.existsSync('mod_relic_blocks.py');
const python=process.argv[2]||'python';
const rules=build?JSON.parse(execFileSync(python,['-B','-c',[
 'import json,content,mod_hooks,mod_relic_blocks,passives,randomizer',
 "key='xyz9999'",
 "content.artifact(key,'Unknown',1,'test',art='x',effect='mod_lua',amount=0,tag='other',filter='')",
 "blocks=[{'do':[{'k':'boost_atk','monster':'Dragon','n':650},{'k':'pierce','monster':'Dragon'},{'k':'indestructible_battle','monster':'Dragon'}]},{'if':[{'k':'lp_at_most','n':2500}],'do':[{'k':'no_effect_damage'},{'k':'halve_battle_damage'}]}]",
 "mod_hooks.RELIC_LUA[key]=mod_relic_blocks.lua(blocks)",
 "mod_hooks.RELIC_BLOCKS[key]=blocks",
 "spell=dict(name='A',slot='s_normal',effects=[dict(kind='activated',acts=[dict(k='damage',n=1600)])])",
 "print(json.dumps([passives.script(dict(artifacts=[key],curses=[],round=0,opponent=0)),randomizer.card_script(spell)]))"
].join('\n')])):null;
const d=new MobileDuel(cards);
Object.assign(d,{advancedAI:[true,true],data,scripts,turn:5,phase:4,player:1,lp:[2100,4600],activeChain:[],events:[],visuals:[],peak:{}});
const rows=rules?JSON.parse(rules[0].match(/^-- SHADOW_RUN_AI (.+)$/m)[1]).statRelics[0]:[
 {key:'xyz9999',rules:[{when:'always',conditions:[],actions:[{k:'boost_atk',n:650,monster:'Dragon'},{k:'pierce',monster:'Dragon'},{k:'indestructible_battle',monster:'Dragon'}]},
 {when:'always',conditions:[{k:'lp_at_most',n:2500}],actions:[{k:'halve_battle_damage'},{k:'no_effect_damage'}]}]}];
const shield={key:'anonymous',rulesText:"Once per Duel, negate your opponent's first Spell, Trap or monster effect activation that can be negated."};
d.aiModifiers={statRelics:[[...rows,shield],[]],activeRelics:[['xyz9999','anonymous'],[]]};
assert.ok(rulesFor(d,0).some(x=>x.negate));
const unit=(name,controller,location,sequence)=>({code:id(name),controller,location,sequence,position:1,attack:data[id(name)].attack,defense:data[id(name)].defense});
const dragon=unit('Blue-Eyes White Dragon',0,L.MZONE,0),other=unit('Battle Ox',0,L.MZONE,1);
const spell=(code,seq,effects,desc='')=>{
 const row={name:'?'+seq,id:code,desc,effects,data:{...data[id('Sparks')],code}};
 d.cards.set(code,row);data[code]=row.data;
 return {code,sequence:seq,location:L.HAND,controller:1};
};
const operation=(k,n,costs=[])=>({kind:'activated',acts:[{k,n}],costs});
const tiny=spell(191009301,0,[operation('damage',240)]);
const major=spell(191009302,1,[operation('damage',1600)]);
const pay=spell(191009303,2,[operation('draw',3,[{k:'lp',n:4700}])]);
const combo=spell(191009304,3,[operation('draw',2),operation('damage',3500)]);
const lua=spell(191009305,4);
scripts['c'+lua.code+'.lua']=scripts['c'+id('Pot of Greed')+'.lua'];
const hand=[tiny,major,pay,combo,lua];
d.query=(side,loc)=>loc===L.MZONE&&side===0?[dragon,other]:loc===L.DECK?Array(25).fill(other):loc===L.HAND&&side===1?hand:[];
let ai=smartContext(d,1,L);
assert.equal(ai.battleDamage(1800),900);assert.equal(ai.burnDamage(1200),0);
assert.equal(ai.activation(major),-1);
assert.ok(ai.battleProof(dragon));assert.ok(!ai.battleProof(other));
d.lp[0]=3500;
ai=smartContext(d,1,L);
assert.equal(ai.burnDamage(1200),1200);assert.equal(ai.battleDamage(1800),1800);
assert.ok(ai.activation(major)>ai.activation(tiny));
assert.equal(ai.activation(pay),-1);
assert.ok(ai.activation(lua)>=80);
const second={...combo,description:(BigInt(combo.code)<<20n)+2n};
assert.equal(actionPlan(d.cards.get(combo.code),second).acts[0].k,'damage');
assert.ok(ai.activation(second)>ai.activation({...combo,description:BigInt(combo.code)<<20n}));
const choose=()=>sequenceEffects(d,{player:1,activates:[major,pay,tiny]},{action:3,index:0},{SELECT_ACTIVATE:3},L,()=>ai).index;
assert.equal(choose(),2);observeShield(d,0,'anonymous');assert.equal(choose(),0);
const own=smartContext(d,0,L);
assert.equal(own.projectedAttack({...dragon,location:L.HAND}),3650);
assert.equal(own.projectedAttack({...other,location:L.HAND}),1700);
assert.ok(own.pierce(dragon));assert.ok(!own.pierce(other));
const passive={id:191009307,effects:[{kind:'continuous',acts:[{k:'self_indes'},{k:'self_avoid_battle_damage'}]}]};
assert.ok(cardProfile(passive,{type:33}).wall&&cardProfile(passive,{type:33}).noDamage);
if(build){
 const engine=await new MobileDuel([...d.cards.values()]).init([data,{...scripts,['c'+major.code+'.lua']:rules[1]}]);
 engine.advancedAI=[true,false];
 const spare=Array(25).fill(id('Dark Magician'));
 try{
  let state=engine.start(Array(25).fill(major.code),spare,8000,8000,5,375,[],[],rules[0]),steps=0;
  while(!state.finished&&state.turn<=1&&steps++<90)state=engine.respond(engine.auto());
  assert.deepEqual(engine.errors,[]);assert.ok(steps<90);assert.ok(state.lp[1]<8000);
 }finally{engine.destroy()}
}
console.log('PASS unknown cards, multi-effect choice, draw and LP, filtered conditional relics, shield use and immunity');

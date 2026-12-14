// Run from the repository root. Supply a Python executable as the first argument.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {MobileDuel,M,L} from './web/duel.js';
import {observeShield} from './web/rogue-policy.js';
const load=n=>JSON.parse(fs.readFileSync(new URL('./web/'+n+'.json',import.meta.url)));
const meta=load('content'),cards=meta.cards,id=name=>cards.find(x=>x.name===name).id;
const d=await new MobileDuel(cards).init([load('engine-data'),load('scripts')]);
const scripts=JSON.parse(execFileSync(process.argv[2]||'python',['-B','-c',
 "import json,passives; print(json.dumps({k:passives.script(dict(artifacts=[k] if k else [],curses=[],round=0,opponent=0)) for k in ['', 'solemn_relic','straw_doll','fire_extinguisher','royal_guard'] if not k or k in passives.ART_INFO}))"]));
const dragon='Blue-Eyes White Dragon',weak='Kuriboh',mid='Battle Ox';
function play({advancedAI=[false,true],relic='',hand=[],enemy=[],own=[],lp=8000,target=8000}){
 d.advancedAI=advancedAI;
 const main=[[],[]],setup=[];
 for(const [p,zone,list] of [[0,'field',enemy],[1,'field',own],[1,'hand',hand]]){
  for(const name of list){
   main[p].push(id(name));
   setup.push('place('+p+','+id(name)+','+(zone==='hand'?'true':'false')+')');
  }
 }
 for(const deck of main)deck.push(...Array(20).fill(id('Dark Magician')));
 const lua=`
do
 local function place(p,code,hand)
  local c=Duel.GetFirstMatchingCard(function(c) return c:IsCode(code) end,p,LOCATION_DECK,0,nil)
  if hand then Duel.SendtoHand(c,nil,REASON_RULE) else Duel.MoveToField(c,p,p,LOCATION_MZONE,POS_FACEUP_ATTACK,true) end
 end
 local e=Effect.GlobalEffect() e:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS) e:SetCode(EVENT_STARTUP)
 e:SetOperation(function() ${setup.join(' ')} end)
 Duel.RegisterEffect(e,0)
 for _,ph in ipairs({PHASE_STANDBY,PHASE_MAIN1,PHASE_BATTLE,PHASE_MAIN2,PHASE_END}) do Duel.SkipPhase(0,ph,RESET_PHASE+PHASE_END,1) end
end`;
 const activations=[],hits=[];
 d.onMessage=m=>{
  MobileDuel.prototype.onMessage.call(d,m);
  if(m.type===M.CHAINING)activations.push(d.name(m.code));
  if(m.type===M.ATTACK)hits.push(m.target?d.name(d.query(0,L.MZONE)[m.target.sequence]?.code):'direct');
 };
 try{
  let state=d.start(...main,target,lp,0,805,[],[],scripts[relic]+lua,0),n=0;
  while(!state.finished&&state.turn<=2&&n++<150)state=d.respond(d.auto());
  assert.ok(n<150);assert.deepEqual(d.errors,[]);
  console.log(relic||'base',activations,hits,d.lp,d.negateSpent);
  return {activations,hits,hp:d.lp[0],spent:d.negateSpent[0]};
 }finally{d.destroy()}
}
const test={hand:['Raigeki','Red Medicine'],enemy:[dragon],lp:5000};
for(const relic of ['solemn_relic','royal_guard']){
 if(!scripts[relic])continue;
 const x=play({...test,relic});
 assert.deepEqual(x.activations.slice(0,2),['Red Medicine','Raigeki']);
 assert.equal(x.spent,true);
}
// Only the acting seat opts in, even when both seats share an engine.
for(const advancedAI of [[],[true,false]]){
 const x=play({...test,relic:'solemn_relic',advancedAI});
 assert.equal(x.activations[0],'Raigeki');
}
const normal=play(test);
assert.equal(normal.activations[0],'Raigeki');assert.equal(normal.spent,false);
const burn=play({hand:['Ookazi','Sparks'],relic:'fire_extinguisher'});
assert.equal(burn.hp,7200);
assert.equal(play({hand:['Ookazi','Sparks'],relic:'solemn_relic'}).hp,7200);
assert.equal(play({own:[dragon,weak],relic:'straw_doll'}).hp,5000);
const board={enemy:[mid,weak],own:[dragon]};
assert.equal(play({...board,lp:700}).hp,5300);
assert.equal(play({...board,lp:700,enemy:[mid,weak,dragon]}).hp,5300);
assert.equal(play({...board,lp:700,target:2000}).hp,0);
const fake={aiModifiers:{activeRelics:[['solemn_relic'],['solemn_relic']]}};
observeShield(fake,1,'solemn_relic');assert.deepEqual(fake.negateSpent,[false,true]);
console.log('Rogue policy checks passed');

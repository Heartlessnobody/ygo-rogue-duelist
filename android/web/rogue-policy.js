import {rulesFor,actionPlan} from './effect-model.js';
import {offeredEffect} from './card-knowledge.js';

// Only the acting relic's public cue spends the shield. A normal counter
// trap, an unnegatable activation or a relic prompt must not spend it.
const negates=['solemn_relic','royal_guard'];
const active=(e,p)=>e.aiModifiers?.activeRelics?.[p]||[];
export function observeShield(e,side,key){
 if(!key||![0,1].includes(side))return;
 const mirror=key==='magic_mirror'||key==='copycat_mirror'&&e.activeChain?.at(-1)?.player===1-side;
 if(rulesFor(e,side).some(r=>r.key===key&&r.negate)||negates.includes(key)||mirror&&negates.some(k=>active(e,side).includes(k))){
  (e.negateSpent??=[false,false])[side]=true;
 }
 if(key==='straw_doll'||rulesFor(e,side).some(r=>r.key===key&&r.battleShield))(e.dollSpent??=[])[side]=e.turn;
}
export function battleShield(e,side){
 return (rulesFor(e,side).some(r=>r.battleShield)||active(e,side).includes('straw_doll'))&&e.dollSpent?.[side]!==e.turn&&e.player!==side;
}

// No hidden cards or win-rate guesses from the opponent's deck. A short
// clock, a large LP gap with a weak board, or impending deck-out switches
// the objective for non-winning lines. Re-evaluate after each decision.
export function damagePriority(e,p,L,smart){
 if(p!==1||e.lp[0]<=0||e.lp[1]<=0)return false;
 const mine=e.lp[1],theirs=e.lp[0];
 if(e.deckCount?.(0)===0)return false; // Their next draw already loses.
 if(e.deckCount?.(1)<=1)return true;
 const trailing=theirs-mine>=2500&&mine*2<=theirs;
 const power=side=>e.query(side,L.MZONE).reduce((n,c)=>n+(c?.position&1?Math.max(0,c.attack||0):0),0);
 if(trailing&&power(1)<=power(0)+1000)return true;
 // Avoid running a full counterattack search on a harmless board.
 if(!e.query(0,L.MZONE).some(c=>c?.position&5))return false;
 return smart.incomingDamage(null,false)>=mine;
}

function negatable(e,c){
 const text=e.cards.get(c.code)?.desc||'';
 if(/activation (?:of this card |of this effect )?cannot be negated|(?:card|effect)'s activation cannot be negated/i.test(text))return false;
 // An unconditional protection flag in a script may lack printed text.
 return !/\bEFFECT_FLAG_CANNOT_INACTIVATE\b/.test(e.scripts?.['c'+c.code+'.lua']||'');
}

// Compare legal main-phase activations only. Leave chain timing, mandatory
// choices, summon decisions and the actual payment of costs to the core.
export function sequenceEffects(e,m,r,I,L,context){
 const p=m.player,foe=1-p,keys=active(e,foe),rules=rulesFor(e,foe);
 if(!m.activates?.length)return r;
 const bait=r.action===I.SELECT_ACTIVATE&&m.activates.length>1&&!e.negateSpent?.[foe]&&(rules.some(r=>r.negate)||negates.some(k=>keys.includes(k)));
 const burnShield=rules.some(r=>r.burnShield)||keys.includes('fire_extinguisher')||keys.includes('doomsday_clock');
 const chosen=r.action===I.SELECT_ACTIVATE?m.activates[r.index]:null;
 const passing=p===1&&[I.TO_BP,I.TO_EP,I.SELECT_SPELL_SET].includes(r.action);
 if(!bait&&!passing&&!(burnShield&&chosen&&m.activates.length>1))return r;
 const text=c=>e.cards.get(c.code)?.desc||'';
 const plainBurn=c=>{
  const card=e.cards.get(c.code);
  if(card?.effects?.length){
   const plan=actionPlan(card,c,null);
   return plan?.acts.length===1&&plan.acts[0].k==='damage'&&!plan.costs.length?Number(plan.acts[0].n):0;
  }
  return Number(/^Inflict ([\d,]+) (?:points of )?damage to your opponent(?:'s Life Points)?\.?$/i.exec(text(c).trim())?.[1].replaceAll(',','')||0);
 };
 if(!bait&&!m.activates.some(plainBurn))return r;
 const smart=context();
 if(!bait){
  // A smaller damage packet goes first against a once-per-turn effect
  // shield. If already spent, both hits land regardless of order.
  if(burnShield){
   if(!chosen||!plainBurn(chosen))return r;
   let index=r.index,least=smart.burnDamage(plainBurn(chosen));
   for(const [i,c] of m.activates.entries()){
    if(!plainBurn(c)||!(smart.activation(c,false)>0))continue;
    const hit=smart.burnDamage(plainBurn(c));
    if(hit>0&&hit<least){least=hit;index=i}
   }
   return {...r,index};
  }
  if(!damagePriority(e,p,L,smart))return r;
  // An already winning board should go straight to battle.
  if(m.to_bp&&!e.query(foe,L.MZONE).some(Boolean)&&e.query(p,L.MZONE).some(c=>c?.position&1&&smart.battleDamage(c.attack)>=e.lp[foe]))return r;
  const index=m.activates.findIndex(c=>plainBurn(c)&&smart.activation(c,false)>0&&smart.burnDamage(plainBurn(c))>0);
  return index<0?r:{...r,action:I.SELECT_ACTIVATE,index};
 }
 if(!chosen||!negatable(e,chosen))return r;
 const lock=rules.some(r=>r.lock)||keys.includes('royal_guard');
 const value=c=>{
  const k=smart.profile(c),fx=offeredEffect(k,c.description,c.code);
  const expensive=!!(actionPlan(e.cards.get(c.code),c,fx)?.costs.length||fx?.cost||smart.lpCost(c)||/^[^.]*;|\b(?:discard|tribute|banish|pay)\b/i.test(text(c)));
  const score=smart.activation(c,false);
  // Reusable monster effects leave the body in play. Royal Guard instead
  // locks every copy, so preserve repeatable engines and duplicate names.
  const reusable=c.location===L.MZONE&&!expensive;
  const copies=lock?e.query(p,L.HAND).filter(x=>x?.code===c.code).length:0;
  // Urgency to activate is different from the cost of losing it.
  const burn=smart.burnDamage(plainBurn(c));
  const worth=burn>0?(burn>=e.lp[foe]?250:burn/20):(score??75);
  const loss=worth+(expensive?100:0)+(k.fusionSpell||k.ritual||k.revive?40:0)+
   (k.draw||k.search?20:0)+(k.removal?25:0)+(reusable?(lock?45:-60):0)+
   (lock?Math.max(0,copies-1)*35:0);
  return {loss,expensive,score};
 };
 let best=value(chosen).loss,index=r.index;
 for(const [i,c] of m.activates.entries()){
  if(c.code===chosen.code||!negatable(e,c))continue;
  const {loss,expensive,score}=value(c);
  if(expensive||score==null||score<0||loss>=best)continue;
  best=loss;index=i;
 }
 return index===r.index?r:{...r,index};
}

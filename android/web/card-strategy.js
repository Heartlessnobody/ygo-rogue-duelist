import {actionPlan} from './effect-model.js';
import {cardProfile,offeredEffect} from './card-knowledge.js';

// Fallbacks for decisions that have no dedicated deck or card rule. Only use
// our resources, public cards and the candidates offered by the core.
export function cardStrategy({e,p,L,q,own,enemy,hand,back,theirBack,grave,face,enabled,atk,def,data,name,
 effectsEnabled,optionalDrawSafe,removalAffects,reservedForRemoval,targetValue,backValue,
 healingAllowed,burnDamage,spellNegated,trapNegated,expendable,same}){
 const profiles=new Map();
 function profile(c){
  const code=c.code;
  if(!profiles.has(code))profiles.set(code,cardProfile(e.cards.get(code),data(c),e.scripts?.['c'+code+'.lua']));
  return profiles.get(code);
 }
 function safeWall(c){
  if(!c||!enabled(c))return false;
  const k=profile(c);
  return k.wall&&(k.noDamage||k.reflects);
 }
 function threat(c){
  const k=profile(c);
  if(k.lock||k.graveLock||k.alternateWin)return 2300;
  if(k.restrictions&&k.type&(0x20000|0x80000))return 1650;
  if(k.repeatable&&(k.negate||k.removal))return 1800;
  if(k.repeatable&&(k.draw||k.search||k.summon))return 1300;
  if(k.retaliation||k.reflects||k.burnOnKill)return 1000;
  if(k.changeTarget||k.extraAttack||k.handRules||k.sharedDamage)return 750;
  if(k.attackReward||k.twice||k.pierce||k.direct||k.protection)return 500;
  return 0;
 }
 function setPriority(c){
  const k=profile(c);
  if(back.some(x=>x.code===c.code))return 0;
  if(k.negate||k.combatStop&&enemy.some(face))return 14;
  if(k.removal||k.returnCard||k.revive&&grave.length)return 10;
  if(k.changeTarget||k.reposition||k.protection||k.damageChange)return 5;
  return 0;
 }
 function fieldSupport(c){
  const k=profile(c);
  if(!k.names.length||back.some(x=>face(x)&&data(x).type&0x80000))return false;
  const matches=x=>k.names.some(part=>part.length>=3&&name(x).includes(part));
  return [...own,...hand,...grave].filter(x=>x.code!==c.code&&matches(x)).length>enemy.filter(x=>face(x)&&matches(x)).length;
 }
 function summonBonus(c){
  if(!effectsEnabled(p))return 0;
  const k=profile(c);
  if(!k.monster||k.flip)return 0;
  if(k.wall&&k.noDamage)return 48;
  if(k.lock||k.graveLock||k.repeatable&&k.negate)return 36;
  if(!k.onSummon)return 0;
  if(k.setup&&back.filter(x=>x.sequence<5).length<5)return 42;
  if(k.removal&&(enemy.length||theirBack.length))return 52;
  if(k.search||k.draw&&optionalDrawSafe(k.drawCount))return 44;
  if(k.summon&&own.length<4&&(!k.revive||grave.some(x=>data(x).type&1)))return 30;
  return 0;
 }
 // Distinguish a monster that replaces itself when destroyed from one that
 // triggers even if returned to hand. A field negation need not follow it to the GY.
 function removalValue(t,method){
  const value=t.location===L.SZONE?backValue(t):targetValue(t);
  if(!face(t))return value;
  const k=profile(t);
  const triggers=k.onLoss==='leave'||method==='destroy'&&['destroy','grave'].includes(k.onLoss)||method==='send'&&k.onLoss==='grave';
  if(triggers)return Math.max(100,value-(k.float?1900:850));
  return value+(k.onLoss&&k.onLoss!=='battle'?450:0);
 }
 // A send from the Deck can trigger a search, but "sent from the field" cannot.
 function burialValue(c){
  const text=e.cards.get(c.code)?.desc||'';
  const add=/sent to the (?:GY|Graveyard) by a card effect: You can add 1 "([^"]+)"/i.exec(text);
  if(!add||!q(p,L.DECK).some(x=>name(x)===add[1]))return 0;
  return hand.some(x=>name(x)===add[1])?62:83;
 }
 // Score a single offered operation in terms of the resulting board and
 // resource exchange. The engine remains authoritative for timing and legality.
 function evaluate(c,plan,chain){
  if(!plan)return null;
  const k=profile(c);
  if(k.type&2&&spellNegated||k.type&4&&trapNegated)return -1;
  if(c.location===L.MZONE&&(!effectsEnabled(p)||own.some(x=>same(x,c)&&x.is_disabled)))return -1;
  let lp=0,draw=0,loss=0,mill=0,net=0,damage=0;
  const reserve=plan.costs.some(b=>b.k==='discard')?hand.filter(x=>!same(x,c)).map(x=>profile(x).graveValue?0.3:1).sort((a,b)=>a-b):[];
  for(const b of plan.costs){
   const n=Number(b.n||1);
   switch(b.k){
    case 'lp':case 'equip_lp':lp+=n;break;
    case 'discard':loss+=reserve.slice(0,n).reduce((a,b)=>a+b,0);break;
    case 'mill_self':mill+=n;break;
    case 'banish_self':case 'banish_gy':loss+=n*.15;break;
    case 'tribute_self':case 'send_self':loss+=1+Math.max(0,atk(c))/3000;break;
    case 'tribute_other':if(!own.length)return -1;loss+=1+Math.min(...own.map(x=>Math.max(0,atk(x))))/3000;break;
    default:return null;
   }
  }
  if(lp>=e.lp[p])return -1;
  for(const a of plan.acts){
   const n=Number(a.n||1);
   switch(a.k){
    case 'win':return 500;
    case 'draw':draw+=n;net+=n;break;
    case 'opponent_draw':net-=n;break;
    case 'discard_opp':if(q(1-p,L.HAND).length)net++;break;
    case 'recover':if(healingAllowed(p))net+=n/1600;else return -1;break;
    case 'opponent_gain_lp':net-=n/1600;break;
    case 'damage_both':lp+=Number(a.d||n);damage+=burnDamage(n);break;
    case 'damage':damage+=burnDamage(n);break;
    case 'self_damage':lp+=n;break;
    case 'mill_opp':if(e.deckCount(1-p)<=n)return 175;net+=n/12;break;
    case 'add_to_hand':case 'search_spell':case 'search_race':case 'gy_to_hand':net+=1.25;break;
    case 'revive':case 'ss_hand':case 'fusion_summon':case 'fusion_summon_gy':
     if(own.length<5)net+=1.55;break;
    case 'destroy_mon':case 'destroy_target_opp':case 'destroy_any_mon':
    case 'destroy_st':case 'destroy_any_st':case 'destroy_weak':case 'destroy_field':
    case 'banish_mon':case 'banish_st':case 'banish_field':
    case 'bounce_mon':case 'bounce_st':case 'bounce_field':{
     const pool=a.k.endsWith('_field')?[...enemy,...theirBack]:a.k.endsWith('_st')?theirBack:enemy;
     const destroy=a.k.startsWith('destroy'),mass=a.mass||a.k==='destroy_weak';
     const victims=pool.filter(t=>!reservedForRemoval(t)&&(a.k!=='destroy_weak'||face(t)&&atk(t)<=n)&&
      removalAffects(c,t,name(c),{destroy,targeting:!mass}));
     if(!victims.length)return -1;
     const values=victims.map(t=>removalValue(t,destroy?'destroy':'other'));
     net+=.85+(mass?values.reduce((sum,v)=>sum+v,0):Math.max(...values))/1800;break;
    }
    case 'negate_attack':if(!chain||e.attackCard?.controller!==1-p)return -1;net+=1.5;break;
    case 'negate':if(!chain||e.activeChain?.at(-1)?.player!==1-p)return -1;net+=2;break;
    default:return null;
   }
  }
  if(lp>=e.lp[p]||draw+mill>0&&draw+mill>=e.deckCount(p))return -1;
  if(damage>=e.lp[1-p])return 200;
  if(draw&&!optionalDrawSafe(draw+mill))return -1;
  if(e.pending?.to_bp&&plan.limits?.some(x=>x.k==='no_bp'||x.k==='self_no_attack')){
   const ready=own.filter(x=>x.position&1&&!x.attack_disabled&&(same(x,c)||plan.limits.some(b=>b.k==='no_bp')));
   if(!enemy.length&&ready.reduce((n,x)=>n+atk(x),0)>damage)return -1;
  }
  const value=net-loss+damage/900-lp/1800;
  if(value<=0)return -1;
  return Math.min(122,Math.round(63+19*value));
 }


 function activation(c,chain){
  const k=profile(c),fx=offeredEffect(k,c.description,c.code);
  const score=evaluate(c,actionPlan(e.cards.get(c.code),c,fx),chain);
  if(score!==null)return score;
  const desc=e.cards.get(c.code)?.desc||'';
  if(!chain&&k.type&2&&[L.HAND,L.SZONE].includes(c.location)&&!spellNegated){
   // For a legal Fusion with delayed self-damage, budget for the largest
   // possible hit before committing. The actual material menu opens later.
   if(k.fusionSpell){
    if(/you take damage equal to the amount of ATK gained/i.test(desc)){
     const risk=Math.max(0,...q(p,L.EXTRA).filter(x=>data(x).type&64).map(x=>Math.max(0,data(x).attack||0)));
     if(!risk||e.lp[p]<=risk||e.phase!==4||e.turn===1||!e.pending?.to_bp)return -1;
    }
    return 84;
   }
   if(/^Discard 1 "[^"]+" (?:card|monster); draw 2 cards\.$/i.test(desc))return optionalDrawSafe(2)?88:-1;
   if(/^Target up to 2 "[^"]+" monsters in your GY; place those targets face-up in your Spell & Trap Zone as Continuous Spells\./i.test(desc))
    return back.filter(x=>x.sequence<5).length<=3?72:-1;
   if(/^Tribute 2 "[^"]+" and 1 "[^"]+"; Special Summon 1 "[^"]+" from your hand, Deck, or GY\./i.test(desc))
    return enemy.some(x=>face(x)&&Math.max(atk(x),def(x))>=Math.max(0,...own.map(atk)))||own.length===5?80:-1;
  }
  // Never borrow another effect's payoff or treat its cost as this one's.
  if(!fx&&k.effects.length>1)return null;
  const cats=fx?.categories||[],has=key=>cats.includes(key);
  const simple=!fx&&!k.effects.length&&!/[●;]|(?:once per turn|during the|if |when |you can only)/i.test(desc);
  if(!fx&&!simple&&!k.combatStop)return null;
  if(k.type&2&&spellNegated||k.type&4&&trapNegated)return -1;
  if(k.monster&&c.location===L.MZONE&&(!effectsEnabled(p)||own.some(x=>same(c,x)&&x.is_disabled)))return -1;
  if(k.monster&&!chain&&c.location===L.MZONE&&fx?.type.includes('IGNITION')){
   if(/You can excavate the top card of your Deck, and if it is a Normal Spell/i.test(desc))
    return optionalDrawSafe(1)&&q(p,L.DECK).some(x=>data(x).type===2)?70:-1;
   // Never discard if the only legal destruction target is our own monster.
   const destroy=/discard 1 card, then target 1 (Attack Position monster your opponent controls|monster on the field with original ATK less than the ATK of this card); destroy that target/i.exec(desc);
   if(destroy){
    const self=own.find(x=>same(x,c));
    return self&&enemy.some(x=>face(x)&&(/^Attack/i.test(destroy[1])?x.position&1:data(x).attack<atk(self))&&
     !reservedForRemoval(x)&&removalAffects(c,x,name(c),{destroy:true,targeting:true})&&removalValue(x,'destroy')>500)?92:-1;
   }
  }
  const link=e.activeChain?.at(-1),responding=chain&&link&&!link.inactive&&link.player===1-p;
  const trigger=fx&&/TRIGGER|FLIP/.test(fx.type);
  const liveAttack=chain&&e.attackCard?.controller===1-p&&!e.battleProtected?.[p];
  if(has('NEGATE')||has('DISABLE')&&fx.event==='EVENT_CHAINING'){
   if(!responding)return null;
   if(!link.code)return null;
   const danger=profile(link);
   return danger.removal||danger.negate||danger.lock||danger.summon?112:fx.cost?null:76;
  }
  if(has('ATTACK_DISABLE')||k.combatStop&&/negate the next attack/i.test(desc)||simple&&k.combatStop){
   if(!liveAttack)return null;
   const defender=own.find(x=>same(x,e.attackTarget));
   if(safeWall(defender)||reservedForRemoval(e.attackCard))return -1;
   return fx?.cost?null:94;
  }
  const selfBanish=c.location===L.GRAVE&&fx?.cost==='Cost.SelfBanish'&&has('SPECIAL_SUMMON');
  if(fx?.cost&&!selfBanish||simple&&/\b(?:pay|discard|tribute|banish|send)\b/i.test(desc))return null;
  if(chain&&!trigger&&!liveAttack&&!responding&&e.player!==p&&fx?.event==='EVENT_FREE_CHAIN')return null;
  if(!chain&&k.extraSummon&&k.type&2&&hand.some(x=>data(x).type&1&&data(x).level<=4&&!(data(x).type&0x2000000))){
   return own.length<5&&!e.pending?.summons?.length?72:-1;
  }
  if(trigger&&k.support&&/activate 1 field spell/i.test(desc)&&!back.some(x=>face(x)&&data(x).type&0x80000))return 77;
  if(has('TOHAND')&&!has('SEARCH')&&/your (?:graveyard|gy)[^.]{0,80}(?:add|return)[^.]{0,50}your hand/i.test(desc)&&grave.length)return 78;
  if((has('TOHAND')||has('TODECK'))&&/return [^.]{0,70}(?:your opponent controls|opponent's (?:hand|deck))/i.test(desc)){
   if([...enemy,...theirBack].some(x=>!reservedForRemoval(x)&&removalAffects(c,x,name(c),{destroy:false,targeting:fx.targeted})))return 89;
  }
  // Do not infer the recipient of arbitrary Lua operations from a category.
  if(k.setup&&trigger&&/SUMMON_SUCCESS/.test(fx.event)&&back.filter(x=>x.sequence<5).length<5)return 82;
  if(has('DRAW')||simple&&k.draw){
   if(!optionalDrawSafe(k.drawCount))return -1;
   if(!/opponent draws|both players|each player|discard|shuffle .*hand|skip your/i.test(desc)&&/\bdraw \d+ cards?/i.test(desc))return 88;
  }
  if((has('SEARCH')||simple&&k.search)&&!/(?:opponent|each player) (?:adds|can add)|both players/i.test(desc))return 86;
  if((has('SPECIAL_SUMMON')||simple&&k.summon)&&!/(?:opponent|either player) (?:can )?special summon|opponent's (?:side|field)|both players|cannot conduct|skip your/i.test(desc)){
   if(own.length>=5)return null;
   if(trigger||selfBanish||has('FUSION_SUMMON')||/special summon (?:this card|it\b|that target|1 [^.]*from your (?:deck|gy|graveyard))/i.test(desc))return 81;
  }
  if(has('DAMAGE')||simple&&k.burn){
   if(k.fixedBurn&&!/both players|you take|each player|your opponent gains/i.test(desc)){
    const amount=burnDamage(k.fixedBurn);
    return amount>=e.lp[1-p]?155:amount>0?72:-1;
   }
  }
  if((has('RECOVER')||simple&&k.recovery)&&/gain \d+ (?:lp|life points)/i.test(desc)&&!/opponent gains|both players/i.test(desc))return healingAllowed(p)?50:-1;
  if(has('DESTROY')||has('REMOVE')||has('CONTROL')||simple&&k.removal){
   if(!/(?:your opponent controls|opponent's (?:side|field)|opponent's attacking monster)/i.test(desc)||
     /destroy (?:this card|all cards on the field|all monsters on the field)|you control|your hand|your (?:gy|graveyard)/i.test(desc))return null;
   const victims=/spell(?:s)?(?:\/trap| or trap)|spell & trap/i.test(desc)&&!/monster/i.test(desc)?theirBack:
    /monster[s]? your opponent controls|attacking monster/i.test(desc)?enemy:[...enemy,...theirBack];
   const destroy=has('DESTROY')||simple&&/destroy/i.test(desc);
   return victims.some(x=>!reservedForRemoval(x)&&removalAffects(c,x,name(c),{destroy,targeting:fx?.targeted??/target /i.test(desc)}))?93:-1;
  }
  return null;
 }
 // Own Extra Deck recipes are public to this seat. Use exact named materials
 // and prefer the missing partner to another copy of a material already held.
 let recipes;
 function completesFusion(c){
  if(!hand.concat(back).some(x=>profile(x).fusion))return false;
  recipes??=q(p,L.EXTRA).filter(x=>data(x).type&0x40).map(x=>{
   const line=(e.cards.get(x.code)?.desc||'').split(/\r?\n/)[0];
   const needed=Array.from(line.matchAll(/(?:(\d+)\s+)?"([^"]+)"/g),m=>Array(Math.min(12,Number(m[1]||1))).fill(m[2])).flat();
   if(needed.length<2)return null;
   for(const x of [...own,...hand]){
    const i=needed.indexOf(name(x));
    if(i>=0)needed.splice(i,1);
   }
   return needed.length===1?needed[0]:null;
  });
  return recipes.includes(name(c));
 }
 function recruitValue(c,toHand){
  const k=profile(c),row=e.cards.get(c.code);
  const needsTributes=toHand&&k.monster&&(row?.level??data(c).level)>4;
  const ready=hand.some(x=>x.code===c.code);
  const synergy=[...hand,...own,...back].some(x=>x.code!==c.code&&
    (profile(x).names.includes(row?.name)||k.names.includes(name(x))));
  const immediate=k.monster?Math.max(atk(c),def(c)*.65,Number(data(c).attack)||0):1200;
  if(toHand&&k.monster&&completesFusion(c))return immediate+4000;
  return immediate+(k.search||k.draw?700:0)+(k.negate||k.removal?550:0)+
    (k.wall&&k.noDamage?1200:0)+(synergy?800:0)-(ready&&toHand?350:0)-
    (needsTributes&&own.length<((row?.level??data(c).level)>6?2:1)?1400:0);
 }
 function target(source,c,info){
  if(!source?.code||(source.player??source.controller??p)!==p||!info?.cands?.length)return null;
  const hint=e.selectionHint;
  // Hints describe this selection, even when one effect asks for a cost,
  // then a target, then a replacement. Never rank an opponent's hidden deck.
  if(hint===511&&info.cands.every(x=>x.controller===p))return -materialCost(c);
  if(hint===527&&profile(source).setup&&info.cands.every(x=>x.controller===p)){
   return (c.location===L.DECK?3000:c.location===L.GRAVE?1500:0)-(back.some(x=>x.code===c.code)?800:0);
  }
  if((hint===506||hint===509)&&info.cands.every(x=>x.controller===p&&[L.DECK,L.GRAVE,L.EXTRA,L.HAND].includes(x.location))){
   return recruitValue(c,hint===506);
  }
  if(hint===504&&info.cands.every(x=>x.controller===p&&x.location===L.DECK)){
   return (profile(c).graveValue?4000:0)-expendable(c)*.25;
  }
  if(!info.cands.every(x=>x.location===L.MZONE||x.location===L.SZONE))return null;
  const method=({502:'destroy',503:'banish',504:'send',505:'return',507:'return',520:'control',575:'negate'})[hint];
  if(!method||!info.cands.some(x=>x.controller!==p))return null;
  const live=[...own,...back,...enemy,...theirBack].find(x=>same(x,c));
  if(!live)return null;
  if(c.controller===p)return -10000-expendable(live);
  if(reservedForRemoval(live))return -100000;
  const k=profile(source);
  if(!removalAffects(source,live,name(source),{destroy:method==='destroy',targeting:k.effects.length===1&&k.effects[0].targeted}))return -100000;
  if(method==='negate'||method==='control')return 10000+targetValue(live);
  return 10000+removalValue(live,method);
 }
 function materialCost(c){
  if(c.controller!==p)return -5000;
  if(c.location===L.GRAVE)return profile(c).graveValue?500:0;
  return 1000+expendable(c)+(c.location===L.MZONE?700:0)+(safeWall(c)?2000:0);
 }
 return {profile,safeWall,threat,summonBonus,removalValue,activation,target,materialCost,setPriority,fieldSupport,burialValue};
}

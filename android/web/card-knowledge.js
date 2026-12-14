import {luaPlan} from './effect-model.js';
// Shared by the duel policy and the offline card catalogue. Read declarations as
// data only. The core remains responsible for all conditions, costs and legality.
const cache=new WeakMap();
const actions=/EFFECT_TYPE_(?:ACTIVATE|IGNITION|TRIGGER_[OF]|QUICK_[OF]|FLIP)\b/;
function declarations(lua){
 const vars=new Map(),list=[];
 for(const line of lua.split('\n')){
  const create=line.match(/^\s*(?:local\s+)?(\w+)\s*=\s*(?:Effect\.CreateEffect\(|(\w+):Clone\()/);
  if(create){
   const fx={...vars.get(create[2])};
   vars.set(create[1],fx);
   list.push(fx);
   continue;
  }
  const setter=line.match(/^\s*(\w+):Set(Type|Category|Description|Code|Cost|Range|Property|Condition|Value|Operation|Target)\((.*)\)\s*(?:--.*)?$/);
  if(setter&&vars.has(setter[1]))vars.get(setter[1])[setter[2]]=setter[3].trim();
 }
 return list;
}
const categories=s=>Array.from(new Set(Array.from(s.matchAll(/\bCATEGORY_([A-Z_]+)/g),m=>m[1])));
function effectInfo(fx,lua){
 const index=fx.Description?.match(/Stringid\(\s*(?:id|\d+)\s*,\s*(\d+)/);
 return {plan:luaPlan(lua,fx),index:index?Number(index[1]):null, event:fx.Code||'', type:fx.Type,
  cost:fx.Cost||'', targeted:/CARD_TARGET/.test(fx.Property),range:fx.Range||'',
  categories:categories(fx.Category||'')};
}
export function offeredEffect(profile,description,code){
 const {effects}=profile;
 if(description&&/^\d+$/.test(String(description))){
  const v=BigInt(description);
  for(const bits of [20n,4n]){
   if(Number(v>>bits)!==Number(code))continue;
   const index=Number(v&((1n<<bits)-1n));
   const match=effects.filter(x=>x.index===index);
   if(match.length===1)return match[0];
   if(match.length>1&&!match.some(x=>x.plan)&&match.every(x=>x.cost===match[0].cost&&String(x.categories)===String(match[0].categories)))return match[0];
  }
 }
 return effects.length===1?effects[0]:null;
}

export function cardProfile(card={},data={},script=''){
 const text=card.desc||'',type=Number(data.type??card.data?.type??0);
 const cached=cache.get(card);
 if(cached&&cached.text===text&&cached.script===script&&cached.type===type&&cached.blocks===card.effects)return cached.profile;
 const lua=typeof script==='string'?script:'';
 const entries=declarations(lua),effects=entries.filter(x=>actions.test(x.Type)).map(fx=>effectInfo(fx,lua));
 const fixed=code=>entries.some(x=>x.Code===code&&x.Type==='EFFECT_TYPE_SINGLE'&&!x.Condition&&x.Value==='1');
 const tags=new Set(effects.flatMap(x=>x.categories));
 const blocks=Array.isArray(card.effects)?card.effects:[];
 const passive=new Set();
 let summonTrigger=false,engine=false;
 for(const block of blocks){
  if(!Array.isArray(block?.acts)||!Array.isArray(block.conds||[]))continue;
  const conds=block.conds||[];
  if(conds.some(x=>x?.k==='summoned'))summonTrigger=true;
  if((type&1)&&block.kind==='activated'&&!conds.length)engine=true;
  for(const act of block.acts){
   const key=act?.k;
   if(!key)continue;
   if(!conds.length&&block.kind==='continuous')passive.add(key);
   const tag=({draw:'DRAW',damage:'DAMAGE',recover:'RECOVER',revive:'SPECIAL_SUMMON',ss_hand:'SPECIAL_SUMMON',
    gy_to_hand:'TOHAND',bounce_mon:'TOHAND',negate:'NEGATE',negate_attack:'ATTACK_DISABLE',
    fusion_summon:'FUSION_SUMMON',fusion_summon_gy:'FUSION_SUMMON',discard_opp:'HANDES'})[key];
   if(tag)tags.add(tag);
   if(/^destroy_/.test(key))tags.add('DESTROY');
   if(/^search_/.test(key))tags.add('SEARCH');
  }
 }
 // A declaration may have a condition or apply to other cards. Use these
 // as planning hints only. Only fixed self effects can guarantee immunity.
 const codes=new Set(entries.map(x=>x.Code).filter(x=>x?.startsWith('EFFECT_')));
 const declares=(...keys)=>keys.some(key=>codes.has('EFFECT_'+key));
 const fusionSpell=!!(type&2)&&/^\s*(?:(?:local\s+)?\w+\s*=\s*|\w+:RegisterEffect\(\s*)Fusion\.CreateSummonEff\(/m.test(lua);
 if(fusionSpell)tags.add('FUSION_SUMMON');
 const has=tag=>tags.has(tag);
 const t=text.replace(/[’‘]/g,"'").replace(/\s+/g,' ');
 const monster=!!(type&1),normal=monster&&!!(type&16)&&!(type&32);
 const kind=monster?(type&0x40?'Fusion':type&0x80?'Ritual':normal?'Normal monster':'Monster'):
   type&4?'Trap':type&0x80000?'Field spell':type&0x40000?'Equip spell':type&2?'Spell':'Card';
 const rules=normal?'':t;
 const wall=passive.has('self_indes')||fixed('EFFECT_INDESTRUCTABLE_BATTLE')||/(?:^|[.]\s+)(?:this card )?cannot be destroyed (?:by|as a result of) battle(?:[.,]|$)/i.test(rules);
 const noDamage=passive.has('self_avoid_battle_damage')||fixed('EFFECT_AVOID_BATTLE_DAMAGE')||/(?:^|[.,]\s+)(?:also )?you take no (?:battle )?damage from battles involving this card(?:[.,]|$)/i.test(rules);
 const retaliation=/face-up attack position card (?:is targeted for an attack|is attacked|battles?\b|battled\b)[^.]{0,125}inflict damage to your opponent equal to [^.]{0,60}ATK/i.test(rules);
 const reflects=fixed('EFFECT_REFLECT_BATTLE_DAMAGE')||/your opponent takes (?:any|all) battle damage you would (?:have )?take[n]? from battles involving this card instead/i.test(rules);
 const search=has('SEARCH')||/\badd\b[^.]{0,110}from your deck to your hand/i.test(rules);
 const draw=has('DRAW')||/\bdraw \d+ (?:more )?cards?\b/i.test(rules);
 const summon=has('SPECIAL_SUMMON')||/\b(?:you can |then |^|: |; )special summon (?:this card|\d|one |it\b|that )/i.test(rules);
 const revive=summon&&/special summon [^.]{0,110}from (?:your |either |the )?(?:gy|graveyard)|target [^.]{0,90}(?:gy|graveyard)[^.]{0,70}special summon/i.test(rules);
 const destruction=has('DESTROY')&&!/\bor destroy this card\b/i.test(rules);
 const removal=destruction||has('REMOVE')||has('CONTROL')||/\b(?:destroy|banish|take control of|return) (?:that target|it\b|all |1 |the targeted |that monster|that card|those monsters|the attacking monster|the monster)|are destroyed during/i.test(rules);
 const negate=has('NEGATE')||has('DISABLE')||/negate (?:the (?:activation|effects?|special summon)|that effect|it\b|all [^.]{0,60}effects)|effects are negated/i.test(rules);
 const combatStop=has('ATTACK_DISABLE')||/negate (?:the |that |an |the next )?attack\b|end the battle phase|battle phase [^.]{0,30}ends immediately/i.test(rules);
 const lock=/\b(?:neither player can|your opponent (?:cannot|can't|may not|can only)) (?:activate|special summon|summon|declare|attack|use|add)|negate (?:all|the) effects of (?:all|face-up)|no monsters can be special summoned/i.test(rules);
 const burn=has('DAMAGE')||/inflict [^.]{0,50}damage to your opponent/i.test(rules);
 const recovery=has('RECOVER')||/gain \d+ (?:lp|life points)|increase your life points by/i.test(rules);
 const attackReward=/this card (?:inflicts|deals) battle damage[^.]{0,140}(?:draw|discard|add |destroy|special summon)/i.test(rules);
 const battleBurn=/this card destroys (?:a|an opponent's) monster by battle( and sends it to the (?:GY|Graveyard))?[:,] inflict (?:(\d+) damage to your opponent|damage to your opponent equal to [^.]{0,40}?\b(ATK|DEF)\b)/i.exec(rules);
 const replacement=/(?:this (?:face-up )?card (?:is |was )?(?:destroyed|sent (?:from the field )?to the (?:GY|Graveyard)|leaves the field)|destroyed by battle and sent)[^.]{0,145}?(?:special summon|add |draw |destroy |banish |return |place )/i.exec(rules);
 const onLoss=replacement?(/leaves the field/i.test(replacement[0])?'leave':/destroyed by battle(?! or)/i.test(replacement[0])?'battle':/^this card (?:is )?sent/i.test(replacement[0])?'grave':'destroy'):'';
 const float=!!replacement&&/special summon/i.test(replacement[0]);
 const graveValue=/\b(?:banish|remove from play) this card (?:in|from) your (?:GY|Graveyard)|if this card is sent (?:from (?:your |the )?hand )?to the (?:GY|Graveyard):|if this card is in your (?:GY|Graveyard)[,:]/i.test(rules);
 const onSummon=summonTrigger||effects.some(x=>x.event==='EVENT_SUMMON_SUCCESS'&&/SINGLE/.test(x.type))||
   /(?:if|when) this card is (?:normal(?: or special)? |tribute )?summoned[, :]/i.test(rules);
 const flip=!!(type&0x200000)||/^FLIP:/i.test(rules);
 const pierce=passive.has('self_pierce_always')||fixed('EFFECT_PIERCE')||/if this card attacks a defense position monster, inflict piercing battle damage/i.test(rules);
 const twice=fixed('EFFECT_EXTRA_ATTACK')||/(?:^|\. )(?:this card can (?:make a second attack during each battle phase|attack twice during (?:each|the same) battle phase))\./i.test(rules);
 const roles={effectProof:fixed('EFFECT_INDESTRUCTABLE_EFFECT'),untargetable:fixed('EFFECT_CANNOT_BE_EFFECT_TARGET'),search,draw,summon,revive,removal,negate,combatStop,lock,burn,recovery,attackReward,wall,noDamage,retaliation,reflects,flip,onSummon,float,graveValue,pierce,twice,
  burnOnKill:!!battleBurn,ritual:!!(type&0x80)||/ritual summon/i.test(rules),
  fusionBody:!!(type&0x40),
  information:declares('PUBLIC','REVERSE_DECK')||/\b(?:look at|see (?:all|the top|\d)|shows? you|reveal their hands)/i.test(rules),
  deckOrder:/shuffle (?:your|either)|top \d+ cards|on top of the deck/i.test(rules),
  copyEffect:/follow its card text|effect of this card becomes the same/i.test(rules),
  graveLock:/activate in the Graveyard are negated/i.test(rules),
  changeTarget:declares('PATRICIAN_OF_DARKNESS','IGNORE_BATTLE_TARGET','MUST_ATTACK_MONSTER')||/attack's target|make the attack a direct attack|choose the target|another correct target|target another|attack target|applied to the other player/i.test(rules),
  changePhase:declares('SKIP_DP','SKIP_M1','SKIP_SP','BP_TWICE')||/now the End Phase|turn count forward/i.test(rules),
  handRules:declares('HAND_LIMIT','TRAP_ACT_IN_HAND','CANNOT_DISCARD_HAND','CANNOT_DRAW'),
  changeControl:declares('CANNOT_CHANGE_CONTROL','REMOVE_BRAINWASHING'),
  alternateWin:/win the duel|duel (?:is|ends in) a draw/i.test(rules),
  lpCost:declares('LPCOST_CHANGE','ACTIVATE_COST')||/\bpay(?:ing|s)? (?:\d+|the same) (?:lp|life points)/i.test(rules),
  sharedDamage:/takes? \d+ damage|inflict \d+ (?:points of )?damage (?:per|to (?:its|the))/i.test(rules),
  lpChange:/life points (?:become|are equal)|(?:both|each) player[^.]{0,60}(?:life points|LP) (?:become|are)/i.test(rules),
  banish:/remove [^.]{0,95}from play|removed from play instead/i.test(rules),
  tribute:/\btribute \d/i.test(rules),
  support:declares('GEMINI_STATUS','SPIRIT_DONOT_RETURN','CHANGE_ENVIRONMENT')||/always treated as "|activate 1 field spell/i.test(rules),
  extraSummon:has('SUMMON')||declares('EXTRA_SUMMON_COUNT','SET_SUMMON_COUNT_LIMIT'),
  summonProcedure:declares('SPSUMMON_PROC','SUMMON_PROC','SPSUMMON_CONDITION')||/cannot be normal summoned/i.test(rules),
  material:declares('DOUBLE_TRIBUTE','FUSION_SUBSTITUTE','TRIBUTE_LIMIT','MATERIAL_CHECK','CHANGE_CODE'),
  reposition:has('POSITION')||has('SET')||declares('SET_POSITION','CANNOT_CHANGE_POSITION')||/adjacent .*monster zones|rearrange the face-down/i.test(rules),
  returnCard:has('TODECK')||has('TOHAND')&&!search,
  send:has('TOGRAVE')||has('LEAVE_GRAVE')||/send \d+ monsters? |send all cards/i.test(rules),
  redirect:declares('TO_GRAVE_REDIRECT','TO_GRAVE_REDIRECT_CB','BATTLE_DESTROY_REDIRECT','TO_HAND_REDIRECT','TO_DECK_REDIRECT'),
  equip:has('EQUIP')||!!(type&0x40000)||/equip 1 /i.test(rules),
  counters:has('COUNTER')||/\bcounters?\b/i.test(rules),
  chance:has('COIN')||has('DICE')||/coin toss|rolls? a die/i.test(rules),
  restrictions:declares('CANNOT_ACTIVATE','CANNOT_SPECIAL_SUMMON','CANNOT_SUMMON','CANNOT_TRIGGER','DISABLE','DISABLE_FIELD','CANNOT_SSET','CANNOT_MSET','CANNOT_RELEASE','FORBIDDEN'),
  combatLimit:declares('CANNOT_ATTACK','CANNOT_ATTACK_ANNOUNCE','CANNOT_SELECT_BATTLE_TARGET','CANNOT_BE_BATTLE_TARGET','CANNOT_DIRECT_ATTACK','MUST_ATTACK','ATTACK_COST','CANNOT_BP','SKIP_BP'),
  damageChange:declares('CHANGE_BATTLE_DAMAGE','CHANGE_DAMAGE','REVERSE_DAMAGE','REFLECT_DAMAGE','NO_EFFECT_DAMAGE','AVOID_BATTLE_DAMAGE','REFLECT_BATTLE_DAMAGE','BATTLE_DAMAGE_TO_EFFECT'),
  extraAttack:declares('ATTACK_ALL','EXTRA_ATTACK','EXTRA_ATTACK_MONSTER'),
  battleEffect:declares('INDESTRUCTABLE_BATTLE','INDESTRUCTABLE_COUNT','PIERCE','DIRECT_ATTACK'),
  statChange:declares('UPDATE_ATTACK','UPDATE_DEFENSE','SET_ATTACK','SET_DEFENSE','SET_BASE_ATTACK','SET_BASE_DEFENSE','SET_ATTACK_FINAL','SET_DEFENSE_FINAL','UPDATE_LEVEL','CHANGE_LEVEL','REVERSE_UPDATE','CHANGE_RACE','CHANGE_ATTRIBUTE'),
  selfDestruct:declares('SELF_DESTROY'),
  setup:/place [^.]{1,120}from [^.]{1,75}deck[^.]{1,75}(?:spell & trap zone|spell\/trap zone|field zone)/i.test(rules),
  direct:fixed('EFFECT_DIRECT_ATTACK')||/this card can attack (?:your opponent |your opponent's life points )?directly/i.test(rules),
  boost:has('ATKCHANGE')||has('DEFCHANGE')||/\b(?:gains?|increase)[^.]{0,45}(?:ATK|DEF)\b/i.test(rules),
  protection:declares('INDESTRUCTABLE_EFFECT','CANNOT_BE_EFFECT_TARGET','DESTROY_REPLACE')||/cannot be targeted|unaffected by|cannot be destroyed by card effects/i.test(rules),
  discard:has('HANDES')||/your opponent discards|discard them all/i.test(rules),
  fusion:has('FUSION_SUMMON')||/fusion summon /i.test(rules),
  mill:has('DECKDES')||/send [^.]{0,80}from your deck to the (?:gy|graveyard)/i.test(rules)};
 const profile={...roles,kind,type,monster,effects,onLoss,fusionSpell,roles:Object.keys(roles).filter(k=>roles[k]),
  categories:[...tags], codes:[...codes], names:[...new Set(Array.from(rules.matchAll(/"([^"]+)"/g),m=>m[1]))],
  battleBurn:battleBurn&&{needsGrave:!!battleBurn[1],amount:Number(battleBurn[2]||0),stat:battleBurn[3]?.toUpperCase()==='DEF'?'defense':'attack'},
  repeatable:engine||effects.some(x=>/IGNITION|QUICK_/.test(x.type)&&(!x.range||/MZONE|SZONE|FZONE/.test(x.range))),
  fixedBurn:Number(rules.match(/inflict (\d+) damage to your opponent/i)?.[1]||0),
  drawCount:Number(rules.match(/draw (\d+) cards?/i)?.[1]||1)};
 cache.set(card,{text,script,type,blocks:card.effects,profile});
 return profile;
}

// Public relic data comes from passives.ai_relic. Cache only static semantics.
// Board conditions are evaluated afresh for every CPU prompt.
const catalog=new WeakMap();
function describe(row){
 const text=String(row.rulesText||'').replace(/[’‘]/g,"'").replace(/\s+/g,' ');
 const negate=/once per duel[^.]{0,70}negate (?:the |your opponent's )?first [^.]{0,100}(?:activation|effect)[^.]{0,40}(?:can be negated|negatable)/i.test(text);
 return {...row,
  negate,lock:negate&&/cannot activate[^.]{0,100}(?:name|copies)/i.test(text),
  battleShield:/once per turn[^.]{0,100}first (?:time [^.]{0,25})?battle damage[^.]{0,60}(?:no damage|0 damage)/i.test(text),
  burnShield:/once per turn[^.]{0,60}(?:negate the first effect damage|first time you would take effect damage[^.]{0,45}no damage)/i.test(text)};
}
export function rulesFor(e,side){
 const mod=e.aiModifiers,rows=mod?.statRelics?.[side];
 if(!Array.isArray(rows))return [];
 if(!catalog.has(rows))catalog.set(rows,rows.map(describe));
 return catalog.get(rows);
}
const bits={normal:16,effect:32,fusion:64,ritual:128,token:0x4000};
export function boardRules(e,L,q,{data,statRace,hasAttribute,setMatch}){
 function matches(c,b){
  const m=b.monster||'any';
  if(m==='any')return true;
  if(!c)return false;
  if(m.startsWith('set:'))return !!b.setCode&&setMatch(c,b.setCode);
  if(m.startsWith('kind:')){
   const kind=m.slice(5),level=c.level??data(c).level??0;
   return kind==='high'?level>=5:kind==='low'?level>0&&level<=4:!!(data(c).type&bits[kind]);
  }
  return statRace(c)===m||(/^(EARTH|WATER|FIRE|WIND|LIGHT|DARK|DIVINE)$/.test(m)&&hasAttribute(c,m));
 }
 function condition(p,b,project){
  const k=b.k,n=Number(b.n),foe=1-p;
  if(k==='your_turn')return e.player===p;
  if(k==='opponent_turn')return e.player===foe;
  if(k==='lp_lower')return e.lp[p]<e.lp[foe];
  if(k==='lp_higher')return e.lp[p]>e.lp[foe];
  const size=side=>q(side,L.MZONE).length+(project===side?1:0);
  if(k==='opponent_more_monsters')return size(foe)>size(p);
  if(k==='no_spell_trap')return !q(p,L.SZONE).length;
  const test=/^(opponent_)?(lp|monsters|hand|turn|gy|deck|spell_trap|banished)_at_(least|most)$/.exec(k);
  if(!test)return false;
  const side=test[1]?foe:p,kind=test[2];
  const value=kind==='lp'?e.lp[side]:kind==='turn'?e.turn:kind==='monsters'?size(side):
   kind==='deck'?e.deckCount(side):q(side,({hand:L.HAND,gy:L.GRAVE,spell_trap:L.SZONE,banished:L.REMOVED})[kind]).length-(kind==='hand'&&project===side?1:0);
  return test[3]==='least'?value>=n:value<=n;
 }
 const rows=[0,1].map(p=>rulesFor(e,p).flatMap(r=>r.rules||[]));
 const live=rows.map((list,p)=>list.filter(x=>x.when==='always'&&x.conditions.every(b=>condition(p,b))));
 function has(p,key,c){
  return live[p]?.some(x=>x.actions.some(b=>b.k===key&&matches(c,b)))||false;
 }
 function factor(attacker,effect){
  const other=1-attacker;
  if(effect)return has(other,'no_effect_damage')?0:has(attacker,'double_effect_damage')?2:1;
  if(has(other,'no_battle_damage'))return 0;
  const twice=has(attacker,'double_battle_damage')||has(other,'double_battle_damage_taken');
  return (twice?2:1)*(has(other,'halve_battle_damage')?.5:1);
 }
 function stat(c,side,axis){
  let total=0;
  for(const owner of [side,1-side])for(const x of rows[owner]){
   if(x.when!=='always'||!x.conditions.every(b=>condition(owner,b,c.location===L.HAND?side:null)))continue;
   for(const b of x.actions){
    if(!matches(c,b))continue;
    if(b.k===(owner===side?'boost_':'opponent_boost_')+axis)total+=b.n;
    if(owner!==side&&b.k==='weaken_'+axis||owner===side&&axis==='atk'&&b.k==='lower_atk')total-=b.n;
   }
  }
  return total;
 }
 // A trigger can reward our summon or punish it. Avoid guessing at random
 // conditions or the contents of the other hand.
 function summon(c,side){
  let score=0;
  for(const owner of [side,1-side])for(const x of rows[owner]){
   if(!['summon','normal_summon'].includes(x.when)||(x.side==='opponent')!==(owner!==side)||
     !matches(c,x)||!x.conditions.every(b=>condition(owner,b,side)))continue;
   for(const a of x.actions){
    const gain=a.k==='draw'?a.n*32:a.k.startsWith('search_')?34:
     a.k==='damage'?Math.min(60,a.n/25):a.k==='gain_lp'?a.n/80:
     a.k==='opponent_draw'?-a.n*32:a.k==='lose_lp'?-a.n/40:
     /^(destroy|banish|bounce)_(choose|random)$/.test(a.k)?40:0;
    score+=owner===side?gain:-gain;
   }
  }
  return Math.max(-60,Math.min(70,score));
 }
 return {has,factor,stat,summon};
}

// Select one operation, never all effects of a multi-effect card. BuildReal
// uses description 0 for the first effect and 2..15 for later effects.
export function actionPlan(card,c,fx){
 const blocks=card?.effects;
 if(!Array.isArray(blocks)||!blocks.length)return fx?.plan||null;
 let i=0;
 if(blocks.length>1){
  if(!/^\d+$/.test(String(c.description)))return null;
  const val=BigInt(c.description),bits=[20n,4n].find(n=>Number(val>>n)===c.code);
  if(!bits)return null;
  const index=Number(val&((1n<<bits)-1n));
  if(index===1||index>15||index===0&&blocks.length>15)return null;
  i=Math.max(0,index-1);
 }
 const b=blocks[i];
 if(!b||b.kind==='continuous'||!Array.isArray(b.acts)||!b.acts.length||b.others?.length||
    ![b.acts,b.costs||[],b.limits||[]].every(xs=>Array.isArray(xs)&&xs.every(x=>typeof x?.k==='string')))return null;
 return {acts:b.acts,costs:b.costs||[],limits:b.limits||[]};
}

// Match the actual target and operation paired by the registration. Never
// borrow another effect's cost, recipient, targeting or destination.
function functionBody(lua,name){
 if(!/^\w+\.\w+$/.test(name||''))return '';
 const header=new RegExp('(?:^|\\n)\\s*function\\s+'+name.replace('.','\\.')+'\\s*\\(\\s*e\\s*,\\s*tp\\b[^)]*\\)');
 const m=header.exec(lua);
 if(!m)return '';
 const tail=lua.slice(m.index+m[0].length).split(/\nfunction\s+/,1)[0];
 return tail.replace(/--[^\n]*/g,'').trim().replace(/\bend\s*$/,'').replace(/\s+/g,' ').replace(/\s*,\s*/g,',').trim();
}
function payments(lua,decl){
 if(!decl.Cost)return [];
 const fixed=/^Cost\.PayLP\((\d+)\)$/.exec(decl.Cost);
 if(fixed)return [{k:'lp',n:Number(fixed[1])}];
 if(decl.Cost==='Cost.SelfRelease')return [{k:'tribute_self'}];
 if(decl.Cost==='Cost.SelfBanish')return [{k:'banish_self'}];
 const c=functionBody(lua,decl.Cost);
 if(!c||/Duel\.(?:Release|Remove|SendtoGrave|Damage)\(/.test(c))return null;
 const lp=/Duel\.PayLPCost\(tp,(\d+)\)$/.exec(c);
 if(lp&&!c.includes('DiscardHand'))return [{k:'lp',n:Number(lp[1])}];
 const discard=/Duel\.DiscardHand\(tp,[\w.]+,(\d+),\1,REASON_COST/.exec(c);
 return discard&&!c.includes('PayLPCost')?[{k:'discard',n:Number(discard[1])}]:null;
}
export function luaPlan(lua,decl){
 const body=functionBody(lua,decl.Operation);
 if(!body)return null;
 const costs=payments(lua,decl);
 if(!costs)return null;
 const target=functionBody(lua,decl.Target);
 const acts=[];
 const actions={Damage:['self_damage','damage'],Recover:['recover','opponent_gain_lp'],Draw:['draw','opponent_draw']};
 const literal=/Duel\.(Damage|Draw|Recover)\((tp|1\s*-\s*tp),(\d+),REASON_EFFECT\)/g;
 if(!body.replace(literal,'').replace(/[;\s]/g,'')){
  for(const [,op,player,n] of body.matchAll(literal))acts.push({k:actions[op][Number(player!=='tp')],n:Number(n)});
 }else if(/^local p,d=Duel\.GetChainInfo\(0,CHAININFO_TARGET_PLAYER,CHAININFO_TARGET_PARAM\) Duel\.(Draw|Recover|Damage)\(p,d,REASON_EFFECT\)$/.test(body)){
  const [,op]=body.match(/Duel\.(Draw|Recover|Damage)\(/);
  const amount=/Duel\.SetTargetParam\((\d+)\)/.exec(target);
  const who=/Duel\.SetTargetPlayer\((tp|1\s*-\s*tp)\)/.exec(target);
  if(amount&&who)acts.push({k:actions[op][Number(who[1]!=='tp')],n:Number(amount[1])});
 }else if(/Duel\.SendtoHand\(/.test(body)&&!/Duel\.(?:Damage|Destroy|DiscardHand|SendtoGrave|Remove|Draw|SpecialSummon)\(/.test(body)&&
   /Duel\.SetOperationInfo\(0,CATEGORY_TOHAND,nil,1,tp,LOCATION_(DECK|GRAVE)\)/.test(target)&&
   /Duel\.SelectMatchingCard\(tp,[\w.]+,tp,LOCATION_(?:DECK|GRAVE),0,1,1,/.test(body)){
  acts.push({k:'add_to_hand'});
 }else if(decl.Category==='CATEGORY_DESTROY'&&/^local (\w+)=Duel\.GetMatchingGroup\(aux.TRUE,tp,0,LOCATION_(MZONE|SZONE),nil\) Duel\.Destroy\(\1,REASON_EFFECT\)$/.test(body)){
  acts.push({k:body.includes('MZONE')?'destroy_mon':'destroy_st',mass:true});
 }else if(/CARD_TARGET/.test(decl.Property)&&/^local (\w+)=Duel\.GetFirstTarget\(\) if \1:IsRelateToEffect\(e\) then Duel\.(Destroy|Remove|SendtoHand)\(\1,(?:POS_FACEUP,|nil,)?REASON_EFFECT\) end$/.test(body)){
  const pick=/Duel\.SelectTarget\(tp,(aux.TRUE|Card.IsMonster|Card.IsSpellTrap),tp,(?:LOCATION_\w+|0),LOCATION_(ONFIELD|MZONE|SZONE),1,1,/.exec(target);
  if(pick){
   const zone=pick[1]==='Card.IsSpellTrap'?'st':pick[1]==='Card.IsMonster'?'mon':({ONFIELD:'field',MZONE:'mon',SZONE:'st'})[pick[2]];
   const method=body.includes('Remove(')?'banish':body.includes('SendtoHand(')?'bounce':'destroy';
   acts.push({k:method+'_'+zone});
  }
 }
 return acts.length?{acts,costs}:null;
}

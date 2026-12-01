import {replayVersion} from './replay-version.js';
import {quotaExhausted,retryLater,pauseForQuota,quotaPausedUntil,clearQuotaPause} from './quota-pause.js';
const SERVER_GAP=21000;
const OPT_IN='ygo-cloud-saves-enabled';
export function hasEarnedUnlock(profile){return (profile.unlocked||[]).some(id=>Number(id)!==0&&Number(id)!==1)||Object.values(profile.character_levels||{}).some(level=>Number(level)>=0)||['gallery_unlocked','relicless_unlocked','cpu_viewer_unlocked','shadow_betting_unlocked'].some(k=>profile[k]===true);}
// LEGACY is the pre-v0.2.10 unencrypted backup identity; it is only read to delete that backup after migrating.
// Shadow Betting's save (idle-bets-model.js SAVE_KEY) rides along in the cloud save (user, 2026-11-29). A backup without it
// leaves this device's minigame progress alone when restored.
const LEGACY='ygo-device-backup-v1',DUEL_BETS_SAVE='ygo-duel-bets-v1',EXTRAS=['ygo-global-stats-v1','cpu-deck-suggestions-v1',DUEL_BETS_SAVE];
export const NOT_UPLOADED="This is this device's own code, and its save has not reached the cloud yet. Stay online for a minute, then try again.";
const CODE='ygo-cloud-save-code-v1',STATE='ygo-cloud-save-state-v1',NOTICE='ygo-cloud-save-code-notice',SENT='ygo-cloud-save-sent-v1';
// Two devices on one code (NickDemon, Discord 2026-12-01): PENDING is the save being uploaded (so a reply lost on the way
// still counts as this device's), REPLACED the encrypted copy of the save a sync choice replaced, LOCAL_AT when this
// device's save last changed (mobile.js persist).
const PENDING='ygo-cloud-save-pending-v1',REPLACED='ygo-cloud-save-replaced-v1',LOCAL_AT='ygo-save-changed-at';
export function noteLocalSave(storage=localStorage,now=Date.now()){try{storage.setItem(LOCAL_AT,String(now))}catch{}}
// What decides whether a save is worth re-sending (2026-11-11): the save files and extras, minus the play-time
// counter that ticks every minute. Kept on the device, so restarting the app does not force an upload.
export function backupFingerprint(backup){
 const extras={...backup.extras};
 if(extras['ygo-global-stats-v1']){try{const v=JSON.parse(extras['ygo-global-stats-v1']);if(v?.counts){const {seconds,...counts}=v.counts;const {playUntil,...rest}=v;extras['ygo-global-stats-v1']=JSON.stringify({...rest,counts})}}catch{}}
 return JSON.stringify({files:backup.files,extras});
}
// .bak files are last-known-good copies the game only reads when a save file is damaged; a restore writes fresh
// files and the game makes new .bak copies on its next save, so they are not uploaded (about half the size).
// The device link (device-sync.json) belongs to this device: a backup restored elsewhere must not move that device to this
// one's link, or unlink it (Sir Renity, 2026-11-26).
export const backupFiles=files=>Object.fromEntries(Object.entries(files).filter(([name])=>!name.endsWith('.bak')&&name!=='device-sync.json'));

// Cloud save code (2026-10-29): 10 characters without look-alikes (no 0/O, 1/I/L), shown as K7QXM-4TB9R.
// PBKDF2 turns it into an AES-GCM key, a lookup id and a write password. The save is encrypted on the device,
// so the server only ever holds the id, a hash of the password and ciphertext.
const ALPHABET='ABCDEFGHJKMNPQRSTUVWXYZ23456789',SALT='ygo-rogue-cloud-save-v1',ROUNDS=200000;
export function newCloudCode(random=n=>crypto.getRandomValues(new Uint8Array(n))){let out='';while(out.length<10)for(const b of random(16))if(b<248&&out.length<10)out+=ALPHABET[b%31];return out.slice(0,5)+'-'+out.slice(5)}
export function normalizeCloudCode(text){const raw=String(text??'').toUpperCase().replace(/[^A-Z0-9]/g,'');return raw.length===10&&[...raw].every(c=>ALPHABET.includes(c))?raw.slice(0,5)+'-'+raw.slice(5):null}
const hexOf=bytes=>[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
const toBase64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(s)};
const fromBase64=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
const pipe=async(bytes,stream)=>new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
// Key stretching runs once per code per session (about a tenth of a second on a phone).
const keyCache=new Map();
export function cloudKeys(code){
 const normal=normalizeCloudCode(code);if(!normal)return Promise.reject(Error('Enter your 10-character cloud save code, like K7QXM-4TB9R.'));
 if(!keyCache.has(normal))keyCache.set(normal,(async()=>{
  const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(normal.replace('-','')),'PBKDF2',false,['deriveBits']);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(SALT),iterations:ROUNDS},base,768));
  return {key:await crypto.subtle.importKey('raw',bits.slice(0,32),'AES-GCM',false,['encrypt','decrypt']),id:hexOf(bits.slice(32,64)),auth:hexOf(bits.slice(64,96))};
 })().catch(error=>{keyCache.delete(normal);throw error}));
 return keyCache.get(normal);
}
export async function sealSave(code,backup){
 const {key}=await cloudKeys(code);let data=new TextEncoder().encode(JSON.stringify(backup)),flag='n';
 if(typeof CompressionStream==='function'){data=await pipe(data,new CompressionStream('gzip'));flag='g'}
 const iv=crypto.getRandomValues(new Uint8Array(12)),sealed=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,data));
 return `ygo1${flag}.${toBase64(iv)}.${toBase64(sealed)}`;
}
export async function openSave(code,blob){
 const m=/^ygo1([gn])\.([A-Za-z0-9+/]+=*)\.([A-Za-z0-9+/]+=*)$/.exec(blob||'');if(!m)throw Error('This cloud save could not be read.');
 const {key}=await cloudKeys(code);let data;
 try{data=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:fromBase64(m[2])},key,fromBase64(m[3])))}catch{throw Error('This code does not open that cloud save.')}
 if(m[1]==='g'){if(typeof DecompressionStream!=='function')throw Error('This browser is too old to open this cloud save. Try another browser.');data=await pipe(data,new DecompressionStream('gzip'))}
 return JSON.parse(new TextDecoder().decode(data));
}
const unwrap=text=>{try{const v=JSON.parse(text||'{}');return v?.payload||v||{}}catch{return {}}};
// What the restore window shows before replacing this device's progress.
export function saveSummary(backup){const p=unwrap(backup?.files?.['profile.json']);return {wins:Number(p.wins)||0,runs:Number(p.runs)||0,characters:(p.unlocked||[]).length,inRun:'run.json' in (backup?.files||{})}}
// What the "saves are different" window shows for each side: unlocked duelists, achievements, wins, Shadow Betting coins.
export function syncSummary(backup){
 const p=unwrap(backup?.files?.['profile.json']),a=p.achievements;let bets=null;try{bets=JSON.parse(backup?.extras?.[DUEL_BETS_SAVE]||'null')}catch{}
 return {...saveSummary(backup),achievements:Array.isArray(a)?a.length:a&&typeof a==='object'?Object.keys(a).length:0,coins:Number.isFinite(Number(bets?.coins))?Number(bets.coins):null,platform:String(backup?.platform||'')};
}
// Anything a player would miss: an unlock, a finished run or a run in progress.
const worthSaving=files=>!!files['profile.json']&&('run.json' in files||hasEarnedUnlock(unwrap(files['profile.json']))||Number(unwrap(files['profile.json']).runs)>0);

export function validateRecovery(value){
 if(value?.format!=='ygo-device-recovery-v1'||value.backup?.schema!==1)throw Error('Choose a save file exported from the game.');
 const {files,extras}=value.backup;if(!files||typeof files!=='object'||Array.isArray(files)||!files['profile.json']||Object.keys(files).length>100)throw Error('Missing progress in recovery file.');
 for(const [name,text] of Object.entries(files)){if(!/^[\w-]+\.(json|bak)$/.test(name)||typeof text!=='string')throw Error('Invalid save file.');const v=JSON.parse(text);if(!v||typeof v!=='object')throw Error('Invalid saved progress.');}
 if(!extras||typeof extras!=='object'||Array.isArray(extras))throw Error('Invalid recovery extras.');
 for(const [key,text] of Object.entries(extras)){if(!EXTRAS.includes(key)||typeof text!=='string')throw Error('Invalid recovery extras.');JSON.parse(text)}
 return {files,extras};
}
export function createBackupClient({storage=localStorage,online=()=>navigator.onLine,visible=()=>!document.hidden,request=fetch,version=replayVersion,platform=()=>window.ShadowDesktop?.platform==='linux'?'Linux app':window.ShadowDesktop?'Windows app':window.ShadowNative?'Android':navigator.standalone?'Home Screen':'Web',enabled=!/^(localhost|127\.0\.0\.1)$/.test(location.hostname),now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 let uploadGuard=()=>true;const optedIn=()=>storage.getItem(OPT_IN)==='true';
 let latest=null,timer=null,busy=false,closed=false,last=0,failures=0,base,lastError='',rateLimited=false;
 // checked: this session compared this device's save with the cloud save (or there was nothing to compare). Until then no
 // upload goes out. decision: the two saves differ and only the player (or a silent download) may settle it; held until then.
 let checked=false,checking=null,decision=null,onSync=null;
 const sent=()=>{try{return JSON.parse(storage.getItem(SENT)||'null')}catch{return null}};
 const readJSON=key=>{try{return JSON.parse(storage.getItem(key)||'null')}catch{return null}};
 const replacedInfo=()=>{const r=readJSON(REPLACED);return r?.blob?{side:r.side,at:Number(r.at)||0,savedAt:Number(r.savedAt)||0}:null};
 const forgetSent=()=>storage.removeItem(SENT);
 const digest=async text=>hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))));
 const code=()=>normalizeCloudCode(storage.getItem(CODE));
 const legacy=()=>{try{const v=JSON.parse(storage.getItem(LEGACY)||'null');return /^SB-[A-F0-9]{24}$/.test(v?.code||'')&&/^[a-f0-9]{64}$/.test(v?.token||'')?v:null}catch{return null}};
 function assignCode(notice){const c=newCloudCode();storage.setItem(CODE,c);storage.removeItem(STATE);forgetSent();if(notice)storage.setItem(NOTICE,notice);return c}
 // Players who used the old backups get a code once, shown to them at the next start.
 function migrate(){if(optedIn()&&!code())assignCode('migrated');return code()}
 async function post(op,body){
  if(!base){const config=await request('multiplayer-config.json',{signal:AbortSignal.timeout(10000)}).then(r=>{if(!r.ok)throw Error('Cloud save is unavailable right now.');return r.json()});base=config.signalingUrl.replace(/\/$/,'')+'/backup/'}
  // text/plain keeps these simple CORS requests (no OPTIONS preflight); the Worker reads the raw body.
  return request(base+op,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify(body),signal:AbortSignal.timeout(op==='save'||op==='load'?30000:15000)});
 }
 async function forgetLegacy(){const old=legacy();if(!old)return;const r=await post('forget',{code:old.code,token:old.token});if(r.ok||r.status===404)storage.removeItem(LEGACY)}
 function schedule(delay=30000){if(!enabled||!optedIn()||closed||!latest||timer!==null||decision)return;timer=setTimer(()=>{timer=null;void flush()},delay)}
 function collect(text=latest){const extras={};for(const k of EXTRAS){const v=storage.getItem(k);if(v!==null){JSON.parse(v);extras[k]=v}}return {schema:1,files:backupFiles(JSON.parse(text)),extras,version,platform:platform()}}
 function markSynced(current,hash,savedAt){storage.setItem(SENT,JSON.stringify({code:current,hash}));storage.removeItem(PENDING);if(savedAt)storage.setItem(STATE,JSON.stringify({updatedAt:savedAt}))}
 // Out of sync (2026-12-01): one load at the start compares this device's save with the cloud save by content (the same
 // fingerprint uploads use). SENT is the save both last agreed on. Same content: nothing to do. Only this device changed
 // since: upload as before. Only the cloud changed (another device saved): download. Both changed, or no common point:
 // ask. Offline, a server error or the day's limit: no answer yet, so uploads wait and the next upload tries again.
 async function runCheck(source){
  if(!enabled||!optedIn()||!code()){checked=true;return {action:'none'}}
  if(!online()||quotaPausedUntil('backup',{storage,now:now()}))return {action:'offline'};
  const current=code(),{id,auth}=await cloudKeys(current),r=await post('load',{id,auth});
  // Nothing uploaded for this code yet: the first upload creates it.
  if(r.status===404){checked=true;return {action:'none'}}
  if(!r.ok)return {action:'offline'};
  const {savedAt,blob}=await r.json();let cloud;
  // A cloud save this code cannot open is no progress to keep: the next upload replaces it.
  try{cloud=await openSave(current,blob);validateRecovery({format:'ygo-device-recovery-v1',backup:cloud})}catch{checked=true;return {action:'none'}}
  const text=source?await source():latest;let files=null;try{files=JSON.parse(text||'null')}catch{}
  // This device has nothing worth keeping yet (a fresh or reset save): nothing uploads, nothing is asked. The first upload
  // worth making checks again.
  if(!files||typeof files!=='object'||!worthSaving(files))return {action:'none'};
  const local=collect(text),localHash=await digest(backupFingerprint(local)),cloudHash=await digest(backupFingerprint(cloud));
  if(code()!==current||!optedIn())return {action:'offline'};
  const base=sent(),synced=base?.code===current?base.hash:null,pending=readJSON(PENDING),at=Number(savedAt)||0;
  if(localHash===cloudHash){markSynced(current,cloudHash,at);checked=true;return {action:'same'}}
  if(cloudHash===synced||pending?.code===current&&pending.hash===cloudHash){markSynced(current,cloudHash,at);checked=true;return {action:'upload'}}
  return {action:localHash===synced?'download':'ask',code:current,savedAt:at,blob,cloudHash,local,recovery:{format:'ygo-device-recovery-v1',backup:cloud},
   cloud:{...syncSummary(cloud),savedAt:at},device:{...syncSummary(local),savedAt:Number(storage.getItem(LOCAL_AT))||0}};
 }
 // One check at a time; a found difference is kept (and nothing uploads) until resolveSync. source: reads this device's
 // save when the check runs before the game has queued it (boot).
 function syncCheck(source){
  if(checked)return Promise.resolve({action:'none'});if(decision)return Promise.resolve(decision);
  if(!checking)checking=runCheck(source).catch(()=>({action:'offline'})).then(found=>{checking=null;
   if(found.action==='download'||found.action==='ask'){decision=found;clearTimer(timer);timer=null;try{onSync?.(found)}catch{}}
   return found});
  return checking;
 }
 // The replaced save stays on this device, encrypted with its code (a cloud copy as downloaded, this device's sealed).
 async function keepReplaced(side,found){
  try{const blob=side==='cloud'?found.blob:await sealSave(found.code,found.local);storage.setItem(REPLACED,JSON.stringify({side,at:now(),savedAt:side==='cloud'?found.savedAt:found.device.savedAt,code:found.code,blob}))}catch(error){console.warn('Cloud save: replaced save not kept:',error.message)}
 }
 async function flush(){if(!enabled||!optedIn()||closed||busy||!latest||decision)return;const paused=quotaPausedUntil('backup',{storage,now:now()});if(paused){schedule(Math.min(paused-now(),3600000));return}if(!online()||!visible()||!uploadGuard()){schedule(30000);return;}const elapsed=now()-last;if(last&&elapsed<30000){schedule(30000-elapsed);return}busy=true;const queued=latest;try{
  const backup=collect();if(!worthSaving(backup.files))return;
  if(!checked){await syncCheck();if(!checked)return}
  const text=JSON.stringify(backup),current=migrate(),hash=await digest(backupFingerprint(backup)),previous=sent();if(previous?.code===current&&previous.hash===hash){if(latest===queued)latest=null;return;}if(new TextEncoder().encode(text).length>15*1024*1024)throw Error('Backup too large');
  const {id,auth}=await cloudKeys(current),blob=await sealSave(current,backup);
  if(!optedIn()||closed||!uploadGuard()||code()!==current||decision)return;last=now();storage.setItem(PENDING,JSON.stringify({code:current,hash}));const r=await post('save',{id,auth,blob});
  // Another save already uses this code (about a one-in-a-quadrillion chance): pick a new one and show it.
  if(r.status===409){assignCode('changed');throw Error('Code in use')}
  if(!r.ok){const detail=await r.json().catch(()=>null);if(retryLater(r.status,detail)){rateLimited=true;return}if(quotaExhausted(r.status,detail?.error,detail))pauseForQuota('backup',{storage,now:now()});throw Error('Backup unavailable')}const result=await r.json();clearQuotaPause('backup',{storage});
  storage.setItem(SENT,JSON.stringify({code:current,hash}));storage.removeItem(PENDING);if(latest===queued)latest=null;failures=0;lastError='';storage.setItem(STATE,JSON.stringify({updatedAt:result.updatedAt}));
  await forgetLegacy().catch(()=>{});
 }catch(error){failures++;lastError=error.message}finally{busy=false;if(!closed)schedule(rateLimited?SERVER_GAP:failures?Math.min(300000,30000*2**Math.min(failures,4)):60000);rateLimited=false}}
 const state=()=>{try{return JSON.parse(storage.getItem(STATE)||'{}')}catch{return {}}};
 return {
  isEnabled:optedIn,
  // Turning cloud save on creates this device's code (kept if it is turned off and on again).
  // Turning it back on (with the code kept) compares again before the first upload.
  setEnabled(value){storage.setItem(OPT_IN,value?'true':'false');if(value){checked=false;return code()||assignCode('')}latest=null;clearTimer(timer);timer=null;return code()},
  code,migrate,syncCheck,
  // fn(found) runs once when the saves differ: found.action 'download' (only the cloud changed) or 'ask'.
  setSyncHandler(fn){onSync=fn},
  // choice 'cloud': apply(found) replaces this device's save, which stays on the device as the replaced save. choice
  // 'device': this device's save is uploaded over the cloud save, whose copy stays on the device.
  async resolveSync(choice,apply){
   const found=decision;if(!found||(choice!=='cloud'&&choice!=='device'))return false;
   await keepReplaced(choice==='cloud'?'device':'cloud',found);
   // The save queued before the choice is the replaced one: it must never go up after the download.
   if(choice==='cloud'){if(apply)await apply(found);markSynced(found.code,found.cloudHash,found.savedAt);latest=null;clearTimer(timer);timer=null;decision=null;checked=true;return true}
   storage.removeItem(PENDING);forgetSent();decision=null;checked=true;clearTimer(timer);timer=null;last=0;schedule(1000);return true;
  },
  syncPending(){return decision},
  replaced:replacedInfo,
  async openReplaced(){
   const r=readJSON(REPLACED);if(!r?.blob)throw Error('No replaced save is kept on this device.');
   const backup=await openSave(r.code,r.blob),recovery={format:'ygo-device-recovery-v1',backup};validateRecovery(recovery);
   return {code:r.code,savedAt:Number(r.savedAt)||Number(r.at)||0,recovery,summary:saveSummary(backup),replaced:true};
  },
  notice(){return optedIn()&&code()?storage.getItem(NOTICE)||'':''},clearNotice(){storage.removeItem(NOTICE)},
  setUploadGuard(fn){uploadGuard=fn;},
  queue(text){if(!optedIn())return;if(!worthSaving(JSON.parse(text)))return;latest=text;schedule(last?30000:2000)},
  wake(){clearTimer(timer);timer=null;schedule(1000)},flush,
  // A finished duel uploads at once (user, 2026-11-11 for won runs; every duel since 2026-11-29): no waiting for the timer or the 30 seconds between uploads, so the
  // result is in the cloud even if the player goes straight on or closes the game. A failed try keeps the
  // usual retries.
  // The server refuses a second save of one code within 20 seconds, so a duel that ends sooner after the last upload
  // waits out that gap instead (Discord 2026-11-30).
  saveNow(){clearTimer(timer);timer=null;const gap=last?SERVER_GAP-(now()-last):0;if(gap>0){if(enabled&&!closed)timer=setTimer(()=>{timer=null;last=0;void flush()},gap);return Promise.resolve()}last=0;return flush()},
  status(){return {code:optedIn()?code():null,updatedAt:state().updatedAt,error:lastError,replaced:replacedInfo()}},
  // Download and decrypt the save for a code; nothing on this device changes until the player confirms.
  async fetchSave(text){
   const normal=normalizeCloudCode(text);if(!normal)throw Error('Enter your 10-character cloud save code, like K7QXM-4TB9R.');
   const {id,auth}=await cloudKeys(normal);const r=await post('load',{id,auth});
   // This device's own code with nothing uploaded yet (Knightbloo, 2026-11-28): say so, and upload now.
   if(r.status===404&&optedIn()&&normal===code()){clearTimer(timer);timer=null;schedule(1000);throw Error(NOT_UPLOADED)}
   if(r.status===404)throw Error('No cloud save matches this code. Check it and try again.');if(!r.ok)throw Error('Cloud save is unavailable right now. Try again later.');
   const {savedAt,blob}=await r.json(),backup=await openSave(normal,blob),recovery={format:'ygo-device-recovery-v1',backup};validateRecovery(recovery);
   return {code:normal,savedAt,recovery,summary:saveSummary(backup),hash:await digest(backupFingerprint(backup))};
  },
  // After a restore this device keeps backing up to the same code. found (fetchSave's result): the restored save is the
  // point both sides agree on, so the next start does not ask which save to keep.
  adopt(text,found){const normal=normalizeCloudCode(text);if(!normal)throw Error('Invalid cloud save code.');storage.setItem(CODE,normal);storage.setItem(OPT_IN,'true');storage.removeItem(NOTICE);storage.removeItem(STATE);forgetSent();if(found?.hash)markSynced(normal,found.hash,Number(found.savedAt)||0)},
  async deleteCloud(){
   const current=code();if(!current)return false;const {id,auth}=await cloudKeys(current),r=await post('delete',{id,auth});
   if(!r.ok&&r.status!==404)throw Error('Cloud save is unavailable right now. Try again later.');
   storage.setItem(OPT_IN,'false');storage.removeItem(CODE);storage.removeItem(STATE);storage.removeItem(NOTICE);forgetSent();latest=null;clearTimer(timer);timer=null;return true;
  },
  resume(){closed=false;schedule(2000)},destroy(){closed=true;clearTimer(timer);timer=null}
 };
}
export const deviceBackup=createBackupClient();
window.addEventListener('online',()=>deviceBackup.wake());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)deviceBackup.wake()});

// Players' own save files (2026-11-14): the browser's "Export save" backup is a plain map of save files. It is wrapped
// as a recovery that leaves this device's stats alone; admin recovery files pass through unchanged.
export function recoveryFromFile(value){
 if(value?.format)return value;
 if(!value||typeof value!=='object'||Array.isArray(value)||!value['profile.json'])throw Error('Choose a save file exported from the game.');
 return {format:'ygo-device-recovery-v1',keepExtras:true,backup:{schema:1,files:value,extras:{}}};
}
export async function restoreRecovery(value,{loadSave,storeSave,storage=localStorage}){
 // The current save is read only to put it back if the import fails: an unreadable one must not block the import
 // (v0.2.44 web: an empty save made this throw "This backup is empty.", so Settings › Devices & App imports failed).
 const {files,extras}=validateRecovery(value),before=await Promise.resolve().then(loadSave).catch(()=>null),previous=Object.fromEntries(EXTRAS.map(k=>[k,storage.getItem(k)]));
 try{if(!value.keepExtras)for(const key of EXTRAS){if(key in extras)storage.setItem(key,extras[key]);else if(key!==DUEL_BETS_SAVE)storage.removeItem(key)}let own=null;try{own=before&&JSON.parse(before)['device-sync.json']}catch{}const restored={...files};delete restored['device-sync.json'];if(own)restored['device-sync.json']=own;await storeSave(JSON.stringify(restored));}
 catch(error){for(const [key,text] of Object.entries(previous)){try{if(text===null)storage.removeItem(key);else storage.setItem(key,text)}catch{}}if(before!==null)try{await storeSave(before)}catch{}throw error}
}

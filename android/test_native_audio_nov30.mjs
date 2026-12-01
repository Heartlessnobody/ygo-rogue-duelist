// Android audio focus (Discord, 2026-11-28; user 2026-11-30): the app's Audio elements play through native players
// (window.AndroidAudio, NativeAudio.java) that never take audio focus. A fake bridge checks the calls are routed, the
// volume math (slider × emphasis × file gain, Master Volume natively, 0 while muted), looping, pause/resume, ended and
// stale events, blob URLs mapped back to APK paths, and that the web/desktop path is untouched without the bridge.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

const calls=[];
const log=(name,...args)=>calls.push([name,...args]);
globalThis.AndroidAudio={play:(...a)=>log('play',...a),pause:id=>log('pause',id),stop:id=>log('stop',id),seek:(id,ms)=>log('seek',id,ms),
 setVolume:(id,v)=>log('setVolume',id,v),setRate:(id,r)=>log('setRate',id,r),setMaster:v=>log('setMaster',v)};
globalThis.location={href:'https://appassets.androidplatform.net/index.html'};
globalThis.document={hidden:false,addEventListener(){}};
const take=name=>{const found=calls.filter(c=>c[0]===name);calls.length=0;return found};

const {balancedVolume,setMasterVolume,setAudioSilent}=await import('./web/audio-balance.js');
const {NativeAudioElement,nativeAssetPath}=await import('./web/native-audio.js');
const {preloadStartupAssets}=await import('./web/startup-assets.js');
const {audioGains}=await import('./web/audio-gains.js');
const close=(a,b)=>Math.abs(a-b)<1e-9;

assert.equal(globalThis.Audio,NativeAudioElement,'the app replaces Audio with the native element');

// Music: routed with its path, the slider level, no loop, from the start.
const music=new Audio();music.loop=false;
music.src='assets/music/ygo-tf3-03.m4a';music.load();
balancedVolume(music,.6);
assert.equal(take('setVolume').length,0,'no native call while it is not playing');
await music.play();
let [play]=take('play');
assert.deepEqual(play.slice(3,5),['assets/music/ygo-tf3-03.m4a',false],'plays the APK path, not looping');
assert.ok(close(play[5],.6*(audioGains['assets/music/ygo-tf3-03.m4a']??1)),'level = slider × file gain');
assert.equal(play[6],1,'normal speed');assert.equal(play[7],0,'from the start');
assert.equal(music.paused,false);

// Calling play on a playing element does nothing (track() does this on every slider move).
await music.play();assert.equal(take('play').length,0);

// Slider change while playing: one setVolume; the same level again sends nothing.
balancedVolume(music,.3);let vols=take('setVolume');
assert.equal(vols.length,1);assert.ok(close(vols[0][2],.3));
balancedVolume(music,.3);assert.equal(take('setVolume').length,0,'unchanged level is not resent');

// Master Volume is applied natively, once per change; muted means master 0 and nothing new starts.
setMasterVolume(50);assert.deepEqual(take('setMaster'),[['setMaster',.5]]);
setMasterVolume(50);assert.equal(take('setMaster').length,0);
setAudioSilent(true);assert.deepEqual(take('setMaster'),[['setMaster',0]]);
const blip=new Audio('assets/sfx/shop-select.wav');balancedVolume(blip,1);await blip.play();
assert.equal(take('play').length,0,'muted: a sound never starts');assert.equal(blip.paused,true);
setAudioSilent(false);assert.deepEqual(take('setMaster'),[['setMaster',.5]]);

// A sound at 0 pauses and stays silent.
balancedVolume(music,0);assert.equal(take('pause').length,1,'slider at 0 pauses the native player');
assert.equal(music.paused,true);await music.play();assert.equal(take('play').length,0,'0 means nothing plays');

// Raised again: resumes where it was (negative position = resume).
balancedVolume(music,.5);await music.play();[play]=take('play');
assert.ok(play[7]<0,'a paused track resumes rather than restarting');

// The song ends: the page hears "ended" once; a stale event from an older play is ignored.
const ended=[];music.addEventListener('ended',()=>ended.push('listener'));music.onended=()=>ended.push('property');
globalThis.__androidAudio(music.id,music.token-1,'ended');
assert.equal(ended.length,0,'stale event ignored');assert.equal(music.paused,false);
globalThis.__androidAudio(music.id,music.token,'ended');
assert.deepEqual(ended,['listener','property']);assert.equal(music.ended,true);assert.equal(music.paused,true);
await music.play();[play]=take('play');assert.equal(play[7],0,'after ending it plays from the start');

// The app going to the background pauses natively and tells the page, so resuming plays again.
globalThis.__androidAudio(music.id,music.token,'pause');
assert.equal(music.paused,true);await music.play();assert.equal(take('play').length,1);

// Looping, playback rate, seeking and element volume fades (juice.js fadeOut).
const loop=new Audio();loop.loop=true;loop.src='assets/sfx/cheer-applause-loop.ogg';balancedVolume(loop,.5,.85);
loop.playbackRate=1.25;loop.currentTime=2;await loop.play();[play]=take('play');
assert.equal(play[4],true,'looping');assert.equal(play[6],1.25,'rate');assert.equal(play[7],2000,'seek in ms');
loop.volume=.5;vols=take('setVolume');assert.ok(close(vols[0][2],.5*.85*.5),'element volume × gain');
loop.playbackRate=1;assert.deepEqual(take('setRate'),[['setRate',loop.id,1]]);
loop.currentTime=0;assert.deepEqual(take('seek'),[['seek',loop.id,0]]);

// Quiet files keep their measured boost above 1 (the native side adds a LoudnessEnhancer).
const tick=new Audio('sound/draw.wav');balancedVolume(tick,1,.5);await tick.play();[play]=take('play');
assert.ok(close(play[5],Math.min(4,.5*audioGains['sound/draw.wav'])),'boost above full volume is passed through');

// Preloaded effects play from blob URLs; the native player gets the APK path back.
await preloadStartupAssets(()=>{},{fetchAsset:async path=>path==='startup-assets.json'
  ?{ok:true,json:async()=>({audio:['assets/sfx/purchase.mp3'],images:[]})}
  :{ok:true,blob:async()=>({size:3})},makeURL:()=>'blob:https://appassets.androidplatform.net/1234',local:true});
assert.equal(nativeAssetPath('blob:https://appassets.androidplatform.net/1234'),'assets/sfx/purchase.mp3');
const coin=new Audio('blob:https://appassets.androidplatform.net/1234');balancedVolume(coin,1,.65);await coin.play();
[play]=take('play');assert.equal(play[3],'assets/sfx/purchase.mp3');

// Not a game file: nothing reaches the native side.
const remote=new Audio('https://example.com/x.mp3');let errors=0;remote.onerror=()=>errors++;
balancedVolume(remote,1);await assert.rejects(remote.play());await new Promise(r=>setTimeout(r));
assert.equal(take('play').length,0);assert.equal(errors,1);

// Changing the source of a playing element stops it first; removing it stops it too.
const voice=new Audio('assets/sfx/kill-perfect.wav');balancedVolume(voice,1);await voice.play();take('play');
voice.src='assets/sfx/you-lose.wav';assert.equal(take('pause').length,1);assert.equal(voice.paused,true);

// Web, Windows and Linux: no bridge, so Audio stays the browser's own and the module is inert.
const url=new URL('./web/native-audio.js',import.meta.url).href;
const child=spawnSync(process.execPath,['--input-type=module','-e',
 `globalThis.location={href:'https://game.example/'};const before=globalThis.Audio=function Audio(){};const m=await import(${JSON.stringify(url)});
 if(m.nativeAudioActive||globalThis.Audio!==before||globalThis.__androidAudio)throw Error('native audio active without the bridge');m.setNativeMaster(.5);console.log('inert')`],{encoding:'utf8'});
assert.equal(child.status,0,child.stderr);assert.match(child.stdout,/inert/);

console.log('PASS native audio: Android app sound routes to native players with the same volumes, loops, pauses and events; other platforms unchanged');

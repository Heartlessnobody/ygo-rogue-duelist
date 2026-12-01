import {originalAssetPath} from './startup-assets.js';
// Android app only (Discord, 2026-11-28; user 2026-11-30): the WebView's <audio> elements take Android's audio focus,
// so YouTube, Spotify and podcasts paused whenever the game made a sound. In the app (window.AndroidAudio, from
// NativeAudio.java) every Audio element becomes a NativeAudioElement: the same calls the game already makes (src,
// load, play, pause, loop, volume, currentTime, playbackRate, ended/error events), played by a native player that
// never asks for focus. Files play from the APK; nothing is decoded here. Web Audio effects (bufferedEffects) stay
// in the WebView: Web Audio does not take focus. Web, Windows (WebView2) and Linux (WebKitGTK) keep real elements.
const bridge=globalThis.AndroidAudio;
export const nativeAudioActive=!!bridge&&typeof bridge.play==='function';
let nextId=1,master=-1,blocked=()=>false;
// Only elements that are playing get native events; stopped ones are not kept, so dropped elements can be collected.
const playing=new Map();
// audio-balance.js: an element is blocked while the game is muted or its own volume is 0 (nothing plays at 0).
export function setNativePlayGuard(guard){blocked=guard}
export function setNativeMaster(level){
 const n=Math.max(0,Math.min(1,Number(level)||0));
 if(!nativeAudioActive||n===master)return;master=n;try{bridge.setMaster(n)}catch{}
}
const call=(name,...args)=>{try{bridge[name](...args);return true}catch{return false}};
// The game's file for a src: preloaded blob URLs map back to their path; anything off this origin has none.
export function nativeAssetPath(url){
 if(!url)return '';
 let u;try{u=new URL(originalAssetPath(url),location.href)}catch{return ''}
 if(u.origin!==new URL(location.href).origin)return '';
 const base=new URL('./',location.href).pathname;let path=u.pathname;
 try{path=decodeURIComponent(path)}catch{return ''}
 return path.startsWith(base)?path.slice(base.length):path.replace(/^\/+/,'');
}

export class NativeAudioElement extends EventTarget{
 constructor(src){
  super();this.id=nextId++;this.token=0;this.preload='auto';this.loop=false;this.error=null;
  this._gain=1;this._volume=1;this._rate=1;this._src='';this._path='';this._paused=true;this._ended=false;
  this._seek=0;this._time=0;this._since=0;this._sent=-1;
  for(const type of ['ended','error','play','pause'])this['on'+type]=null;
  if(src)this.src=src;
 }
 get src(){return this._src}
 set src(value){
  const text=value==null?'':String(value);
  this._stop();this._src=text?(()=>{try{return new URL(text,location.href).href}catch{return text}})():'';
  this._path=nativeAssetPath(this._src);this._reset();
 }
 get currentSrc(){return this._src}
 removeAttribute(name){if(name==='src')this.src=''}
 setAttribute(name,value){if(name==='src')this.src=value}
 get paused(){return this._paused}
 get ended(){return this._ended}
 get duration(){return NaN}
 get volume(){return this._volume}
 set volume(value){const n=Number(value);if(!Number.isFinite(n)||n<0||n>1)throw new RangeError('volume out of range');this._volume=n;this._push()}
 get playbackRate(){return this._rate}
 set playbackRate(value){const n=Number(value)||1;if(n===this._rate)return;this._time=this.currentTime;this._since=performance.now();this._rate=n;if(!this._paused)call('setRate',this.id,n)}
 get currentTime(){return this._paused?this._time:this._time+(performance.now()-this._since)/1000*this._rate}
 set currentTime(value){
  const s=Math.max(0,Number(value)||0);this._time=s;this._since=performance.now();this._ended=false;
  if(this._paused)this._seek=s;else call('seek',this.id,Math.round(s*1000));
 }
 // balancedVolume's level for this sound (slider × emphasis × file gain); Master Volume is applied natively.
 get nativeGain(){return this._gain}
 set nativeGain(value){const n=Number(value);this._gain=Number.isFinite(n)?Math.max(0,n):0;this._push()}
 // The level the native player gets: element volume × that gain. Above 1 (quiet files' measured boost) the player
 // adds a LoudnessEnhancer, as the WebView's gain nodes did.
 get level(){return Math.max(0,Math.min(4,this._volume*this._gain))}
 _push(){if(this._paused)return;const level=this.level;if(level!==this._sent){this._sent=level;call('setVolume',this.id,level)}}
 load(){this._stop();this._reset()}
 _reset(){this._seek=0;this._time=0;this._ended=false;this.error=null}
 _stop(){if(this._paused)return;this._time=this.currentTime;this._paused=true;playing.delete(this.id);call('pause',this.id)}
 _fire(type){const event=new Event(type);this.dispatchEvent(event);try{this['on'+type]?.call(this,event)}catch(e){setTimeout(()=>{throw e})}}
 // The native position: 0 or more seeks there; below 0 resumes where it paused, or at -1-position if the native
 // player was released while idle.
 play(){
  if(blocked(this)){this.pause();return Promise.resolve()}
  if(!this._paused)return Promise.resolve();
  if(!this._path){
   this.error={code:4,message:'Not a game audio file'};queueMicrotask(()=>this._fire('error'));
   return Promise.reject(new DOMException('The element has no supported sources.','NotSupportedError'));
  }
  const from=this._ended?0:this._seek;this._seek=-1;this._ended=false;this.error=null;
  this._paused=false;this._since=performance.now();if(from>=0)this._time=from;
  this.token=(this.token+1)%1e9;this._sent=this.level;playing.set(this.id,this);
  if(!call('play',this.id,this.token,this._path,!!this.loop,this._sent,this._rate,from<0?-1-Math.round(this._time*1000):Math.round(from*1000))){this._paused=true;playing.delete(this.id);return Promise.reject(Error('Native audio unavailable'))}
  this._fire('play');return Promise.resolve();
 }
 pause(){if(this._paused)return;this._stop();this._seek=-1;this._fire('pause')}
 canPlayType(type){return /audio\/(wav|wave|x-wav|mpeg|mp3|mp4|aac|ogg)/i.test(String(type))?'maybe':''}
 // Events from the native player; a stale event from a play that was replaced is ignored.
 _native(token,type){
  if(token!==this.token||this._paused)return;
  this._time=this.currentTime;this._paused=true;playing.delete(this.id);
  if(type==='ended'){this._ended=true;this._seek=0;this._fire('pause');this._fire('ended')}
  else if(type==='error'){this.error={code:3,message:'Native playback failed'};this._fire('error')}
  else{this._seek=-1;this._fire('pause')}
 }
}

if(nativeAudioActive){
 globalThis.__androidAudio=(id,token,type)=>playing.get(id)?._native(token,type);
 globalThis.Audio=NativeAudioElement;
}

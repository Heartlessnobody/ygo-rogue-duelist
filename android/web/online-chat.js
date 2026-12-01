// Online text chat (user, 2026-11-30): a speech-bubble button on every online screen opens a chat window over the
// screen. Tag rooms carry messages on the partner link (tag-session.js), Draft and Ultimate Collector rooms on the room
// hub (collector-ui.js, multiplayer/cloudflare/hub.mjs). The rules (cleaning, limits, rate) live in chat-core.js.
//
// One button for the whole room (never re-created by a screen redraw, so the badge never flickers). Each screen names
// its place (data-place): the button sits in the screen's chat slot when it has one, else it floats where mobile.css
// puts that place in portrait or landscape. Duels draw their own square button in the Log/Options stack
// (chatDuelButton) and hide this one.
//
// Security: messages, names and the room code reach the page only through textContent / createTextNode, and
// attributes only through setAttribute with our own strings. innerHTML is used for the fixed icons alone. Player text
// carries data-no-i18n, so the translator never rewrites it or reads {0} in it. No links, no emoji or image markup.
import {CHAT_MAX,CHAT_HISTORY,cleanChat,cleanName,readChatFrame,frameTooLarge,newChatId,ChatRate,ChatLog,ChatUnread} from './chat-core.js';
const ICON='<svg class="navigation-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 4.5h14A2.5 2.5 0 0 1 21.5 7v8a2.5 2.5 0 0 1-2.5 2.5h-7.5L6.5 21.5v-4H5A2.5 2.5 0 0 1 2.5 15V7A2.5 2.5 0 0 1 5 4.5Z"/><path d="M7.5 9.5h9M7.5 13h6"/></svg>';
const CLOSE='<svg class="navigation-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>';
export const CHAT_MAX_LENGTH=CHAT_MAX;
let button=null,panel=null,place=null,installed=false,note=null,confirmReport=false;
const log=new ChatLog(),unread=new ChatUnread();let rate=new ChatRate(),seq=0,link=null,linkKey=null;
// Receiving side of the Tag link: an honest partner sends at most CHAT_BURST at once, but frames held during a drop
// arrive together, so the guard is looser than the sender's.
let inbound=new ChatRate(1000,15);
// mobile.js: enabled() reads the "Online chat" setting, sound() plays the arrival sound, report(payload) uploads.
let config={enabled:()=>true,sound:()=>{},report:null};
export function configureChat({enabled,sound,report}={}){if(typeof enabled==='function')config.enabled=enabled;if(typeof sound==='function')config.sound=sound;if(typeof report==='function')config.report=report;}
const badgeText=()=>unread.count>99?'99+':String(unread.count);
const badgeMarkup=()=>`<span class="online-chat-badge" ${unread.count?'':'hidden'}>${badgeText()}</span>`;

// Which online screen a Tag, Draft or Ultimate Collector UI shows, or null outside a room (character select, room list,
// Join screen, the Collector roster): there is nobody to talk to there. Draft and Collector rooms need their hub.
export function chatPlace(ui){
 if(!ui||ui.alive===false)return null;
 if(ui.isCollector){
  const r=ui.room,m=ui.mode;if(!r?.code||!ui.hub)return null;
  if(m==='duel')return 'duel';
  if(m==='waiting'||m==='paused'||m==='reconnect')return 'lobby';
  if(m==='picking')return 'pick';
  if(m==='editor'||m==='siding'&&ui.draft)return 'deck';
  if(m==='siding')return 'lobby';
  if(['decided','result','victory','prizes','shadow'].includes(m))return 'end';
  return null;
 }
 if(!ui.session?.code)return null;
 const v=ui.view;if(!v||v.phase==='lobby')return 'lobby';
 if(v.phase==='duel')return 'duel';
 if(v.trade&&v.trade.status!=='idle')return 'trade';
 if(v.phase==='complete'||v.phase==='gameover')return 'end';
 if(v.phase==='shop'&&v.run?.cursed_offer)return 'reward';
 if(ui.tab==='deck')return 'deck';
 return v.phase==='shop'?'shop':'pick';
}

// The room's chat link. Seats and names come from the room (the hub's own seat record, the Tag seat), never from a
// message. `ready` is false while the partner is away, or for a hub that predates chat (it never says chat:1).
function linkFor(ui){
 if(ui.isCollector){
  const r=ui.room,players=r?.players||[];
  return {via:'hub',room:String(r?.code||''),seat:ui.seat,size:players.length||2,ready:ui.hubChat===true&&!!ui.hub?.isOpen,old:ui.hubChat===false,
   send:frame=>!!ui.hubSend?.({t:'chat',id:frame.id,seq:frame.seq,text:frame.text}),
   name:seat=>cleanName(players[seat]?.name)||`Player ${seat+1}`};
 }
 const s=ui.session,seat=s?.seat??s?.peer?.seat??0,chars=ui.view?.characters||[];
 return {via:'tag',room:String(s?.code||''),seat,size:2,ready:!!s?.connected,old:false,
  send:frame=>{try{s.send({kind:'chat',id:frame.id,seq:frame.seq,text:frame.text});return true}catch{return false}},
  name:i=>cleanName(ui.content?.characters?.[chars[i]]?.name)||(i===seat?'You':'Teammate')};
}
function setLink(next){
 const key=next?next.via+':'+next.room:null;
 if(key!==linkKey){log.clear();unread.clear();rate=new ChatRate();inbound=new ChatRate(1000,15);seq=0;note=null;confirmReport=false;linkKey=key;updateBadges();}
 link=next;if(panel)drawState();
}

// Called by every online screen redraw; a string compare when nothing changed. A screen can hold empty
// <span class="online-chat-slot"> places (chatSlot); the button then sits in the last one that fits the orientation
// instead of floating. The slot is looked up after the redraw finishes (microtask, before paint).
// Screens that redraw without render() (the Draft deck editor) still replace the root's children, which wakes rootWatch.
let root=null,pending=false,rootWatch=null;
export function syncOnlineChat(ui){
 const next=ui&&config.enabled()?chatPlace(ui):null;
 setLink(next?linkFor(ui):null);setChatPlace(next);const nextRoot=place?ui?.root||null:null;
 if(nextRoot!==root){rootWatch?.disconnect();rootWatch=null;root=nextRoot;if(root&&typeof MutationObserver==='function'){rootWatch=new MutationObserver(()=>{if(place!=='duel')rehost();});rootWatch.observe(root,{childList:true});}}
 if(place&&!pending){pending=true;queueMicrotask(()=>{pending=false;rehost();});}
}
export const chatSlot=(orient='any')=>`<span class="online-chat-slot" data-orient="${orient==='portrait'||orient==='landscape'?orient:'any'}"></span>`;
let portrait=null;
const isPortrait=()=>(portrait??=typeof matchMedia==='function'?matchMedia('(orientation: portrait)'):null)?.matches||false;
// Lobby and run-end headers have room in portrait too (only the room title and Exit), so those always use the header.
const ROOMY=new Set(['lobby','end']);
// A screen can hold more than one slot (the header's, and one of its own such as the shop's button row): the last
// one that fits the current orientation wins, so a screen's own slot overrides its header. data-orient="portrait"
// slots are used in portrait only.
const slotFits=slot=>{const o=slot.dataset.orient,portraitNow=isPortrait();return o==='portrait'?portraitNow:o!=='landscape'||ROOMY.has(place)||!portraitNow;};
const slotFor=()=>{if(!root||!place||place==='duel')return null;const slots=root.querySelectorAll('.online-chat-slot');for(let i=slots.length-1;i>=0;i--)if(slotFits(slots[i]))return slots[i];return null;};

export function setChatPlace(next){
 if(next===place)return;place=next;
 if(!next){button?.remove();button=null;closeChat();setLink(null);overlays?.disconnect();overlays=null;hostWatch?.disconnect();hostWatch=null;watched=null;rootWatch?.disconnect();rootWatch=null;root=null;return;}
 install();
 if(!button){button=document.createElement('button');button.type='button';button.className='online-chat-button navigation-icon-button';button.dataset.onlineChat='open';button.setAttribute('aria-label','Chat');button.setAttribute('title','Chat');button.innerHTML=ICON+badgeMarkup();}
 button.dataset.place=next;
 rehost();watchOverlays();
}

// Pack openings and the after-duel reward window are modal <dialog>s (the browser's top layer), which cover anything on
// <body>. While one is open the button moves inside it: the reward window's row of icon buttons (relics, coins,
// deck) takes it first; a pack opening shows it beside Close (landscape) or above its footer (portrait). Only dialogs
// opening or closing wake this (attributeFilter 'open'), and only while a room is open. A redraw of that dialog's
// content (innerHTML) would drop the button, so the dialog's own children are watched too.
let overlays=null,hostWatch=null,watched=null;
const overlayHost=()=>[...document.querySelectorAll('dialog[open]')].reverse().find(d=>d.classList.contains('pack-theatre')||d.id==='modal'&&d.querySelector('.reward-screen'))||null;
const overlayAnchor=host=>{if(!host)return null;const row=host.querySelector('.reward-shortcuts');if(row)return {kind:'row',parent:row,before:()=>row.firstChild};const close=host.querySelector(':scope>header>.pack-close');if(!close)return null;
 // A long pack name already fills a portrait header, so there the button sits above the theatre's footer.
 return isPortrait()?{kind:'pack-corner',parent:host,before:()=>null}:{kind:'pack',parent:close.parentNode,before:()=>close};};
function rehost(){
 if(!button)return;const host=overlayHost(),anchor=overlayAnchor(host),row=anchor?.kind==='row',slot=host?null:slotFor(),parent=anchor?.parent||host||slot||document.body;
 if(anchor){if(button.parentNode!==parent||button.nextSibling!==anchor.before()&&anchor.before()!==button)parent.insertBefore(button,anchor.before());}
 else if(button.parentNode!==parent)parent.append(button);
 if(watched!==host){hostWatch?.disconnect();hostWatch=null;watched=host;if(host&&typeof MutationObserver==='function'){hostWatch=new MutationObserver(()=>{if(!button?.isConnected||panel&&!panel.isConnected)rehost();});hostWatch.observe(host,{childList:true,subtree:true});}}
 button.dataset.host=anchor?anchor.kind:host?'overlay':slot?'header':'page';
 // In the reward row it wears that row's button look.
 button.classList.toggle('reward-shortcut',!!row);button.classList.toggle('navigation-icon-button',!row);
 // The duel draws its own button in the Log/Options stack; a reward or pack window over the duel shows this one.
 button.hidden=place==='duel'&&!host;
 // The window opens over the screen (or inside the overlay), never inside a header.
 const panelParent=host||document.body;
 if(panel&&panel.parentNode!==panelParent){panelParent.append(panel);}
 if(panel)panel.dataset.host=host?'overlay':'page';
}
function watchOverlays(){
 if(overlays||typeof MutationObserver!=='function')return;
 overlays=new MutationObserver(()=>rehost());overlays.observe(document.body,{subtree:true,childList:false,attributes:true,attributeFilter:['open']});
}

// Square duel button, drawn with the duel's Log and Options buttons. Only fixed markup and a number.
export function chatDuelButton(){return place?`<button class="duel-square-button online-chat-duel" data-online-chat="open" aria-label="Chat" title="Chat">${ICON}${badgeMarkup()}</button>`:'';}

function updateBadges(pulse=false){
 if(typeof document==='undefined')return;
 for(const badge of document.querySelectorAll('.online-chat-badge')){badge.hidden=!unread.count;badge.textContent=badgeText();
  if(pulse){badge.classList.remove('pulse');void badge.offsetWidth;badge.classList.add('pulse');badge.addEventListener('animationend',()=>badge.classList.remove('pulse'),{once:true});}}
}
export function chatUnreadCount(){return unread.count}

function install(){
 if(installed)return;installed=true;
 isPortrait();portrait?.addEventListener?.('change',()=>rehost());
 document.addEventListener('click',e=>{const el=e.target.closest?.('[data-online-chat]');if(!el)return;e.preventDefault();e.stopPropagation();const act=el.dataset.onlineChat;
  if(act==='open')openChat();else if(act==='close')closeChat();else if(act==='send')send();
  else if(act==='report'){confirmReport=true;note=null;drawState();}
  else if(act==='report-cancel'){confirmReport=false;drawState();}
  else if(act==='report-send')void sendReport();
  else if(act==='mute'){const seat=Number(el.dataset.seat);if(Number.isInteger(seat)&&seat>=0&&seat<4&&seat!==link?.seat){if(log.muted.has(seat))log.unmute(seat);else log.mute(seat);drawPanel();}}
 },true);
}

// The window's frame is built from our own strings only; player text is added by drawMessages.
const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node;};
export function openChat(){
 if(!place)return;
 if(!panel){
  panel=el('section','online-chat-window');panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Chat');
  const head=el('header'),title=el('h2',null,'Chat'),report=el('button','online-chat-report','Report'),close=el('button','navigation-icon-button');
  report.type='button';report.dataset.onlineChat='report';report.setAttribute('title','Report these messages');
  close.type='button';close.dataset.onlineChat='close';close.setAttribute('aria-label','Close chat');close.setAttribute('title','Close chat');close.innerHTML=CLOSE;
  head.append(title,report,close);
  const people=el('div','online-chat-people'),list=el('ol','online-chat-messages'),status=el('div','online-chat-note'),form=el('form','online-chat-form');
  list.setAttribute('aria-live','polite');status.setAttribute('role','status');
  const input=el('input');input.type='text';input.maxLength=CHAT_MAX;input.setAttribute('enterkeyhint','send');input.autocomplete='off';input.setAttribute('autocapitalize','sentences');input.spellcheck=true;input.setAttribute('placeholder','Type a message');input.setAttribute('aria-label','Message');
  const sendButton=el('button','primary','Send');sendButton.type='submit';sendButton.dataset.onlineChat='send';
  form.append(input,sendButton);panel.append(head,people,list,status,form);
  form.addEventListener('submit',e=>{e.preventDefault();send();});
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();closeChat();}});
  const host=overlayHost();(host||document.body).append(panel);panel.dataset.host=host?'overlay':'page';
 }
 panel.dataset.place=place;panel.hidden=false;unread.clear();updateBadges();drawPanel();
 panel.querySelector('input')?.focus({preventScroll:true});
}
export function closeChat(){if(!panel)return;panel.remove();panel=null;confirmReport=false;}
function drawPanel(){drawPeople();drawMessages();drawState();}

// Mute buttons, one per other player: the label word and the name are separate nodes, so a name is never formatted.
function drawPeople(){
 const box=panel?.querySelector('.online-chat-people');if(!box)return;
 const others=link?Array.from({length:link.size},(_,i)=>i).filter(i=>i!==link.seat):[];
 box.replaceChildren(...others.map(seat=>{
  const muted=log.muted.has(seat),b=el('button','online-chat-mute');b.type='button';b.dataset.onlineChat='mute';b.dataset.seat=String(seat);b.setAttribute('aria-pressed',String(muted));
  const word=el('span',null,muted?'Unmute':'Mute'),who=el('span','online-chat-name',link.name(seat));who.dataset.noI18n='';b.append(word,document.createTextNode(' '),who);return b;}));
 box.hidden=!others.length;
}
// Plain text only: each name and message is a text node in its own element marked data-no-i18n. Links stay text.
function drawMessages(){
 const list=panel?.querySelector('.online-chat-messages');if(!list)return;
 list.replaceChildren(...log.items.map(m=>{
  const li=el('li',m.mine?'mine':'theirs');if(m.pending)li.classList.add('pending');
  const who=el('b',null,m.mine?'You':link?.name(m.seat)||'');if(!m.mine)who.dataset.noI18n='';
  const text=el('span','online-chat-text');text.dataset.noI18n='';text.append(document.createTextNode(m.text));
  li.append(who,text);return li;}));
 list.scrollTop=list.scrollHeight;
}
// The line under the messages: report confirmation, a passing note, or why sending is off.
function drawState(){
 const box=panel?.querySelector('.online-chat-note'),input=panel?.querySelector('.online-chat-form input'),sendButton=panel?.querySelector('.online-chat-form button'),report=panel?.querySelector('.online-chat-report');if(!box)return;
 const ready=!!link?.ready;if(input)input.disabled=!ready;if(sendButton)sendButton.disabled=!ready;if(report)report.disabled=!log.items.some(m=>!m.mine)||!config.report;
 if(confirmReport){
  const ask=el('span',null,'Send the last messages of this chat to the developer as a report?'),yes=el('button','primary','Send report'),no=el('button',null,'Cancel');
  yes.type=no.type='button';yes.dataset.onlineChat='report-send';no.dataset.onlineChat='report-cancel';box.replaceChildren(ask,yes,no);box.hidden=false;return;
 }
 const text=note||(link?.old?'Chat is not available in this room yet.':!ready?'Chat opens when the other players are connected.':!log.items.length?'Messages in this room show here.':'');
 box.replaceChildren(...(text?[el('span',null,text)]:[]));box.hidden=!text;
}
let noteTimer=0;
function flash(text){note=text;drawState();clearTimeout(noteTimer);noteTimer=setTimeout(()=>{note=null;drawState();},4000);}

function send(){
 const input=panel?.querySelector('.online-chat-form input');if(!input||!link?.ready)return;
 const text=cleanChat(input.value);if(!text){input.value='';return;}
 if(!rate.take()){flash('Slow down: wait a moment before the next message.');return;}
 const frame={id:newChatId(),seq:++seq,text};
 if(!link.send(frame)){flash('Not connected. Your message was not sent.');return;}
 log.add({id:frame.id,seat:link.seat,text,mine:true,pending:link.via==='hub'});input.value='';drawMessages();drawState();
}

// A message from the room. `seat` is the hub's record of the sender's socket (Draft, Collector) or the partner's seat
// (Tag), never a field of the message. The frame is checked again here even though the carrier already checked it.
// history: a returning player's catch-up list (kept times, no sound).
export function receiveChatFrame({via,room,seat,frame,at,history=false}){
 if(!config.enabled()||!link||link.via!==via||link.room!==String(room??''))return false;
 if(frameTooLarge(frame))return false;
 const f=readChatFrame(frame);if(!f)return false;
 if(!Number.isInteger(seat)||seat<0||seat>=Math.max(link.size,2))return false;
 if(via==='tag'&&!history&&!inbound.take())return false;
 const now=Date.now(),when=history&&Number.isFinite(at)&&at<=now&&at>now-86400000?at:now;
 const mine=seat===link.seat,item=log.add({id:f.id,seat,text:f.text,at:when,mine});
 if(!item){if(panel)drawMessages();return false;}
 if(!mine&&!panel&&!history){const alert=unread.arrive(now);updateBadges(alert);if(alert)try{config.sound()}catch{}}
 else if(!mine&&!panel){unread.count++;updateBadges();}
 if(panel){drawMessages();drawState();}
 return true;
}
// This player's own recent messages, for a Tag partner who comes back (a partner's list is never taken as ours).
export function chatHistoryFrames(via,room){
 if(!link||link.via!==via||link.room!==String(room??''))return [];
 return log.items.filter(m=>m.mine).slice(-CHAT_HISTORY).map(m=>({id:m.id,seq:0,text:m.text,at:m.at}));
}
// The report: the room's last messages as plain strings (seat, cleaned name, text, time), for the behaviour-flag
// channel (mobile.js uploads it with replays.js uploadBehaviour).
export function chatReportPayload(){
 if(!link)return null;
 return {kind:'chat-report',via:link.via,room:link.room,reporter:link.seat,muted:[...log.muted],
  messages:log.items.slice(-50).map(m=>({seat:m.seat,name:m.mine?'(reporter)':link.name(m.seat),mine:m.mine,text:m.text,at:m.at}))};
}
async function sendReport(){
 confirmReport=false;const payload=chatReportPayload();if(!payload||!config.report){drawState();return;}
 flash('Sending report…');
 try{const result=await config.report(payload);flash(result?.ok===false?'Report saved on this device; it will be sent when the service is reachable.':'Report sent. Thank you.');}
 catch(error){flash(String(error?.message||'The report could not be sent.').slice(0,200));}
}

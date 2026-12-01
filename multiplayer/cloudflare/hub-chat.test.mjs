// Online chat on Draft and Collector room hubs (2026-11-30): fan-out to every seat (four in 2v2), the per-seat rate,
// the in-memory history for rejoiners, cleaning, and the injection guards (user: "make sure the chat can't be used for
// injecting code"). The sender's seat always comes from the socket, never the message.
import test from 'node:test';
import assert from 'node:assert/strict';
import {FakeContext} from '../../android/net_test_harness.mjs';
const {MatchHub,cleanChat,CHAT_MAX,CHAT_HISTORY,CHAT_BURST,CHAT_EVERY,CHAT_FRAME_MAX}=await import('./hub.mjs');

const summary=(extra={})=>({kind:'draft',code:'ROOM1',phase:'drafting',game:0,players:2,...extra});
function setup(extra={}){
 const ctx=new FakeContext(),env={DRAFT:{idFromName:n=>n,get:()=>({fetch:async()=>({ok:true})})}},hub=new MatchHub(ctx,env);
 // The real runtime holds input until the constructor's storage read is done (blockConcurrencyWhile); wait for it.
 const ready=new Promise(r=>setTimeout(r,0));
 const join=async seat=>{
  await ready;const socket=await hub.fetch(new Request('https://hub/',{headers:{'X-Seat':String(seat),'X-Hub-Summary':JSON.stringify(summary(extra))}}));
  const server=socket.webSocket.server,inbox=[];socket.webSocket.fake={fromServer:text=>inbox.push(JSON.parse(text)),closedByServer(){}};
  return {server,inbox,raw:text=>hub.webSocketMessage(server,text),say:data=>hub.webSocketMessage(server,JSON.stringify(data)),chats:()=>inbox.filter(m=>m.t==='chat')};
 };
 return {hub,ctx,join};
}
const chat=(id,text,seq=1,extra={})=>({t:'chat',id,seq,text,...extra});
const realNow=Date.now;let clock=realNow();
test.beforeEach(()=>{clock=realNow();Date.now=()=>clock});
test.afterEach(()=>{Date.now=realNow});

test('a message reaches every seat, sender included, with the hub seat and time',async()=>{
 const {join}=setup(),a=await join(0),b=await join(1);
 await a.say(chat('m1','hello there'));
 for(const p of [a,b])assert.deepEqual(p.chats(),[{t:'chat',seat:0,id:'m1',seq:1,text:'hello there',at:clock}]);
});

test('2v2 rooms fan out to all four seats',async()=>{
 const {join}=setup({size:4,players:4}),players=[await join(0),await join(1),await join(2),await join(3)];
 await players[2].say(chat('x9','gl team'));
 for(const p of players)assert.equal(p.chats().at(-1)?.seat,2);
});

test('the per-seat rate: a burst of five, then one per 1.5 s; another seat is not slowed',async()=>{
 const {join}=setup(),a=await join(0),b=await join(1);
 for(let i=0;i<8;i++)await a.say(chat('a'+i,'spam '+i,i+1));
 assert.equal(b.chats().length,CHAT_BURST,'only the burst gets through');
 await b.say(chat('b1','me too'));assert.equal(a.chats().at(-1).seat,1,'the other seat still talks');
 clock+=CHAT_EVERY;await a.say(chat('a9','later',9));assert.equal(b.chats().at(-1).id,'a9','one more after the wait');
 await a.say(chat('a10','too soon',10));assert.notEqual(b.chats().at(-1).id,'a10');
});

test('history: the last 30 messages reach a player who says hello, then the hub forgets them when the match ends',async()=>{
 const {hub,join}=setup(),a=await join(0);
 for(let i=0;i<40;i++){clock+=CHAT_EVERY;await a.say(chat('h'+i,'line '+i,i+1))}
 const b=await join(1);await b.say({t:'hello',game:0,after:0});const sync=b.inbox.findLast(m=>m.t==='sync');
 assert.equal(sync.chat,1,'the hub says it carries chat');assert.equal(sync.chatLog.length,CHAT_HISTORY);assert.equal(sync.chatLog.at(-1).text,'line 39');
 const keys=[...(await hub.ctx.storage.list()).keys()];assert(!keys.some(k=>/chat/i.test(k)),'chat is never written to storage');
 await hub.apply({...summary(),phase:'complete'});assert.equal(hub.chatLog,null);
});

test('cleaning: control, zero-width and bidi characters go, newlines become spaces, 200 characters at most',()=>{
 assert.equal(cleanChat('a\u0000b\u0007c‮d⁦e⁩f​g﻿h'),'abcdefgh');
 assert.equal(cleanChat('one\r\ntwo\nthree\tfour'),'one two three four');
 assert.equal(cleanChat('x'.repeat(5000)).length,CHAT_MAX);
 assert.equal(cleanChat(12),'');assert.equal(cleanChat({toString:()=>'hi'}),'');
});

test('injection: forged senders, odd shapes and oversized frames are refused, the room keeps working',async()=>{
 const {hub,join}=setup(),a=await join(0),b=await join(1);
 const before=JSON.stringify(hub.meta);
 // A forged seat, name, time or extra field never reaches the copy that goes out.
 await a.raw('{"t":"chat","id":"f1","seq":1,"text":"<img src=x onerror=alert(1)>","seat":1,"name":"Host","at":1,"html":"<b>x</b>","__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}}}');
 const got=b.chats().at(-1);
 assert.deepEqual(Object.keys(got).sort(),['at','id','seat','seq','t','text']);
 assert.equal(got.seat,0,'the sender is the socket seat');assert.equal(got.text,'<img src=x onerror=alert(1)>','markup stays text for the client to draw as text');
 assert.equal(got.admin,undefined);assert.equal(Object.getPrototypeOf(got),Object.prototype);
 const count=b.chats().length;
 for(const bad of [
  chat('bad id!','x'),chat('','x'),chat('a'.repeat(25),'x'),chat('ok1','x',-1),chat('ok2','x',1.5),chat('ok3','x','1'),
  chat('ok4',{toString(){return 'x'}}),chat('ok5',['x']),chat('ok6',null),chat('ok7','   ‮\u0000  '),chat('ok8','x'.repeat(CHAT_MAX*4+1)),
  {t:'chat',id:{},seq:1,text:'x'},{t:'chat',text:'no id'},
 ])await a.say(bad);
 await a.raw('{"t":"chat","id":"big","seq":1,"text":"'+'y'.repeat(CHAT_FRAME_MAX)+'"}');
 await a.raw('null');await a.raw('[]');await a.raw('"chat"');await a.raw('{"t":"chat"');await a.raw('{"__proto__":{"t":"chat"},"id":"p1","seq":1,"text":"x"}');
 assert.equal(b.chats().length,count,'nothing malformed was sent on');
 assert.equal(({}).admin,undefined,'no prototype was polluted');
 assert.equal(JSON.stringify(hub.meta),before,'the match state is untouched');
 // The room still works: chat and a hello.
 clock+=CHAT_EVERY*5;await a.say(chat('ok','still here',2));assert.equal(b.chats().at(-1).text,'still here');
 await b.say({t:'hello',game:0,after:0});assert.equal(b.inbox.at(-1).t,'sync');
});

test('an answer carrying prototype keys is stored and sent on without them',async()=>{
 const {hub,join}=setup({phase:'duel',game:1,actor:0}),a=await join(0),b=await join(1);
 await a.raw('{"t":"r","game":1,"n":0,"nextActor":1,"turn":1,"response":{"type":1,"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}}},"__proto__":{"admin":true}}');
 const ev=b.inbox.findLast(m=>m.t==='ev');assert.equal(ev?.n,0,'the answer itself is accepted');
 assert.deepEqual(ev.response,{type:1});const stored=hub.meta.open[0].response;
 assert.equal(Object.getPrototypeOf(stored),Object.prototype);assert(!Object.hasOwn(stored,'__proto__'));assert.equal(stored.polluted,undefined);assert.equal(({}).polluted,undefined);
});

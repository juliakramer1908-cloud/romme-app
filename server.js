const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto');
const rooms=new Map(), token=()=>crypto.randomBytes(24).toString('hex');
const fail=m=>{throw Error(m)}, shuffle=a=>{for(let i=a.length-1;i>0;i--){let j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};

function deck(n){
let a=[];
for(let d=0;d<(n>4?3:2);d++){
for(let s of ['♥','♦','♣','♠'])
for(let v=1;v<=13;v++)a.push({id:token(),s,v});
for(let j=0;j<3;j++)a.push({id:token(),s:'★',v:0})
}
return shuffle(a)
}

function meld(c){
if(c.length<3)return false;
let real=c.filter(x=>x.v);
if(!real.length)return false;
if(c.length<=4&&real.every(x=>x.v===real[0].v)&&new Set(real.map(x=>x.s)).size===real.length)return true;
if(c.length>13||!real.every(x=>x.s===real[0].s))return false;
return [false,true].some(high=>{
let vs=real.map(x=>high&&x.v===1?14:x.v);
if(new Set(vs).size!==vs.length)return false;
for(let start=high?2:1;start+c.length-1<=(high?14:13);start++)
if(vs.every(v=>v>=start&&v<start+c.length))return true;
return false
})
}

const val=c=>c.v===0?20:c.v===1?11:Math.min(c.v,10);

function start(r){
r.deck=deck(r.players.length);
r.table=[];
r.discard=[];
r.round++;
for(let p of r.players){
p.hand=r.deck.splice(0,13);
p.open=false
}
r.discard.push(r.deck.pop());
r.turn=(r.round-1)%r.players.length;
r.phase='draw';
r.status='play';
r.winner=null;
r.challenge='';
}

function end(r,p){
r.status='end';
r.winner=p.name;
for(let x of r.players)
if(x!==p)x.score+=x.hand.reduce((a,c)=>a+val(c),0);
r.challenge=r.rules.drinks?'Alle anderen: freiwillig einen Schluck Wasser oder eine kleine Spaßaufgabe.':''
}

function view(r,p){
return {
code:r.code,
host:r.players[0]===p,
me:p.id,
players:r.players.map(x=>({id:x.id,name:x.name,count:x.hand.length,score:x.score,open:x.open})),
hand:p.hand,
table:r.table,
discard:r.discard?.at(-1),
stock:r.deck?.length||0,
turn:r.players[r.turn]?.id,
phase:r.phase,
status:r.status,
round:r.round,
rules:r.rules,
winner:r.winner,
challenge:r.challenge
}
}

function player(name){
return {
id:token(),
secret:token(),
name:String(name||'Gast').trim().slice(0,24)||'Gast',
hand:[],
score:0,
open:false
}
}

function action(b){
let r=rooms.get(b.code),p=r?.players.find(x=>x.secret===b.secret);

if(b.action==='create'){
let code;
do{code=crypto.randomBytes(8).toString('hex')}while(rooms.has(code));
p=player(b.name);
r={
code,
players:[p],
status:'lobby',
round:0,
turn:0,
table:[],
rules:{
min:Math.max(0,Math.min(100,Number(b.min)||0)),
drinks:!!b.drinks,
discard:b.discard!==false
}
};
rooms.set(code,r);
return {code,secret:p.secret}
}

if(b.action==='join'){
if(!r||r.status!=='lobby'||r.players.length>=6)fail('Raum nicht verfügbar');
p=player(b.name);
r.players.push(p);
return {code:r.code,secret:p.secret}
}

if(!p)fail('Zugang ungültig');

if(b.action==='state')return view(r,p);

if(b.action==='start'){
if(r.players[0]!==p||!['lobby','end'].includes(r.status)||r.players.length<2)fail('Start nicht möglich');
start(r);
return view(r,p)
}

if(r.status!=='play'||r.players[r.turn]!==p)fail('Du bist nicht am Zug');

if(b.action==='draw'){
if(r.phase!=='draw')fail('Schon gezogen');
if(b.source==='discard'){
if(!r.rules.discard||!r.discard.length)fail('Nicht erlaubt');
p.hand.push(r.discard.pop())
}else{
if(!r.deck.length){
if(r.discard.length<2)fail('Stapel leer: Runde kann nicht fortgesetzt werden');
let top=r.discard.pop();
r.deck=shuffle(r.discard);
r.discard=[top]
}
p.hand.push(r.deck.pop())
}
r.phase='play'
}else{
if(r.phase!=='play')fail('Erst ziehen');
let ids=Array.isArray(b.ids)?b.ids:[];
let cards=ids.map(id=>p.hand.find(c=>c.id===id));
if(!cards.length||cards.some(c=>!c)||new Set(ids).size!==ids.length)fail('Ungültige Auswahl');

if(b.action==='discard'){
if(cards.length!==1)fail('Eine Karte auswählen');
r.discard.push(cards[0]);
p.hand=p.hand.filter(c=>!ids.includes(c.id));
if(!p.hand.length)end(r,p);
else{
r.turn=(r.turn+1)%r.players.length;
r.phase='draw'
}
}else if(b.action==='meld'){
let groups=Array.isArray(b.groups)?b.groups:[ids];
let flat=groups.flat();
if(flat.length!==ids.length||new Set(flat).size!==ids.length||flat.some(id=>!ids.includes(id)))fail('Ungültige Gruppen');
let sets=groups.map(g=>g.map(id=>p.hand.find(c=>c.id===id)));
if(!sets.every(meld))fail('Keine gültige Folge oder Gruppe');
if(!p.open&&cards.reduce((a,c)=>a+val(c),0)<r.rules.min)fail('Zu wenig Punkte zum ersten Auslegen');
p.open=true;
r.table.push(...sets);
p.hand=p.hand.filter(c=>!ids.includes(c.id));
if(!p.hand.length)end(r,p)
}else if(b.action==='attach'){
if(!p.open||!r.table[b.index]||!meld([...r.table[b.index],...cards]))fail('Anlegen nicht möglich');
r.table[b.index].push(...cards);
p.hand=p.hand.filter(c=>!ids.includes(c.id));
if(!p.hand.length)end(r,p)
}else fail('Unbekannte Aktion')
}
return view(r,p)
}

const server=http.createServer(async(req,res)=>{
try{
if(req.method==='POST'&&req.url==='/api'){
let s='';
for await(let chunk of req){
s+=chunk;
if(s.length>50000)fail('Anfrage zu groß')
}
let result=action(JSON.parse(s));
res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
return res.end(JSON.stringify(result))
}
if(req.method==='GET'&&['/','/index.html'].includes(req.url.split('?')[0])){
res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
return res.end(fs.readFileSync(__dirname+'/public/index.html'))
}
res.writeHead(404);
res.end()
}catch(e){
res.writeHead(400,{'Content-Type':'application/json'});
res.end(JSON.stringify({error:e.message}))
}
});

server.listen(process.env.PORT||3000,'0.0.0.0');
'use strict';
// سيرفر المافيا: بلا مكتبات خارجية. SSE للمزامنة الفورية + POST للأفعال. السيرفر هو الحَكَم الوحيد.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000;
// سجل الأدوار: t=الفريق، a=القدرات الليلية. أضف دوراً جديداً هنا.
const ROLES={citizen:{t:'city',a:[]},detective:{t:'city',a:['probe']},doctor:{t:'city',a:['save']},bodyguard:{t:'city',a:['guard']},mayor:{t:'city',a:[]},veteran:{t:'city',a:[]},
 mafia:{t:'mafia',a:['kill']},boss:{t:'mafia',a:['kill']},consigliere:{t:'mafia',a:['kill','exact']},silencer:{t:'mafia',a:['kill','silence']},
 jester:{t:'solo',a:[]},survivor:{t:'solo',a:[]}};
const rooms=new Map(),pl=new Map();
const rid=()=>crypto.randomBytes(12).toString('hex');
const clamp=(v,a,b,d)=>{v=+v;return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d};
const mkCode=()=>{let c;do{c=Array.from({length:5},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('')}while(rooms.has(c));return c};
const shuf=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const isM=p=>ROLES[p.role].t==='mafia',alive=r=>r.players.filter(x=>x.alive),P=(r,id)=>r.players.find(x=>x.id===id);

function mkRoom(pub,o={}){const r={code:mkCode(),pub,host:null,max:clamp(o.max,4,15,pub?8:10),
 set:{gap:clamp(o.gap,1,60,8),night:clamp(o.night,3,300,45),min:clamp(o.min,0,60,15),talk:clamp(o.talk,3,600,90),vote:clamp(o.vote,3,300,30)},
 phase:'lobby',round:0,deadline:0,timer:null,cd:null,players:[],chat:[],log:[],cue:{k:'',n:0},winner:null};rooms.set(r.code,r);return r}
function addP(r,name){name=String(name||'').trim().slice(0,14)||'لاعب';let n=name,i=2;while(r.players.some(x=>x.name===n))n=name+' '+i++;
 const p={id:rid(),token:rid(),name:n,res:null,on:false,alive:true,role:null,done:true,tgt:{},priv:[],sil:false,voted:false,used:false,last:0};
 r.players.push(p);pl.set(p.id,{r,p});if(!r.host)r.host=p.id;return p}
function removeP(r,p){r.players=r.players.filter(x=>x!==p);pl.delete(p.id);if(p.res)try{p.res.end()}catch(e){}
 if(r.host===p.id)r.host=r.players[0]?r.players[0].id:null;
 if(!r.players.length){clearTimeout(r.timer);clearTimeout(r.cd);rooms.delete(r.code)}else push(r)}

// ما يراه كل لاعب: الأدوار مخفية إلا دورك وزملاءك والأموات ونهاية المباراة
function view(r,p){return{code:r.code,pub:r.pub,host:r.host,max:r.max,set:r.set,phase:r.phase,round:r.round,deadline:r.deadline,winner:r.winner,cue:r.cue,
 players:r.players.map(x=>({id:x.id,name:x.name,alive:x.alive,on:x.on,role:(r.phase==='end'||!x.alive)?x.role:undefined})),
 me:{id:p.id,role:p.role,mates:p.role&&isM(p)?r.players.filter(x=>x!==p&&isM(x)).map(x=>x.id):[],
  acts:r.phase==='night'&&p.alive&&!p.done?ROLES[p.role].a.filter(a=>p.tgt[a]===undefined):[],voted:p.voted,silenced:p.sil,priv:p.priv},
 log:r.log.slice(-30),chat:r.chat.slice(-60)}}
function push(r){for(const p of r.players)if(p.res)try{p.res.write('data: '+JSON.stringify(view(r,p))+'\n\n')}catch(e){}}
const cue=(r,k)=>{r.cue={k,n:r.cue.n+1}};
function phase(r,ph,sec,next){clearTimeout(r.timer);r.phase=ph;r.deadline=Date.now()+sec*1000;r.timer=setTimeout(()=>next(r),sec*1000);cue(r,ph);push(r)}

function deal(r){const n=r.players.length,m=Math.max(1,Math.round(n/4));let a=['boss'];
 if(m>1)a.push('consigliere');if(m>2)a.push('silencer');while(a.length<m)a.push('mafia');
 if(n>=5)a.push('detective','doctor');if(n>=6)a.push('bodyguard');if(n>=7)a.push('jester');if(n>=8)a.push('mayor');if(n>=9)a.push('veteran');if(n>=11)a.push('survivor');
 while(a.length<n)a.push('citizen');shuf(a).forEach((role,i)=>{Object.assign(r.players[i],{role,alive:true,used:false,sil:false,voted:false,priv:[],tgt:{}})})}
function start(r){if(r.phase!=='lobby')throw'المباراة بدأت';if(r.players.length<4)throw'يلزم 4 لاعبين على الأقل';
 clearTimeout(r.cd);r.cd=null;r.round=0;r.log=[];r.winner=null;deal(r);phase(r,'reveal',r.set.gap*2,night)}
function night(r){r.round++;r.t0=Date.now();r.nm={kill:{},save:null,guard:null,guardBy:null,silence:null};
 for(const p of r.players){p.priv=[];p.tgt={};p.done=!p.alive||!ROLES[p.role].a.length}phase(r,'night',r.set.night,morning)}
function chkN(r){if(r.phase!=='night'||!r.players.every(x=>!x.alive||!x.on||x.done))return;
 clearTimeout(r.timer);const left=Math.max(0,r.t0+r.set.min*1000-Date.now());r.deadline=Date.now()+left;r.timer=setTimeout(()=>morning(r),left);push(r)}
function act(r,p,a,t){if(r.phase!=='night'||!p.alive)throw'ليس وقت القدرة';if(!ROLES[p.role].a.includes(a))throw'قدرة غير مسموحة';if(p.tgt[a]!==undefined)throw'استعملتها مسبقاً';
 const T=P(r,t);if(!T||!T.alive)throw'هدف غير صالح';
 if(a==='kill'&&isM(T))throw'لا تقتل زميلك';if(['probe','guard','exact','silence'].includes(a)&&T===p)throw'لا يمكن اختيار نفسك';
 const N=r.nm;p.tgt[a]=t;
 if(a==='kill')N.kill[t]=(N.kill[t]||0)+(p.role==='boss'?1.5:1);
 if(a==='save')N.save=t;if(a==='guard'){N.guard=t;N.guardBy=p.id}if(a==='silence')N.silence=t;
 if(a==='probe')p.priv.push({k:'probe',id:t,m:isM(T)&&T.role!=='boss'});
 if(a==='exact')p.priv.push({k:'exact',id:t,role:T.role});
 p.done=ROLES[p.role].a.every(x=>p.tgt[x]!==undefined);push(r);chkN(r)}
function winner(r){const a=alive(r),m=a.filter(isM).length;return m===0?'city':m>=a.length-m?'mafia':null}
function morning(r){clearTimeout(r.timer);const N=r.nm,k=Object.entries(N.kill).sort((a,b)=>b[1]-a[1]);let ev={t:'peace'};
 if(k.length){const v=P(r,k[0][0]);if(v&&v.id!==N.save){const g=N.guard===v.id&&P(r,N.guardBy)&&P(r,N.guardBy).alive?P(r,N.guardBy):null;
  if(g){g.alive=false;ev={t:'guard',id:g.id,role:g.role}}else if(v.role==='veteran'&&!v.used)v.used=true;else{v.alive=false;ev={t:'death',id:v.id,role:v.role}}}}
 r.players.forEach(x=>{x.sil=x.alive&&N.silence===x.id;x.voted=false});r.log.push(Object.assign({r:r.round},ev));
 const w=winner(r);w?end(r,w):phase(r,'day',r.set.talk,startVote)}
function startVote(r){r.v={};r.players.forEach(x=>x.voted=false);phase(r,'vote',r.set.vote,tally)}
function vote(r,p,t){if(r.phase!=='vote'||!p.alive)throw'ليس وقت التصويت';if(p.voted)throw'صوّتَّ مسبقاً';
 if(t){const T=P(r,t);if(!T||!T.alive||T===p)throw'هدف غير صالح';r.v[t]=(r.v[t]||0)+(p.role==='mayor'?2:1)}
 p.voted=true;push(r);if(r.players.every(x=>!x.alive||!x.on||x.voted)){clearTimeout(r.timer);r.timer=setTimeout(()=>tally(r),1000)}}
function tally(r){clearTimeout(r.timer);const e=Object.entries(r.v).sort((a,b)=>b[1]-a[1]);
 const top=e.length&&(e.length===1||e[0][1]>e[1][1])?P(r,e[0][0]):null;let w=null;if(top){top.alive=false;if(top.role==='jester')w='solo'}
 r.log.push({r:r.round,t:'vote',counts:r.v,out:top?top.id:null,role:top?top.role:null});
 w=w||winner(r);w?end(r,w):phase(r,'result',r.set.gap,night)}
function end(r,w){clearTimeout(r.timer);r.phase='end';r.winner=w;r.deadline=0;cue(r,'end');push(r)}
function again(r){if(r.phase!=='end')throw'المباراة لم تنتهِ';r.players.filter(x=>!x.on).forEach(x=>removeP(r,x));
 Object.assign(r,{phase:'lobby',round:0,log:[],chat:[],winner:null,deadline:0});r.players.forEach(x=>Object.assign(x,{role:null,alive:true,priv:[],tgt:{},sil:false,voted:false,done:true}));cue(r,'lobby');push(r)}
function joined(r,p){if(r.pub&&r.phase==='lobby'){if(r.players.length>=r.max)start(r);
 else if(r.players.length>=5&&!r.cd){r.deadline=Date.now()+20000;r.cd=setTimeout(()=>{r.cd=null;if(r.phase==='lobby'&&r.players.length>=4)try{start(r)}catch(e){}},20000)}}
 push(r);return{id:p.id,token:p.token,code:r.code}}

const A={
 create(b){const r=mkRoom(false,b);return joined(r,addP(r,b.name))},
 join(b){const r=rooms.get(String(b.code||'').toUpperCase().trim());if(!r)throw'الغرفة غير موجودة';
  if(r.phase!=='lobby')throw'المباراة بدأت';if(r.players.length>=r.max)throw'الغرفة ممتلئة';return joined(r,addP(r,b.name))},
 quick(b){let r=[...rooms.values()].find(x=>x.pub&&x.phase==='lobby'&&x.players.length<x.max)||mkRoom(true,{});return joined(r,addP(r,b.name))},
 rooms(){return{rooms:[...rooms.values()].filter(x=>x.pub&&x.phase==='lobby').map(x=>({code:x.code,n:x.players.length,max:x.max}))}},
 start(b,r,p){if(r.host!==p.id||r.pub)throw'فقط مضيف الغرفة الخاصة';start(r);return{}},
 act(b,r,p){act(r,p,b.a,b.t);return{}},vote(b,r,p){vote(r,p,b.t);return{}},again(b,r,p){if(r.host!==p.id)throw'فقط المضيف';again(r);return{}},
 kick(b,r,p){if(r.host!==p.id||r.phase!=='lobby')throw'غير مسموح';const T=P(r,b.t);if(!T||T===p)throw'هدف غير صالح';removeP(r,T);return{}},
 chat(b,r,p){if(!(r.phase==='day'||r.phase==='lobby'))throw'الدردشة وقت النقاش فقط';if(r.phase==='day'&&(!p.alive||p.sil))throw'لا يمكنك الكتابة';
  if(Date.now()-p.last<800)throw'بهدوء';p.last=Date.now();const t=String(b.text||'').trim().slice(0,200);if(t){r.chat.push({id:p.id,text:t});push(r)}return{}},
 leave(b,r,p){if(r.phase==='lobby')removeP(r,p);else{p.on=false;if(p.res)try{p.res.end()}catch(e){}}return{}}};

const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
http.createServer((q,s)=>{const u=new URL(q.url,'http://x');
 if(q.method==='OPTIONS'){s.writeHead(204,CORS);return s.end()}
 if(u.pathname==='/health'){s.writeHead(200,CORS);return s.end('ok')}
 if(u.pathname==='/events'){const e=pl.get(u.searchParams.get('id'));if(!e||e.p.token!==u.searchParams.get('token')){s.writeHead(401,CORS);return s.end()}
  const{r,p}=e;if(p.res)try{p.res.end()}catch(x){}
  s.writeHead(200,Object.assign({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'},CORS));
  p.res=s;p.on=true;const hb=setInterval(()=>{try{s.write(': hb\n\n')}catch(x){}},20000);push(r);
  q.on('close',()=>{clearInterval(hb);if(p.res!==s)return;p.res=null;p.on=false;
   if(r.phase==='lobby')setTimeout(()=>{if(!p.on&&r.players.includes(p))removeP(r,p)},30000);
   push(r);if(r.phase==='night')chkN(r);if(r.phase==='vote'&&r.players.every(x=>!x.alive||!x.on||x.voted))tally(r)});return}
 if(q.method==='POST'&&u.pathname.startsWith('/api/')){let d='';q.on('data',c=>{d+=c;if(d.length>10000)q.destroy()});
  q.on('end',()=>{const o=(c,j)=>{s.writeHead(c,Object.assign({'Content-Type':'application/json'},CORS));s.end(JSON.stringify(j))};
   try{const a=u.pathname.slice(5),b=JSON.parse(d||'{}');if(!Object.prototype.hasOwnProperty.call(A,a))throw'طلب غير معروف';
    if(['create','join','quick','rooms'].includes(a))return o(200,A[a](b));
    const e=pl.get(b.id);if(!e||e.p.token!==b.token)throw'غير مصرّح';o(200,Object.assign({ok:true},A[a](b,e.r,e.p)))}
   catch(x){o(400,{error:typeof x==='string'?x:'خطأ في الطلب'})}});return}
 const f=path.join(__dirname,'public',u.pathname==='/'?'index.html':path.normalize(u.pathname).replace(/^(\.\.[\/\\])+/,''));
 fs.readFile(f,(err,buf)=>{if(err){s.writeHead(404);return s.end('Mafia server is running')}s.writeHead(200,{'Content-Type':f.endsWith('.html')?'text/html; charset=utf-8':'application/octet-stream'});s.end(buf)})
}).listen(PORT,()=>console.log('Mafia server on '+PORT));

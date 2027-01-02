// Sudam study worker. A shared engine may retain its live focus between turns.
(()=>{
'use strict';
const detached=Symbol('board changed');
const agendas=new Map();
let agenda=null;
let studyGate=null,ticket=0,signal=null,tail=Promise.resolve(),warm=false;
function checkTurn(){
 if(signal&&Atomics.load(signal,0))throw detached
}
let Q,engine,R,limit=32,base=[],mode='idle',pv,group,result,err,move,info,started;
const coord=x=>[x%15,Math.floor(x/15)].join(','),say=(type,data={})=>postMessage({type,...data,ticket});
const isMate=s=>/^[+-]?M\d+$/.test(s), val=s=>isMate(s)?(s[0]==='-'?-1:1)*(30000-Number(s.replace(/\D/g,''))):Number(s);
function cell(s){
 const [x,y]=s.split(',').map(Number);return Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<15&&y<15?x+15*y:-1
}
const phase=(name,path=[])=>say('phase',{name,path});
// Research V2. One unrestricted iterative deepening search owns all
// engine threads and one transposition table. Study work is performed
// between iterations of a small number of helpers, on their local boards.
// Only root iterations or independently checked proofs can decide the game.
let sessionV2=null;
function studyController(request){
 const version=request.researchControl===7?'V4':'V2';
 const suggestions=new Map(),observations=new Map();
 const used=new Set(),checked=new Set(),root=base.slice();
 let stable=null,streak=0,decided=null,emitted=0,ts=-5000,visits=0;
 let proofTime=0;
 const origin=performance.now();
 const key=p=>VctProof.key(root.concat(p));
 const point=()=>performance.now()-origin;
 const proofCache=branchResults(root,key,R,(path,value)=>{
    if(!path.length)lock(value);
    else say('sample',{path,value,label:'확인한 하위 국면에서 역산'})
 });
 function lock(value){
   if(decided||!value?.pv?.length||!isMate(value.s)||value.liveOnly||value.partial)return;
   if(!valid([],value))return;
   decided={...value,alts:[]};
   if(info?.serial)mtHost.postMessage({settle:info.serial})
 }
 function valid(p,v){
   if(p.length+root.length+v.pv.length>225||!v.pv.length)return false;
   if(prefix(p).length!==p.length)return false;
   for(let i=0;i<v.pv.length;i++){
     const m=v.pv[i];if(!Number.isInteger(m)||m<0||m>=225)return false;
     const r=R.place(m);if(!r)continue;
     if((r!==1&&r!==2)||i!==v.pv.length-1)return false;
     if(isMate(v.s)&&r!==1+(root.length+p.length+Number(v.s.startsWith('-')))%2)return false;
   }
   return true
 }
 // No engine estimate, policy suggestion or saved book label enters this call.
 function verify(p,depth=8,quota=1900){
   if(decided||root.length+p.length>222||!Q||proofTime>35+point()*.022)return false;
   if(prefix(p).length!==p.length)return false;
   const board=root.concat(p),k=key(p),marker=k+':'+depth;
   if(checked.has(marker))return false;
   checked.add(marker);
   let u=certified.get(board);
   if(!u){
      const t=performance.now();
      const ok=solveTree(p,[[depth,quota]],true);
      proofTime+=performance.now()-t;
      if(!ok)return false;
      u=certified.get(board);
   }
   if(!u?.pv?.length)return false;
   const v={s:u.loss?'-M500':'+M500',w:u.loss?0:1,vct:true,vctLoss:u.loss,proofVersion:421,d:0,n:0,t:0,pv:u.pv,alts:[]};
   if(!valid(p,v))return false;
   proofCache.record(p,v);
   if(!p.length)lock(v);
   return true
 }
 function scout(p,v){
   if(decided||v.d<9||!v.pv?.length||Math.abs(val(v.s))<210)return;
   const parity=Number(v.s.startsWith('-'));
   if(!p.length&&v.d>=16&&v.d%5===1)verify([],Math.min(26,v.d),Math.min(225000,9000+v.d*2500));
   const n=Math.min(22,v.pv.length-1);
   for(const span of [n,10,6,2,0]){
     const k=span-(span%2!==parity?1:0);
     if(k<0||k>n||(!k&&!p.length))continue;
     const at=p.concat(v.pv.slice(0,k));
     if(verify(at,k>=10?10:8,k>=10?5000:1800))break
   }
 }
 function offer(x){
    if(isMate(x.s)||!x.pv.length)return;
    const m=x.pv[0],prev=suggestions.get(m);
    if(!prev||x.d>=prev.d)suggestions.set(m,{...x,alts:[],liveOnly:true})
 }
 function describe(v){
    const alts=[...suggestions.values()].filter(x=>x.pv[0]!==v.pv[0]&&x.d>=v.d-7)
      .sort((a,b)=>Number(b.s)-Number(a.s)||b.d-a.d).slice(0,Math.max(0,(request.count||3)-1));
    return {...v,alts}
 }
 function rootEvent(v){
   if(decided||!v.pv?.length)return;
   if(v.bound||v.restricted||v.partial||v.liveOnly||v.foreign||v.broken||!valid([],v)){stable=null;streak=0;return false}
   if(isMate(v.s)){
     const same=stable&&stable.pv[0]===v.pv[0]&&stable.s.startsWith('-')===v.s.startsWith('-');
     if(!same||stable.d>v.d||stable.d+1<v.d)streak=1;
     else if(stable.d+1===v.d)streak++;
     stable=v;
     if(streak>=3){lock(v);return}
   }else{streak=0;stable=null}
   scout([],v)
 }
 function helper(message){
   if(decided)return;
   const signal4=/^MESSAGE SUDAM2 V4 (preview|follow|reply) (\d+) (\d+) (\d+)$/.exec(message.trim());
   if(signal4){say('researchCosts',{what:signal4[1],fields:signal4.slice(2).map(Number)});return}
   const receipt=/^MESSAGE SUDAM2 JOINED (\d+)$/.exec(message);
   if(receipt){
     const length=Number(receipt[1]);
     if(length>=1&&length<=48)say('joined',{from:base.length+length,to:base.length});
     return
   }
   const fields=message.trim().split(/\s+/).slice(2).map(Number);
   if(fields.length<6||!fields.every(Number.isSafeInteger))return;
   const [id,depth,raw,nodes,k,...cells]=fields;
   if(id<1||id>=threads||k<0||k>=cells.length||cells.length+root.length>225||
      Math.abs(raw)>30000||depth<1||depth>200||cells.some(m=>m<0||m>=225))return;
   const p=cells.slice(0,k),pv=cells.slice(k),mating=Math.abs(raw)>=29500;
   const length=30000-Math.abs(raw)-k;
   const s=mating?(raw<0?'-M':'+M')+(length>0&&length<=225?length:500):String(raw);
   const v={pv,s,w:mating?Number(raw>0):1/(1+Math.exp(-raw/200)),d:depth,n:nodes,t:0,alts:[],liveOnly:true};
   if(!valid(p,v))return;
   if(!k){
     offer(v);
     if(depth>=12)scout([],v);
     return
   }
   visits++;
   const idKey=key(p),last=observations.get(idKey);
   if(last&&last.d>=depth&&last.s===s)return;
   observations.set(idKey,{s,d:depth});
   if(mating||Math.abs(raw)>265)verify(p,mating?18:10,mating?38000:5200);
   scout(p,v);
   if(decided)return;
   if(prefix(p).length!==p.length||certified.get(root.concat(p)))return;
   const now=point();
   if(!used.has(idKey)||now-ts>=950||mating){
     used.add(idKey);ts=now;
     if(mating){
       say('live',{path:p,value:v})
     }else{
       // Save a local estimate so a researcher can revisit the branch.
       // Helpers are never allowed to turn a reported mate into a root win.
       say('sample',{path:p,value:{...v,liveOnly:false},label:version+' 보조 탐색'})
     }
     emitted++;
     say('v2stats',{visits,unique:observations.size,path:p,proofTime:Math.round(proofTime),depth});
   }
 }
 return {rootEvent,helper,describe,verify,valid,get decision(){return decided},get stats(){return {visits,unique:observations.size,emitted,proofTime:Math.round(proofTime)}}}
}
async function automaticV2(q){
 const version=q.researchControl===7?'V4':'V2';
 await loadProofEngine();checkTurn();
 for(const x of q.proven||[])rememberProof(x.board,x.loss,x.pv);
 const resident=certified.get(base);
 if(resident?.pv?.length){cachedResult([],resident);return finish(version+' · 확인한 연속 공격 재사용')}
 phase('자동 연구 '+version+' · 연속 공격 검사',[]);
 if(solveTree([],[[6,2400],[12,6500]],true))return finish(version+' · 퀸텟 연속 공격 확인');
 hasDB=false;
 if(!engine)await startEngine(false,q.researchControl===7);else say('hardware',{threads,hardware});
 checkTurn();say('handover',{reused:warm});
 const candidate=[q.drill,q.review,q.resumeHint,q.revisit].find(v=>v?.length&&prefix(v).length===v.length);
 const guide=candidate||[];
 const pack=seq=>seq.slice(0,48).map(m=>String.fromCharCode(97+m%15,97+Math.floor(m/15))).join('')||'-';
 const code=pack(guide);
 const ranking=q.learned&&base.length>=5?orderStudy(base).slice(0,16).map(x=>x.m):[];
 const hints=Array.from(new Set([...(q.missing||[]),...ranking])).filter(m=>prefix([m]).length===1).slice(0,12);
 const ctl=studyController(q);
 let v;
 sessionV2=ctl;
 try{
   send('INFO USEDATABASE 0');
   send('INFO SUDAM_HINTS '+(q.count||3)+' '+pack(hints));
   send('INFO SUDAM_STUDY '+(q.researchControl===7?7:q.researchControl===1?1:3)+' '+code);
   for(;;){
     v=search([],0,1,version+' · 시작 국면과 하위 분기 분석',200,0);
     checkTurn();
     if(ctl.decision){v=ctl.decision;break}
     if(isMate(v.s)&&ctl.valid([],v))break;
     // A natural return from the engine can occur at the internal depth
     // ceiling. Keep the same TT and continue without a wall-clock deadline.
     await new Promise(ok=>setTimeout(ok,0));checkTurn()
   }
 }finally{
   sessionV2=null;
   if(engine&&!signal?.[0])send('INFO SUDAM_STUDY 0 -')
 }
 const winner={...v,alts:[],liveOnly:false};
 say('sample',{path:[],value:winner,label:version+' · 시작 국면 승패 확인'});
 say('v2stats',{...ctl.stats,complete:true});
 if(!v.vct){
    extendMate([],winner);
    await expand(winner,q.replyCount||5)
 }
 return finish(version+' · 승패와 주요 대응 저장')
}

function line(text){
 const t=text.trim();
 if(t.startsWith('MESSAGE SUDAM2 ')){
   if(sessionV2&&info?.serial){checkTurn();sessionV2.helper(t)}
   return
 }
 if(t.startsWith('MESSAGE Speed')){
   const rate=/Speed (\d+)([KM]?)/.exec(t);
   if(rate)say('rate',{nps:Number(rate[1])*({K:1000,M:1000000}[rate[2]]||1)});
   return
 }
 if(/^ERROR|failed to load|evaluator disabled/i.test(t))err=t;
 if(/^\d+,\d+$/.test(t))move=cell(t);
 if(!t.startsWith('INFO '))return;
 const [,k,...v]=t.split(/\s+/);
 if(k==='PV'&&v[0]!=='DONE'){pv={i:+v[0]};return}
 if(!pv)return;
 if(k!=='PV'){pv[k]=v.join(' ');return}
 if(!pv.BESTLINE||!pv.EVAL)return;
 const seq=[];for(const token of pv.BESTLINE.split(' ')){
   const m=cell(token);if(m<0||seq.includes(m))break;seq.push(m)
 }
 if(!seq.length)return;
 if(pv.i===0)group=[];
 group.push({pv:seq,s:pv.EVAL,d:+pv.DEPTH,t:+pv.TOTALTIME,n:+pv.TOTALNODES,w:+pv.WINRATE});
 if(group.length>=Number(pv.NUMPV||1)){
   const ranked=group.slice().sort((a,b)=>val(b.s)-val(a.s));
   result={...ranked[0],alts:ranked.slice(1)};
   // Ask the engine to finish the current search after a stable
   // winning move. The protocol must still return its completed result.
   if(info?.serial&&mode==='auto'&&info.path.length<=2&&!info.asked){
     if(!/^[+]?M\d+$/.test(result.s))info.previous=null;
     else{
       const p=info.previous;
       if(!p||p.d!==result.d||p.m!==result.pv[0]){
         const count=p&&p.d+1===result.d&&p.m===result.pv[0]?p.count+1:1;
         info.previous={count,d:result.d,m:result.pv[0]};
         if(count>=3){
           info.asked=true;
           mtHost.postMessage({settle:info.serial})
         }
       }
     }
   }
   if(sessionV2&&info&&!info.path.length&&sessionV2.rootEvent(result)===false)return;
   if(info&&(!info.tick||performance.now()-info.tick>170||isMate(result.s))){
     info.tick=performance.now();if(+pv.SPEED>0&&+pv.TOTALTIME>180)say('rate',{nps:+pv.SPEED});say('live',{value:sessionV2?sessionV2.describe(result):result,path:info.path})
   }
 }
}
async function file(url){
 const res=await fetch(url);if(!res.ok)throw Error('엔진 파일을 받지 못했습니다. 네트워크를 확인해 주세요.');return res.arrayBuffer()
}
const send=s=>engine.sendCommand(s);
// Keep the synchronous search loop in this Worker. A second Worker owns
// Emscripten's async pthread pool. Only the completed text prefix is shared.
let threads=1,mtHost,hardware='SIMD',preferFast=false;
async function threaded(url){
 const buffer=new SharedArrayBuffer(2*1024*1024+16),gate=new Int32Array(buffer,0,4);
 const report=new Uint8Array(buffer,16),utf8=new TextDecoder(),queue=[];
 let host,serial=0;
 try{
   host=mtHost=new Worker(url);
   await new Promise((resolve,reject)=>{
     const fail=()=>{clearTimeout(timer);reject(Error('병렬 엔진 준비 실패'))};
     const timer=setTimeout(fail,26000);
     host.onerror=e=>{e.preventDefault();fail()};
     host.onmessage=({data})=>{if(data.ready){clearTimeout(timer);resolve()}else fail()};
     if(!ticket&&mode==='single'&&typeof MessageChannel==='function'){
       const ch=new MessageChannel();
       host.postMessage({buffer,redirect:ch.port1},[ch.port1]);
       postMessage({type:'canRedirect',port:ch.port2},[ch.port2])
     }else host.postMessage({buffer,studyGate})
   });
   return {sendCommand(s){
      queue.push(s);
      if(!s.startsWith('YXNBEST '))return;
      Atomics.store(gate,0,0);info.serial=++serial;host.postMessage({batch:queue.splice(0),serial,signal});
      let i=0;
      let heartbeat=Atomics.load(gate,1),stalls=0;
      for(;;){
        const published=Atomics.load(gate,0);
        if(published===-2147483648)throw Error('병렬 엔진 결과가 너무 깁니다.');
        const size=published<0?-1-published:published;
        if(size>i){
           const chunk=utf8.decode(report.slice(i,size));i=size;
           for(const item of chunk.split('\n'))if(item)line(item)
        }
        if(published<0)break;
        const waited=Atomics.wait(gate,0,published,180000);
        const pulse=Atomics.load(gate,1);
        if(waited==='timed-out'&&Atomics.load(gate,0)===published){
           // No heartbeat and no PV means a dead host. If the host alone
           // is awake, bound the wait as well in case a pthread failed.
           if(pulse===heartbeat||++stalls>=Math.max(5,Math.ceil((info.budget||0)/180000)+2)&&mode!=='single'&&mode!=='challenge'&&mode!=='v2')throw Error('병렬 엔진 응답 지연')
        }else stalls=0;
        heartbeat=pulse
      }
   }}
 }catch(e){host?.terminate();mtHost=null;throw e}
}
function setupCommands(db){
 return ['START 15','INFO RULE 4','INFO STRENGTH 100','INFO HASH_SIZE '+(limit*1024),'INFO THREAD_NUM '+threads,'INFO TIMEOUT_MATCH 0',
 'INFO MAX_NODE 0','INFO PONDERING 0','INFO SHOW_DETAIL 2','INFO USEDATABASE '+(db?1:0)]
}
async function startEngine(db,v4=false){
 phase('랩피 준비 중');
 const variants=__ENGINES__;
 if((threads>1||ticket)&&self.crossOriginIsolated&&typeof SharedArrayBuffer==='function'){
   try{
     const urls=v4?variants.v4:variants;
     engine=await threaded(preferFast?urls.fast:urls.portable);
     hardware=preferFast?'Relaxed SIMD':'SIMD';
     for(const c of setupCommands(db))send(c);
     say('hardware',{threads,hardware});return
   }catch(e){if(ticket)throw e;phase('호환 엔진으로 전환 중')}
 }
 threads=1;
 const weights=file('rapfi.data');
 async function compileWasm(url){
   const res=await fetch(url);
   if(!res.ok)throw Error('엔진 파일을 받지 못했습니다. 네트워크를 확인해 주세요.');
   if(typeof WebAssembly.compileStreaming==='function'&&res.headers.get('content-type')?.toLowerCase()==='application/wasm')return WebAssembly.compileStreaming(res);
   return WebAssembly.compile(await res.arrayBuffer())
 }
 async function startOne(fast){
   const url=fast?variants.swasm:variants.base;
   const [data,module]=await Promise.all([weights,compileWasm(url)]);
   if(data.byteLength!==19861421)throw Error('랩피 가중치가 불완전합니다.');
   if(fast)importScripts(variants.sjs);
   return await (fast?RapfiFast:Rapfi)({arguments:[],instantiateWasm(imports,ready){
     const instance=new WebAssembly.Instance(module,imports);ready(instance,module);return instance.exports
    },getPreloadedPackage:()=>data,onReceiveStdout:line,onReceiveStderr:line});
 }
 if(preferFast){
   try{engine=await startOne(true);hardware='Relaxed SIMD'}
   catch{engine=await startOne(false)}
 }else engine=await startOne(false);
 for(const c of setupCommands(db))send(c);
 if(err)throw Error(err);
 say('hardware',{threads,hardware})
}
// Never send an illegal variation, a repeated point or a game after its end to Rapfi.
function prefix(path){
 R.reset();for(const x of base)if(R.place(x)!==0)return [];
 const a=[];for(const x of path){if(x<0||x>=225||R.place(x)!==0)break;a.push(x)}return a
}
function search(path,budget,choices,label,depth=99,quota=0){
 checkTurn();
 if(agenda)agenda.interrupted=path.slice();
 const moves=base.concat(path);
 const exact=certified.get(moves);
 if(exact?.pv.length)return cachedResult(path,exact);
 if(!exact&&earlyTactic(path,moves,budget))return cachedResult(path,certified.get(moves),false);
 seedProofs();
 info={path,budget};group=[];result=null;pv=null;move=-1;err='';
 phase(label,path);
 send('INFO MAX_NODE '+quota);send('INFO MAX_DEPTH '+depth);send('INFO TIMEOUT_TURN '+budget);send('INFO TIME_LEFT 2147483647');
 const board=moves.map((x,j)=>coord(x)+','+(j%2===moves.length%2?1:2)).join('\n');
 send('YXBOARD\n'+(board?board+'\n':'')+'DONE');
 send('YXNBEST '+choices);
 checkTurn();
 if(err)throw Error(err);
 if(sessionV2?.decision){info=null;return sessionV2.decision}
 if(!result||!result.pv.length)throw Error('이 국면의 분석 결과가 없습니다.');
 const choicesOut=[result,...result.alts],best=choicesOut.find(x=>x.pv[0]===move);
 if(best&&best!==result&&best.d>=result.d&&val(best.s)>=val(result.s))result={...best,alts:choicesOut.filter(x=>x!==best).map(({alts,...r})=>r)};
 info=null;
 if(agenda)agenda.interrupted=null;
 if(sessionV2)return result;
 say('sample',{path,value:result,label});proveOnLine(path,result);return result
}
// Only the current session's verified Quintet results enter this index.
const certified=VctProof.index(), registered=new Set(), queue=new Map(), tried=new Set();
let proofMs=0,localHits=0,imports=0,hasDB=false;
// Recent work only. Retiring a key can permit rechecking that position,
// never an inference about its outcome. The study tree is independent.
function rememberRecent(items,id,limit){
 if(items.size>=limit){
   let left=limit/8;
   for(const old of items){
     items.delete(old);
     if(!--left)break
   }
 }
 items.add(id)
}
function rememberProof(board,loss,pv){
 const entry=certified.put(board,loss,pv);
 if(!entry)return;
 const key=VctProof.key(board);
 if(!registered.has(key)&&queue.size<1800)queue.set(key,entry)
}
// Probe the attacker's turn along a promising PV, shallowest first.
// The PV is only a route to the candidate. Quintet reconstructs a new
// proof with all relevant defences at that exact board or returns nothing.
function proveOnLine(path,v){
 if(!Q||mode!=='auto'||v.vct||!v.pv?.length||Math.abs(val(v.s))<350||v.d<10)return;
 const n=val(v.s)>0?2:1;
 const max=Math.min(v.pv.length,12);
 if(max<n)return;
 const route=prefix(path.concat(v.pv.slice(0,max)));
 for(let i=n;i<=max&&i+path.length<=route.length;i+=2){
   if(proofMs>100+(performance.now()-started)*.055)break;
   const at=route.slice(0,path.length+i),board=base.concat(at);
   const entry=certified.get(board);
   if(entry&&!entry.loss)return;
   if(!entry&&earlyTactic(at,board,4500))return
 }
}
function evidence(){
 if(mode==='auto'||mode==='v2')say('evidence',{proofHits:localHits,proofNodes:certified.size,proofImports:imports,proofMs:Math.round(proofMs)})
}
function packStudyProofs(entries,send){
 // W and L denote the last player in the Rapfi protocol.
 const pair=n=>String.fromCharCode(97+Math.floor(n/15),97+n%15);
 let text='',prev=[],n=0;
 const flush=()=>{
   if(n)send('SUDAMVCT '+text);
   text='';prev=[];n=0
 };
 for(const {board,loss} of entries){
   if(board.length<1||board.length>=225)continue;
   let k=0;
   while(k<prev.length&&k<board.length&&prev[k]===board[k])k++;
   if(n>=96||text.length+5+2*(board.length-k)>8192){flush();k=0}
   text+=(loss?'W':'L')+pair(k)+pair(board.length-k);
   for(let i=k;i<board.length;i++)text+=pair(board[i]);
   prev=board;n++
 }
 flush()
}
function seedProofs(){
 if(!hasDB||!queue.size)return;
 // Keep the batch bound in rememberProof. A full history of sent
 // keys must never block a later batch of newly verified positions.
 const pending=[...queue].filter(([,entry])=>entry.board.length<225)
   .sort((a,b)=>a[1].board.length-b[1].board.length);
 if(mtHost&&hardware==='Relaxed SIMD')packStudyProofs(pending.map(x=>x[1]),send);
 else for(const [, {board,loss}]of pending)
   send('YXEDITTVDDATABASE 7 '+(loss?'87 -29500':'76 29500')+' 0 '+board.map(coord).join(' ')+' DONE');
 for(const [id]of pending){rememberRecent(registered,id,8192);imports++}
 queue.clear();evidence()
}
function cachedResult(path,entry,announce=true){
 localHits++;evidence();
 const value={s:entry.loss?'-M500':'+M500',w:entry.loss?0:1,pv:entry.pv,alts:[],d:0,t:0,n:0,vct:true,proofVersion:421,vctLoss:entry.loss};
 if(announce)say('sample',{path,value,label:'Quintet 검증 결과 재사용'});
 return value
}
async function loadProofEngine(){
 if(!Q)Q=(await WebAssembly.instantiate(await file('__QUINTET__'))).instance.exports
}
function solveTree(path,budgets,quiet=false){
 checkTurn();
 const board=base.concat(path);
 if(board.length<5||board.length>=225||!Q)return false;
 const begin=performance.now();
 let preview=null;
 try{
  new Uint8Array(Q.memory.buffer,Q.input(),225).set(board);
  for(const [depth,nodes] of budgets){
   const flag=Q.check(board.length,depth,nodes);
   if(!flag)continue;
   const buf=new Uint8Array(Q.memory.buffer,Q.output(),Q.length()),lines=[];
   let valid=true;const seen=new Set();
   for(let j=0;j<buf.length;){
     const n=buf[j++];
     if(!n||n>225||j+n>buf.length){valid=false;break}
     const line=VctProof.checkedLine(R,board,[...buf.subarray(j,j+n)]);j+=n;
     if(!line||board.length+line.length>225){valid=false;break}
     const id=line.join(',');
     if(!seen.has(id)){seen.add(id);lines.push(line)}
   }
   if(!valid||!lines.length)continue;
   if(flag===1){preview=lines;continue}
   if(flag!==2&&(flag!==3||mode==='v2'))continue;
   if(lines.some(v=>v.length%2===0||v[0]!==lines[0][0]))continue;
   if(flag===2){
     VctProof.walk(board,lines,(at,node)=>{
       if(!node.pv.length){
         R.reset();for(const m of at)if(R.place(m)!==0)return
       }
       rememberProof(at,node.loss,node.pv)
     })
   }else rememberProof(board,false,lines[0]);
   say('proof',{path,lines,checked:true,partial:flag!==2});
   return true
  }
  if(preview&&!quiet)say('proof',{path,lines:preview,checked:false,partial:true});
  return false
 }finally{proofMs+=performance.now()-begin}
}
async function tactical(path,work=150000){
 if(certified.get(base.concat(path))?.loss===false)return true;
 await loadProofEngine();
 phase('Quintet · 연속 공격과 방어 확인',path);
 return solveTree(path,[[6,Math.min(9000,work)],[12,Math.round(work*.4)],[24,work]])
}
// Check a new branch before an expensive unrestricted search. Keep this
// opportunistic pass bounded. A budget miss is never a loss.
function earlyTactic(path,board,budget){
 if(!Q||mode!=='auto'||!path.length||budget<750||board.length<9||
    proofMs>100+(performance.now()-started)*.055)return false;
 const key=VctProof.key(board);
 if(tried.has(key))return false;
 rememberRecent(tried,key,4096);
 return solveTree(path,budget>=3800?[[6,1100],[12,3600]]:[[6,750]],true)
}
function finish(reason){say('done',{reason,proofHits:localHits,proofNodes:certified.size,proofImports:imports,proofMs:Math.round(proofMs)})}
function alternatives(v){return [v,...v.alts].filter(x=>x.pv?.length)}
// Expand candidate replies. A PV is evidence for one branch, never a proof of all defences.
// Candidate ordering only. A win in three requires four stones in a
// five-cell segment after the attack. Collect pairs of empty points in
// every such segment before the move. Do not infer legality from shape.
// A validated continuation must end at the expected distance and winner.
function lastTactic(pos,rules,winner,n){
 if(!Q||n<4||n>28)return;
 let head=[];
 if(1+pos.length%2!==winner){
   const shape=responseSets.analyse(pos,rules);
   if(shape?.remaining.length!==1||!shape.excluded.every(v=>v.length===2))return;
   head.push(shape.remaining[0]);pos=pos.concat(head);n--
 }
 new Uint8Array(Q.memory.buffer,Q.input(),225).set(pos);
 const flag=Q.check(pos.length,Math.min(30,n+1),3600);
 if(flag!==2&&flag!==3)return;
 const buf=new Uint8Array(Q.memory.buffer,Q.output(),Q.length());
 let checked=0;
 for(let i=0;i<buf.length&&checked<4;){
   const size=buf[i++];
   if(!size||size+i>buf.length)return;
   const candidate=[...buf.slice(i,i+size)];i+=size;
   const trail=VctProof.checkedLine(rules,pos,candidate);
   if(!trail||trail.length>n||n-trail.length>3)continue;
   checked++;
   if(trail.length===n)return head.concat(trail);
   if(n-trail.length===2){
     const pair=lastReply(responseSets.analyse(pos.concat(trail),rules));
     if(pair)return head.concat(trail,pair)
   }
 }
}
function shortAttacks(board){
 const color=(board.length%2)+1;
 const cells=new Uint8Array(225);
 board.forEach((m,j)=>cells[m]=1+j%2);
 const table=new Map();
 function add(m,w){
   let z=table.get(m);if(!z)table.set(m,z=new Set());z.add(w)
 }
 for(let y=0;y<15;y++)for(let x=0;x<15;x++){
   for(const [dx,dy]of [[1,0],[0,1],[1,-1],[1,1]]){
     if(x+dx*4>=15||y+dy*4<0||y+dy*4>=15)continue;
     let a=-1,b=-1,j=0;
     for(;j<5;j++){
       const i=x+15*y+j*(dx+15*dy);
       if(cells[i]===color)continue;
       if(cells[i]||b>=0)break;
       if(a<0)a=i;else b=i
     }
     if(j===5&&b>=0){add(a,b);add(b,a)}
   }
 }
 return [...table].sort((a,b)=>b[1].size-a[1].size)
}
function lastReply(shape){
 if(!shape||shape.remaining.length||!shape.excluded.length||shape.excluded.some(x=>x.length!==2))return;
 // Show a legal block if possible, otherwise a nearby legal reply.
 const wins=new Set(shape.excluded.map(x=>x[1]));
 const rank=([m,w])=>wins.has(m)?0:Math.max(Math.abs(m%15-w%15),Math.abs((m/15|0)-(w/15|0)));
 return shape.excluded.reduce((u,v)=>rank(u)<=rank(v)?u:v)
}
function inThree(board,rules,winner){
 const start=()=>{
    rules.reset();
    for(const m of board)if(rules.place(m)!==0)return false;
    return true
 };
 if(board.length%2+1!==winner)return;
 if(!start())return;
 const ready=shortAttacks(board);
 for(const [a,ends]of ready){
   if(ends.size<2&&winner===1)continue;
   if(rules.probe(a)!==0)continue;
   if(ends.size===1){
     const status=rules.probe_reply(a,ends.values().next().value);
     if(![3,4,6].includes(status))continue
   }
   const reply=lastReply(responseSets.analyse(board.concat(a),rules));
   if(reply)return [a,...reply];
   if(!start())return;
 }
}
// Recover an example line only after the engine has returned a mate.
// The child, side, winner and distance must agree at every splice.
// A legal replay checks the example, not the position's game-theoretic value.
function restoreMate(base,record,get,rules){
 if(!record?.pv?.length||record.vct||record.liveOnly||record.partial||record.foreign)return;
 const isLoss=v=>v.s[0]==='-';
 const distance=v=>/^[+-]?M\d+$/.test(v?.s||'')?Number(v.s.split('M')[1]):0;
 const n=distance(record);
 if(n<=record.pv.length||n+base.length>225||Boolean(n%2)===isLoss(record))return;
 const winner=1+(base.length+Number(isLoss(record)))%2;
 const replay=route=>{
    rules.reset();
    for(const m of base)if(rules.place(m)!==0)return false;
    for(let j=0;j<route.length;j++){
      const m=route[j];
      if(!Number.isInteger(m)||m<0||m>=225)return false;
      if(rules.place(m)!==(j+1===n?winner:0))return false
    }
    return true
 };
 let pv=record.pv.slice();
 if(!replay(pv))return;
 // A shortened PV may have diverged near its tip. Search for a
 // longer continuation starting at a completed, identical position.
 if(get)for(let i=1;i<=pv.length&&pv.length<n;i++){
    const v=get(pv.slice(0,i));
    if(!v?.pv?.length||v.vct||v.liveOnly||v.partial||v.foreign||
       distance(v)!==n-i||isLoss(v)!==((n-i)%2===0)||
       i+v.pv.length<=pv.length||i+v.pv.length>n)continue;
    if(isLoss(v)&&v.alts?.some(x=>!x.s?.startsWith('-M')))continue;
    const extended=pv.slice(0,i).concat(v.pv);
    if(replay(extended))pv=extended
 }
 if(n-pv.length>3){
   for(let back=0;back<=Math.min(5,pv.length-1);back++){
     const cut=pv.length-back,need=n-cut;
     if(back>0&&!(need%2))continue;
     const head=pv.slice(0,cut);
     let tail;
     try{tail=lastTactic(base.concat(head),rules,winner,need)}catch{break}
     if(tail&&replay(head.concat(tail))){pv=head.concat(tail);break}
   }
 }else if(n-pv.length===3){
   const k=inThree(base.concat(pv),rules,winner);
   if(k)pv=pv.concat(k)
 }else if(n-pv.length===2){
   const pair=lastReply(responseSets.analyse(base.concat(pv),rules));
   if(pair)pv=pv.concat(pair)
 }else if(n-pv.length===1){
   // The most recent splice attempt may have touched the rule board.
   if(!replay(pv))return;
   for(let m=0;m<225;m++)if(rules.probe(m)===winner){pv.push(m);break}
 }
 return pv.length===n&&replay(pv)?{...record,pv}:undefined
}
// Continue beyond a truncated mate PV. Stop at a real terminal or a position
// where a new search no longer reports the same winner. Never manufacture a reply.
function extendMate(at,record,checked=false){
 if(record.vct||!isMate(record.s))return;
 const winner=(base.length+at.length+Number(val(record.s)<0))%2;
 let path=at, v=record;
 while(path.length+base.length<225){
   if(!isMate(v.s)||(base.length+path.length+Number(val(v.s)<0))%2!==winner||!v.pv.length)return;
   if(!checked){
     const complete=restoreMate(base.concat(path),v,null,R);
     if(complete){
       say('sample',{path,value:complete,label:'승리 예시를 마지막 수까지 연결'});
       return
     }
   }
   checked=false;
   const next=path.concat(v.pv);
   if(prefix(next).length!==next.length||base.length+next.length===225)return;
   path=next;
   if(certified.get(base.concat(path)))return;
   v=search(path,1800,1,'승리 예상 수순 연장')
 }
}
async function expand(root,count=5){
 const first=val(root.s)>0?[root.pv[0]]:[];
 if(prefix(first).length!==first.length)return;
 const a=search(first,3500+Math.max(0,count-5)*500,count,'방어 후보 비교');
 const list=alternatives(a);
 for(const r of list){
   const next=first.concat(r.pv[0]);if(prefix(next).length!==next.length)continue;
   const answer=search(next,3200,1,'대응별 후속 수순');
   if(val(answer.s)>0&&!await tactical(next,40000))extendMate(next,answer)
 }
 say('coverage',{count:list.length,path:first});
}
// D4-invariant pairwise move ordering network. Values are not game evaluations.
function buildPrior(w){
 const ray=[];
 for(let p=0;p<225;p++){
  const list=[];
  for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
   const a=[];
   for(let j=-5;j<=5;j++)if(j){
    const x=p%15+dx*j,y=Math.floor(p/15)+dy*j;
    a.push(x<0||x>=15||y<0||y>=15?225:y*15+x)
   }
   list.push(a,a.slice().reverse())
  }
  ray.push(list)
 }
 const W=w['line.weight'],B=w['line.bias'],U=w['hidden.weight'],b=w['hidden.bias'],out=w['policy.weight'];
 const v=new Float32Array(65),tmp=new Float32Array(32),features=new Int32Array(10);
 const score=(a,m,side,head)=>{
  v.fill(0);v[64]=side;
  const lines=ray[m];
  for(let r=0;r<8;r++){
   const cells=lines[r];let n=0;
   for(let k=0;k<10;k++){
     let z=a[cells[k]];
     if(z)features[n++]=k*3+(z===3?2:z===1+side?0:1)
   }
   for(let h=0;h<32;h++){
    let y=B[h];
    for(let k=0;k<n;k++)y+=W[30*h+features[k]];
    if(!(r&1))tmp[h]=Math.max(0,y);
    else{
     const q=(tmp[h]+Math.max(0,y))*.5;
     v[h]+=q;v[32+h]=Math.max(v[32+h],q)
    }
   }
  }
  let s=0;
  for(let h=0;h<32;h++){
   let y=b[h];for(let j=0;j<65;j++)y+=U[65*h+j]*v[j];
   s+=Math.max(y,0)*out[head*32+h]
  }
  return s
 };
 return (seq,head=0)=>{
   const a=new Uint8Array(226);a[225]=3;seq.forEach((m,j)=>a[m]=1+j%2);
   const result=[];
   for(let m=0;m<225;m++)if(!a[m]){
     const s=score(a,m,seq.length%2,head);
     result.push({m,s})
   }
   result.sort((x,y)=>y.s-x.s);return result
 }
}
const orderStudy=buildPrior({"line.weight":[0.162593,-0.080011,-0.012436,0.151545,0.361011,-0.105336,-0.575515,0.19493,0.129317,-0.134651,-0.071786,0.175181,0.030612,0.417839,0.139282,-0.361523,0.19847,0.266182,-0.312442,0.469972,0.010223,-0.101277,0.206233,-0.07669,0.022886,-0.081972,-0.240288,0.040539,0.018693,0.164693,0.281601,0.046256,-0.021034,0.471476,-0.149222,-0.010997,0.068229,0.131609,0.30259,-0.433949,-0.135019,0.033016,-0.165977,-0.133428,0.111014,-0.37414,0.118253,0.030434,0.107919,0.274909,0.062945,-0.198294,0.187749,0.025901,0.225502,0.284076,0.070556,-0.25324,-0.18312,0.123813,0.066466,-0.087229,-0.070046,0.012028,-0.185598,0.014371,-0.16135,-0.419082,-0.368564,0.087688,-0.167074,0.177416,-0.194626,-0.372749,-0.197624,0.263954,-0.382254,0.335214,-0.353855,0.266441,0.180583,0.009311,0.033471,-0.036975,0.043035,-0.036418,0.017623,-0.515264,0.310537,0.033251,-0.092654,-0.164377,-0.219901,-0.22835,0.149665,0.112606,-0.25721,0.14646,-0.04951,-0.003704,0.081099,-0.120564,-0.043631,0.032578,0.083875,0.131623,0.060818,0.030284,-0.041259,0.149555,0.037777,0.196114,0.059184,0.219026,0.301253,0.60272,0.154753,0.365796,-0.180525,-0.021992,0.605149,-0.423799,0.075072,0.123053,-0.07583,0.001327,0.083883,0.22779,-0.06901,0.160761,-0.101327,0.087531,-0.087512,0.088713,-0.087182,0.24977,-0.17692,-0.018526,-0.037129,-0.105834,-0.15877,0.027228,0.312186,-0.045172,0.278679,0.009116,0.095885,0.02879,-0.121736,-0.155033,0.27917,-0.083819,-0.063515,-0.373032,0.290069,0.378886,-0.16034,-0.090796,-0.257754,-0.072043,-0.145307,-0.16067,-0.481997,-0.248645,-0.053393,-0.162902,0.008864,0.135905,-0.716658,-0.020928,0.028393,-0.495517,0.02019,-0.022046,-0.234331,0.11053,0.178386,-0.184582,-0.179951,0.19629,0.051659,0.035352,-0.129078,-0.136,0.016113,0.065129,-0.014311,0.058687,-0.112924,-0.203769,0.144023,0.138322,-0.317757,0.202208,0.28554,-0.292169,0.209225,-0.159444,-0.355885,0.14332,-0.045429,0.162708,0.228296,0.227986,0.461373,-0.167991,-0.143941,0.255161,0.023535,0.312497,0.257323,-0.365315,-0.032314,-0.530393,0.177975,-0.068389,0.153248,0.165022,0.165288,-0.421001,0.070613,0.076998,-0.221901,-0.275361,0.214546,0.278107,-0.028382,-0.156624,0.364933,-0.226924,-0.077295,0.264878,-0.513315,-0.449287,0.352217,0.046878,-0.054433,0.239741,-0.153686,-0.146702,-0.055543,-0.00298,-0.096866,0.155734,-0.000582,0.034053,-0.030479,0.040116,-0.505005,-0.281773,0.224392,-0.029907,-0.276731,0.242254,-0.247562,-0.128103,-0.026345,-0.162159,-0.040924,-0.031256,-0.738204,-0.415414,0.436155,0.063436,-0.477252,-0.017656,-0.255388,-0.282194,0.072508,-0.078144,-0.171231,0.291602,-0.022903,0.02432,-0.576461,0.085435,-0.048226,0.346725,0.044114,-0.185557,0.129083,0.040769,-0.284767,-0.198905,0.138817,-0.178525,0.313017,0.010604,-0.164754,0.117009,0.197695,0.394827,-0.337929,-0.117461,0.151454,-0.067014,0.092049,0.103728,0.09708,-0.091174,-0.078004,0.228572,0.002443,0.102492,0.022783,0.208827,0.147284,-0.073623,0.046347,0.058446,-0.076064,-0.142047,0.187011,-0.252546,-0.054855,0.239514,-0.404844,-0.099092,-0.136172,-0.219982,0.108147,0.180253,-0.116942,0.149514,-0.092167,0.007505,0.038484,-0.01155,0.374253,0.173447,0.257013,-0.018895,-0.04621,-0.023671,0.236455,0.110958,-0.553499,0.016017,0.109872,-0.302209,0.267432,0.039241,-0.257463,0.315404,0.121037,0.020778,0.391226,0.122012,0.150975,0.315539,-0.144422,-0.132335,-0.025625,-0.288236,0.049844,0.462662,0.309835,-0.12895,0.284497,-0.063487,0.523948,-0.230204,0.20515,-0.056768,0.256267,0.119247,0.176334,0.132662,0.143512,0.080095,-0.229497,0.041112,-0.051572,0.389144,0.174615,-0.094038,0.136133,0.100826,-0.109065,0.31678,-0.337899,-0.009782,-0.197964,-0.173693,-0.003406,0.097448,0.077179,0.288303,0.255601,-0.0135,-0.269721,0.055316,-0.103469,-0.332525,-0.085176,-0.041302,0.115019,-0.402282,-0.185203,0.273222,-0.478672,-0.039925,-0.577112,-0.028663,-0.562383,-0.315989,0.19917,0.058251,-0.51224,0.212369,0.266831,-0.389037,0.323176,-0.075681,0.071979,-0.1117,-0.187773,0.066869,-0.177458,0.036302,0.314655,-0.307011,-0.19744,-0.314589,-0.396461,0.046344,-0.570198,-0.333008,-0.014739,0.077056,0.011896,-0.066879,0.186853,-0.338098,-0.125169,0.189148,-0.054059,0.162871,0.046531,0.172557,-0.012068,-0.260153,0.086163,0.074944,0.275293,0.313056,0.197946,0.323309,0.275524,0.108637,0.360047,-0.23462,-0.219194,-0.206601,0.231794,-0.248386,-0.165053,0.199781,0.093147,0.112844,-0.067487,-0.457325,0.184024,0.099561,-0.13174,0.457922,-0.171687,0.237792,0.160031,0.105811,-0.149956,-0.478767,0.077118,-0.370923,0.197877,-0.468828,0.130702,-0.050027,-0.087754,-0.03717,-0.220355,-0.234146,0.138805,-0.017774,0.237306,0.04116,-0.067883,0.294868,0.168191,0.172189,0.209251,-0.041158,-0.003122,0.295551,0.1235,0.296367,0.142553,0.09384,0.192345,0.045508,0.119109,0.370772,0.087447,0.166613,0.457298,0.191884,0.014285,0.025265,0.045189,0.204115,-0.375066,-0.004946,0.234308,0.206647,-0.071736,0.000909,0.010674,-0.302992,0.022674,-0.171923,0.009416,-0.271824,-0.622687,-0.071396,-0.331184,-0.367183,-0.26859,0.176996,-0.592346,-0.00192,-0.015251,-0.096405,0.231897,0.143098,0.155915,-0.18395,0.119171,-0.180121,-0.119632,0.078941,-0.230007,0.355762,-0.012973,-0.377863,-0.090979,-0.017161,-0.435301,0.079891,0.156203,-0.028651,0.31622,0.221691,-0.319347,0.229211,0.154304,-0.248503,0.272537,-0.32363,-0.16188,0.065962,-0.115352,-0.360562,0.023197,-0.149165,-0.085495,-0.008939,-0.129906,0.165235,-0.051136,-0.019313,0.341998,0.072325,0.171645,0.128001,0.048764,-0.113785,-0.155583,0.212546,-0.289322,0.034717,-0.318849,0.125135,0.075934,0.065144,0.205202,0.261608,-0.063882,-0.144094,0.423883,-0.485167,-0.087577,0.181202,0.196756,0.0507,0.11802,-0.229234,-0.315852,-0.199405,-0.009935,-0.07861,-0.157663,-0.499546,0.008277,-0.477756,-0.363607,-0.342399,-0.327287,0.105829,0.075162,-0.373762,0.132374,0.221227,-0.464399,0.259744,-0.217353,0.397637,0.264116,0.0914,0.219752,-0.065518,0.14127,0.098613,-0.121158,-0.323301,-0.2984,0.136218,0.152902,0.022536,-0.059386,-0.18898,0.232546,0.042369,0.173602,-0.269433,0.171911,0.289405,0.089503,0.232061,-0.158957,0.062907,0.038977,0.087192,-0.016635,-0.089434,0.149109,0.081863,-0.097559,0.012808,0.105558,0.07214,-0.04729,-0.018247,0.176748,0.032308,-0.197237,0.169181,0.148475,0.048206,0.074785,0.011509,-0.168765,0.10419,-0.253369,0.001315,0.101,-0.330413,0.158862,-0.434256,0.065392,0.371234,-0.182343,0.200262,-0.314908,0.207622,-0.098609,0.301697,0.073313,0.055797,0.199869,-0.354696,0.241675,-0.168434,0.131729,0.042953,-0.166477,0.124492,0.007472,0.204079,-0.053131,0.035888,0.100849,0.183595,-0.039419,-0.352471,0.233702,0.150785,-0.026925,-0.036754,0.198591,0.181315,-0.590356,0.184846,0.217223,-0.513643,-0.052953,-0.413123,0.009359,0.431736,0.073115,0.085282,0.143656,-0.325074,-0.346839,0.08197,0.043461,0.034152,-0.08901,-0.041779,0.116157,-0.309524,-0.177823,-0.034607,0.062247,0.274654,-0.292355,-0.048465,-0.184357,0.002733,0.222749,-0.033344,-0.076101,-0.081014,0.218688,0.251004,-0.002004,-0.167274,0.024675,-0.015536,0.131832,-0.150167,-0.103824,0.175117,0.255804,-0.485601,-0.252194,0.199281,-0.071332,-0.420878,0.152366,0.117422,-0.259578,0.116363,-0.279807,0.277735,0.188493,-0.006523,0.121184,-0.246778,0.10087,0.256114,-0.23455,-0.035558,0.148894,-0.517679,-0.5595,0.371067,-0.396653,0.058213,0.341085,-0.827129,-0.008937,-0.051482,-0.31791,-0.089124,0.035804,0.215449,-0.208262,0.007886,0.023374,0.110405,-0.161362,-0.014358,-0.052932,0.11301,-0.36225,-0.050585,0.319663,-0.544698,0.0032,0.3688,-0.719507,0.08902,0.331877,-0.597856,-0.588681,0.318573,-0.059247,-0.01605,0.110932,-0.117189,0.106157,0.107468,0.181906,-0.198884,-0.137264,0.079229,0.05774,0.238176,0.019788,-0.025372,-0.228677,-0.167787,0.163636,0.162905,-0.148817,-0.057291,0.273497,0.316555,-0.150403,-0.045667,0.219537,0.000979,0.227375,-0.384635,-0.100716,0.062618,-0.158326,-0.086705,0.179954,0.0854,-0.019948,-0.487629,-0.170077,-0.124059,0.282688,-0.207999,-0.193885,-0.013453,-0.188035,-0.120631,0.056926,-0.142078,0.08905,-0.394485,0.073651,-0.117266,-0.475035,0.072072,0.091427,-0.559829,0.196813,-0.118902,-0.093068,0.304613,-0.255524,0.079921,0.369551,0.080889,-0.243737,0.030774,0.133618,0.330811,0.108651,-0.293315,-0.186899,-0.316074,0.062928,0.000791,-0.035677,-0.04542,-0.17367,0.139678,-0.168362,0.26401,-0.281321,0.156622,0.180871,-0.286952,0.215071,0.27142,-0.14329,0.012298,-0.406222,0.232896,-0.052938,0.057568,-0.345286,0.288946,-0.174101,-0.33571,-0.327303,-0.056286,0.042765,-0.068961,0.052002,0.344766,0.049502,-0.2747,0.100717,0.007819,0.200911,-0.657017,-0.180001,0.049556,-0.057699,0.098563,0.266328,-0.015517,-0.218484,-0.058554,-0.651281,-0.037202,0.106439,-0.136545,0.074722,0.155965,0.2339,0.324701,0.100463,-0.044098,0.048925,-0.173589,0.043401,0.014313,-0.017177,-0.015994,-0.242087,-0.048129,0.434509,-0.011347,0.363456,-0.246663,0.122052,0.119469,0.247576,0.093092,0.259005,-0.208433,-0.047374,-0.044052,-0.069671,0.294485,0.109436,0.225734,0.092585,0.103664,-0.406291,0.057197,-0.476879,-0.309933,0.037615,0.079858,-0.204679,0.08991,0.178339,-0.024332,0.293723,-0.104116,0.337785,0.054893],"line.bias":[-0.092305,-0.133634,0.059992,-0.136061,-0.008055,0.012726,-0.229762,-0.032688,0.349648,-0.2132,0.008587,-0.282668,0.004832,0.038923,-0.03822,0.078254,-0.04795,0.347881,0.014314,-0.213476,0.286509,0.188881,-0.150231,-0.301177,-0.213261,-0.161871,-0.292094,0.253257,-0.202566,0.213147,-0.142044,0.193641],"hidden.weight":[0.077327,-0.090763,0.048983,-0.114857,0.002719,0.061967,-0.210555,-0.0593,-0.028159,0.354275,0.096264,0.10195,0.074641,-0.506658,0.293111,-0.178993,0.201297,0.008493,-0.14087,0.032169,0.188904,0.059683,0.408302,0.069169,0.278802,-0.023845,-0.085238,0.125107,-0.25198,0.184633,0.322026,0.149494,0.243982,-0.034454,0.103143,0.380422,0.224239,-0.233561,-0.294578,-0.245949,-0.370174,0.313136,-0.133761,-0.286807,-0.026865,-0.233136,-0.049021,-0.30476,0.335702,-0.034413,-0.175821,-0.094731,0.158927,-0.220299,0.293501,0.443837,0.204876,-0.023858,-0.494302,0.093569,-0.250198,-0.241554,0.32882,0.348074,0.079814,-0.10514,0.024942,0.052672,0.259193,0.356372,-0.204592,-0.411294,0.05569,-0.451692,-0.09485,-0.071541,-0.110115,0.195152,-0.373033,0.089955,0.120448,0.019841,-0.042143,-0.288482,0.133075,0.055847,0.175732,0.005172,0.070763,0.338563,0.010341,-0.169457,-0.092249,-0.752872,0.08475,-0.338197,0.200202,-0.431493,0.317483,0.270138,0.145035,0.305756,0.279199,0.018179,-0.082348,0.072939,-0.040962,0.096101,-0.270187,0.266564,-0.001239,0.327878,-0.277569,0.237939,-0.199509,-0.301776,0.390636,-0.222477,0.024701,0.152673,-0.16084,0.247752,-0.236163,-0.070837,-0.568936,-0.650801,0.171202,-0.09467,0.055359,-0.716001,0.019822,0.068263,0.151264,0.137094,-0.01108,-0.065123,-0.009796,-0.06954,0.131204,-0.172415,-0.06199,-0.10412,0.033208,0.031218,-0.051515,0.271831,-0.112103,0.231224,0.187749,-0.028963,0.474827,-0.051334,-0.123266,0.041324,0.127992,0.030062,0.155876,0.174319,0.323136,-0.021626,-0.305223,0.182084,-0.36098,0.504319,0.520779,-0.033282,0.006079,0.330991,0.31931,-0.203713,0.401313,-0.146212,-0.136475,0.156026,0.30852,0.141189,0.215505,-0.074825,0.267102,-0.364163,0.094831,0.351085,-0.246087,0.032363,0.071158,-0.22779,0.227712,-0.021581,0.181542,-0.076216,-0.117656,0.486777,-0.210557,-0.241031,-0.069395,0.115284,-0.079576,-0.175821,0.087383,0.136185,0.090213,0.081283,0.245856,-0.046519,-0.012089,0.190902,0.048893,0.055825,0.110198,0.042922,-0.033089,0.136934,-0.057297,-0.212147,0.191815,-0.43172,0.116629,0.136571,-0.069105,-0.18631,-0.017912,-0.05078,-0.279498,0.06767,0.073206,0.204836,-0.001459,0.10568,-0.183731,-0.568879,0.170862,0.154587,-0.167644,-0.129804,0.446105,-0.172792,0.050229,0.300998,0.12952,-0.377555,-0.063967,-0.289893,0.336838,-0.156575,0.531585,0.049442,0.050587,0.527536,0.165847,0.008043,0.129829,-0.214694,0.216531,0.050405,0.256716,0.380979,-0.316115,0.046759,0.305072,0.453776,-0.006309,0.292966,0.061141,0.062838,-0.226313,-0.042292,0.364679,-0.041067,0.163462,-0.220973,0.069974,-0.02424,-0.167682,0.497414,-0.310868,0.029124,0.032123,0.206228,0.373173,0.094715,0.086187,0.034305,-0.438862,-0.127812,-0.249514,0.1997,0.090394,-0.447941,0.320208,-0.154524,-0.224702,0.01791,-0.063412,0.460297,0.062784,-0.249083,-0.218271,0.177291,0.620261,0.338259,0.661488,-0.182866,0.114037,0.520268,0.271623,0.496855,-0.055077,0.013452,0.129075,0.13999,0.215761,0.170307,-0.119084,0.174772,-0.277742,-0.443312,-0.087219,0.161732,0.357347,-0.522002,0.360983,0.32455,-0.157372,-0.427527,-0.432577,-0.069903,0.008754,-0.043145,-0.165735,0.040778,-0.110526,-0.151091,-0.015092,-0.144093,-0.089179,-0.144941,-0.02647,-0.114749,-0.127873,-0.069284,-0.125838,-0.007038,-0.048438,-0.055594,-0.099974,0.022139,-0.145135,-0.032435,-0.050229,-0.036255,0.001252,-0.103738,-0.142443,-0.010493,-0.12095,-0.105375,-0.039237,-0.141972,-0.107759,0.021781,-0.028138,-0.172506,-0.060334,0.00891,0.034126,0.003341,0.032656,-0.151424,-0.108321,-0.013102,-0.027169,-0.070524,-0.070326,-0.172295,-0.096223,-0.034178,0.002818,-0.057934,-0.107832,0.039875,-0.076211,-0.110525,0.000237,-0.105589,-0.15267,0.020846,-0.15105,-0.083073,-0.079265,-0.088194,-0.009364,0.003657,-0.116916,0.089882,0.134728,0.036337,0.016487,0.264523,0.068905,0.048149,0.228253,0.184424,0.142667,0.28225,0.131134,-0.058119,0.008329,-0.044945,-0.232238,0.179522,-0.269235,-0.03522,0.141391,-0.061026,-0.094939,0.001973,-0.097627,-0.267372,0.080879,0.020337,0.118945,-0.004346,0.231387,-0.274968,-0.593007,0.027709,0.086603,-0.12774,-0.076211,0.37835,-0.196332,-0.015325,0.206248,0.062319,-0.251502,0.011349,-0.322045,0.409953,-0.135854,0.424673,0.039438,0.013757,0.444988,0.280871,-0.036664,0.17283,-0.244603,0.05434,0.045495,0.20102,0.282152,-0.314709,0.03421,0.380351,0.049932,-0.047602,-0.08803,-0.096058,-0.112215,0.055737,-0.027853,-0.110024,-0.082661,-0.116032,-0.06689,0.002469,-0.132235,-0.03311,-0.004587,-0.115515,0.053319,-0.009777,-0.115209,-0.041519,0.049171,0.068317,-0.127663,-0.066653,-0.023254,-0.124283,0.077261,0.01636,0.04763,-0.071457,0.020813,-0.096867,-0.124193,-0.097271,-0.069096,-0.062742,-0.06856,-0.100665,-0.022074,-0.079319,-0.062591,-0.0609,-0.062479,-0.017694,0.005649,0.043065,-0.122256,-0.067832,0.010328,-0.125829,-0.127858,0.045134,1.1e-05,-0.126669,0.011313,-0.022798,-0.112203,-0.076128,0.008643,0.058599,-0.025267,0.058724,0.028141,0.034904,0.020538,-0.062248,-0.101537,-0.1226,-0.030629,-0.108084,0.07682,0.074817,0.048891,-0.11706,-0.013027,-0.045301,-0.068111,0.082682,-0.042007,-0.092793,-0.018651,-0.05455,0.06491,-0.114614,-0.068706,-0.12004,-0.090022,0.023264,-0.111108,-0.05876,0.059953,-0.087736,-0.080863,0.021543,-0.00279,-0.055321,0.06684,-0.033103,-0.042927,-0.078695,-0.076063,0.019428,0.080702,-0.074137,-0.041944,-0.049465,-0.056155,-0.034977,-0.023504,0.076125,-0.129952,-0.071755,-0.024587,-0.102376,0.069262,-0.053691,-0.005721,-0.126128,0.04158,0.084081,-0.009602,0.009092,-0.005613,-0.057647,0.056708,-0.108322,0.048843,0.039159,-0.113867,0.002028,-0.072269,-0.073279,-0.116949,-0.015127,-0.069968,0.14007,0.126354,0.015293,0.078249,0.216207,-0.015273,0.032742,0.040687,0.004069,0.146846,0.121262,-0.069835,-0.01398,-0.021844,-0.068858,0.174569,0.068962,0.096041,0.115324,-0.003249,-0.127712,-0.123742,-0.049042,0.043941,0.004177,0.21434,-0.057001,0.071331,-0.02809,-0.04857,-0.027554,0.089102,-0.056172,0.103838,-0.013485,0.176435,0.015568,0.13264,0.009968,-0.02184,-0.002394,-0.024903,-0.076005,-0.063528,-0.184473,0.015321,0.05004,-0.05212,0.204196,0.063293,-0.103131,-0.009668,-0.034959,-0.048831,0.037621,-0.048213,0.145604,-0.011676,-0.057027,-0.018754,0.29932,0.051145,0.023377,0.049593,0.043013,-0.069328,-0.030253,0.07673,0.02814,-0.093198,-0.058199,-0.058552,0.059976,0.043361,-0.015999,-0.063392,-0.028238,-0.130949,-0.078145,0.021718,-0.082617,0.038763,-0.119923,0.032755,0.053644,0.028057,0.010192,0.026303,0.002115,0.071068,0.061363,0.034333,-0.055975,-0.036324,-0.13179,-0.109558,0.000195,0.048315,0.049198,0.069634,0.030042,0.011064,-0.022614,-0.115501,-0.089479,-0.032363,-0.088613,-0.021064,-0.060932,-0.004253,-0.043193,0.017092,-0.017703,0.054295,-0.068453,0.040932,0.073457,-0.038298,-0.121486,-0.122574,-0.08528,-0.051982,-0.06365,-0.030636,-0.020117,0.036058,-0.26082,-0.186703,-0.065986,-0.201412,-0.190007,-0.03441,-0.666181,0.029517,0.153397,-0.092724,0.026438,-0.213498,0.031459,-0.681025,0.062934,-0.080096,-0.056037,0.185917,0.046153,0.040008,0.304895,0.096267,0.101246,0.009325,0.14653,-0.026103,-0.086118,0.131874,-0.05362,0.294302,0.16042,0.25582,-0.255523,-0.07546,0.286838,-0.056192,0.144532,-0.101394,-0.496303,-0.298837,-0.174905,0.094102,-0.241997,-0.257288,0.148663,-0.300752,-0.143376,-0.346408,0.055867,-0.06578,-0.034118,-0.106982,0.006246,-0.058842,-0.028098,0.046042,0.230976,-0.04887,-0.421304,-0.103091,-0.198152,0.076499,0.080339,0.290544,0.597616,-0.061111,-0.025334,-0.110074,0.013193,-0.059594,0.024894,0.024584,-0.015992,-0.007178,-0.054593,-0.062991,0.00075,-0.113205,-0.046162,0.031331,0.057715,-0.002062,-0.124973,0.084087,0.042613,-0.030184,-0.102848,0.051379,-0.004399,-0.043372,-0.052572,0.007078,-0.105607,-0.125513,-0.118272,0.071408,-0.053886,-0.04742,0.033106,0.055104,0.014827,-0.115529,0.056936,-0.016742,-0.104442,-0.015858,-0.104654,0.040898,-0.0908,0.05278,-0.01184,0.086073,-0.087738,-0.079145,-0.018737,-0.066934,0.044258,0.081498,0.018475,-0.084387,0.018348,0.068348,0.124946,-0.106003,0.070153,-0.115532,-0.128052,0.004222,0.032149,0.053048,0.019447,-0.107831,0.040443,-0.071276,0.16323,-0.014327,-0.175793,-0.121597,0.290359,0.00313,-0.063437,-0.108142,0.069763,-0.210504,0.350462,-0.186766,-0.130174,0.052321,-0.167365,-0.105821,-0.045941,0.016625,0.269551,0.086285,0.345358,-0.35263,-0.375875,0.268367,-0.432992,0.207265,0.367773,-0.004162,0.156252,-0.18009,0.013435,0.490587,0.514133,-0.334171,-0.237944,-0.252002,0.102634,0.191015,-0.136036,-0.32392,0.008674,-0.06967,-0.06292,-0.270911,0.198146,-0.067178,-0.245537,-0.401519,0.055973,-0.056758,0.405075,0.448213,0.365832,-0.147622,-0.566106,0.227146,-0.34076,-0.218273,0.246028,0.277301,-0.126306,0.138486,0.12301,-0.083718,0.070713,0.189421,0.202563,-0.02302,-0.188144,-0.027743,0.25904,-0.171915,0.268132,0.177887,-0.382854,0.092496,0.028146,0.139361,-0.117071,-0.221761,-0.348829,-0.279115,0.214436,-0.045234,0.140467,0.110453,-0.679164,-0.637629,0.190878,-0.372791,-0.191792,0.492286,-0.032219,0.366081,0.023501,-0.572214,0.417255,0.291745,-0.461683,-0.358128,-0.446916,-0.224599,0.151234,-0.560585,-0.194069,-0.163543,-0.194915,-0.266362,0.030262,0.07704,0.231374,-0.170701,-0.481972,0.316999,0.229609,-0.006388,0.697505,-0.031794,-0.531477,-0.738235,0.219415,-0.300452,-0.699477,0.519782,0.404629,0.211385,-0.172163,0.042243,0.141266,0.1539,-0.162608,0.080447,-0.091591,-0.051052,-0.103738,-0.211489,-0.01503,-0.095378,0.032991,0.154659,-0.012471,0.188608,-0.085107,0.20385,0.232604,-0.015238,0.332063,0.115478,-0.089781,0.008808,0.133207,0.092712,0.256473,0.229158,0.230315,-0.087795,-0.269264,0.123103,-0.289626,0.459968,0.39406,-0.084393,-0.018526,0.346091,0.203284,-0.118617,0.299359,-0.191519,-0.088072,0.086136,0.32817,0.18085,0.328524,-0.159995,0.195512,-0.225593,0.030638,0.222923,-0.408626,0.095296,0.004944,-0.242661,0.122222,0.095875,0.492095,-0.210712,0.040651,0.444574,-0.170926,-0.400173,-0.192447,-0.065822,-0.012337,0.035568,0.063159,0.014031,-0.019081,-0.066056,-0.083645,-0.078586,-0.081724,-0.112958,-0.096034,-0.004675,-0.00819,-0.094545,-0.106573,-0.12043,0.021317,-0.048431,0.000823,-0.059885,0.084097,0.020164,-0.117669,0.011016,0.076831,-0.023534,0.058606,-0.053937,0.066227,-0.091509,-0.076623,-0.016871,0.062244,-0.045875,-0.012638,0.080934,0.025494,-0.098909,-0.084175,0.051662,0.052309,0.051256,-0.094751,-0.04052,-0.014261,-0.059332,0.079314,-0.012894,-0.119022,0.015852,0.054101,-0.125479,0.048136,0.005761,-0.01264,-0.057792,0.000822,-0.060104,-0.052751,-0.100827,0.009278,0.028644,0.033751,-0.089356,0.192745,0.033952,-0.035492,0.053993,0.317396,0.013043,-0.076766,0.111972,0.122253,0.110613,-0.047072,0.075091,0.044634,-0.301388,0.343922,-0.052796,-0.07314,-0.020424,-0.135827,0.011383,-0.165068,0.144659,0.199535,0.08797,0.285182,-0.308972,-0.34808,0.175682,-0.429509,0.278353,0.371823,-0.08041,0.321394,-0.188693,-0.11405,0.450551,0.406975,-0.4025,-0.399773,-0.310871,-0.17392,0.272623,-0.388416,-0.403163,0.021556,-0.070253,-0.083403,-0.330604,0.205975,-0.005843,-0.234209,-0.194978,0.044838,-0.163393,0.205796,0.384964,0.194043,-0.346376,-0.719528,0.230443,-0.538468,-0.234692,0.359349,0.231495,-0.008379,-0.046437,0.006784,-0.119241,0.05965,-0.110422,-0.054208,-0.060345,-0.049006,-0.047251,0.073896,-0.050009,-0.110776,-0.097171,-0.07675,0.016632,-0.02516,0.007663,-0.03631,-0.104001,0.008864,-0.076082,-0.108764,-0.055084,0.075795,0.030064,0.021514,0.037306,-0.078172,0.037578,-0.01308,-0.022932,0.001886,0.021331,-0.041594,-0.078844,-0.002767,-0.061483,0.077862,2.9e-05,0.006135,-0.102602,-0.087681,-0.001449,-0.046117,-0.020842,-0.087778,0.046668,-0.124956,-0.032709,-0.105152,-0.0781,0.025177,-0.121707,-0.077581,-0.016629,-0.062506,-0.041409,0.055853,0.009785,-0.048842,0.060592,-0.000833,-0.021088,0.036849,0.081444,-0.033699,0.153817,0.060951,0.115358,-0.191267,0.070468,0.116964,0.070696,0.147256,-0.273943,0.147216,0.098473,0.033838,0.618769,-0.27985,0.281568,0.102815,0.02448,0.188761,-0.012631,0.001447,0.124327,-0.457564,-0.211551,-0.202933,0.201245,0.101012,-0.061078,0.209231,-0.237172,-0.225282,-0.058798,-0.181569,0.240968,0.124913,-0.133306,-0.249495,0.341277,0.329505,0.268433,0.506408,-0.158573,0.178921,0.419541,0.25393,0.325981,0.182043,0.367525,-0.191021,0.005683,0.277699,0.165897,-0.211352,0.409613,-0.219389,-0.534873,-0.262043,0.220529,0.426413,-0.177415,0.309355,0.40158,-0.243965,-0.258575,0.2164,-0.092918,-0.010802,-0.041634,-0.136952,-0.103978,0.036552,-0.043058,0.010836,0.033979,0.000295,-0.054146,0.049928,-0.023497,-0.127393,-0.083177,0.063813,-0.038674,-0.076046,-0.047241,-0.009814,-0.06971,-0.136258,0.084333,-0.049752,-0.120463,-0.061764,-0.036924,-0.033826,0.027191,-0.015725,-0.014555,-0.056431,-0.018844,0.032922,-0.126517,-0.004763,-0.003882,0.007356,0.049415,-0.056196,0.008948,-0.079993,-0.075496,-0.102539,-0.125676,-0.129904,-0.03515,0.039769,-0.027213,-0.121242,-0.026685,-0.095966,-0.006569,-0.118508,0.039688,-0.014309,0.031351,0.051637,-0.072141,-0.003482,-0.056397,0.009875,-0.110798,-0.018663,0.073136,-0.368721,-0.196301,0.255089,-0.100771,-0.038015,0.033276,-0.018633,0.426875,0.23479,-0.757177,0.257536,-0.393998,-0.205109,0.44145,-0.129297,0.174973,-0.088638,0.023112,0.120369,0.336521,0.308002,0.004444,-0.34551,-0.302569,0.135277,0.603028,0.642043,-0.08992,0.045855,0.113331,-0.584253,0.176508,-0.486964,0.096056,0.192736,-0.374563,-0.552543,0.414895,0.091453,0.867028,0.603964,-0.657887,0.381775,0.148839,0.117661,0.137819,-0.108259,0.159879,0.021118,0.051046,-0.339841,0.635613,-0.123961,0.089895,-0.136038,-0.566067,-0.025502,0.656383,0.98627,-0.187604,-0.135763,0.432198,-0.270032,-0.246176,-1.075689,-0.074559,-0.020512,0.254173,-0.20874,-0.022901,0.022295,-0.383595,-0.009237,0.193137,0.061541,0.035686,-0.232919,0.106133,-0.290105,0.300382,-0.049825,-0.074285,0.000964,-0.010797,0.074858,0.260172,0.087137,0.179106,0.012708,0.448952,-0.041774,0.074086,0.212527,-0.19699,0.243128,0.225776,-0.035111,0.165987,-0.056838,0.395989,0.184359,0.266147,-0.02833,-0.282708,-0.418943,-0.23012,0.120584,-0.227965,-0.35158,0.085874,-0.14773,-0.116376,-0.520051,0.056267,-0.140375,-0.01346,-0.145559,-0.15357,-0.383311,0.250972,0.188663,0.3128,-0.043085,-0.456737,0.103835,-0.250314,-0.157705,0.20451,0.161377,0.276718,0.206255,0.124702,-0.290124,0.126065,-0.099617,-0.027341,0.34408,0.1233,-0.025711,-0.256922,-0.035835,0.302247,0.028152,0.649982,-0.368057,0.19333,0.156075,0.110747,0.264083,0.093582,-0.17339,-0.111213,-0.381665,-0.204427,-0.435563,0.098861,0.033312,-0.284162,0.283701,-0.059845,-0.152398,-0.389633,0.21719,-0.036594,-0.165627,0.018659,-0.154466,0.139229,0.235652,0.27958,0.285223,-0.208983,0.172835,0.772569,0.067711,0.525536,-0.052958,0.319757,-0.088912,0.229553,0.471793,0.192409,0.028087,0.099106,-0.034939,-0.562739,-0.431144,0.220916,0.373675,-0.149433,0.55413,0.263661,-0.043307,-0.474487,0.498234,0.057288,0.099167,-0.044796,-0.038618,-0.06207,0.105572,0.010792,0.040925,-0.064137,0.032985,0.019384,0.014439,0.019768,0.059624,-0.010514,-0.07479,-0.026818,-0.05875,0.048101,-0.006361,-0.03749,-0.06088,-0.032322,-0.068516,-0.105359,-0.026932,0.013501,0.017964,-0.000806,0.026342,0.043365,-0.068737,-0.036743,0.019604,-0.054463,0.029814,-0.08703,-0.005366,0.065138,-0.009285,0.1056,-0.027645,-0.009327,-0.088185,0.006115,-0.001127,-0.063905,0.016762,-0.034514,-0.000413,-0.072773,0.015149,-0.009223,0.098791,-0.034134,0.021347,-0.075911,0.010292,0.090819,-0.083852,0.084606,-0.095426,0.020669,-0.066906,-0.048535,0.015674,0.011103,-0.066967,0.052555,0.083992,0.104968,0.045573,0.280589,0.0357,-0.035044,0.097116,0.181278,0.111171,0.333367,-0.01109,0.110591,0.11018,0.003381,-0.265468,0.018987,-0.36142,0.03119,0.150303,-0.075565,-0.341786,0.055339,-0.006742,-0.242166,0.022861,0.016051,-0.060524,-0.037118,0.149652,-0.354196,-0.595041,-0.074796,0.095046,-0.102974,-0.094934,0.500133,-0.05487,0.058834,0.332247,0.200727,-0.239246,0.067658,-0.180913,0.327168,-0.425802,0.42194,-0.017,0.040183,0.468358,0.34716,0.007942,0.095733,-0.203509,0.229575,0.041352,0.110255,0.450101,-0.200779,-0.045676,0.352951,0.214855,0.045576,0.063185,-0.04735,-0.084825,0.05029,-0.014321,-0.04056,0.050048,-0.043078,-0.087414,-0.054565,0.060679,-0.128024,-0.0207,-0.049791,-0.112809,-0.011187,-0.034799,0.063442,0.0037,-0.073428,-0.004463,-0.014687,-0.131672,-0.125489,0.070322,-0.03047,-0.074988,0.00608,-0.112947,-0.044631,-0.042951,0.014104,-0.054024,0.025606,0.066906,-0.110571,-0.03499,-0.057938,-0.004475,-0.092282,-0.099421,0.018649,0.024996,-0.067945,0.043124,-0.023991,-0.05474,0.061605,-0.063613,-0.058155,-0.003091,-0.036444,0.005347,-0.037857,-0.124577,0.026496,-0.003521,-0.026814,0.031961,0.023879,-0.124941,-0.124368,0.037609,-0.117804,0.056452,0.177459,-0.156228,0.148506,0.220829,-0.226214,0.195173,-0.165396,-0.093839,0.149915,0.086481,0.308084,0.028709,-0.172698,0.238508,-0.175579,0.177259,-0.090224,-0.036826,-0.425661,-0.408714,0.03098,0.123128,0.214228,0.205187,-0.794243,-0.67652,-0.134465,-0.034538,-0.259304,0.691565,0.029657,0.24787,-0.163124,-0.36141,0.036562,0.079097,-0.399939,-0.122937,-0.32389,-0.044246,0.285316,-0.104928,-0.069092,-0.275876,-0.072247,0.039188,-0.132125,-0.126001,0.141176,0.019091,-0.604877,0.286158,0.040976,-0.018918,0.61677,0.147237,-0.784755,-0.662372,0.498439,0.015365,-0.444045,1.00461,0.407384,0.593847,-0.132715,0.07541,-0.10608,-0.08056,0.211154,0.0661,-0.217297,-0.06163,0.151365,0.199174,-0.161741,-0.134405,0.290717,-0.282018,0.198526,-0.166663,-0.110749,0.182004,-0.092205,0.03528,0.037409,-0.062984,0.341417,0.17649,0.281716,-0.223783,-0.45905,0.211864,-0.246725,0.228838,0.346562,0.055077,-0.062702,0.019537,0.122054,0.107541,0.469153,-0.151234,-0.161197,-0.292563,-0.134388,0.381113,-0.404803,-0.542992,0.376399,-0.159224,0.091147,-0.486453,0.164738,0.048684,-0.206787,-0.054888,0.161337,-0.230121,0.404194,0.466782,0.234866,-0.109569,-0.515019,0.042821,-0.387992,-0.150709,0.093262,0.137835,-0.239982,-0.099706,-0.062643,-0.087743,0.079363,-0.050544,-0.002688,-0.013184,-0.080393,-0.057772,-0.089757,-0.094594,0.02392,-0.009685,0.084476,-0.036899,-0.030788,-0.064608,-0.086146,-0.018813,-0.031938,0.03269,-0.068942,0.061077,-0.087263,-0.061943,-0.014096,-0.048657,0.069729,0.065833,-0.02579,-0.127329,-0.083705,-0.037825,-0.082364,-0.091682,0.01037,0.029346,0.090665,-0.042075,-0.056132,-0.043383,0.087751,-0.115845,0.029478,0.065207,-0.005269,-0.064564,0.042586,0.035079,-0.048447,-0.05556,-0.128327,-0.112821,0.022011,-0.059505,-0.012142,-0.050534,0.072398,-0.016415,-0.072889,-0.049981,0.065528,0.038436,-0.058501,-0.05367,0.038413,0.072454,-0.038373,-0.127167,-0.129666,-0.099053,0.063411,-0.018426,-0.06259,-0.005366,-0.106825,-0.11078,-0.094251,-0.015195,-0.056593,0.036051,-0.129159,-0.106057,-0.114597,-0.088172,0.071879,-0.050322,-0.010213,-0.104889,-0.120693,0.069527,-0.094491,-0.116792,0.067033,0.019057,-0.080142,0.063577,-0.117096,-0.015138,-0.11035,0.017091,0.078905,-0.100051,0.046671,0.007235,0.053982,-0.096417,-0.114932,0.013416,0.030993,-0.07335,-0.022309,-0.084332,-0.036769,0.080968,-0.021757,0.019182,0.081442,0.058295,-0.052265,-0.094787,0.003652,0.025969,0.013634,0.053372,0.062991,0.015111,0.06507,0.062727,0.032058,-0.115065,-0.044458,-0.062443,0.014992,0.08014,-0.092915,-0.029595,-0.031567,-0.067413,-0.03966,-0.083983,-0.071241,-0.107185,-0.116231,-0.073983,-0.111173,0.010071,-0.033353,0.033872,-0.028013,0.076491,-0.117375,-0.116859,-0.051148,-0.066537,0.048028,-0.009271,-0.100916,-0.033395,-0.107926,0.020979,-0.095516,0.013526,-0.071854,-0.051243,0.011084,0.017373,-0.014497,0.064737,-0.056931,-0.090871,-0.093981,0.022117,-0.116876,-0.073397,-0.087546,0.084089,-0.021302,0.016345,0.043881,0.064177,-0.002424,-0.096598,-0.09218,-0.081547,-0.09606,0.074076,-0.114038,0.076551,-0.088994,0.021621,0.031765,0.063885,-0.124427,0.081023],"hidden.bias":[0.29815,-0.126126,-0.432643,0.747835,-0.348899,-0.166349,0.139657,0.051071,0.080387,0.16462,-0.104299,0.169905,-0.101726,0.216873,0.321166,-0.362968,-0.071374,0.187465,-0.046582,-0.595735,-0.004369,0.095458,0.133573,-0.472509,-0.029798,0.247317,0.014208,0.080142,0.015062,-0.07393,-0.130612,0.064781],"policy.weight":[-0.462557,-0.384484,-0.204436,0.250769,0.295999,-0.063054,0.296546,0.067942,0.05059,0.096492,-0.076776,-0.751072,-0.116172,-0.479909,-0.207473,-0.162746,0.014379,-0.554938,0.012629,0.300379,-0.020675,1.177448,-0.500425,0.42532,-0.097933,0.296472,-0.119974,0.394553,-0.552915,0.074556,0.101811,-0.017137,-0.398123,0.697273,0.69298,-0.28654,0.704879,0.0031,-0.298266,0.010523,0.012953,-0.02515,0.053587,0.08222,-0.079971,-0.584787,-0.858876,0.589186,-0.032944,-0.605547,-0.006667,0.411892,-0.010826,0.635286,-0.191428,0.269701,0.12076,-0.175113,-0.046918,-0.705832,-0.133595,-0.051298,-0.015707,-0.061173]});
// When only some defences remain unresolved, search only their subtrees.
// A mate at a grandchild is not propagated without re-searching the reply.
async function finishDefences(q){
 const pending=q.defence.pending.slice(),done=new Set();
 const measure=(p,budget,label)=>{
   const v=search(p,budget,1,label);
   if(p.length===1&&isMate(v.s))done.add(p[0]);
   return v
 };
 for(let round=0;;round++){
   for(const m of pending){
     if(done.has(m))continue;
     const at=[m];
     if(prefix(at).length!==1)return finish('착수 가능 여부를 다시 확인해 주세요.');
     let v=measure(at,Math.min(35000,3500+round*4200),'남은 방어 확인');
     if(isMate(v.s)){
       if(val(v.s)<0)return finish('이기는 방어 확인');
       continue
     }
     if(round===0||!v.pv.length)continue;
     const d=Math.min(v.pv.length,[6,10,14,8,12][round%5]);
     const route=prefix(at.concat(v.pv.slice(0,d)));
     for(let i=route.length;i>1;i-=2){
       const p=route.slice(0,i);
       v=measure(p,i===route.length?6500:1900,'남은 방어 역분석');
       if(i>2&&isMate(v.s))measure(p.slice(0,-1),1500,'상위 응수 확인')
     }
     v=measure(at,Math.min(12000,2500+round*1200),'방어 결과 재확인');
     if(isMate(v.s)&&val(v.s)<0)return finish('이기는 방어 확인')
   }
   if(done.size===pending.length)return finish('남은 방어 확인 완료')
 }
}
async function research(q){
 const rankStudy=q.learned===false?null:orderStudy;
 // Key histories by colour sets so transposed lines share their search budget.
 const atKey=p=>{
   const a=[],b=[];
   for(let i=0;i<p.length;i++)(i%2?b:a).push(p[i]);
   return a.sort((x,y)=>x-y).join(',')+'|'+b.sort((x,y)=>x-y).join(',')
 };

 // Each manually examined root owns its unresolved work. Store only
 // verified local outcomes and coordinates, never imported evaluations.
 const identity=base.join(',');
 const old=ticket&&agendas.get(identity);
 const state=old||{saved:new Set(),frontier:[],results:{},firstMoves:new Map(),
   fronts:new Map(),probed:new Set(),work:new Map(),crossed:new Set(),todo:[],
   attacks:new Map(),examined:new Set(),iteration:0};
 if(ticket){agenda=state;agendas.set(identity,state)}
 const previous=state.interrupted;
 const {saved,frontier,firstMoves}=state;
 if(old)say('itinerary',{iteration:state.iteration,visited:state.work.size,queued:state.todo.length,retained:state.results.known?.size||0})
 // Only after the full rule check on the main thread, use the fact
 // that every other legal defence loses to an immediate five.
 const forcing=new Map(q.forced||[]);
 // When a mate crosses an edge its perspective changes. In particular,
 // a child VCT result must never keep its original vctLoss flag here.
 function inheritResult(v,loss,extra,route){
   const n=Number(v.s.split('M')[1])+extra;
   return {s:(loss?'-M':'+M')+(n>225?500:n),w:loss?0:1,pv:route.concat(v.pv),
           d:0,t:0,n:0,alts:[],backed:true}
 }
 function throughFour(p,v){
   if(p.length<2||p.length>3||forcing.get(p[0])!==p[1]||!isMate(v.s)||!v.pv?.length||firstMoves.has(p[0]))return;
   if(p.length===2?val(v.s)<0:val(v.s)>0||v.alts?.some(x=>!x.s.startsWith('-M')))return;
   const answer=inheritResult(v,true,p.length-1,p.slice(1));
   firstMoves.set(p[0],answer);
   say('sample',{path:[p[0]],value:answer,label:'유일한 방어 이후의 승리'})
 }

 // Count separate defensive moves, never add their evals into a root score.
 const fronts=state.fronts;
 function front(at){
   const k=atKey(at);
   if(!fronts.has(k))fronts.set(k,{at:at.slice(),known:new Map(),tested:new Set(),leaders:new Set(),visits:new Map(),iterations:0});
   return fronts.get(k)
 }
 function cover(p,v){
   if(!p.length&&v.pv.length>1)front([v.pv[0]]).leaders.add(v.pv[1]);
   if(p.length<2&&v.pv.length)front(p).leaders.add(v.pv[0]);
   for(let j=0;j<Math.min(p.length,2);j++)front(p.slice(0,j)).tested.add(p[j]);
   if(!p.length||p.length>3||!isMate(v.s)||!v.pv.length)return;
   const loss=val(v.s)<0;
   if(loss&&v.alts?.some(x=>!x.s.startsWith('-M')))return;
   const i=p.length-(loss?2:1);
   if(i<0||i>1)return;
   const a=front(p.slice(0,i));
   a.known.set(p[i],loss?p[i+1]:v.pv[0])
 }
 let report;
 function announce(a,examining=null){
   const checked=a.tested.size,wins=a.known.size;
   if(report?.a===a&&report.checked===checked&&report.wins===wins&&report.examining===examining)return;
   report={a,checked,wins,examining};
   say('defences',{path:a.at,checked,wins,examining})
 }
 function inspect(p,v){
   const usable=outcomes.usable(v);
   if(!isMate(v.s)||usable)cover(p,v);
   if(usable)throughFour(p,v);
   if(!p.length)for(const x of alternatives(v))if(!isMate(x.s))front([x.pv[0]]).score=val(x.s);
   // Normal deep dives also discover wins after the latest group of defences.
   if(report)announce(report.a,report.examining);
   if(p.length===1&&usable)firstMoves.set(p[0],v);
   return v
 }
 function winFromChild(){
   for(const [m,v] of firstMoves)if(v.s.startsWith('-M')){
      return inheritResult(v,false,1,[m])
   }
 }
 const outcomes=branchResults(base,atKey,R,(path,value)=>{
   if(path.length===1&&firstMoves.has(path[0]))return;
   inspect(path,value);
   say('sample',{path,value,label:value.s[0]==='-'?'남은 방어 모두 확인':'다음 국면의 패배로 승리 확인'})
 },4096,state.results);
 const run=(p,t,k,lab,n=0)=>{
   const old=outcomes.get(p);
   const v=old||search(p,t,k,lab,99,Math.round(n*Math.max(1,threads*.7)));
   inspect(p,v);
   outcomes.record(p,v);
   return v
 };
 function enqueue(p){
   if(!p.length||frontier.length>=24||outcomes.has(atKey(p))||firstMoves.has(p[0]))return;
   if(!frontier.some(x=>x.join(',')===p.join(',')))frontier.push(p)
 }
 const rootSearch=(t,k,label)=>{
   const done=outcomes.get([]);
   if(done)return done;
   const win=winFromChild();
   if(win)return win;
   const v=run([],t,k,label);
   if(isMate(v.s))return v;
   // Losing one candidate is not a loss for the whole position.
   // Schedule alternatives, but never send a restricted loss back as an unrestricted one.
   if(firstMoves.has(v.pv[0])){
     const comparison=k>=3?v:run([],3000,4,'다른 방어 비교');
     for(const candidate of alternatives(comparison)){
       if(!firstMoves.has(candidate.pv[0]))enqueue(prefix(candidate.pv.slice(0,6)))
     }
     return comparison
   }
   return v
 };
 const check=async root=>{
    if(!isMate(root.s))return false;
    if(root.vct||val(root.s)>0&&await tactical([],200000))return true;
    const restored=restoreMate(base,root,outcomes.get,R);
    if(restored){
       say('sample',{path:[],value:restored,label:'저장한 승리 수순을 종국까지 연결'});
       root=restored
    }
    extendMate([],root,true);
    await expand(root);return true
 };
 // A previously pinned goal is allowed as an explicit manual starting line.
 if(!q.via?.length&&q.drill?.length){
    // The user examined a descendant, possibly with no mate at all.
    // Re-enter that exact board with the same TT and temporary database.
    // Every parent is searched freely. Only the path is an input here.
    const seed=prefix(q.drill);
    if(seed.length===q.drill.length){
      const n=base.length+seed.length;
      // Connect all levels before deciding where to spend the next
      // full search. The warmed engine keeps the deeper position's TT.
      const quick=warm&&seed.length>2;
      let step=run(seed,quick?470:1800,1,n+'수 연구 연결');
      for(let d=seed.length-1;d>=1&&!winFromChild()&&!outcomes.get([]);d--){
        const budget=isMate(step.s)?1450:quick?
          Math.max(85,Math.min(370,Math.ceil(1500/seed.length))):
          Math.max(230,Math.min(930,Math.ceil(6600/seed.length)));
        step=run(seed.slice(0,d),budget,1,n+'수에서 '+base.length+'수로 역분석')
      }
      say('joined',{from:n,to:base.length})
    }
 }else if(!q.via?.length&&q.review?.length){
    // Follow the actual attacking line first; saved values (including imports)
    // only suggest positions, and cannot write untrusted mate labels to the engine.
    const seed=prefix(q.review);
    if(seed.length){
      const child=run(seed.slice(0,1),6000,1,'승리 후보 우선 재확인');
      if(!isMate(child.s)&&seed.length>1){
        for(let d=seed.length;d>0;d--)run(seed.slice(0,d),d===seed.length?4200:1750,1,'승리 수순 역분석');
      }
    }
 }else if(!q.via?.length&&(previous?.length||q.resumeHint?.length)){
    const seed=prefix(previous?.length?previous:q.resumeHint);
    if(seed.length)run(seed,3900,1,'마지막으로 검토한 분기 이어 읽기')
 }else if(!q.via?.length&&q.revisit?.length){
    const seed=prefix(q.revisit);
    if(seed.length){
      const ev=run(seed,seed.length===1?8500:3900,1,'저장된 승리 수순 재확인');
      if(isMate(ev.s))for(let d=seed.length-1;d>0;d--)run(seed.slice(0,d),1950,1,'이전 결과 역분석')
    }
 }
 if(q.via?.length){
    const path=prefix(q.via);
    for(let i=path.length;i>0;i--)run(path.slice(0,i),i===path.length?9500:2600,1,'지정 국면까지 역분석')
 }
 let root=rootSearch(7000,Math.max(3,q.count),'목표 후보 비교');
 if(!isMate(root.s)){
   const triedMoves=new Set(alternatives(root).map(v=>v.pv[0]));
   for(const m of q.missing||[]){
     if(triedMoves.has(m)||!prefix([m]).length)continue;
     run([m],1000,1,'미평가 분기 확인');
     if(winFromChild())break
   }
   root=winFromChild()||root
 }
 if(await check(root))return finish('랩피 승패 표시 · 주요 대응 저장');
 if(await tactical([],32000))return finish('Quintet VCT 트리 저장');
 // Compare similarly rated attacking moves from the opponent's side.
 // One refutation rules out a move. Only an opponent loss proves a win here.
 const probed=state.probed;
 function rivals(v){
   if(isMate(v.s)||val(v.s)<260)return [];
   return alternatives(v).slice(1).filter(x=>!isMate(x.s)&&val(x.s)>=200&&
     val(v.s)-val(x.s)<=160&&!firstMoves.has(x.pv[0])&&
     !probed.has(x.pv[0])&&prefix([x.pv[0]]).length===1)
 }
 function testFirst(m,cold=false){
   probed.add(m);
   // Only reset the transposition table before the first branch of a new
   // automatic study. Never clear a manual line or a later result.
   if(cold&&!warm&&!q.drill?.length&&!q.resumeHint?.length&&!registered.size){hasDB=false;send('INFO USEDATABASE 0');send('YXHASHCLEAR')}
   try{
     const v=search([m],12500,1,'다른 첫 수 독립 검증',99,Math.round(780000*Math.max(1,threads*.7)));
     inspect([m],v);
     outcomes.record([m],v);
     return winFromChild()
   }finally{if(cold&&!hasDB){send('INFO USEDATABASE 1');hasDB=true}}
 }
 if(!old&&!q.via?.length&&!q.review?.length){
   const choices=rivals(root);
   for(const [i,c] of choices.slice(0,2).entries()){
     const win=testFirst(c.pv[0],i===0&&!q.revisit?.length&&!q.missing?.length);
     if(win&&await check(win))return finish('다른 첫 수에서 승리 확인 · 주요 대응 저장')
   }
 }
 say('ranked');
 // The optional model can propose moves and change search order.
 // Only the engines supply results.
 const {work,crossed,todo,attacks}=state;
 function inspectBranch(p,t,n,why,quota=0){
   const k=atKey(p);work.set(k,(work.get(k)||0)+1);
   const v=run(p,t,n,why,quota);
   if(p.length&&isMate(v.s)&&v.s[0]==='-'){
     const up=p.slice(0,-1);
     attacks.set(atKey(up),p.at(-1))
   }
   return v
 }
 const hits=p=>work.get(atKey(p))||0;
 const pending=(path,weight)=>{
    const key=atKey(path);
    if(!path.length||outcomes.has(key)||firstMoves.has(path[0])||todo.some(z=>z.key===key))return;
    todo.push({path,weight,key});todo.sort((a,b)=>b.weight-a.weight);if(todo.length>16)todo.pop()
 };
 function consider(at,multi){
   if(isMate(multi.s))return;
   const proposals=alternatives(multi), hints=rankStudy?rankStudy(base.concat(at),Number(val(multi.s)<0)):null;
   const high=hints?.[0]?.s||0;
   const quality=m=>hints?Math.max(-2,Math.min(2,1.5+(hints.find(o=>o.m===m)?.s??-9)-high)):0;
   for(const [i,q]of proposals.entries()){
     const branch=prefix(at.concat(q.pv[0]));
     if(branch.length===at.length)continue;
     const w=1.6-.35*i+quality(q.pv[0])*.55-Math.min(3,(val(multi.s)-val(q.s))/260)-hits(branch)*1.7;
     pending(branch,w)
   }
   if(!hints)return;
   const extra=hints.slice(0,3).find(o=>o.s>1.1&&!proposals.some(p=>p.pv[0]===o.m));
   if(extra){
    const other=prefix(at.concat(extra.m));
    if(other.length>at.length)pending(other,.45+quality(extra.m)*.6-hits(other)*2)
   }
 }
 function retract(path,step){
   let resolved=step,transfers=0;
   for(let d=path.length-1;d>0;d--){
    const at=path.slice(0,d),next=path[d],strong=isMate(resolved.s);
    if(!strong&&d%3!==1&&d!==path.length-1&&!attacks.has(atKey(at)))continue;
    const time=strong?1850:Math.min(4500,1280+420*hits(at));
    let v=inspectBranch(at,time,1,strong?'승패 표시를 따라 역분석':'분기점 재평가');
    if(strong&&!isMate(v.s)&&val(resolved.s)>0&&v.pv[0]!==next){
      // A different defence can lose to the same attacking move.
      // Try the move, never copy a sibling's result to this new board.
      const defence=at.concat(v.pv[0]),answer=resolved.pv[0];
      const line=prefix(defence.concat(answer)),k=atKey(line);
      if(transfers<1&&line.length===d+2&&!crossed.has(k)&&!firstMoves.has(line[0])){
        transfers++;crossed.add(k);
        const reply=inspectBranch(line,6500,1,'다른 방어에도 같은 공격이 통하는지 확인');
        if(isMate(reply.s)&&val(reply.s)<0){
          inspectBranch(defence,1750,1,'방어별 승리 수순 재확인');
          v=inspectBranch(at,2800,1,'남은 방어 재평가')
        }else if(!isMate(reply.s)&&val(reply.s)<-320){
          pending(line,3.6-hits(line)*.55)
        }
      }
    }
    if(strong&&!isMate(v.s)){
      if(v.pv[0]!==next){
        const other=prefix(at.concat(v.pv.slice(0,4)));
        if(other.length>at.length)pending(other,4-hits(other))
      }else pending(at,3-hits(at)*.4)
    }
    resolved=v
   }
 }
 // Look for a refutation that occurs after several DIFFERENT replies.
 // Re-search it against the leading defence even if it is absent from
 // that variation. No score or distance is transferred between siblings.
 const examined=state.examined;
 function scout(path){
   if(path.length<2||firstMoves.has(path[0]))return false;
   const before=path.slice(0,-1),k=atKey(before);
   if(examined.has(k))return false;
   examined.add(k);
   const def=inspectBranch(before,5300,5,'방어별 공격 수단 비교');
   if(isMate(def.s)){retract(before,def);return true}
   const after=prefix(before.concat(def.pv[0]));
   if(after.length!==path.length)return false;
   const signals=new Map();
   for(const r of alternatives(def).slice(1)){
     const m=r.pv[1];if(m==null||m===def.pv[1]||val(r.s)>0)continue;
     const c=signals.get(m)||{m,count:0,mate:false};
     c.count++;c.mate ||= isMate(r.s);signals.set(m,c)
   }
   const pool=Array.from(signals.values()).filter(c=>c.count>=2||c.mate);
   if(!pool.length)return false;
   const hints=rankStudy?rankStudy(base.concat(after)):null;
   const priority=c=>c.count+Number(c.mate)*.65+Math.min(.4,Math.max(-.4,(hints?.find(o=>o.m===c.m)?.s||0)*.1));
   pool.sort((a,b)=>priority(b)-priority(a));
   for(const {m}of pool){
     const attempt=prefix(after.concat(m)),id=atKey(attempt);
     if(attempt.length<=after.length||crossed.has(id))continue;
     crossed.add(id);
     const v=inspectBranch(attempt,9700,1,'여러 방어에 통하는 공격 재검산');
     if(isMate(v.s)&&val(v.s)<0){retract(attempt,v);return true}
     if(!isMate(v.s)&&val(v.s)<-290){
       pending(attempt,5);
       pending(after,3.2)
     }
     break
   }
   return false
 }
 // A wide defensive node needs repeated, unrestricted returns to the
 // same position. Verify one defence at a time; periodically let the
 // ordinary research loop explore a different initial move.
 function tackle(a){
   const start=a.at;
   const examine=(p,n,k=1,label='방어 재평가')=>inspectBranch(p,Math.min(16000,Math.ceil(n/50)),k,label,n);
   let evaluation=examine(start,180000,3);
   if(isMate(evaluation.s))return evaluation;
   if(!isWide(a)&&!spread(evaluation))return;
   a.wide=true;
   // Only order close defences. A longer database line is a hint, never an evaluation.
   const resistance=rankStudy?new Map(rankStudy(base.concat(start),1).map(x=>[x.m,x.s])):null;
   for(let round=0;round<4&&!isMate(evaluation.s)&&val(evaluation.s)<-170;round++){
     const unresolved=v=>alternatives(v).filter(x=>!isMate(x.s)&&!a.known.has(x.pv[0]));
     let opts=unresolved(evaluation);
     // The first few candidates can all be refuted. Make room for a fresh
     // defence before returning to the full position, without declaring a loss.
     if(!opts.length&&a.known.size){
       const wider=Math.min(12,Math.max(5,2+a.known.size));
       evaluation=examine(start,Math.min(900000,115000*wider),wider,'추가 방어 후보 비교');
       if(isMate(evaluation.s))return evaluation;
       opts=unresolved(evaluation)
     }
     if(!opts.length)break;
     const tries=v=>a.visits.get(v.pv[0])||0;
     if(a.iterations++%3===2){
       const priority=x=>-tries(x)*5+Math.max(-2,Math.min(2,resistance?.get(x.pv[0])||0));
       opts.sort((x,y)=>priority(y)-priority(x))
     }
     const pick=opts[0],m=pick.pv[0],visits=tries(pick),path=prefix(start.concat(m));
     if(path.length!==start.length+1)break;
     a.visits.set(m,visits+1);announce(a,m);
     const ideas=new Map();
     for(const x of a.known.values())ideas.set(x,1+(ideas.get(x)||0));
     const candidate=[...ideas].sort((x,y)=>y[1]-x[1]).find(([point,count])=>
       count>=2&&prefix(path.concat(point)).length===path.length+1&&!hits(path.concat(point)));
     if(candidate)examine(path.concat(candidate[0]),320000,1,'반복된 공격을 새 응수에 검산');
     if(!a.known.has(m)){
       const trail=prefix(start.concat(pick.pv.slice(0,Math.min(pick.pv.length,3+2*((a.iterations+visits)%5)))));
       if(trail.length>path.length+1){
         let leaf=examine(trail,Math.min(620000,175000+visits*105000),1,'남은 응수의 후속 공격');
         for(let j=trail.length-1;j>path.length;j--){
           if(!isMate(leaf.s)&&j>path.length+1)continue;
           leaf=examine(trail.slice(0,j),isMate(leaf.s)?85000:165000,1,'방어선 역분석')
         }
       }
     }
     const valAt=examine(path,a.known.has(m)?85000:Math.min(1200000,320000+195000*visits),1,'응수별 승패 재확인');
     if(isMate(valAt.s)&&val(valAt.s)<0){evaluation=examine(start,220000);break}
     announce(a);
     evaluation=examine(start,190000,round%2?3:1,'다른 방어가 남는지 확인')
   }
   announce(a);
   return evaluation
 }
 function spread(v){
    return val(v.s)<-250&&alternatives(v).filter(x=>!isMate(x.s)&&val(v.s)-val(x.s)<=230).length>=3
 }
 function isWide(a){return a.wide||a.leaders.size>=3||a.tested.size>=4||a.known.size>=2}
 function activeFront(v){
   if(isMate(v.s)||!v.pv.length||Math.abs(val(v.s))<300)return;
   const at=val(v.s)<0?[]:[v.pv[0]];
   if(at.length&&firstMoves.has(at[0]))return;
   const a=front(at);
   if(isWide(a)||(!at.length&&spread(v)))return a;
   if(at.length&&!a.scouted&&val(v.s)>=380){
     a.scouted=true;
     return a
   }
 }
 function forceDive(v){
   const m=v.pv[0],reply=forcing.get(m);
   if(reply==null||reply!==v.pv[1]||firstMoves.has(m)||val(v.s)<-180||val(v.s)>=380)return;
   const lead=[m,reply];
   if(prefix(lead).length!==2)return;
   const probe=(p,n,label)=>inspectBranch(p,Math.min(12500,Math.ceil(n/56)),1,label,n);
   for(let round=0;round<3;round++){
     const child=probe(lead,round?310000:590000,'유일한 방어 뒤 공격 탐색');
     if(isMate(child.s))break;
     if(val(child.s)<-200||child.pv.length<3)break;
     const trail=prefix(lead.concat(child.pv.slice(0,[12,16,10][round])));
     if(trail.length<=3)break;
     let tip=probe(trail,650000,'후속 수순의 승패 탐색');
     for(let j=trail.length-1;j>=3;j--){
       if(!isMate(tip.s)&&j>3&&j%4!==3)continue;
       tip=probe(trail.slice(0,j),isMate(tip.s)?165000:255000,'강제 응수까지 역분석')
     }
     if(firstMoves.has(m))break
   }
   return winFromChild()
 }
 if(!q.via?.length&&!q.review?.length){
   const win=forceDive(root);
   if(win&&await check(win))return finish('유일한 방어 뒤 승리 확인 · 주요 대응 저장')
 }
 let lastWide=performance.now(),lastFocus=lastWide;
 for(let i=state.iteration;;i++){
   state.iteration=i;checkTurn();
   // A stalled line should not keep every other candidate out of the queue.
   if(i%3===1&&!isMate(root.s)&&val(root.s)>=300){
     const current=front([root.pv[0]]);
     if(current.iterations>=4&&current.known.size===0){
       const pool=Array.from(fronts.values()).filter(a=>a.at.length===1&&a!==current&&!firstMoves.has(a.at[0])&&a.score>=val(root.s)-175);
       pool.sort((a,b)=>(b.score-25*b.iterations)-(a.score-25*a.iterations));
       if(pool.length){
          const alt=tackle(pool[0]);
          if(alt){
            root=rootSearch(3200,1,'다른 첫 수와 비교');
            if(await check(root))return finish('대안에서 승패 확인 · 주요 대응 저장');
            continue
          }
       }
     }
   }
   // A single broad reply search is enough to start. Every third
   // cycle still explores deep lines and alternative first moves.
   if(i%3!==2){
     const basket=activeFront(root);
     const v=basket&&tackle(basket);
     if(v){
       root=basket.at.length?rootSearch(3200,1,'첫 수부터 다시 확인'):v;
       if(await check(root))return finish('랩피 승패 표시 · 주요 대응 저장');
       if(i%4===3&&await tactical([],Math.min(650000,70000*(i+1))))return finish('Quintet VCT 트리 저장');
       continue
     }
   }
   const line=prefix(root.pv);
   // Shift by parity to sample attacking decisions for either colour.
   const playerAhead=val(root.s)<0?1:0;
   let n=Math.min(Math.max(0,line.length-1),[12,16,10,8,12,6,4,20,2][(i>>1)%9]+playerAhead);
   if(n%2!==playerAhead&&n)n--;
   if(i%2===0&&n>0){
     const at=line.slice(0,n);
     if(!scout(at)){
       const v=inspectBranch(at,Math.min(7400,3650+hits(at)*900),3,'공격 후보와 반격 비교');
       if(isMate(v.s))retract(at,v);
       else consider(at,v)
     }
     const result=winFromChild();
     if(result&&await check(result))return finish('랩피 승패 표시 · 주요 대응 저장')
   }
   while(frontier.length)pending(frontier.shift(),.8);
   let chosen;
   while(todo.length&&!chosen){
     const pick=todo.shift();
     if(!outcomes.has(pick.key)&&!firstMoves.has(pick.path[0]))chosen=pick.path;
   }
   if((i%3===1&&chosen?.length!==1)||!chosen){
      if(chosen)pending(chosen,2.1-hits(chosen));
      const d=Math.min(line.length,[10,14,18,8,12,6][i%6]);
      if(d&&!firstMoves.has(line[0]))chosen=line.slice(0,d)
   }
   if(chosen?.length){
    const at=chosen,key=atKey(at);
    const v=inspectBranch(at,Math.min(27000,6200+hits(at)*3400+Math.floor(i/5)*1750),1,'미해결 갈래 집중 분석');
    if(isMate(v.s)&&val(v.s)>0&&!saved.has(key)){saved.add(key);await tactical(at,50000)}
    if(!isMate(v.s)&&Math.abs(val(v.s))>=380&&v.pv.length>=3){
      const deeper=prefix(at.concat(v.pv.slice(0,Math.min(7,v.pv.length))));
      if(deeper.length>at.length)pending(deeper,2.3-hits(deeper))
    }
    retract(at,v)
   }
   // Reserve time for root alternatives and one continuous search as a
   // position gets harder. Keep this independent of the infinite-analysis UI.
   const wide=performance.now()-lastWide>=47000;
   const focus=performance.now()-lastFocus>=102000;
   if(focus)lastFocus=performance.now();
   if(wide&&!focus)lastWide=performance.now();
   // In single-engine mode lengthen each focused read of a difficult
   // root. The peer already keeps that search alive in parallel mode.
   const extension=!q.paired&&i>=55?Math.pow(1.7,Math.floor((i-15)/40)):1;
   const allowance=focus?Math.min(7200000,extension*Math.min(75000,22000+Math.floor(i/5)*5200)):
     wide?8500:Math.min(36000,3500+Math.floor(i/3)*2400);
   root=rootSearch(allowance,wide&&!focus?5:1,focus?'목표 국면 집중 탐색':wide?'첫 수 대안 비교':'목표 국면 재평가');
   if(wide&&!focus&&!isMate(root.s)){
     const fresh=rivals(root);
     if(fresh.length){
       const win=testFirst(fresh[0].pv[0]);
       if(win&&await check(win))return finish('다른 첫 수에서 승리 확인 · 주요 대응 저장')
     }
     const other=alternatives(root).slice(1).filter(x=>!isMate(x.s)&&!firstMoves.has(x.pv[0])&&
       val(root.s)-val(x.s)<=215&&prefix([x.pv[0]]).length);
     const priority=x=>val(x.s)-135*hits([x.pv[0]]);
     other.sort((a,b)=>priority(b)-priority(a));
     if(other.length)pending([other[0].pv[0]],5.3)
   }
   if(await check(root))return finish('랩피 승패 표시 · 주요 대응 저장');
   if(i%4===3&&await tactical([],Math.min(650000,70000*(i+1))))return finish('Quintet VCT 트리 저장')
 }
}
// Keep the same secondary WASM instance and its hash table for the next
// task. Yield between synchronous searches so cancellation still works.
// Only a completed primary result or a proved root win may retire this slot.
let nextTask;
async function focusLoop(q){
 const origin=mode==='challenge'?base.slice(0,-1):base.slice();
 for(;;){
   const child=mode==='challenge';
   // Keep the unrestricted line alive alongside the main research tree.
   // An initial forced block is equivalent to searching the entire root.
   // Only a speculative challenger should get a fixed node budget.
   const fixed=child&&q.forcedPoint!==base.at(-1);
   const allowance=fixed?Math.min(1600000000,96000000*threads):0;
   const v=search([],0,1,child?'대안의 최선 방어 확인':'목표 국면 집중 탐색',200,allowance);
   if(child&&(v.s.startsWith('-M')||!fixed&&isMate(v.s)))return finish('대안 확인 완료');
   if(!child&&isMate(v.s)){
     if(val(v.s)>0&&await tactical([],200000))return finish('Quintet 검증 완료 · 수순 저장');
     extendMate([],v);
     await expand(v);
     return finish('집중 탐색에서 승패 확인 · 주요 대응 저장')
   }
   // A non-mate or a refuted candidate leaves the root unresolved.
   const next=await new Promise(resolve=>{nextTask=resolve;say('available')});
   nextTask=null;
   if(!next)throw detached;
   checkTurn();
   if(next.point!=null){
     base=origin.concat(next.point);mode='challenge'
   }else{
     base=origin.slice();mode='single'
   }
 }
}
async function startTurn(q){
 ticket=q.ticket||0;signal=q.signal||null;studyGate=q.studyGate||null;
 warm=!!engine;info=null;agenda=null;proofMs=0;localHits=imports=0;
 try{
  checkTurn();
  threads=Math.max(1,Math.min(32,q.threads|0));preferFast=!!q.fast;mode=q.mode;base=q.moves;limit=q.hash;started=performance.now();
  if(!R)R=(await WebAssembly.instantiate(q.rules)).instance.exports;
  checkTurn();
  if(mode==='vct'){
    const ok=await tactical([],600000);
    return finish(ok?'Quintet VCT 트리 저장':'검증 미완료 · 탐색 범위 내 확정하지 못했습니다.')
  }
  if(mode==='v2')return await automaticV2(q);
  if(mode==='auto'){
    for(const x of q.proven||[])rememberProof(x.board,x.loss,x.pv);
    const ready=certified.get(base);
    if(ready?.pv.length){cachedResult([],ready);return finish('Quintet 검증 결과 재사용')}
    await loadProofEngine();
    phase('Quintet · 강제승 먼저 확인',[]);
    if(solveTree([],[[6,2400],[12,6500]],true))return finish('Quintet 강제승 확인 · 수순 저장')
  }
  hasDB=mode!=='single'&&mode!=='challenge';
  if(!engine)await startEngine(hasDB);
  else say('hardware',{threads,hardware});
  checkTurn();say('handover',{reused:warm});
  if(q.rolling&&(mode==='single'||mode==='challenge'))return await focusLoop(q);
  if(mode==='challenge'){
    search([],0,1,'대안의 최선 방어 확인',200,Math.min(1600000000,96000000*threads));
    return finish('대안 확인 완료')
  }
  if(mode==='single'||mode==='continue'){
    // Continue only an in-session engine line. Stored evaluations are never
    // loaded into the engine. Expand replies with fresh, unrestricted searches.
    const root=mode==='single'?search([],0,1,'목표 국면 집중 탐색',200,Math.min(1300000000,48000000*threads)):q.result;
    if(!isMate(root.s))return finish('집중 탐색 완료');
    if(val(root.s)>0&&await tactical([],200000))return finish('Quintet 검증 완료 · 수순 저장');
    extendMate([],root);
    await expand(root);
    return finish('집중 탐색에서 승패 확인 · 주요 대응 저장')
  }
  if(mode==='auto'){
     if(q.defence)return await finishDefences(q);
     await research(q);
     agendas.delete(base.join(','));
     return
  }
  if(mode==='missing'){
    await loadProofEngine();
    let done=0;
    for(const m of q.unscored||[]){
      if(!Number.isInteger(m)||!prefix([m]).length)continue;
      const at=[m];done++;
      if(!solveTree(at,[[6,1000],[12,3000]],true))search(at,3500,1,'남은 방어 '+done+'/'+q.unscored.length);
    }
    return finish('방어 후보 '+done+'곳 추가 평가')
  }
  if(mode==='replies'){
    let root=search([],4000,1,'대표 수순 탐색');extendMate([],root);
    await expand(root,[5,10,15].includes(q.replyCount)?q.replyCount:5);return finish('주요 대응 저장 · 모든 방어를 검증한 것은 아닙니다.')
  }
  throw Error('지원하지 않는 분석 모드입니다.')
 }catch(e){
  if(e!==detached)say('error',{mt:threads>1||!!ticket,reason:String(e.message||e).slice(0,200)})
 }
}
self.onmessage=e=>{
 const q=e.data;
 if(q.mode==='resumeFocus'||q.mode==='detach'){
    if((q.ticket||0)===ticket)nextTask?.(q.mode==='detach'?null:q);
    return
 }
 if(nextTask)nextTask(null);
 tail=tail.then(()=>startTurn(q))
};
})();


// One pair of live engines belongs to this book, not to the visible ply.
// A turn gets its own token and cancellation cell. Unwinding one search
// never releases the engine, its in-memory database or the hash table.
const studySessions=new Map();
let turnSerial=0;
function closeStudies(){
 for(const slot of studySessions.values())freeFocus(slot);
 studySessions.clear()
}
// Hold at most the user's current deep focus and one previous focus.
// The main study engine still follows the selected board immediately.
function freeFocus(slot){
   if(slot?.gate){
     Atomics.store(slot.gate,0,0);Atomics.notify(slot.gate,0)
   }
   slot?.worker.terminate()
}
function heldFocus(slot,key,pos){
   return slot?.key===key&&slot.held?.position===pos&&Atomics.load(slot.gate,0)===1
}
function selectFocus(key,pos){
   let here=studySessions.get('peer'),spare=studySessions.get('other');
   if(spare&&spare.key!==key){freeFocus(spare);studySessions.delete('other');spare=null}
   if((!here&&spare)||heldFocus(spare,key,pos)){
     if(here)studySessions.set('other',here);else studySessions.delete('other');
     studySessions.set('peer',spare);return spare
   }
   if(!here?.held||here.key!==key||heldFocus(here,key,pos))return here;
   if(!lowMemory&&(navigator.deviceMemory==null?!compactDevice:navigator.deviceMemory>=4)){
     // Reuse an idle worker, or keep whichever old search has more work.
     if(spare&&!spare.held){
       studySessions.set('other',here);studySessions.set('peer',spare);return spare
     }
     if(!spare||here.held.live.t>=spare.held.live.t){
       if(spare)freeFocus(spare);
       studySessions.set('other',here)
     }else freeFocus(here)
   }else freeFocus(here);
   studySessions.delete('peer');return null
}
function clockTick(){return (performance.timeOrigin+performance.now())|0}
function wakeGate(g){
 if(Atomics.compareExchange(g,0,1,2)!==1)return;
 Atomics.add(g,1,(clockTick()-Atomics.load(g,2))>>>0);
 Atomics.store(g,0,0);Atomics.notify(g,0)
}
function forgetFocus(slot){
 for(const k of ['peer','other'])if(studySessions.get(k)===slot)studySessions.delete(k);
 freeFocus(slot)
}
function leaseStudy(role,plan){
 const n=plan[role];
 if(!canShare||singlePage||!n)return new Worker('__WORKER__');
 const peer=role==='peer',position=peer?moves.join(','):'';
 const key=[book.id,n,plan.fast,plan.studyVersion||'V1',peer&&!plan.v2?Math.min(32,settings.hash):settings.hash].join('/');
 let owner=peer?selectFocus(key,position):studySessions.get(role);
 if(owner&&owner.key!==key){
   freeFocus(owner);studySessions.delete(role);owner=null
 }
 if(!owner){
   owner={key,worker:new Worker('__WORKER__'),gate:peer?new Int32Array(new SharedArrayBuffer(56*4)):null};
   studySessions.set(role,owner)
 }
 const w=owner.worker,g=owner.gate;
 let held=owner.held,live=held?.live,hw=held?.hw,canPark=false,focusMode=null,closed=false;
 let ticket=held?.ticket??++turnSerial,signal=held?.signal??new Int32Array(new SharedArrayBuffer(8));
 owner.held=null;
 const lease={
   get ticket(){return ticket},
   postMessage(q){
     if(closed)return;
     if(peer){
       const direct=(q.mode==='single'||q.mode==='v2')&&q.moves.join(',')===position;
       const forced=q.mode==='challenge'&&q.forcedPoint===q.moves.at(-1)&&q.moves.slice(0,-1).join(',')===position;
       canPark=q.rolling&&(direct||forced);focusMode=q.mode;
       if(held){
          if(canPark&&held.position===position&&held.mode===q.mode&&Atomics.load(g,4)===1&&Atomics.load(g,0)===1){
            held=null;
            // Same unrestricted call, ticket, book, ordered moves, thread
            // count and memory configuration. No board or score is sent.
            lease.onmessage?.({target:lease,data:hw});
            lease.onmessage?.({target:lease,data:{type:'unpark',ticket,depth:live.d,nodes:live.n}});
            // Resume the same main stack. A helper can visit the newly
            // selected descendant without discarding that stack.
            if(q.mode==='v2'&&q.drill?.length&&q.drill.length<=48&&
               q.drill.every(m=>Number.isInteger(m)&&m>=0&&m<225)&&
               Atomics.compareExchange(g,6,0,-1)===0){
               q.drill.forEach((m,i)=>Atomics.store(g,8+i,m));
               Atomics.store(g,6,q.drill.length)
            }
            wakeGate(g);
            return
          }
          Atomics.store(signal,0,1);Atomics.store(g,6,0);wakeGate(g);held=null;live=hw=null;
          signal=new Int32Array(new SharedArrayBuffer(8));ticket=++turnSerial
       }
     }
     w.postMessage({...q,ticket,signal,studyGate:g})
   },
   redirect(){if(!closed){canPark=false;Atomics.store(signal,1,1)}},
   park(){
     if(closed||!canPark||!g||!hw||!live?.pv?.length||live.n<2000000||mate(live)||
        Atomics.load(signal,0)||Atomics.load(signal,1)||Atomics.load(g,4)!==1)return false;
     Atomics.store(g,2,clockTick());
     if(Atomics.compareExchange(g,0,0,1)!==0)return false;
     if(Atomics.load(g,4)!==1){wakeGate(g);return false}
     owner.held={position,hw,live,ticket,signal,mode:focusMode};
     closed=true;lease.onmessage=lease.onerror=null;
     // If the search completed in the same instant as navigation, let
     // it retire normally. Never deliver a result to a different board.
     w.onmessage=e=>{
       if(e.data.ticket!==ticket||!owner.held)return;
       if(e.data.type==='live'&&!e.data.path?.length){owner.held.live=e.data.value;return}
       if(['error','done','available'].includes(e.data.type)||e.data.type==='sample'&&!e.data.path?.length)forgetFocus(owner)
     };
     w.onerror=e=>{e.preventDefault();forgetFocus(owner)};
     return true
   },
   terminate(){
     if(closed)return;
     closed=true;Atomics.store(signal,0,1);
     if(g){Atomics.store(g,6,0);wakeGate(g)}
     w.postMessage({mode:'detach',ticket});
     lease.onmessage=lease.onerror=null;
   },
   discard(){lease.terminate();if(studySessions.get(role)===owner){studySessions.delete(role);freeFocus(owner)}}
 };
 w.onmessage=e=>{
   if(closed||e.data.ticket!==ticket)return;
   if(e.data.type==='error')studySessions.delete(role);
   if(peer){
     if(e.data.type==='hardware')hw=e.data;
     if(e.data.type==='live'&&!e.data.path?.length)live=e.data.value;
     if(e.data.type==='sample'&&!e.data.path?.length||e.data.type==='done')canPark=false
   }
   lease.onmessage?.({target:lease,data:e.data});
   if(e.data.type==='error')w.terminate()
 };
 w.onerror=e=>{
   w.terminate();if(studySessions.get(role)===owner)studySessions.delete(role);
   if(!closed)lease.onerror?.({target:lease,message:e.message,preventDefault:()=>e.preventDefault()})
 };
 return lease
}
// Only paths are carried between positions. An estimate, even at high
// depth, is never substituted for a win or used to close a defence.
function priorBranch(id){
 const cue=row(id)[8]?.below;
 if(!Array.isArray(cue)||!cue.length||cue.length>225-moves.length)return [];
 let j=id;
 for(const m of cue){
   const child=kids(j).find(i=>row(i)[1]===m&&row(i)[4]!==1);
   if(child==null)return [];
   j=child
 }
 return cue.slice()
}
// Preserve the latest completed estimates without consuming the saved
// navigation queue or cancelling the running engine. Never promote a
// preview to a completed result, even during a file download.
function checkpointStudy(force=false){
 const j=active;
 if(!j||j.mode!=='auto'||!j.observed||j.book!==book||j.complete)return;
 if(!force&&(!localOK||dirty))return;
 if(j.flushed&&j.flushed[0]===j.last&&j.flushed[1]===j.peerLast)return;
 keepStudy(j,true);
 j.flushed=[j.last,j.peerLast]
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='hidden')checkpointStudy()
});
function keepStudy(job,checkpoint=false){
 if(!job||job.mode!=='auto'||job.book!==book||!job.observed||!row(job.root))return;
 const touched=new Set();
 for(const p of [job.last,job.peerLast])if(p?.value?.pv?.length&&!p.value.vct&&!mate(p.value)&&p.value.d>0){
    const changes=[],idx=insertLine(job.root,job.base,p.path,4,changes);
    if(idx>=0){
       for(const c of changes)touched.add(c);
       const prev=checkedReading(idx);
       if(!prev||!verifiedVct(prev)&&!mate(prev)&&
          (p.value.d>prev.d||p.value.d===prev.d&&p.value.n>prev.n)){
          const pending={...p.value,liveOnly:true,alts:(p.value.alts||[]).map(v=>({...v,liveOnly:true}))};
          recordAt(idx,pending);touched.add(idx)
       }
    }
 }
 const ids=path(job.root);
 let state=row(job.root)[8];
 if(!state||typeof state!=='object')state={};
 row(job.root)[8]={...state,visited:true};
 const saved=job.last;
 if(saved?.path?.length&&saved.path.length<=225-job.base.length&&!mate(saved.value))
    row(job.root)[8].last=saved.path.slice();
 if(job.complete)delete row(job.root)[8].last;
 if(!checkpoint&&job.usedBranch){
   const pool=row(job.root)[8].more||[];
   row(job.root)[8].below=pool.shift()||null;
   row(job.root)[8].more=pool
 }
 touched.add(job.root);
 for(let d=0;d<ids.length-1;d++){
   const ancestor=ids[d];
   if(!row(ancestor)[8]?.visited)continue;
   const tag=row(ancestor)[8],next=job.base.slice(d+1);
   const overlaps=p=>p.every((m,j)=>next[j]===m)||next.every((m,j)=>p[j]===m);
   tag.more=[tag.below,...tag.more||[]].filter(p=>Array.isArray(p)&&!overlaps(p));
   tag.below=next;
   touched.add(ancestor)
 }
 persist([...touched],false)
}
const proofMemory=VctProof.index();
// Column 6 exists only on this browser's privately saved row. Both import
// decoders and the portable exporter strip it. Match the full, colored
// position as well as the outcome before accepting a local result.
function proofBinding(board,ev){
 return 'qt421/'+(ev.vctLoss?'L':'W')+'/'+VctProof.key(board)
}
function loadLocalProofs(){
 proofMemory.clear();
 let n=0;
 for(let i=book.rows.length-1;i>=0&&n<8192;i--){
   const r=row(i),v=r[5];
   if(!r[6]||!v?.vct||!verifiedVct(v))continue;
   const board=seqOf(i);
   if(r[6]===proofBinding(board,v)){proofMemory.put(board,v.vctLoss,v.pv);n++}
 }
}
// Called only for complete, locally checked Quintet trees, after every move
// passed the board's independent Renju legality and game-end checks.
function markProvenTree(id,position,lines,touched){
 let proofs=0;
 VctProof.walk(position,lines,(seq,node,parent,m)=>{
   const idx=parent==null?id:kids(parent).find(k=>row(k)[1]===m);
   if(idx==null)throw Error('검증한 수순을 연결할 수 없습니다.');
   if(!node.pv.length&&!verifyBase(seq))return idx;
   const prev=checkedReading(idx);
   const item={vct:true,proofVersion:421,vctLoss:node.loss,s:'0',w:node.loss?0:1,
     d:0,t:0,n:0,alts:[],pv:node.pv,saved:idx===id?lines.length:node.kids.size,stamp:Date.now()};
   if(prev&&mate(prev)&&prev.s.startsWith('-')===node.loss&&prev.pv?.[0]!==node.pv[0])item.alts.push({...prev,alts:[]});
   row(idx)[5]=withScores(prev,item);row(idx)[6]=proofBinding(seq,item);
   proofMemory.put(seq,node.loss,node.pv);
   touched.push(idx);proofs++;
   return idx
 });
 return proofs
}
function verifiedVct(v){return !!(v?.vct||v?.childVct)&&v.proofVersion===421&&!v.partial}
function provenWin(v){return verifiedVct(v)&&!v.vctLoss}
function storedScore(v){
 if(!v.vct)return v;
 const loss=v.vctLoss??v.s.startsWith('-');
 return {...v,s:'0',vctLoss:loss,w:loss?0:1}
}

const canRelax=typeof WebAssembly==='object'&&WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,16,1,14,0,65,0,253,15,65,0,253,15,253,128,2,26,11]));
const cores=Math.max(1,Math.min(32,navigator.hardwareConcurrency||2));
const compactDevice=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)||navigator.userAgentData?.mobile||navigator.maxTouchPoints>1&&/Macintosh/.test(navigator.userAgent);
const lowMemory=navigator.deviceMemory>0&&navigator.deviceMemory<=2;
const safeBudget=lowMemory?1:compactDevice?Math.min(4,Math.max(1,Math.floor(cores/2))):Math.min(16,Math.max(2,cores-2));
const canShare=!!self.crossOriginIsolated&&typeof SharedArrayBuffer==='function'&&!new URLSearchParams(location.search).has('lite');
let singlePage=false;
function threadPlan(paired,light=false){
 const fallback=singlePage||!canShare||light;
 const budget=Math.min(cores,Math.max(1,Number(settings.threads)||safeBudget));
 if(fallback)return {main:1,peer:paired&&cores>1&&budget>1?1:0,fast:canRelax&&!singlePage};
 if(!paired||budget<2)return {main:budget,peer:0,fast:canRelax};
 const main=Math.max(1,Math.floor(budget*.45));
 return {main,peer:budget-main,fast:canRelax}
}
// Resolve once per job, after the hardware limit and the thread split.
function integratedVersion(threads){
 if(!settings.parallel||settings.studyV2===false||!canShare||singlePage)return '';
 return settings.pinV2===true||threads>16?'V2':'V4'
}
function hardwareInfo(job,q,part){
 if(q.type==='hardware'){
   job.hw[part]={threads:q.threads,hardware:q.hardware,nps:0,at:0};
   drawRate(job);return true
 }
 if(q.type==='rate'){
   const item=job.hw[part];
   if(item&&q.nps>0){item.nps=q.nps;item.at=performance.now()}
   return true
 }
 return false
}
function drawRate(job){
 if(active!==job)return;
 const a=job.hw.main,b=job.peer&&job.hw.peer;
 const running=[a,b].filter(Boolean);
 const count=running.reduce((n,v)=>n+v.threads,0);
 const nps=running.reduce((n,v)=>n+(performance.now()-v.at<15000?v.nps:0),0);
 const engine=$('runtime');
 engine.hidden=!count;
 if(!count)return;
 const hint=running.map(v=>v.threads+'스레드 · '+v.hardware).join(' / ');
 const speed=nps>0?'초당 '+(nps>=10000?(nps/10000).toFixed(1)+'만':Math.round(nps).toLocaleString('ko-KR'))+' 노드':'탐색 준비 중';
 text('cpuCount',count+'스레드'+(job.v2?' · 자동 연구 '+job.studyVersion:job.restarting?' · 집중 탐색 복구 중':b?' · 병행':job.focusUnavailable?' · 단독':'')+(job.continuedAt?' · 깊이 '+job.continuedAt+'에서 이어 읽기':job.reused?' · 기록 재사용':''));
 text('nps',speed);
 engine.title=hint+' · 최근 탐색 속도의 합계'+(job.lastPeerIssue?' · 직전 보조 엔진 응답 '+job.lastPeerIssue:'')
}

const Verify=new WebAssembly.Instance(new WebAssembly.Module(ruleData)).exports;
const mate=x=>/^[+-]?M\d+$/.test(x?.s||''), player=p=>p?'백':'흑';
// Every stored evaluation is relative to the side to move at its node.
// A lost child proves a winning move one ply up. A won child only refutes
// that particular move; other defences may still exist.
// A result is evidence for a particular move, not a replacement for the
// newest evaluation of every other move at this position.
function strengthOf(v){
 if(!v||v.partial)return 0;
 if(verifiedVct(v))return v.foreign?3:6;
 if(v.forcedChild)return 5;
 if(mate(v))return v.liveOnly?1.5:v.foreign?2:4;
 return 1
}
function withScores(prev,value){
 const current={...value,stamp:Date.now()},now=new Map(),past=new Map();
 for(const v of [value,...(value.alts||[])]){
   const m=v.pv?.[0];
   if(m!=null&&strengthOf(v)>strengthOf(now.get(m)))now.set(m,v)
 }
 if(prev)for(const x of [prev,...(prev.alts||[]),...(prev.past||[])]){
   const m=x.pv?.[0];
   if(m==null||x.vct||x.partial||strengthOf(now.get(m))>=strengthOf(x)||strengthOf(past.get(m))>=strengthOf(x))continue;
   if(x.liveOnly&&now.has(m)&&!now.get(m).liveOnly)continue;
   const {s,w,pv,d,n,t}=x;
   past.set(m,{s,w,pv,d,n,t,stamp:x.stamp||prev.stamp||0,...(x.foreign?{foreign:true}:{}),...(x.liveOnly?{liveOnly:true}:{})})
 }
 let guesses=0;
 current.past=Array.from(past.values()).filter(x=>mate(x)||guesses++<32);
 return current
}
// Imported analysis is optional. Check each distinct line only once
// against its actual ancestors, including black fouls and game over.
// Keep the original record and annotations intact when hiding a bad line.
const examinedRows=new WeakMap();
function checkedReading(id=book.now){
 const r=row(id),v=r?.[5];
 if(!v||!v.foreign&&!v.alts?.some(x=>x.foreign)&&!v.past?.some(x=>x.foreign))return v;
 const cache=examinedRows.get(r);
 if(cache?.raw===v)return cache.value;
 const at=seqOf(id);
 const legal=x=>{
   if(!x?.pv?.length)return !x?.foreign&&verifiedVct(x);
   if(!verifyBase(at))return false;
   for(let i=0;i<x.pv.length;i++){
     const m=x.pv[i];
     if(!Number.isInteger(m)||m<0||m>=225)return false;
     const terminal=Verify.place(m);
     if(!terminal)continue;
     if(i+1!==x.pv.length||terminal!==1&&terminal!==2)return false;
     if(mate(x)||verifiedVct(x)){
       const lost=x.vct?x.vctLoss:x.s.startsWith('-');
       if(terminal!==1+(at.length+Number(lost))%2)return false
     }
   }
   return true
 };
 const alts=(v.alts||[]).filter(legal),past=(v.past||[]).filter(legal);
 const value=legal(v)?{...v,alts,past}:alts.length||past.length?
   {s:'0',w:.5,d:0,n:0,t:0,pv:[],stamp:v.stamp,alts,past,foreign:true}:null;
 examinedRows.set(r,{raw:v,value});
 return value
}
const closedReplies=new WeakSet();
function fromChild(id,checkReply=true){
 if(checkReply&&!verifiedVct(checkedReading(id))&&(closedReplies.has(row(id))||row(id)[7]===1)){
   const settled=defenceState(id);
   if(settled?.closed){
     const v=defenceOutcome(settled);
     return {s:'+M500',w:1,pv:[row(id)[1],...v.pv],d:0,n:0,t:0,alts:[],source:'방어 확인',derived:true,forcedChild:true}
   }
 }
 let c=checkedReading(id);const m=row(id)[1];
 // A child with a known winning reply is refuted. Stop at that edge:
 // one refuted defence never establishes a forced loss at its parent.
 if(checkReply&&(!mate(c)||c.liveOnly)&&!c?.vct){
   for(const j of kids(id)){
     const leaf=checkedReading(j);
     if(!(verifiedVct(leaf)&&leaf.vctLoss)&&(!mate(leaf)||!leaf.s.startsWith('-M')))continue;
     const back=fromChild(j,false);
     if(back&&strengthOf(back)>strengthOf(c))c=back;
     if(verifiedVct(c)&&!c.foreign)break
   }
 }
 if(!c||c.partial||!c.pv.length&&!verifiedVct(c)||c.pv.includes(m))return;
 if(c.vct&&c.proofVersion!==421)return;
 if(verifiedVct(c))return {s:'0',w:c.vctLoss?1:0,pv:[m,...c.pv],childVct:true,proofVersion:421,vctLoss:!c.vctLoss,
   d:0,n:0,t:0,stamp:c.stamp,foreign:c.foreign,liveOnly:c.liveOnly,source:'다음 국면',derived:true};
 const loss=c.s.startsWith('-'),dist=Number(c.s.replace(/[+-]?M/,''))+1;
 if(mate(c)&&loss&&c.alts?.some(v=>!v.s.startsWith('-M')))return;
 return {s:c.vct?'0':mate(c)?(loss?'+M':'-M')+dist:String(-Number(c.s)),w:1-c.w,pv:[m,...c.pv],childVct:c.vct,
   d:c.d,n:c.n,t:c.t,stamp:c.stamp,foreign:c.foreign,liveOnly:c.liveOnly,source:'다음 국면',derived:true}
}
function positionValues(id,savedOnly=false){
 const current=!savedOnly&&id===book.now?probeValue:null,stored=checkedReading(id),ev=current||stored,map=new Map();
 const put=(v,source)=>{
   const m=v?.pv?.[0];
   if(m!=null&&(!map.has(m)||strengthOf(v)>strengthOf(map.get(m))))map.set(m,{...v,source})
 };
 if(ev)for(const v of [ev,...(ev.alts||[])])put(v,'');
 if(current&&stored)for(const v of [stored,...(stored.alts||[])])put(v,'저장');
 const indexed=new Set(kids(id).map(i=>row(i)[1]));
 for(const v of stored?.past||[])if(indexed.has(v.pv[0]))put(v,'이전');
 for(const j of kids(id)){
   if(row(j)[4]===1)continue;
   const c=fromChild(j);if(!c)continue;
   const m=c.pv[0],old=map.get(m);
   // A completed search one ply down has already spent a ply on this move.
   // Prefer deeper evidence for that move only. An estimate never demotes a mate.
   const depth=(c.d||0)+1,prior=old?.d||0;
   const newer=(c.stamp||0)>(old?.stamp??ev?.stamp??0);
   if(!old||strengthOf(c)>strengthOf(old)||strengthOf(c)===strengthOf(old)&&!mate(old)&&!old.vct&&(depth>prior||depth===prior&&newer))map.set(m,c)
 }
 return Array.from(map.values())
}
// The defence list is exhaustive. Current-session estimates, imported
// labels and unverified tactical paths cannot close a position.
function defenceState(id=book.now){
 if(!book||id===book.now&&over)return;
 const seq=id===book.now?moves:seqOf(id);
 if(seq.length<6)return;
 const shape=responseSets.analyse(seq,Verify);
 if(!shape)return;
 const saved=positionValues(id,true);
 const values=new Map(saved.map(x=>[x.pv[0],x]));
 const pending=[],lost=[];
 for(const m of shape.remaining){
   const v=values.get(m);
   if(v&&!v.foreign&&!v.partial&&!v.liveOnly){
     if(provenWin(v)||mate(v)&&!v.s.startsWith('-'))return;
     if(verifiedVct(v)&&v.vctLoss||mate(v)&&v.s.startsWith('-')){lost.push(v);continue}
   }
   pending.push(m)
 }
 if(!pending.length)closedReplies.add(row(id));
 return {shape,pending,lost,total:shape.remaining.length,closed:!pending.length}
}
function defenceOutcome(status){
 const d=status.lost.slice().sort((a,b)=>(Number(b.s.split('M')[1])||0)-(Number(a.s.split('M')[1])||0))[0];
 return {s:'0',w:0,pv:d?.pv||[],d:0,n:0,t:0,alts:[],closure:status}
}
function defenceReason(status){
 const {shape}=status;
 const immediate=shape.excluded.every(e=>e.length===2);
 return '나머지 '+shape.excluded.length+'곳은 '+(immediate?'두 수 안에':'네 수 안에')+' 패배'+(shape.banned.length?' · 금수 '+shape.banned.length+'곳 제외':'')
}
function defenceMeter(d){
 if(!d||d.closed)return;
 const row=$('defences');row.hidden=false;
 row.textContent=player(d.shape.side)+' 방어 '+d.lost.length+'/'+d.total+'곳 패배 확인 · '+d.pending.slice(0,6).map(coord).join(' ')+(d.pending.length>6?' 외 '+(d.pending.length-6)+'곳':'')+' 남음';
 row.title=defenceReason(d)
}
function candidates(){
 if(over)return {main:null,values:[]};
 const stored=checkedReading(),ev=strengthOf(stored)>strengthOf(probeValue)?stored:probeValue||stored,values=positionValues(book.now);
 const defence=defenceState();
 if(defence?.closed&&!verifiedVct(ev))return {main:defenceOutcome(defence),values:positionValues(book.now,true)};
 const forced=values.find(x=>provenWin(x)&&!marks[x.pv[0]]);
 if(forced)return {main:forced,values:[forced,...values.filter(x=>x!==forced)]};
 if(verifiedVct(ev))return {main:ev,values};
 const wins=values.filter(x=>mate(x)&&x.s[0]!=='-'&&!marks[x.pv[0]]);
 if(wins.length&&!ev?.vct){
   const best=wins.sort((a,b)=>Number(!!a.liveOnly)-Number(!!b.liveOnly)||Number(a.s.split('M')[1])-Number(b.s.split('M')[1]))[0];
   return {main:best,values:[best,...values.filter(v=>v!==best)]}
 }
 const first=ev&&values.find(x=>x.pv[0]===ev.pv[0]);
 if(ev?.vct||mate(ev)&&!verifiedVct(first))return {main:first??ev,values};
 // Compare from the side to move regardless of the user's display perspective.
 const viable=values.filter(v=>!mate(v)&&!v.vct&&!v.childVct&&!v.partial&&!marks[v.pv[0]]&&v.source!=='이전');
 const refuted=!!(first&&!first.liveOnly&&(first.childVct&&first.vctLoss||mate(first)&&first.s.startsWith('-')));
 const best=viable.sort((a,b)=>b.w-a.w||Number(b.s)-Number(a.s))[0];
 if(best&&(refuted||first?.derived||best.derived||!first)){
   return {main:best,values:[best,...values.filter(v=>v!==best)]}
 }
 return {main:refuted?null:first,values,refuted}
}
function recordAt(id,x){
 const r=row(id),prev=checkedReading(id);
 const measure=v=>v?.pv?.length&&!v.vct&&!v.partial&&!mate(v)&&Number.isFinite(v.d)&&v.d>0;
 const better=(u,v)=>!measure(v)||u.d>v.d||u.d===v.d&&u.n>v.n;
 // A low-depth preview can be displayed while it is running, but it
 // cannot erase a deeper estimate on a quick return to the board.
 if(x.liveOnly&&!mate(x)&&measure(prev)&&better(prev,x)&&!(x.alts||[]).some(mate))return;
 if(measure(prev)&&better(prev,x)&&better(prev,r[8]?.deep)){
   const {d,n,t,w,s,pv,stamp,liveOnly,foreign}=prev;
   r[8]={...r[8],deep:{d,n,t,w,s,pv,stamp,liveOnly,foreign}}
 }
 let next=withScores(prev,x);
 if(prev&&!verifiedVct(next)&&((prev.vct&&prev.proofVersion===421)||mate(prev)&&(!prev.liveOnly||next.liveOnly)&&strengthOf(prev)>strengthOf(next))){
   next=withScores(next,prev)
 }
 row(id)[5]=next
}
// W/L belongs to the person choosing this move. Distances include
// this move and belong to the parent, not to the position after playing it.
function winTag(x){
 const n=Number(x.s.split('M')[1]);
  if(n>225)return x.s.startsWith('-')?'L':'W';
 return (x.s.startsWith('-')?'L':'W')+n
}
function markedTree(){
 const rows=book.rows.slice(),count=rows.length;
 for(let id=0;id<count;id++){
   if(!row(id)[5]&&!kids(id).length)continue;
   const childrenByMove=new Map(kids(id).map(j=>[row(j)[1],j]));
   const details=[];
   for(const v of positionValues(id)){
     if(!mate(v)&&!verifiedVct(v)||v.partial||v.liveOnly||!v.pv?.length)continue;
   const m=v.pv[0],full=verifiedVct(v)?(v.vctLoss?'L':'W'):winTag(v);
     if(!Number.isInteger(m)||m<0||m>=225||full.length>1&&Number(full.slice(1))<1)continue;
     const tag=full.length<=3?full:full[0]+'+';
     let j=childrenByMove.get(m);
     if(j==null){
       // Materialize only a legal scored candidate. Do not guess mate
       // distances along the remainder of a truncated principal variation.
       const start=seqOf(id);
       if(!verifyBase(start))continue;
       const outcome=Verify.place(m);if(outcome<0||outcome>2)continue;
       j=rows.push([id,m,'',tag,1])-1;childrenByMove.set(m,j)
     }else if(!rows[j][3]){
       rows[j]=rows[j].slice();rows[j][3]=tag
     }
     if(rows[j][3]!==full)details.push(coord(m)+' '+full)
   }
   if(details.length){
     const note='[수담] '+details.join(' · ');
     const prev=rows[id][2]||'';
     if(!prev.split('\n').includes(note)){
       rows[id]=rows[id].slice();rows[id][2]=prev?prev+'\n'+note:note
     }
   }
 }
 return {...book,rows}
}
function scoreText(x,short=false,who=turn()){
 if(x.forcedChild)return short?'W':player(who)+'승 · 방어 확인';
 if(x.closure){
   const n=x.closure.total;
   return short?'L':player(1-x.closure.shape.side)+'승 · '+(n?'방어 '+n+'/'+n+' 확인':'방어 불가')
 }
 if(verifiedVct(x))return short?(x.vctLoss?'L':'W'):player(x.vctLoss?1-who:who)+'승 · VCT';
 if(x.childVct)return player(1-who)+' VCT';
 if(x.vct)return short?(x.proofVersion===421?'VCT':'이전'):player(x.vctLoss?1-who:who)+' VCT'+(x.proofVersion===421?'':' · 이전 기록');
 if(mate(x)){
  const black=who===Number(x.s.startsWith('-'));
  if(x.liveOnly&&short)return x.s.startsWith('-')?'L?':'W?';
  return short?winTag(x):(x.liveOnly?'잠정 ':'')+(black?'흑승 ':'백승 ')+(Number(x.s.split('M')[1])>225?'· 거리 미정':x.s.replace(/[+-]/g,''))
 }
 const pov=settings.view==='black'?0:who,invert=who!==pov,n=Number(x.s)*(invert?-1:1);
 let text=settings.pct?((invert?1-x.w:x.w)*100).toFixed(short?0:1)+'%':(n>0?'+':'')+n;
 return short?text:player(pov)+(settings.pct?' 추정 ':' ')+text
}
function unscoredMoves(values){
 if(over||!moves.length)return [];
 const shape=responseSets.analyse(moves,Verify);
 if(!shape)return [];
 const seen=new Set(values.filter(v=>!v.partial&&v.pv?.length).map(v=>v.pv[0]));
 return shape.remaining.filter(x=>!seen.has(x))
}
function showMissing(ev,values){
 const missing=ev?.closure||verifiedVct(ev)||mate(ev)?[]:unscoredMoves(values);
 $('missed').hidden=!missing.length;
 if(!missing.length)return;
 text('missingCount','미평가 방어 후보 '+missing.length+'곳');
 text('missingNames',missing.map(coord).join(' '));
 $('scanMissing').disabled=busy
}
$('scanMissing').onclick=()=>run('missing');
function candidateProgress(values,closed){
 const list=values.filter(v=>v.pv?.length&&!marks[v.pv[0]]&&!moves.includes(v.pv[0])&&!v.partial);
 const checked=list.length;
 const wins=list.filter(v=>!v.liveOnly&&(mate(v)||verifiedVct(v))).length;
 $('progressRow').hidden=checked<2||!!closed;
 if(checked<2||closed)return;
 text('covered','후보 '+checked+'곳 · 승패 '+wins+'곳');
 text('pending',(checked-wins)+'곳 미확정');
 $('coverFill').style.width=(100*wins/checked)+'%';
 $('progressRow').title='현재 판의 평가 목록 기준입니다. 이번 탐색과 이전 분석에서 얻은 후보를 합쳐 한 자리씩 셉니다.'
}
function renderAnalysis(){
 const {main:ev,values,refuted}=candidates(),state=ev?.closure?defenceReason(ev.closure):verifiedVct(ev)?'Quintet 강제승 확인 · '+(ev.saved||1)+'개 수순':refuted?'저장한 응수에서 패배 · 다른 방어 확인':ev?.derived?(mate(ev)?'다음 국면에서 확인한 승리':'다음 국면의 평가 반영'):ev?.vct?'Quintet 전술 트리':mate(ev)?(ev.liveOnly?'탐색 도중에 나온 잠정 결과':'랩피 승패 표시'):ev?'저장한 분석':'현재 국면에서 분석을 시작하세요';
 text('score',ev?scoreText(ev):refuted?'다른 방어 확인':over||'분석 대기');
 const pct=ev?100*(turn()?1-ev.w:ev.w):50;
 $('bar').firstElementChild.style.width=pct+'%';
 text('work',ev?.closure?'':ev?.backed?'하위 수순에서 확인':ev?(ev.vct?(ev.partial?'대표 수순':'트리 확인'):(ev.d?'깊이 '+ev.d+' · ':'')+Intl.NumberFormat('ko-KR',{notation:'compact'}).format(ev.n||0)+' 노드'):'');
 text('stage',over?'대국 종료':!busy&&row()[5]?.foreign&&!checkedReading()?'규칙에 맞지 않는 평가 수순 제외':ev?.closure?state:phaseText||(!moves.length?'첫 수를 놓거나 수순을 불러오세요.':state));$('pin').disabled=!moves.length;
 const nextVersion=integratedVersion(threadPlan(false).main);
 const action=$('auto').querySelector('.studyMode');
 if(action)action.textContent=nextVersion?'자동 연구 '+nextVersion:'자동 연구';
 $('auto').disabled=!!over||!moves.length;$('auto').hidden=busy;
 for(let k of ['replies','vct'])$(k).disabled=busy||!!over||!moves.length;
 $('stop').hidden=!busy;$('line').disabled=!ev?.pv?.length;
 const previous=book.now?checkedReading(row()[0]):null;
 const last=moves.at(-1);
 const signal=previous&&[previous,...previous.alts||[],...previous.past||[]].find(x=>mate(x)&&!x.partial&&x.pv?.[0]===last);
 $('priorResult').hidden=!!over||!signal||mate(ev)||!!ev?.vct;
 if(!$('priorResult').hidden)text('priorResult','앞 국면에서 '+coord(last)+' '+scoreText(signal,false,1-turn())+' · 이 자리의 평가는 별도입니다.');
 const deep=row()[8]?.deep;
 if($('priorResult').hidden&&deep&&deep.pv?.length&&deep.d>(ev?.d||0)&&!mate(ev)&&!ev?.vct&&!over){
   $('priorResult').hidden=false;
   text('priorResult','이전 분석 깊이 '+deep.d+' · '+coord(deep.pv[0])+' · '+scoreText(deep,false,turn()))
 }
 const host=$('results'),previousTop=host.dataset.at===String(book.now)?host.scrollTop:0;
 host.dataset.at=book.now;host.replaceChildren();
 candidateProgress(values,ev?.closure);showMissing(ev,values);
 if($('trialHint'))$('trialHint').hidden=!values.some(v=>mate(v)&&v.liveOnly);
 $('legend').hidden=!values.some(v=>mate(v)||verifiedVct(v))&&!kids().some(id=>/^L(?:[0-9]+|[+])$/.test(row(id)[3]));
 for(const x of values){
  if(!x.pv.length)continue;
  const el=button('',()=>viewLine(x),x.source?'cand recalled':'cand');
  if(x.source){const a=document.createElement('small');a.textContent=x.source;el.append(a)}
  for(let [tag,v]of [['b',coord(x.pv[0])],['span',x.pv.slice(1,9).map(coord).join(' ')||'수순 보기'],['strong',scoreText(x,true)]]){
    const a=document.createElement(tag);a.textContent=v;el.append(a)
  }
  el.title=scoreText(x)+' · 깊이 '+x.d+' · '+x.pv.map(coord).join(' ');$('results').append(el)
 }
 $('results').scrollTop=previousTop;
 $('stop').textContent=active?.mode==='auto'?'자동 연구 멈추기':'탐색 멈추기';
 $('reverse').disabled=busy||pinned===null||pinned===book.now||pinned!==0&&!ids.includes(pinned)
}
function verifyBase(arr){
 Verify.reset();
 for(let m of arr)if(Verify.place(m)!==0)return false;
 return true
}
function insertLine(parent,startSeq,pv,src,touched){
 if(!verifyBase(startSeq))return -1;
 let current=parent;
 for(let i=0;i<pv.length;i++){
   const p=pv[i];if(!Number.isInteger(p)||p<0||p>224)return -1;
   let v=Verify.place(p);if(v<0||v>2||(v&&i<pv.length-1))return -1
 }
 for(const p of pv){
   const old=kids(current).find(j=>row(j)[1]===p),update=old===undefined||row(old)[4]===1;
   current=add(current,p,src);if(update)touched.push(current)
 }
 return current
}
// At a double winning threat, include the two natural blocks and the
// final five. Check each branch with the exact same rules used on the board.
function addFinish(id,seq,src,touched,more){
 if(seq.length>223||!verifyBase(seq))return;
 const attacker=1-seq.length%2, board=new Uint8Array(225);
 seq.forEach((x,i)=>board[x]=1+i%2);
 const wins=[];
 for(let x=0;x<225;x++)if(!board[x]){
   for(let [dx,dy] of [[1,0],[0,1],[1,-1],[1,1]]){
     let n=1;
     for(let sign of [-1,1]){
       let a=x%15,b=Math.floor(x/15);
       for(;;){a+=dx*sign;b+=dy*sign;if(a<0||a>14||b<0||b>14||board[b*15+a]!==attacker+1)break;n++}
     }
     if(n===5||attacker===1&&n>5){wins.push(x);break}
   }
 }
 if(wins.length<2)return;
 for(let d of wins){
  for(let w of wins)if(d!==w){
    verifyBase(seq);if(Verify.place(d)===0&&Verify.place(w)===attacker+1){
      if(insertLine(id,seq,[d,w],src,touched)>=0)more?.push([d,w]);break
    }
  }
 }
}
function previousFocus(){
 // Coordinate hints only. Re-check a nearby decision before pursuing a remote line.
 const start=moves.length,queue=[book.now];let best=[],rank=-1;
 for(let k=0;k<queue.length&&k<12000;k++){
   const j=queue[k],ev=checkedReading(j),p=path(j).length-start;
   if(p>20)continue;
   if(p&&(mate(ev)||ev?.vct)){
    const score=(p===1&&ev.s.startsWith('-M')?100:0)+(p===1?30:0)-p;
    if(score>rank){best=seqOf(j).slice(start);rank=score}
   }
   if(queue.length<12000)for(const i of kids(j))if(row(i)[4]!==1)queue.push(i)
 }
 return best
}
function saveLine(v,go=false){
 if(!v?.pv?.length)return;
 let touched=[],id=insertLine(book.now,moves,v.pv,2,touched);
 if(id<0)return notice('판정과 맞지 않는 수순은 추가하지 않았습니다.');
 persist(touched);branches();draw();$('modal').close();
 if(go){stopRun();jump(id)}else notice(touched.length?'예상 '+v.pv.length+'수를 분기로 저장했습니다.':'이미 저장된 수순입니다.')
}
function releasePeer(job){
 clearTimeout(job.delay);job.startFocus=null;job.restarting=false;job.peer?.terminate();job.peer=null;job.peek=null;job.refocus=null
}
function stopRun(reason){
 if(!active)return;
 keepStudy(active);
 if(active.mode==='auto'&&!active.complete&&!reason&&active.peer?.park?.())active.peer=null;
 const held=active.v2&&!active.complete&&!reason&&active.worker.park?.();
 $('defences').hidden=true;$('descent').hidden=true;$('progressRow').hidden=true;releasePeer(active);if(!held)active.worker.terminate();active=null;busy=false;clearInterval(watch);text('clock','');$('runtime').hidden=true;
 phaseText=reason||'분석 멈춤 · 현재까지의 결과 보존';probeValue=null;
 if(book){renderAnalysis();branches();draw()}
}
// A single block is worth a separate search when every other legal
// placement permits an immediate five. Recheck both moves with the actual
// rules, including black forbiddens, overlines and the defender's own win.
function onlyBlock(seq){
 if(seq.length<7||!verifyBase(seq))return;
 const shape=responseSets.analyse(seq,Verify);
 if(shape?.remaining.length===1&&shape.excluded.every(r=>r.length===2))return shape.remaining[0]
}
// A candidate that makes a four is often cheaper to verify. This is
// ordering information only; Rapfi must search the opponent's full position.
function hasFour(seq,m){
 const stone=1+seq.length%2;
 const a=new Uint8Array(225);seq.forEach((v,i)=>a[v]=1+i%2);a[m]=stone;
 const x=m%15,y=m/15|0;
 for(const [u,v]of [[0,1],[1,0],[1,-1],[1,1]]){
   for(let off=-4;off<=0;off++){
     const xx=x+off*u,yy=y+off*v;
     if(xx<0||xx+4*u>14||yy<0||yy>14||yy+4*v<0||yy+4*v>14)continue;
     let own=0,empty=0;
     for(let j=0;j<5;j++){const z=a[xx+u*j+(yy+v*j)*15];if(z===stone)own++;if(!z)empty++}
     if(own!==4||empty!==1)continue;
     const has=i=>xx+u*i>=0&&xx+u*i<15&&yy+v*i>=0&&yy+v*i<15&&a[xx+u*i+(yy+v*i)*15]===stone;
     if(stone===2||!has(-1)&&!has(5))return true
   }
 }
 return false
}
// Compare completed root and child searches from the same player's view.
// Never use a preview or a saved file as a search score.
function refreshContenders(job,p,v){
 if(p.length>1)return;
 if(!p.length&&v?.pv?.length&&!mate(v))job.leading=v.pv[0];
 const update=(m,s,d)=>{
   if(!Number.isFinite(s)||m==null)return;
   const prev=job.scores.get(m);
   if(!prev||d>=prev.depth-2)job.scores.set(m,{score:s,depth:d})
 };
 if(p.length===1){
   if(mate(v)){
     if(!v.s.startsWith('-'))job.refuted.add(p[0])
   }else{job.tested.add(p[0]);update(p[0],-Number(v.s),(v.d||0)+1)}
 }else for(const x of [v,...v.alts]){
   if(!x.pv?.length)continue;
   if(mate(x)){if(x.s.startsWith('-'))job.refuted.add(x.pv[0]);continue}
   update(x.pv[0],Number(x.s),x.d||0)
 }
 const list=Array.from(job.scores).filter(([m,x])=>x.score>=200&&!job.refuted.has(m))
  .sort((a,b)=>b[1].score-a[1].score||b[1].depth-a[1].depth);
 const best=list[0]?.[1].score;
 job.contenders=best>=260?list.filter(([m,x])=>best-x.score<=160).map(([m])=>m):[]
}
function run(mode,via=[]){
 if(!moves.length)return notice('한 수 이상 둔 뒤 분석해 주세요.');
 if(over||!verifyBase(moves))return notice('대국이 끝났거나 금수인 국면입니다.');
 stopRun();marker=null;$('mark').setAttribute('aria-pressed',false);
 const defence=mode==='auto'&&!via.length?defenceState():null;
 if(defence?.closed&&!verifiedVct(checkedReading())){if(row()[7]!==1){row()[7]=1;persist([book.now],false)}phaseText=defenceReason(defence);probeValue=null;renderAnalysis();draw();return}
 if(mode==='auto'&&!via.length&&candidates().main?.forcedChild){
   phaseText='응수 전체 확인 · 추가 탐색 없음';probeValue=null;renderAnalysis();draw();return
 }
 if(mode==='auto'&&!via.length&&verifiedVct(checkedReading())&&proofMemory.get(moves)?.loss===row()[5].vctLoss){
   phaseText='Quintet 검증 결과 재사용 · 추가 탐색 없음';probeValue=null;
   renderAnalysis();draw();return
 }
 const targeted=defence?.lost.length>0&&!mate(checkedReading())&&!verifiedVct(checkedReading());
 const focus=candidates().main;
 const review=mate(focus)&&focus.s.startsWith('+M')?focus.pv.slice(0,12):[];
 const plan=threadPlan(!targeted&&mode==='auto'&&settings.parallel&&!via.length&&!review.length,mode==='vct');
 const drill=mode==='auto'&&!targeted&&!via.length&&!review.length?priorBranch(book.now):[];
 const studyVersion=mode==='auto'&&!via.length?integratedVersion(plan.main+plan.peer):'';
 // Both use the v2 worker protocol. Keep held searches separate by version.
 const v2=!!studyVersion;
 if(v2){plan.main+=plan.peer;plan.peer=0;plan.v2=true;plan.studyVersion=studyVersion}
 const worker=v2?leaseStudy('peer',{...plan,peer:plan.main}):mode==='auto'?leaseStudy('main',plan):new Worker('__WORKER__'),job=active={worker,book,hw:{},mode,v2,studyVersion,defence, targeted,root:book.now,base:moves.slice(),studied:0,lines:0,refuted:new Set(),scores:new Map(),tested:new Set()};
 busy=true;clockStart=Date.now();phaseText='분석 준비 중';showDescent([],phaseText);$('progressRow').hidden=true;renderAnalysis();
 function tick(){drawRate(job);const d=Math.floor((Date.now()-clockStart)/1000);text('clock',(job.peer&&job.peerPoint!=null?coord(job.peerPoint)+' · ':'')+(job.v2stats?.unique?job.v2stats.unique+'곳 · ':job.studied?job.studied+'곳 · ':'')+(job.backed?'역산 '+job.backed+'곳 · ':'')+Math.floor(d/60)+'분 '+d%60+'초')}
 let lastWrite=performance.now();
 tick();watch=setInterval(()=>{
   tick();
   if(performance.now()-lastWrite>=30000){
     lastWrite=performance.now();checkpointStudy()
   }
 },1000);if(defence?.lost.length)defenceMeter(defence);
 function recover(){
    if(singlePage||job.complete||mode==='vct')return false;
    singlePage=true;stopRun();closeStudies();notice('호환 모드로 분석을 다시 시작합니다.');run(mode,via);return true
 }
 worker.onerror=event=>{if(active!==job||event.target!==job.worker)return;event.preventDefault();if(!recover())stopRun('엔진 오류 · 화면을 새로고침해 주세요.')};
 worker.onmessage=event=>{if(event.target===job.worker)receive(event.data)};
 function receive(q){
   if(active!==job)return;
   if(hardwareInfo(job,q,'main')){
     if(q.type==='hardware')job.startFocus?.();
     return
   }
   if(q.type==='unpark'){job.continuedAt=q.depth;job.observed=true;drawRate(job);phaseText=job.studyVersion+' · 깊이 '+q.depth+'에서 이어 읽기';text('stage',phaseText);return}
   if(q.type==='v2stats'){
     job.v2stats=q;
     if(!q.complete&&!job.complete){
       phaseText=job.studyVersion+' · 하위 국면 '+q.unique+'곳 검토'+(q.path?.length?' · '+(job.base.length+q.path.length)+'수 '+coord(q.path.at(-1)):'');
       text('stage',phaseText);showDescent(q.path||[],phaseText)
     }
     return
   }
   if(q.type==='handover'){job.reused=q.reused;drawRate(job);return}
   if(q.type==='itinerary'){job.continued=true;return}
   if(q.type==='joined'){job.usedBranch=true;job.handoff=q.from;return}
   if(q.type==='sample'||q.type==='proof'||q.type==='live'){
    job.observed=true;
    if(q.type==='live'&&(!job.v2||!q.path?.length))job.last={value:q.value,path:q.path||[]};
    else if(q.type==='sample'&&(!job.v2||!q.path?.length))job.last=null
   }
   if(q.type==='evidence'){job.evidence=q;return}
   try{
    const p=q.path||[],full=job.base.concat(p),atRoot=!p.length;
    if(q.type==='defences'){
      const d=job.defence&&defenceState();
      if(d?.lost.length&&!d.closed){defenceMeter(d);return}
      if(!p.length)candidateProgress(candidates().values,false);
      const node=$('defences'),side=full.length%2;
      node.hidden=!!job.complete||!q.checked;
      if(node.hidden)return;
      const head=p.length?p.map(coord).join(' ')+' 뒤 ':'';
      const wins=q.wins?q.wins+'곳에서 '+player(1-side)+'승 표시':'승리 수순 탐색 중';
      node.textContent=p.length?head+player(side)+' 응수 '+q.checked+'곳 검토 · '+wins+(q.examining==null?'':' · '+coord(q.examining)+' 확인 중'):
        '이번 탐색에서 '+player(side)+' '+q.checked+'곳 직접 검토'+(q.examining==null?'':' · '+coord(q.examining)+' 확인 중');
      return
    }
    if(q.type==='ranked'){
      job.ranked=true;
      if(job.peer&&job.peek)job.refocus?.(job.peek);
      return
    }
    if(q.type==='sample'&&mode==='auto'&&!job.v2)refreshContenders(job,p,q.value);
    if((atRoot&&((q.type==='sample'&&mate(q.value))||(q.type==='proof'&&q.checked)))||
       (p.length===1&&q.type==='sample'&&mate(q.value)&&q.value.s.startsWith('-M'))){
      job.complete=true;$('defences').hidden=true;$('progressRow').hidden=true;releasePeer(job)
    }
    if(q.type==='phase'){
     showDescent(p,q.name);
     phaseText=q.name+(!atRoot?' · '+full.length+'수 '+coord(p.at(-1)):'');text('stage',phaseText);return
    }
    if(q.type==='error'){if(q.mt&&recover())return;stopRun('분석 중단');return notice(q.reason)}
    if(q.type==='done'){
      const label=q.reason+(job.v2stats?.unique?' · 분기 '+job.v2stats.unique+'곳':'')+(job.backed?' · 역산 '+job.backed+'곳':'')+(job.proofs?' · Quintet '+job.proofs+'곳':'');
      stopRun((job.partial?'일부 수순 미검증 · 확인된 수만 저장':label)+(q.proofHits?' · '+q.proofHits+'회 재사용':''));return
    }
    if(q.type==='coverage'){phaseText='방어 후보 '+q.count+'개 확인';return}
    if(q.type==='live'){
     if(atRoot&&verifiedVct(checkedReading())&&proofMemory.get(job.base))return;
     // A completed loss at a child may be visible when the user immediately goes back.
     if(!atRoot&&mate(q.value)){
       const touched=[],j=insertLine(job.root,job.base,p,4,touched);
       if(j>=0){recordAt(j,{...q.value,liveOnly:true});persist([...touched,j]);draw();renderAnalysis()}
     }
     if(atRoot){
       probeValue={...q.value,liveOnly:true,alts:(q.value.alts||[]).map(v=>({...v,liveOnly:true}))};
       if(mate(probeValue)||probeValue.alts.length){recordAt(book.now,probeValue);persist([book.now])}
       renderAnalysis();draw()
     }else{
       text('stage',full.length+'수 '+coord(p.at(-1))+' 분석 중 · '+scoreText(q.value,true,full.length%2))
     }
     return
    }
    const touched=[],id=insertLine(job.root,job.base,p,4,touched);if(id<0)return;
    if(q.type==='proof'){
      let ok=0,best;const fullLines=[];
      for(let line of q.lines)if(line.length){
       const end=insertLine(id,full,line,3,touched);
       if(end>=0){
         ok++;best??=line;
         const more=[];
         if(ok<=160)addFinish(end,full.concat(line),3,touched,more);
         if(more.length)for(const suffix of more)fullLines.push(line.concat(suffix));else fullLines.push(line)
       }
      }
      if(!ok)return;
      let v=checkedReading(id);
      if(q.checked&&ok===q.lines.length&&!q.partial){
         job.proofs=(job.proofs||0)+markProvenTree(id,full,fullLines,touched)
      }else if(q.checked&&ok===q.lines.length){
        const item={vct:true,proofVersion:421,partial:q.partial,s:'0',w:1,d:0,t:0,n:0,alts:[],pv:best,saved:ok,stamp:Date.now()};
        if(v&&mate(v))item.alts.push({...v,alts:[]});
        row(id)[5]=withScores(v,item)
      }else if(!v)row(id)[5]={s:'0',w:.5,d:0,n:0,t:0,alts:[],pv:best,partial:true,saved:ok,stamp:Date.now()};
      if(ok!==q.lines.length||!q.checked||q.partial)job.partial=true;
      job.lines+=ok
    }else if(q.type==='sample'){
      if(q.value.backed)job.backed=(job.backed||0)+1;else job.studied++;
      const v={...storedScore(q.value),stamp:Date.now()},prev=checkedReading(id);
      if(!v.vct||!verifiedVct(prev))recordAt(id,v);
      if(v.vct&&proofMemory.get(full)?.loss===v.vctLoss)row(id)[6]=proofBinding(full,v);
      {
        // Repeated estimates are already stored in the candidate list. Keep
        // each actual visit, every decisive line and the initial preview.
        // A chosen variation is always materialised in full by saveLine.
        for(const x of [v,...v.alts])if(x.pv?.length){
          const fullLine=mode!=='auto'||!prev||mate(x)||x.vct;
          insertLine(id,full,fullLine?x.pv:x.pv.slice(0,1),2,touched)
        }
      }
    }
    if(atRoot)probeValue=null;
    persist([...new Set([...touched,id])]);branches();renderAnalysis();draw();
    if(job.defence&&active===job){
      const d=defenceState();
      if(d?.closed&&!verifiedVct(checkedReading())){
        job.complete=true;row()[7]=1;persist([book.now],false);stopRun(defenceReason(d));return
      }
      if(d?.lost.length&&!job.complete){
        defenceMeter(d);
        if(!job.v2&&!job.targeted&&d.lost.length>=2&&d.pending.length<=d.lost.length&&!mate(checkedReading())&&!verifiedVct(checkedReading())){
          stopRun();run('auto');return
        }
      }
    }
   }catch(e){stopRun('자동 추가 실패');warn(e)}
 };
 const evaluated=new Set(candidates().values.map(v=>v.pv[0]));
 const missing=kids().filter(i=>row(i)[4]!==1&&!evaluated.has(row(i)[1])).map(i=>row(i)[1]).slice(0,8);
 const forced=[];
 if(mode==='auto'&&!v2){
   const used=new Set(job.base);
   for(let m=0;m<225;m++)if(!used.has(m)&&hasFour(job.base,m)){
     const b=onlyBlock(job.base.concat(m));
     if(b!=null)forced.push([m,b])
   }
 }
 const request={drill,paired:!!plan.peer,resumeHint:mode==='auto'&&!drill.length&&Array.isArray(row()[8]?.last)?row()[8].last:[],replyCount:settings.replies,unscored:mode==='missing'?unscoredMoves(candidates().values):[],defence:targeted?{pending:defence.pending}:null,proven:mode==='auto'?proofMemory.descendants(job.base):[],threads:plan.main,fast:plan.fast,mode,forced,moves:job.base,via,missing,review,revisit:mode==='auto'&&!via.length?previousFocus():[],rules:ruleData,hash:settings.hash,count:settings.count,learned:settings.learned===true};
 if(v2){
   request.mode='v2';request.rolling=true;request.researchControl=studyVersion==='V4'?7:3;
   if(targeted)request.missing=[...new Set([...defence.pending,...request.missing])]
 }
 worker.postMessage(request);
 // A second, independent search stays at the original board. A branch score,
 // an isolated live mate or an error must never interrupt the main search.
 if(plan.peer){
   let failures=0;
   function startPeer(){
     const restart=failures>0;
     if(active!==job||job.complete||over)return;
     let peer;
     try{
       peer=job.peer=leaseStudy('peer',plan);
       const retryFocus=reason=>{
         if(active!==job||job.complete||over||job.peer!==peer)return;
         peer.discard?.();releasePeer(job);
         if(studySessions.has('other'))forgetFocus(studySessions.get('other'));
         job.peerPoint=null;
         delete job.hw.peer;
         job.lastPeerIssue=String(reason||'집중 탐색 중단').slice(0,150);
         if(++failures<=2){
           job.restarting=true;
           job.delay=setTimeout(startPeer,900*failures)
         }else job.focusUnavailable=true;
         tick()
       };
       peer.onerror=e=>{e.preventDefault();if(job.peer===e.target)retryFocus(e.message)};
       const forcedPoint=onlyBlock(job.base)??null;
       let streak=0,previous=null,point=forcedPoint;
       if(restart&&point==null){
         const top=candidates().main?.pv?.[0];
         if(top!=null&&!job.refuted.has(top)&&verifyBase(job.base)&&Verify.place(top)===0)point=top
       }
       if(point!==null)job.peerPoint=point;
       // When the two searches agree on the same unproved leader for a
       // long time, give one close competitor a fresh, unrestricted reply
       // search. Reuse the existing worker slot, never add a third search.
       let redirect=peer.redirect?{postMessage:()=>peer.redirect(),close(){}}:null,queued=null;
       function changeFocus(current){
         if(queued!==null)return false;
         if(rounds||!job.ranked||job.complete||point!==null||!job.contenders?.length||
            current.n<1500000||current.n>36000000||mate(current)||Number(current.s)<250)return false;
         const lead=job.contenders[0],best=job.scores.get(lead).score;
         const choices=job.contenders.filter(m=>m!==current.pv[0]&&!job.refuted.has(m));
         const forcingMoves=choices.filter(m=>job.scores.get(m).score>=Math.max(410,best-80)&&hasFour(job.base,m));
         // Prefer a forcing candidate already tested against free defence
         // over a nearly tied estimate from a multi-PV root iteration.
         const forcing=forcingMoves.find(m=>job.tested.has(m)&&job.scores.get(m).score>=best-45);
         // A shallow, slightly higher estimate is less useful than a move
         // with substantial independent defensive search. Use this only to
         // order closely scored moves. It is never a win or loss condition.
         const deep=choices.filter(m=>job.tested.has(m)&&job.scores.get(m).depth>=19&&
           job.scores.get(m).score>=Math.max(500,best-55))
           .sort((a,b)=>job.scores.get(b).depth-job.scores.get(a).depth)[0];
         const early=current.n<6000000;
         if(Number(current.s)>=1000||early&&forcing==null&&deep==null)return false;
         const top=current.pv[0];
         const agree=stable>=2&&top===job.leading&&choices.length>0&&
              !job.refuted.has(top)&&job.scores.get(top)?.score>=best-45;
         // Search the full defence after the agreed move. Only a loss for
         // the opponent or a separately checked result may establish a win.
         const move=forcing??(agree?top:deep??choices[0]);
         if(move==null||!verifyBase(job.base)||Verify.place(move)!==0)return false;
         // Finish the first board before changing sides. The result can
         // arrive while the redirection request is travelling to the host.
         if(redirect){
           try{
             redirect.postMessage(1);queued=move;return false
           }catch{redirect=null}
         }
         const old=peer;
         let next;
         try{
           next=new Worker('__WORKER__');
           next.onmessage=old.onmessage;
           next.onerror=old.onerror;
           old.terminate();
           point=job.peerPoint=move;visits.set(move,1);previous=null;streak=0;
           job.peer=peer=next;delete job.hw.peer;
           next.postMessage({...request,threads:plan.peer,rolling:true,mode:'challenge',moves:job.base.concat(move),hash:Math.min(32,request.hash),count:1});
           tick();return true
         }catch{
           next?.terminate();if(job.peer===next)releasePeer(job);
           return false
         }
       }
       let rounds=0;
       const visits=new Map();
       let lastTop=null,stable=0;
       function continueFocus(){
         if(active!==job||job.complete||over||job.peer!==peer)return;
         const chosen=queued;
         queued=null;redirect?.close();redirect=null;
         let next=null;
         if(chosen!=null&&!job.refuted.has(chosen)&&verifyBase(job.base)&&Verify.place(chosen)===0)next=chosen;
         else if(point==null){
            const leader=job.peek?.pv?.[0];
            const list=Array.from(new Set([leader,...job.contenders||[]]))
               .filter(m=>Number.isInteger(m)&&!job.refuted.has(m));
            list.sort((a,b)=>(visits.get(a)||0)-(visits.get(b)||0));
            for(const m of list){
              if(verifyBase(job.base)&&Verify.place(m)===0){next=m;break}
            }
         }
         if(next!=null)visits.set(next,1+(visits.get(next)||0));
         job.peerLast=null;rounds++;point=job.peerPoint=next;previous=null;streak=0;job.peek=null;
         if(job.hw.peer)job.hw.peer.nps=0;
         peer.postMessage({mode:'resumeFocus',point:next});
         tick()
       }
       job.refocus=changeFocus;
       peer.onmessage=event=>{
         if(active!==job||job.peer!==event.target||event.target!==peer)return;
         const q=event.data;
         if(q.type==='unpark'){
           job.continuedAt=q.depth;rounds=Math.max(rounds,1);
           drawRate(job);return
         }
         if(q.type==='hardware')job.restarting=false;
         if(hardwareInfo(job,q,'peer'))return;
         if(q.type==='canRedirect'){redirect=q.port;return}
         if(q.type==='available'){continueFocus();return}
         if(q.type==='error'||q.type==='done'){retryFocus(q.reason);return}
         if(q.path?.length||job.complete||!['sample','live'].includes(q.type))return;
         const raw=q.value;
         if(!raw?.pv?.length)return;
         if(!mate(raw)){
           job.observed=true;
           job.peerLast={path:point==null?[]:[point],value:raw}
         }
         if(point===null){
           if(!lastTop||raw.d!==lastTop.d||raw.pv[0]!==lastTop.pv[0]){
             stable=lastTop&&raw.d>lastTop.d&&raw.pv[0]===lastTop.pv[0]?stable+1:1;
             lastTop=raw
           }
           job.peek=raw
         }
         if(point===null&&!mate(raw)&&(q.type==='sample'||raw.n>=1500000)&&changeFocus(raw))return;
         let v=raw;
         if(point!==null){
           // A win for the opponent only refutes this particular move,
           // except when every other move gives away an immediate five.
           const lost=point===forcedPoint&&/^\+?M\d+$/.test(raw.s)&&onlyBlock(job.base)===point;
           if(!lost&&(!raw.s.startsWith('-M')||raw.alts?.some(a=>!a.s.startsWith('-M')))){
             previous=null;streak=0;
             if(q.type==='sample')receive({...q,path:[point]});
             return
           }
           const dist=Number(raw.s.split('M')[1])+1;
           v={...raw,d:raw.d+1,s:(lost?'-M':'+M')+(dist>225?500:dist),w:lost?0:1,pv:[point,...raw.pv],alts:[]}
         }
         if(q.type==='live'){
           if(!mate(v)){streak=0;previous=null;return}
           if(previous&&v.d===previous.d&&v.s===previous.s&&v.pv[0]===previous.pv[0])return;
           streak=previous&&previous.d+1===v.d&&previous.pv[0]===v.pv[0]&&
             previous.s.startsWith('-')===v.s.startsWith('-')?streak+1:1;
           previous=v;
           if(streak<3)return
         }
         if(!mate(v))return;
         if(!verifyBase(job.base)){releasePeer(job);return}
         const status=Verify.place(v.pv[0]);
         if(status<0||status>2){releasePeer(job);return}
         // A completed depth is a real engine evaluation, not a proof.
         // A single long synchronous WASM call cannot service queued commands.
         let follow=peer;
         if(q.type==='live'||point!==null){
           try{
             follow=new Worker('__WORKER__');
             follow.postMessage({...request,mode:'continue',result:v})
           }catch{
             if(follow!==peer)follow.terminate();
             return
           }
         }
         job.peer=null;job.hw=follow===peer?{main:job.hw.peer}:{};
         if(follow!==peer)peer.terminate();
         // Releasing a session removes its listeners. Attach both
         // handlers to the continuation before releasing the old lease.
         const previousWorker=job.worker;
         job.worker=follow;
         follow.onerror=previousWorker.onerror;
         follow.onmessage=previousWorker.onmessage;
         previousWorker.terminate();
         if(point!==null)receive({...q,type:'sample',path:[point]});
         receive({...q,type:'sample',value:v,path:[]});tick()
       };
       peer.postMessage({...request,threads:plan.peer,rolling:true,forcedPoint,mode:point===null?'single':'challenge',
         moves:point===null?job.base:job.base.concat(point),count:1,hash:Math.min(32,request.hash)});
       tick()
     }catch{releasePeer(job);job.focusUnavailable=true}
   }
   // Wait for the tactical precheck. Launch the second search as
   // soon as the primary engine is ready. Both share the user limit.
   // Clear the fallback before startup to avoid duplicate workers.
   const launch=()=>{
      if(active!==job||job.startFocus!==launch||job.complete||over)return;
      job.startFocus=null;clearTimeout(job.delay);startPeer()
   };
   job.startFocus=launch;
   job.delay=setTimeout(launch,1400)
 }
}
for(let mode of ['auto','replies','vct'])$(mode).onclick=()=>run(mode);
$('stop').onclick=()=>stopRun();
$('line').onclick=()=>saveLine(candidates().main);
$('score').onclick=()=>{settings.pct=!settings.pct;remember('analysis',JSON.stringify(settings));renderAnalysis();renderTree(true);draw()};
$('reverse').onclick=()=>{
 if(pinned===null)return;
 const via=moves.slice(path(pinned).length);jump(pinned);run('auto',via)
};
function viewLine(x){
 dialog('예상 수순', '<p id="evalInfo"></p><div id="variation"></div><div class="pair"><button id="keepLine">분기에 저장</button><button class="primary" id="walkLine">끝으로 이동</button></div>');
 text('evalInfo',scoreText(x)+(mate(x)?' · 표시한 수를 포함해 '+Number(x.s.split('M')[1])+'수 예상':'')+' · '+x.pv.length+'수 기록 · 원하는 좌표까지 눌러 이어 보세요.');
 const list=$('variation');list.className='chips';list.style.flexWrap='wrap';
 x.pv.forEach((p,i)=>list.append(button(coord(p),()=>saveLine({...x,pv:x.pv.slice(0,i+1)},true))));
 $('keepLine').onclick=()=>saveLine(x);$('walkLine').onclick=()=>saveLine(x,true)
}
function showHistory(){
 dialog('연구 기록','<p>각 국면에서 마지막으로 저장한 결과입니다. 항목을 누르면 해당 분기로 이동합니다.</p><div id="records"></div><button id="moreRows" hidden>더 보기</button>');
 const rows=[];book.rows.forEach((r,i)=>{if(r[5]&&checkedReading(i))rows.push(i)});rows.sort((a,b)=>row(b)[5].stamp-row(a)[5].stamp);
 const body=$('records');if(!rows.length)body.textContent='분석한 국면이 없습니다.';
 const more=()=>{for(let i of rows.splice(0,40)){
   const v=checkedReading(i),a=seqOf(i);
   const label=a.length+'수 '+(a.length?coord(a.at(-1)):'시작')+' · '+scoreText(v,false,a.length%2);
   const sub=(v.saved?v.saved+'개 수순 · ':'')+a.slice(-6).map(coord).join(' ')+' → '+v.pv.slice(0,4).map(coord).join(' ');
   item(body,label,sub,()=>{$('modal').close();stopRun();jump(i)})
 }$('moreRows').hidden=!rows.length};
 $('moreRows').onclick=more;more()
}
$('history').onclick=showHistory;

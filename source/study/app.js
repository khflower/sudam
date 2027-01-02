'use strict';
const $=id=>document.getElementById(id),board=$('board'),ctx=board.getContext('2d');
const icons={
 database:'M4 6a8 3.5 0 1 0 16 0a8 3.5 0 1 0-16 0M4 6v12a8 3.5 0 0 0 16 0V6M4 12a8 3.5 0 0 0 16 0',
 books:'M4 4v16M8 4v16M12 6v14M16 5l4 14',
 file:'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6M9 17h4',help:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17v.1',
 star:'M12 2l3.1 6.5L22 9.4l-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 6.9-.9Z',folder:'M2 6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z',
 plus:'M12 5v14M5 12h14',first:'M6 5v14m12-14-8 7 8 7',end:'M18 5v14M6 5l8 7-8 7',fork:'M6 4v16m0-4C6 9 18 13 18 4m-4 4 4-4 3 4M3 7l3-3 3 3',
 left:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7',trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4 0v7',
 tag:'M3 4h9l9 9-8 8-10-10ZM8 8v.1',paste:'M9 5H5v16h14V5h-4M9 3h6v4H9ZM9 12h6m-6 4h4',
 tune:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7Zm6 10h4v4h-4Z',

 auto:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6',
 stop:'M6 6h12v12H6Z',save:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',pin:'M9 3h9m-8 0-1 7-4 4h14l-3-4-1-7m-3 11v7',
 history:'M3 12a9 9 0 1 0 2-6L3 9m0-5v5h5m4-2v5l3 2',copy:'M9 9h11v12H9ZM5 15H4V3h11v2',close:'M6 6l12 12M6 18 18 6'
};
function icon(b,k){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');
 const p=document.createElementNS(s.namespaceURI,'path');p.setAttribute('d',icons[k]);s.append(p);b.prepend(s)}
for(const b of document.querySelectorAll('[data-i]'))icon(b,b.dataset.i);
const get=(key,def='')=>{try{return localStorage.getItem('sd42-'+key)??def}catch{return def}};
const remember=(key,v)=>{try{localStorage.setItem('sd42-'+key,v)}catch{}};
const xy=i=>[i%15,Math.floor(i/15)],coord=i=>'ABCDEFGHIJKLMNO'[i%15]+(15-Math.floor(i/15));
const ruleData=Uint8Array.from(atob('__RUST__'),c=>c.charCodeAt(0));
const turn=()=>moves.length%2;
const fmt=d=>new Date(d).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
let book,children=[],ids=[],moves=[],marks={},over='',R,hover=-1,busy=false,toastTimer,marker=null,pinned=null,dirty=false,localOK=false,serial=0;
let analysis=null,active=null,watch=null,phaseText='',chosen=0,probeValue=null,clockStart=0;

let settings={threads:0,count:3,replies:5,hash:32,pct:true,view:'turn',learned:true,parallel:true,studyV2:true,pinV2:false};
try{const opt=JSON.parse(get('analysis','{}'));
 if([1,3,5,8,10].includes(opt.count)&&[16,32,64,128].includes(opt.hash))settings={...settings,...opt}
}catch{}
// A tab left open on 5.0 may still write the legacy settings object.
if(![5,10,15].includes(settings.replies))settings.replies=5;
const threadPref='cpuLimit';
const threadChoices=[0,1,2,3,4,6,8,10,12,14,16,18,20,24,32];
function restoreThreadPreference(){
 const count=Number(get(threadPref,settings.threads));
 settings.threads=threadChoices.includes(count)?count:0;
 const field=$('cpuLimit');
 if(field&&field.querySelector('option[value="'+settings.threads+'"]'))field.value=settings.threads
}
restoreThreadPreference();
window.addEventListener('storage',e=>{if(e.key==='sd42-'+threadPref)restoreThreadPreference()});
window.addEventListener('pageshow',e=>{if(e.persisted)restoreThreadPreference()});
let switching=false;
function text(id,s){$(id).textContent=s}
function notice(s){
 if($('modal').open){let a=$('alert');if(!a){a=document.createElement('p');a.className='alert';a.id='alert';$('body').prepend(a)}a.textContent=s;a.scrollIntoView({block:'nearest'});return}
 clearTimeout(toastTimer);text('toast',s);$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,3800)
}
function warn(e){notice(e?.message||String(e))}
function button(label,fn,cls=''){
 const el=document.createElement('button');el.className=cls;el.textContent=label;el.onclick=async e=>{try{await fn(e)}catch(x){warn(x)}};return el
}
const row=(i=book.now)=>book.rows[i], kids=(i=book.now)=>children[i]||[], playable=i=>kids(i).filter(j=>row(j)[4]!==1);
function path(id){const a=[];while(id){a.push(id);id=row(id)[0]}return a.reverse()}
function seqOf(id){return path(id).map(i=>row(i)[1])}
function indexTree(){children=[];for(let i=1;i<book.rows.length;i++)(children[row(i)[0]]??=[]).push(i)}
function add(parent,m,src=0){
 let at=kids(parent).find(i=>row(i)[1]===m);
 if(at!==undefined){if(row(at)[4]===1&&src!==1)row(at)[4]=src;return at}
 at=book.rows.push([parent,m,'','',src,null])-1;(children[parent]??=[]).push(at);return at
}
function persist(chunks=[],content=true){
 if(!book)return Promise.resolve(false);
 if(content){book.date=Date.now();backupNotice()}
 const own=book,id=++serial;
 if(!localOK){dirty=true;$('recover').hidden=false;text('save','기기 저장 불가');$('save').classList.add('bad');return Promise.resolve(false)}
 text('save','저장 중');
 return Store.save(own,dirty?null:chunks).then(()=>{
   if(book===own&&id===serial){dirty=false;$('recover').hidden=true;$('save').classList.remove('bad');text('save','기기에 저장됨')}
   return true
 },e=>{
   if(book===own){dirty=true;$('recover').hidden=false;text('save','저장 실패');$('save').classList.add('bad');notice(e.name==='QuotaExceededError'?'기기 저장 공간이 부족합니다. 파일을 내려받아 주세요.':e.message+' 파일에서 백업해 주세요.')}
   return false
 })
}
function snapshot(force=false){if(localOK&&book)Store.snapshot(book,force).catch(()=>notice('이전 버전을 만들지 못했습니다. 파일 백업을 권장합니다.'))}
async function safeToSwitch(){
 stopRun();
 await Store.ready();
 if(dirty&&book&&hasWork()){
   if(localOK&&await persist(null,false))return true;
   notice('현재 기보가 아직 저장되지 않았습니다. 사본 저장이나 파일 다운로드로 먼저 보관해 주세요.');
   return false
 }
 return true
}
function setBook(next,make=false){
 const repaired=next.recovery&&!next.v;
 if(repaired)make=true;
 stopRun();closeStudies();proofMemory.clear();book=next;dirty=false;$('recover').hidden=true;$('save').classList.remove('bad');pinned=null;marker=null;phaseText='';
 indexTree();loadLocalProofs();if(!make)snapshot();remember('last',book.id);$('title').value=book.title;
 headers();refresh();if(make)persist(null);else text('save','기기에 저장됨');
 $('modal').close();
 if(repaired){
   const {restored,expected,previous}=next.recovery;
   notice((previous?'이전 버전으로 복구':'복구 사본 열림')+' · '+restored.toLocaleString('ko-KR')+' / '+expected.toLocaleString('ko-KR')+'개 자리 · 원본 보존')
 }
}
function headers(){
 $('fav').classList.toggle('on',book.fav);$('fav').setAttribute('aria-pressed',!!book.fav);
 $('folder').querySelector('span').textContent=book.folder||'폴더';$('folder').title=book.folder||'폴더 지정';
 backupNotice()
}
function refresh(){
 ids=path(book.now);moves=ids.map(i=>row(i)[1]);marks={};hover=-1;over='';chosen=0;probeValue=null;
 R.reset();
 for(let m of moves){
  const v=R.place(m);
  if(v&&!over)over=v===1?'흑 승리':v===2?'백 승리':'흑 금수'
 }
 if(!over&&moves.length===225)over='무승부';
 if(!over&&!turn())for(let i=0;i<225;i++){const f=R.ban(i);if(f>0)marks[i]=f}
 $('memo').value=row()[2];text('memoLabel',moves.length?moves.length+'수 메모':'시작 국면 메모');
 text('number',moves.length+'수');text('side',over||(turn()?'백 차례':'흑 차례'));$('disc').className=turn()?'white':'';
 for(let id of ['prev','first','jump','remove'])$(id).disabled=!book.now;
 $('mark').setAttribute('aria-pressed',marker!==null);
 const list=$('trail');list.replaceChildren();
 const route=[0,...ids];for(let i=0;i<route.length;i++){
  const j=route[i],el=button(i?coord(row(j)[1]):'시작',()=>jump(j),(i%2?'black ':'')+(j===book.now?'now':''));
  el.title=i+'수';list.append(el)
 }
 list.scrollLeft=list.scrollWidth;LibraryDB.refresh();branches();renderAnalysis();draw()
}
function branches(){
 const cl=kids(),played=playable(book.now),el=$('branches');el.replaceChildren();
 text('count',cl.length||'');text('source',row()[4]===5?'DB':row()[4]===3?'Quintet':row()[4]===2||row()[4]===4?'랩피':'');
 text('origin',cl.some(i=>row(i)[4]>=2)?'파란색은 AI 분기':'');
 if(!cl.length)el.textContent=over?'대국이 끝난 자리입니다.':'판에 두면 새 분기가 기록됩니다.';
 for(const j of cl){
   let [,m,,label,k]=row(j);const b=button((label?label+' · ':'')+coord(m),()=>play(m),label?'marked':k>=2?'ai':'');
   b.title=(k===1?'자리 표시':k>=2?'자동 수순':'기보')+' '+coord(m);el.append(b)
 }
 $('next').disabled=$('end').disabled=!played.length;renderTree();
 $('pin').classList.toggle('active',pinned!==null);$('pin').lastChild.textContent=pinned!==null?'목표 '+path(pinned).length+'수':'목표 지정';
 $('reverse').disabled=busy||pinned===null||pinned===book.now||pinned!==0&&!ids.includes(pinned)
}
function jump(id){
 if(book.now===id)return;

 stopRun();book.now=id;marker=null;phaseText='';refresh();persist([],false);

}
function play(m){
 const existing=kids().find(i=>row(i)[1]===m);
 if(marker!==null){if(moves.includes(m))return;markAt(m);return}
 if(existing!==undefined&&row(existing)[4]!==1)return jump(existing);
 if(moves.includes(m)){const j=moves.indexOf(m);if(ids[j]!==book.now)jump(ids[j]);return}
 if(over)return notice('종료된 국면입니다. 앞 수로 이동해 주세요.');
 if(marks[m])return notice(coord(m)+' · 흑 금수 '+({3:'33',4:'44',6:'장목'}[marks[m]]||''));
 const j=add(book.now,m);persist([j]);jump(j)
}
function advance(far=false){
 let x=book.now,choices=playable(x);
 if(choices.length>1){chooseBranch(choices);return}
 if(!choices.length)return;
 do{x=choices[0];choices=playable(x)}while(far&&choices.length===1);
 jump(x)
}
$('prev').onclick=()=>book.now&&jump(row()[0]);$('first').onclick=()=>jump(0);
$('next').onclick=()=>advance();$('end').onclick=()=>advance(true);
$('jump').onclick=()=>{let x=row()[0];while(x>0&&playable(x).length<2)x=row(x)[0];if(x>=0)jump(x)};
$('pin').onclick=()=>{
 if(pinned!==null&&pinned!==book.now){jump(pinned);return}
 pinned=pinned===null?book.now:null;branches();notice(pinned===null?'목표 지정을 해제했습니다.':'후속 수순을 둔 뒤 역분석을 누르세요. 같은 버튼을 누르면 목표로 돌아옵니다.')
};
$('memo').oninput=()=>{row()[2]=$('memo').value;persist([book.now])};
$('title').oninput=()=>{book.title=$('title').value.trim()||'새 연구';persist()};
$('title').onblur=()=>{$('title').value=book.title};
$('title').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)e.target.blur()};
$('fav').onclick=()=>{book.fav=!book.fav;headers();persist()};
// A first move can be present both in the visible tree and in one of
// several saved PVs. Prune only paths crossing the removed edge. A copy
// of a losing alternative is not by itself a loss for the whole node.
function pruneLinks(removed,remap,rows){
 const ids=[0,...path(removed)],seq=ids.slice(1).map(id=>row(id)[1]);
 for(let d=0;d<seq.length;d++){
   const r=rows[remap[ids[d]]],len=seq.length-d;
   const crosses=p=>Array.isArray(p)&&p.length>=len&&seq.slice(d).every((x,i)=>x===p[i]);
   const v=r[5];
   if(v){
     const alts=(v.alts||[]).filter(x=>!crosses(x.pv));
     const past=(v.past||[]).filter(x=>!crosses(x.pv));
     const proofPath=v.vct&&ids.slice(d+1).every(j=>row(j)[6]||row(j)[4]===3);
     if(crosses(v.pv)||proofPath){
       r[5]=alts.length||past.length?{s:'0',w:.5,n:0,d:0,t:0,pv:[],alts,past}:null;
       r[6]=null
     }else if(alts.length!==(v.alts||[]).length||past.length!==(v.past||[]).length){
       r[5]={...v,alts,past}
     }
   }
   if(r[7])r[7]=null;
   if(!r[8])continue;
   const h={...r[8]};
   if(crosses(h.deep?.pv))delete h.deep;
   if(crosses(h.last))delete h.last;
   const pool=[h.below,...h.more||[]].filter(a=>Array.isArray(a)&&!crosses(a));
   h.below=pool.shift()||null;h.more=pool;
   r[8]=h
 }
}
async function erase(id,durable=false){
 stopRun();closeStudies();
 const gone=new Set([id]),remap=[],rows=[];
 for(let i=0;i<book.rows.length;i++){
   let r=row(i);
   if(gone.has(i)||gone.has(r[0])){gone.add(i);continue}
   remap[i]=rows.length;rows.push([i?remap[r[0]]:-1,...r.slice(1)])
 }
 if(row(id)[4]!==1)pruneLinks(id,remap,rows);
 const current=gone.has(book.now)?row(id)[0]:book.now;
 if(durable){
   const next={...book,rows,now:remap[current],date:Date.now()};
   await Store.save(next,null);book=next
 }else{book.rows=rows;book.now=remap[current];persist(null)}
 pinned=null;indexTree();loadLocalProofs();phaseText="";refresh();backupNotice()
}
__BOARD__
function drawBadges(){
 const marked=new Set(),cl=kids();
 const label=(m,s,color)=>{
  let [x,y]=xy(m).map(point);ctx.beginPath();ctx.fillStyle=color;ctx.arc(x,y,36,0,Math.PI*2);ctx.fill();
  ctx.lineWidth=3;ctx.strokeStyle='#fffcdf';ctx.stroke();ctx.fillStyle='#fff';ctx.font='bold '+(s.length>3?24:s.length>2?29:39)+'px Arial, sans-serif';ctx.fillText(s,x,y+1,63)
 };
 for(const j of cl){
   let [,m,,tag,src]=row(j);
   if(tag){label(m,tag,'#994b15');marked.add(m)}
   else{
    const [x,y]=xy(m).map(point);ctx.beginPath();ctx.strokeStyle=src>=2?'#235981':'#145341';ctx.lineWidth=6;ctx.arc(x,y,28,0,Math.PI*2);ctx.stroke()
   }
 }
 const {values,main}=candidates();
 if($('evals').checked)for(const v of values){
   const m=v.pv[0];if(m==null||marked.has(m)||moves.includes(m)||marks[m])continue;
   label(m,scoreText(v,true),v===main?'#08634e':'#265773');marked.add(m)
 }
 LibraryDB.paint(label,marked)
}
function locationOf(e){
 const a=board.getBoundingClientRect(),axis=(k,l,w)=>Math.round(((k-l)*1400/w-start)/gap);
 const x=axis(e.clientX,a.left,a.width),y=axis(e.clientY,a.top,a.height);
 return x>=0&&x<15&&y>=0&&y<15?x+y*15:-1
}
board.onclick=e=>{const m=locationOf(e);if(m>=0)try{play(m)}catch(x){warn(x)}};
board.onpointermove=e=>{if(e.pointerType!=='mouse')return;let m=locationOf(e);if(hover!==m){hover=m;draw()}};
board.onpointerleave=()=>{hover=-1;draw()};
for(const k of ['nums','bans','evals']){$(k).checked=get(k,'1')==='1';$(k).onchange=()=>{remember(k,+$(k).checked);draw()}}
window.addEventListener('keydown',e=>{
 if($('modal').open||e.target.matches('input,textarea,select')||e.ctrlKey||e.metaKey||!book)return;
 const id={ArrowLeft:'prev',ArrowRight:'next',ArrowUp:'jump',ArrowDown:'end',Home:'first',Escape:'stop'}[e.key];
 if(id){e.preventDefault();$(id).click()}
});

// A focused view of the current branch, bounded even when the game has thousands of moves.
let treeMode='all',treeLimit=16,treeAnchor=null,treeTimer,treeStamp=0;
function renderTree(force=false){
 if(!book)return;
 const anchor=book.id+':'+book.now;
 if(anchor!==treeAnchor){treeAnchor=anchor;treeLimit=16;treeMode='all';$('treeScroll').scrollTop=0;force=true}
 clearTimeout(treeTimer);
 if(!force&&busy&&performance.now()-treeStamp<550){
   treeTimer=setTimeout(()=>renderTree(true),560);return
 }
 treeStamp=performance.now();
 const here=book.now,all=playable(here),container=$('treeScroll');
 const position=container.scrollTop,content=document.createDocumentFragment();
 const route=[0,...ids],seen=new Map(),rowButton=(id,num,kind='',label='')=>{
   const node=button('',()=>{jump(id);if(matchMedia('(max-width:920px),(max-aspect-ratio:1/1)').matches)$('board').scrollIntoView({block:'start'})},'treeNode '+kind);
   const r=row(id),p=r[1],token=document.createElement('span'),numLabel=document.createElement('small');
   token.className='token '+(num%2?'black':'white');token.textContent=num||'·';
   const name=document.createElement('b');name.textContent=num?coord(p):'시작';
   numLabel.textContent=label||r[3]||(r[2]?'메모':r[4]===1?'표시':r[4]>=2?'AI':'');
   if(r[4]===5&&!r[3])numLabel.textContent='DB';
   node.append(token,name,numLabel);
   const badge=document.createElement('span');badge.className='treeScore';
   if(id===here){node.setAttribute('aria-current','step');badge.textContent='현재'}
   else{
     const parent=row(id)[0];
     if(parent>=0&&!seen.has(parent))seen.set(parent,new Map(positionValues(parent).map(v=>[v.pv[0],v])));
     const score=seen.get(parent)?.get(p),n=playable(id).length;
     if(score){badge.textContent=scoreText(score,true,(num-1)%2);if(mate(score))badge.classList.add('mate')}
     else if(n>1)badge.textContent=n+'갈래';
     else if(n)badge.textContent='›'
   }
   node.append(badge);
   node.title=(num?num+'수 '+coord(p):'시작')+(r[2]?' · '+r[2].slice(0,160):'');
   return node
 };
 const addHeading=(s)=>{const b=document.createElement('h3');b.textContent=s;content.append(b)};
 const history=document.createElement('div');history.className='treePath';
 let fork=-1;
 for(let i=route.length-2;i>=0;i--)if(playable(route[i]).length>1){fork=i;break}
 $('forkBack').disabled=fork<0;
 $('forkBack').onclick=()=>{if(fork>=0)jump(route[fork])};
 if(route.length>4){
   const k=fork>=0&&fork<route.length-3?fork:Math.max(0,route.length-8);
   history.append(button(k?(k+'수 '+coord(row(route[k])[1])+(k===fork?' 분기점':'로 이동')):'처음으로',()=>jump(route[k]),'plain treeEarlier'))
 }
 const first=Math.max(0,route.length-3);
 for(let j=first;j<route.length;j++){
   const siblings=j?playable(route[j-1]):[];
   history.append(rowButton(route[j],j,j===route.length-1?'current':'history',siblings.length>1?siblings.length+'갈래 중 '+(siblings.indexOf(route[j])+1):''))
 }
 content.append(history);
 const ratings=new Map(positionValues(here).map(v=>[v.pv[0],v]));
 const done=id=>{const v=ratings.get(row(id)[1]);return !v?.liveOnly&&(mate(v)||v?.childVct||v?.vct)};
 const resolved=all.filter(done).length;
 const list=all.filter(id=>treeMode==='all'||(treeMode==='known'?done(id):!done(id)));
 text('treeCount',all.length?all.length+'갈래':'');
 $('treeFilters').hidden=all.length<2;
 for(const b of $('treeFilters').children){b.setAttribute('aria-pressed',b.dataset.mode===treeMode);b.disabled=b.dataset.mode==='known'?!resolved:b.dataset.mode==='open'?resolved===all.length:false}
 addHeading(all.length?'이어서 둘 수':'다음 수');
 if(!list.length){
   const blank=document.createElement('p');blank.className='treeEmpty';
   blank.textContent=all.length?'이 조건에 맞는 분기가 없습니다.':over?'이 수순은 여기서 끝났습니다.':!moves.length?'첫 수를 놓으면 이곳에서 수순과 갈래를 따라갈 수 있습니다.':'이전 수로 돌아가 다른 자리에 두면 새 분기가 생깁니다.';
   content.append(blank)
 }
 const listBody=document.createElement('div');listBody.className='treeList';
 for(const id of list.slice(0,treeLimit)){
   const box=document.createElement('div');box.className='twig';
   box.append(rowButton(id,route.length));
   if(playable(id).length){
    const line=document.createElement('div');line.className='teaser';
    let at=id;
    for(let t=0;t<3;t++){
     const choices=playable(at);if(!choices.length)break;
     if(choices.length>1){const dst=at;line.append(button(choices.length+'갈래',()=>jump(dst),'plain'));break}
     at=choices[0];const dst=at;
     line.append(button(coord(row(dst)[1]),()=>jump(dst),'plain'))
    }
    box.append(line)
   }
   listBody.append(box)
 }
 content.append(listBody);
 if(list.length>treeLimit)content.append(button('분기 더 보기 · '+(list.length-treeLimit),()=>{treeLimit+=16;renderTree(true)},'plain treeMore'));
 container.replaceChildren(content);container.scrollTop=position;
}
for(const b of $('treeFilters').children)b.onclick=()=>{treeMode=b.dataset.mode;treeLimit=16;renderTree(true)};
function showDescent(path,name){
 const host=$('descent');
 host.hidden=!path.length||active?.mode!=='auto';
 if(host.hidden)return;
 host.replaceChildren();
 const label=document.createElement('small');label.textContent='읽는 수순';host.append(label);
 const range=path.length<=7?path:[...path.slice(0,2),null,...path.slice(-4)];
 for(const m of range){const a=document.createElement('span');a.textContent=m==null?'…':coord(m);host.append(a)}
 host.title=name+' · '+path.map(coord).join(' ')
}
function showCover(q){
 const host=$('progressRow');host.hidden=!q.checked;
 text('covered',q.wins+'곳 승패 표시');text('pending',Math.max(0,q.checked-q.wins)+'곳 미확정');
 $('coverFill').style.width=(q.checked?100*q.wins/q.checked:0)+'%';
 host.title='이번에 검토한 응수 안에서의 집계입니다. 전체 합법 착수 수나 승률이 아닙니다.'
}
$('fold').onclick=()=>{
 const el=$('analysisMore'),hide=!el.hidden;
 el.hidden=hide;$('fold').setAttribute('aria-expanded',String(!hide));$('fold').title=hide?'분석 펼치기':'분석 접기';
 $('fold').setAttribute('aria-label',$('fold').title)
};

$('treeJump').onclick=()=>document.querySelector('.treePanel').scrollIntoView({block:'start'});
$('boardJump').onclick=()=>$('board').scrollIntoView({block:'start'});
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{$('trail').scrollLeft=$('trail').scrollWidth}).observe($('trail'));

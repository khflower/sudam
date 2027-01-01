// Read-only reference. DB records never become engine evaluations.
const LibraryDB=(()=>{
 let activeFile=null,opening=null,seqId=0,lookupTimer,shown=[],expanded=false,current=null,fan=[],trailJob=null;
 let display=get('dbOverlay','1')==='1',issue='';
 const fmt=n=>new Intl.NumberFormat('ko-KR').format(n);
 const volume=n=>n<1e6?(n/1000).toFixed(1)+' KB':(n/1e6).toFixed(1)+' MB';
 function evaluate(value,who){
   const {lab,v,m,b,d}=value;
   const next=m!==-1,side=who^Number(next),sign=next?-1:1,label=lab>=65&&lab<=90?lab+32:lab;
   // Yixin labels describe the previous player. Positive evaluation is
   // for the player about to move, so a 'w' child wins for its parent.
   const winner=label===119?1-side:label===108?side:-1;
   const strong=winner>=0,draw=label===100;
   const matePly=30000-Math.abs(v),distance=matePly+Number(next);
   const precise=strong&&b===3&&(v>0)===(winner===side)&&matePly>=0&&distance>=1&&distance<=225;
   const color=winner===who?'W':'L',num=sign*v;
   const displayNumber=settings.view==='turn'?num:side?-v:v;
   const short=strong?(precise?color+(distance<=99?distance:'+'):color):draw?'무':label===33?'추천':label===120?'제외':label===0?'기록':Math.abs(displayNumber)>999?(displayNumber>0?'+':'−')+'…':(displayNumber>0?'+':'')+displayNumber;
   const fixed=side?-v:v;
   const summary=strong?player(winner)+'승'+(precise?' '+color+distance:''):draw?'무승부':label===0?'기록 있음':label===33?'추천수':label===120?'제외된 수':'흑 '+(fixed>0?'+':'')+fixed;
   const kind=['','상한','하한','정확값'][b]||'';
   const detail=[summary,d>0?'깊이 '+d:'',kind,value.note].filter(Boolean).join(' · ');
   const priority=strong?(winner===who?50000-(precise?distance:300):-50000+(precise?distance:0)):
     draw?0:label===33?35000:label===120?-60000:label===0?-30500:num;
   return {...value,short,summary,detail,priority,precise,winner,distance}
 }
 function ranked(hits,who,bans){
   return hits.filter(x=>x.m!==-1&&!bans[x.m]).map(x=>evaluate(x,who)).sort((a,b)=>b.priority-a.priority||a.m-b.m)
 }
 function clear(){
   seqId++;clearTimeout(lookupTimer);shown=[];current=null;fan=[];expanded=false;trailJob=null;issue='';
   $('dbMoves').replaceChildren();$('dbDetails').hidden=true;$('dbFollow').hidden=true;
   $('dbExpand').hidden=true;text('dbCount','');text('dbEval','')
 }
 function refresh(){
   clear();if(!activeFile)return;
   text('dbEval','조회 중');const token=seqId;
   lookupTimer=setTimeout(()=>{if(token===seqId&&activeFile)activeFile.worker.postMessage({type:'query',id:token,seq:moves.slice(),next:!over})},40)
 }
 function paint(label,marked){
   if(!activeFile||!display||!$('evals').checked)return;
   for(const x of shown){
     if(marked.has(x.m)||marks[x.m]||moves.includes(x.m))continue;
     label(x.m,x.short,'#654497');marked.add(x.m)
   }
 }
 function show(){
   const target=$('dbMoves');target.replaceChildren();
   text('dbEval',issue||(current?current.summary:'국면 기록 없음'));
   text('dbCount',fan.length?'다음 수 '+fan.length+'곳':'');
   $('dbDetails').hidden=!current?.note;
   text('dbDetails',current?.note||'');
   $('dbEval').title=current?.detail||'';
   $('dbExpand').hidden=fan.length<=6;text('dbExpand',expanded?'접기':'전체 '+fan.length+'곳');
   $('dbFollow').hidden=!fan.some(x=>x.precise);$('dbFollow').disabled=!!trailJob;
   text('dbFollow',trailJob?'수순 확인 중':'DB 수순 보기');
   shown=fan.filter(x=>x.lab&&x.lab!==120).slice(0,6);
   for(const x of expanded?fan:fan.slice(0,6)){
     const b=button(coord(x.m)+' '+x.short,()=>play(x.m),'dbChoice');
     b.title=x.detail;b.setAttribute('aria-label',coord(x.m)+' '+x.detail);target.append(b)
   }
   target.classList.toggle('expanded',expanded);draw()
 }
 const validResult=q=>q.id===seqId&&!!activeFile;
 function onResults(q){
   if(!validResult(q))return;
   if(trailJob){follow(q);return}
   const at=q.hits.find(x=>x.m===-1);
   current=at?evaluate(at,turn()):null;
   fan=ranked(q.hits,turn(),marks);show()
 }
 function detach(){
   activeFile?.worker.terminate();activeFile=null;clear();
   $('dbDisplay').hidden=true;text('dbButtonText','DB 열기');draw()
 }
 function abandon(){
   opening?.worker.terminate();opening=null;
   $('dbProgress').hidden=true;text('dbButtonText',activeFile?'DB 연결됨':'DB 열기')
 }
 function fail(job,error){
   if(opening===job){abandon();notice(error);return}
   if(activeFile===job){clear();issue='조회 실패 · 파일을 다시 열어 주세요';show();notice(error)}
 }
 function open(file){
   if(!file)return;
   abandon();$('modal').close();
   const worker=new Worker('__DB_WORKER__');
   const job=opening={worker,original:file.name,size:file.size};
   $('dbProgress').hidden=false;text('dbState','DB 확인 중');$('dbMeter').removeAttribute('value');text('dbButtonText','DB 준비 중');
   worker.onerror=e=>{e.preventDefault();fail(job,'DB를 읽지 못했습니다. 파일과 기기의 여유 공간을 확인해 주세요.')};
   worker.onmessage=({data:q})=>{
     if(q.type==='error'){if(q.id==null||q.id===seqId)fail(job,q.message);return}
     if(q.type==='records'&&activeFile===job){onResults(q);return}
     if(job!==opening)return;
     if(q.type==='progress'){
       $('dbMeter').value=q.count/q.total;
       text('dbState','수담 DB 변환 중 · '+Math.floor(q.count*100/q.total)+'%');
       return
     }
     if(q.type!=='ready')return;
     detach();activeFile=Object.assign(job,{name:q.name,rows:q.rows,bytes:q.size,converted:q.file});opening=null;
     $('dbDisplay').hidden=false;$('dbProgress').hidden=true;text('dbButtonText','DB 연결됨');
     $('dbDownload').hidden=!q.converted;
     text('dbInfo',q.name+' · '+volume(q.size)+' · '+fmt(q.rows)+'개 국면');
     refresh();notice(q.converted?'변환 완료 · .sdb로 저장하면 다음부터 바로 열립니다.':'DB를 연결했습니다.')
   };
   worker.postMessage({type:'open',file})
 }
 function dialogDB(){
    dialog('랩피 DB','<p id="dbStatus"></p><button id="dbSelect" class="primary">DB 파일 열기 (.sdb · .db)</button><div class="pair"><button id="dbExport">.sdb 저장</button><button id="dbOff">연결 해제</button></div><p>수담 전용 .sdb는 필요한 묶음만 읽습니다. 정렬된 Yixin 형식의 랩피 .db는 이 탭에서 변환합니다. 변환 중에는 탭을 열어 두세요. 대용량은 PC에서 먼저 변환한 뒤 휴대폰에서 .sdb로 여는 편이 좋습니다.</p><p>보라색은 DB에 저장된 다음 수 중 최대 6곳입니다. 두는 쪽 기준으로 W는 승리, L은 패배이고 숫자는 그 수를 포함한 기록입니다. AI의 실시간 평가와 직접 쓴 표시가 앞에 보입니다. 기록이 없는 곳은 자동 연구로 확인할 수 있습니다.</p><p>연결은 이 탭에서만 유지됩니다. 파일을 서버에 올리지 않습니다. 직접 기보에 저장한 수순은 기보 백업에 포함됩니다.</p>');
    text('dbStatus',activeFile?$('dbInfo').textContent:'연결된 DB가 없습니다.');
    $('dbSelect').onclick=()=>{$('dbFile').click()};
    $('dbOff').hidden=!activeFile;$('dbExport').hidden=!activeFile?.converted;
    $('dbExport').onclick=save;$('dbOff').onclick=()=>{detach();$('modal').close()}
 }
 function save(){if(activeFile?.converted)download(activeFile.converted,activeFile.name)}
 function startTrail(){
   if(!activeFile||!fan.length||trailJob)return;
   trailJob={seq:moves.slice(),path:[],winner:-1};show();
   follow(null)
 }
 function follow(q){
   const t=trailJob;if(!t)return;
   const seq=t.seq.concat(t.path);
   const who=seq.length%2;
   const choices=q?ranked(q.hits,who,{}):fan;
   if(!q)t.winner=current?.winner>=0?current.winner:choices.find(x=>x.precise)?.winner;
   const here=q?.hits.find(x=>x.m===-1);
   if(here&&evaluate(here,who).winner!==t.winner){endTrail();return}
   // For a losing side, include the longest recorded defence. Do not pick
   // a move that changes the winner or invent missing steps.
   for(const x of choices){
     if(!x.precise||x.winner!==t.winner||!verifyBase(seq))continue;
     const outcome=Verify.place(x.m);
     if(outcome<0||outcome>2||outcome&&outcome!==t.winner+1)continue;
     t.path.push(x.m);
     if(!outcome&&t.path.length<100&&seq.length+1<225){
       activeFile.worker.postMessage({type:'query',id:seqId,seq:seq.concat(x.m),next:true});
       return
     }
     break
   }
   endTrail()
 }
 function endTrail(){
   const t=trailJob;trailJob=null;show();
   if(!t?.path.length)return notice('승자가 일치하는 정확한 다음 수 기록이 없습니다.');
   const base=book.now,id=seqId;
   dialog('DB 수순 미리보기','<p id="dbLine"></p><p>DB에서 같은 승자로 표시된 수만 연결했습니다. 기록이 끝나면 거기서 멈춥니다. 기보에는 수순만 추가합니다.</p><button id="dbKeep" class="primary">기보에 수순 추가</button>');
   text('dbLine',t.path.length+'수 · '+t.path.map(coord).join(' '));
   $('dbKeep').onclick=()=>{
     if(id!==seqId||base!==book.now)return;
     const touched=[],j=insertLine(base,t.seq,t.path,5,touched);
     if(j<0)return notice('렌주 규칙과 맞지 않는 수순입니다.');
     persist(touched);$('modal').close();branches();draw();notice(t.path.length+'수를 기보에 연결했습니다.')
   }
 }
 $('openDB').onclick=dialogDB;
 $('dbFile').onchange=e=>{const f=e.target.files[0];e.target.value='';try{open(f)}catch(e){warn(e)}};
 $('dbCancel').onclick=abandon;$('dbDownload').onclick=save;
 $('dbExpand').onclick=()=>{expanded=!expanded;show()};
 $('dbFollow').onclick=startTrail;$('dbToggle').checked=display;
 $('dbToggle').onchange=()=>{display=$('dbToggle').checked;remember('dbOverlay',+display);draw()};
 $('dbManage').onclick=dialogDB;
 return {open,refresh,paint,dialogDB}
})();

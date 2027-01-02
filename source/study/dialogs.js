function dialog(title,html){
 text('heading',title);$('body').innerHTML=html;
 if(!$('modal').open)$('modal').showModal();$('modal').scrollTop=0
}
function item(list,name,sub,action,extra=[]){
 const row=document.createElement('div');row.className='item';const el=button(name,action,'entry');
 const detail=document.createElement('small');detail.textContent=sub;el.append(detail);row.append(el,...extra);list.append(row);return row
}
$('close').onclick=()=>$('modal').close();
function hasWork(){
 return !!book&&(book.rows.length>1||!!row(0)[2]||book.fav||book.folder||book.title!=='새 연구')
}
function backupNotice(){
 const node=$('backupCue');
 if(!node||!book)return;
 const last=Math.max(+get('export-'+book.id,'0'),+get('export-all','0'));
 const due=book.date>last&&Date.now()-last>=7*86400000;
 node.hidden=!due||!hasWork()||book.rows.length<16&&!row(0)[2];
 node.title=last?'최근 백업 요청 '+fmt(last):'기보 파일을 별도로 보관하세요.'
}
async function locked(action){
 if(switching)return;
 switching=true;
 const main=document.querySelector('main'),head=document.querySelector('header');
 const prev=main.inert;main.inert=head.inert=true;
 try{await action()}catch(e){warn(e)}
 finally{main.inert=prev;head.inert=false;switching=false}
}
function switchToNew(doc){
 return locked(async()=>{
   if(!await safeToSwitch())return;
   if(hasWork()&&localOK)await Store.snapshot(book,true);
   if(localOK)await Store.save(doc,null);
   setBook(doc,!localOK)
 })
}
$('new').onclick=()=>{
 if(!book||switching)return;
 dialog('새 기보를 열까요?','<p id="currentBook"></p><p>현재 기보를 기기에 저장한 뒤 빈 판으로 이동합니다. 기보함에서 다시 열 수 있습니다.</p><div class="pair"><button id="stay">취소</button><button class="primary" id="makeNew">저장하고 새 기보</button></div>');
 text('currentBook',book.title+' · '+moves.length+'수 · '+(book.rows.length-1)+'개 자리'+(busy?' · 자동 연구 실행 중':''));
 if(!localOK){
   $('currentBook').nextElementSibling.textContent='기기 저장을 사용할 수 없습니다. 중요한 내용은 먼저 파일로 내려받아 주세요.';
   $('makeNew').disabled=!!hasWork()
 }
 $('stay').onclick=()=>$('modal').close();
 $('makeNew').onclick=async()=>{const old=book;await switchToNew(Store.fresh());if(book!==old)$('title').select()};
 $('stay').focus()
};
$('duplicate').onclick=async()=>{checkpointStudy(true);await switchToNew(Store.fresh(structuredClone({...Format.portable(book),title:book.title.slice(0,84)+' 사본'})))};
$('rescueFile').onclick=()=>exportSudam().catch(warn);
$('rescueCopy').onclick=()=>locked(async()=>{
 stopRun();await Store.ready();
 const next=Store.fresh(structuredClone({...Format.portable(book),title:book.title.slice(0,80)+' 복구 사본'}));
 if(!localOK)throw Error('기기 저장이 안 됩니다. 파일로 내려받아 주세요.');
 await Store.save(next,null);setBook(next);notice('현재 내용을 별도 사본으로 저장했습니다.')
});
$('backupCue').onclick=()=>filesDialog();
function chooseBranch(list){
 dialog('다음 수 선택','<div id="options"></div>');
 for(let j of list){
  const [,m,note,label,k]=row(j);
  item($('options'),(label?label+' · ':'')+coord(m),note||(['직접 둔 수','자리 표시','랩피 예상 수순','Quintet 전술 수순','자동 연구','DB 수순'][k]),()=>{$('modal').close();jump(j)})
 }
}
$('remove').onclick=()=>{
 if(!book.now)return;
 const current=book,root=book.now;
 dialog('분기를 삭제할까요?','<p id="delInfo"></p><p>삭제하기 전에 기보를 보관합니다. 파일 메뉴의 이전 버전에서 복구할 수 있습니다.</p><div class="pair"><button id="keepBranch">취소</button><button id="confirmDelete" class="danger">분기 삭제</button></div>');
 const describe=()=>{
   let list=[root];
   for(let i=0;i<list.length;i++)for(const x of kids(list[i]))list.push(x);
   text('delInfo',coord(moves.at(-1))+'부터 이어지는 '+list.length+'개 자리와 해당 메모가 삭제됩니다.');
   return list.length
 };
 const count=describe();
 $('keepBranch').onclick=()=>$('modal').close();$('keepBranch').focus();
 if(!localOK){$('confirmDelete').disabled=true;$('delInfo').textContent='기기 저장이 불가능해서 삭제 전 상태를 보관할 수 없습니다. 먼저 파일로 백업해 주세요.'}
 $('confirmDelete').onclick=()=>locked(async()=>{
   if(book!==current||root!==book.now)throw Error('선택한 기보가 바뀌었습니다. 다시 선택해 주세요.');
   if(!await safeToSwitch())return;
   if(describe()!==count){$('remove').onclick();notice('분기가 늘어났습니다. 삭제 범위를 다시 확인하세요.');return}
   await Store.snapshot(book,true);
   await erase(root,true);$('modal').close();notice('분기를 삭제했습니다. 파일 메뉴에서 이전 버전을 복구할 수 있습니다.')
 })
};
$('mark').onclick=()=>{
 if(marker!==null){marker=null;$('mark').setAttribute('aria-pressed',false);notice('착수 모드');return}
 dialog('자리 표시','<p>표시를 고른 뒤 빈자리를 누르세요. 같은 버튼을 다시 누르면 착수 모드가 됩니다.</p><div id="marks" class="pair"></div><div class="row"><input id="customTag" placeholder="직접 입력" aria-label="자리 표시 문자" maxlength="12"><button id="useTag">적용</button></div>');
 const pick=t=>{marker=t;$('mark').setAttribute('aria-pressed',true);$('modal').close();notice((t||'표시 지우기')+' · 판을 누르세요.')};
 for(let s of ['A','B','C','D','○','×','△',''])$('marks').append(button(s||'지우기',()=>pick(s)));
 $('useTag').onclick=()=>pick($('customTag').value.trim())
};
function markAt(m){
 const j=kids().find(i=>row(i)[1]===m);
 if(!marker&&j===undefined)return;
 const t=marker;marker=null;$('mark').setAttribute('aria-pressed',false);
 if(!t&&j!==undefined&&row(j)[4]===1&&!kids(j).length&&!row(j)[2]&&!row(j)[5]){stopRun();erase(j).catch(warn);return}
 const i=j??add(book.now,m,1);row(i)[3]=t;persist([i]);branches();draw()
}
$('folder').onclick=async()=>{
 dialog('기보 폴더','<input id="folderName" placeholder="폴더 이름" maxlength="64" list="folders"><datalist id="folders"></datalist><p>기존 폴더를 선택하거나 이름을 입력하세요. 지우면 폴더 밖으로 이동합니다.</p><button class="primary" id="setFolder">적용</button>');
 $('folderName').value=book.folder;
 $('setFolder').onclick=()=>{book.folder=$('folderName').value.trim();headers();persist();$('modal').close()};
 if(localOK)for(let name of new Set((await Store.list()).map(x=>x.folder).filter(Boolean)))$('folders')?.append(new Option(name,name))
};
function download(data,name){
 const a=document.createElement('a');a.download=name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_');
 a.href=URL.createObjectURL(data);document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
async function exportSudam(){
 checkpointStudy(true);const b=book,title=b.title,at=Date.now();download(await Format.pack([b]),title+'.sudam');remember('export-'+b.id,at);backupNotice();notice('다운로드를 요청했습니다. 기기의 다운로드 폴더를 확인하세요.')
}
async function importBooks(books){
 if(!books.length)return;
 return locked(async()=>{
  if(!await safeToSwitch())return;
  if(!localOK&&books.length>1)throw Error('기기 저장이 꺼져 있어 여러 기보를 불러올 수 없습니다.');
  const docs=books.map(b=>Store.fresh(b));
  if(localOK)await Store.insertAll(docs);
  setBook(docs[0],!localOK);
  notice(docs.length+'개 기보를 새 사본으로 열었습니다.')
 })
}
$('upload').onchange=async e=>{
 const selected=Array.from(e.target.files);e.target.value='';
 try{
  const ref=selected.filter(f=>/\.(sdb|db)$/i.test(f.name));
  if(ref.length){if(selected.length!==1)throw Error('DB 파일은 한 번에 하나씩 열어 주세요.');LibraryDB.open(ref[0]);return}
  const docs=[];
  for(const file of selected)docs.push(...await Format.unpack(file));
  await importBooks(docs)
 }catch(e){notice('불러오기 실패 · '+e.message)}
};
function seqBook(s,name){
 const {moves:a,cursor}=Format.coords(s),rows=[[-1,-1,'','',0]];
 Verify.reset();for(let i=0;i<a.length;i++){
   const v=Verify.place(a[i]);
   if(v!==0&&i<a.length-1)throw Error((i+1)+'수 이후에는 진행할 수 없습니다.');
   rows.push([i,a[i],'','',0])
 }
 return {title:name||a.slice(0,4).map(coord).join(' ')+' 연구',rows,now:cursor}
}
$('seq').onclick=()=>{
 dialog('좌표 수순','<p>공백 없이 붙여 넣거나 렌주노트 링크를 입력할 수 있습니다. 뒤에 붙은 c 숫자는 다시 열 위치입니다.</p><textarea id="coords" rows="4" placeholder="H8H9I7G9G8F8F9H10I11,c:9"></textarea><div class="pair"><button id="appendSeq">현재 수 다음에 추가</button><button id="openSeq" class="primary">새 기보로 열기</button></div>');
 $('openSeq').onclick=async()=>{try{await importBooks([seqBook($('coords').value)])}catch(e){warn(e)}};
 $('appendSeq').onclick=()=>{try{const {moves:extra}=Format.coords($('coords').value),changed=[];
 const last=insertLine(book.now,moves,extra,0,changed);if(last<0)throw Error('이미 둔 자리나 금수가 있습니다.');
 persist(changed);$('modal').close();stopRun();jump(last)}catch(e){warn(e)}}
};
$('copy').onclick=async()=>{
 const s=moves.map(coord).join('')+',c:'+moves.length;
 try{await navigator.clipboard.writeText(s);notice('현재 수순을 복사했습니다.')}catch{dialog('수순 복사','<textarea id="copyText" readonly></textarea>');$('copyText').value=s;$('copyText').select()}
};
async function showLibrary(){
 if(!localOK)return notice('기기 저장이 불가능합니다. 파일로 보관해 주세요.');
 const all=(await Store.list()).sort((a,b)=>b.date-a.date);
 dialog('기보함','<div class="row"><input id="query" type="search" aria-label="기보 검색" placeholder="제목 · 폴더 검색"><select id="filter" aria-label="폴더 선택"><option value="">최근 수정순</option><option value="star">즐겨찾기</option><option value="trash">휴지통</option></select></div><div id="books"></div><button id="openFile">파일 불러오기</button>');
 for(let f of new Set(all.filter(b=>!b.trash).map(b=>b.folder).filter(Boolean)))$('filter').add(new Option(f,'f'+f));
 const render=()=>{
  const list=$('books'),q=$('query').value.toLowerCase(),f=$('filter').value;list.replaceChildren();
  for(const h of all){
    if(!!h.trash!==(f==='trash')||(f==='star'&&!h.fav)||(f.startsWith('f')&&h.folder!==f.slice(1))||!(h.title+' '+h.folder).toLowerCase().includes(q))continue;
    const open=()=>locked(async()=>{
      if(!await safeToSwitch())return;
      let x=await Store.load(h.id);
      if(x.trash){x.trash=false;await Store.save(x,[])}
      setBook(x)
    });
    const more=h.trash?button('복구',open,'plain'):button('휴지통',async()=>{
      if(!confirm('이 기보를 휴지통으로 옮길까요?'))return;
      if(h.id===book.id&&!await safeToSwitch())return;
      const old=await Store.load(h.id);if(old.recovery&&!old.v)throw Error('복구 전 원본은 그대로 보관합니다. 제목을 눌러 복구 사본을 여세요.');if(old.v!==(h.id===book.id?book.v:h.v))throw Error('다른 탭의 변경이 있습니다. 기보함을 다시 열어 주세요.');await Store.snapshot(old,true);old.trash=true;await Store.save(old,[]);
      if(h.id===book.id){
       const next=all.find(x=>x.id!==h.id&&!x.trash);if(next)setBook(await Store.load(next.id));else setBook(Store.fresh(),true)
      }
      await showLibrary()
    },'plain');
    const x=item(list,(h.fav?'★ ':'')+h.title,(h.folder?h.folder+' · ':'')+fmt(h.date)+' · '+(h.count-1)+'개 자리',open,[more]);
    if(h.id===book.id)x.classList.add('current')
  }
  if(!list.childElementCount)list.textContent='기보가 없습니다.'
 };
 $('query').oninput=$('filter').onchange=render;$('openFile').onclick=()=>$('upload').click();render()
}
$('library').onclick=()=>showLibrary().catch(warn);
function filesDialog(){
 const last=get('export-'+book.id);
 dialog('파일과 백업','<button id="down" class="primary">수담 파일 다운로드 (.sudam)</button><p id="lastFile"></p><div class="pair"><button id="importFile">파일 불러오기</button><button id="exportEdit">렌주에딧 내보내기</button></div><label><input type="checkbox" checked id="exportMate">승패 표시 포함 · W 승리, L 패배</label><p>흑백에 관계없이 그 자리에 두는 쪽이 이기면 W, 지면 L입니다. W?와 L?는 탐색 중의 잠정 결과로, 자동 표시에서 제외합니다. L36은 이 수를 포함해 36수 만에 질 것으로 예상한다는 뜻입니다. 직접 적은 표시는 유지하고 겹친 판정은 메모에 씁니다. 100수 이상은 W+ 또는 L+로 표시하고 정확한 수는 메모에 남깁니다.</p><p>렌주에딧 파일은 수순·분기·메모·자리 표시를 담습니다. 평가값과 분석 기록까지 보관하려면 수담 파일을 선택하세요.</p><button id="fileDB" data-i="database">랩피 DB 열기 · .sdb / .db</button><button id="fromMatch">현재 대국을 새 기보로 복사</button><button id="allFiles">기보함 전체 백업</button><button id="versions">이전 버전 복구</button><p>파일을 불러올 때는 새 사본이 생깁니다. 브라우저 데이터를 지우기 전에 별도로 백업해 주세요.</p>');
 if(book.recovery){
   const {restored,expected,previous}=book.recovery;
   const detail=document.createElement('p');detail.id='recoveredCount';
   detail.textContent=(previous?'이전 버전에서 복구':'저장된 내용으로 복구')+' · '+restored.toLocaleString('ko-KR')+' / '+expected.toLocaleString('ko-KR')+'개 자리. 원본 기보는 기보함에 그대로 있습니다.';
   $('lastFile').after(detail)
 }
 text('lastFile',last?'최근 다운로드 요청 · '+fmt(+last):'이 기기의 브라우저에 보관 중입니다.');
 $('down').onclick=()=>exportSudam().catch(warn);
 $('fileDB').onclick=LibraryDB.dialogDB;
 $('importFile').onclick=()=>$('upload').click();
 $('exportEdit').onclick=()=>{try{checkpointStudy(true);download(new Blob([Format.toJava($('exportMate').checked?markedTree():book)],{type:'application/octet-stream'}),book.title+'.bin');notice('렌주에딧 파일 다운로드를 요청했습니다.')}catch(e){warn(e)}};
 $('fromMatch').onclick=async()=>{try{const moves=JSON.parse(localStorage.getItem('sudam1'))?.moves;
 if(!moves?.length)throw Error('복사할 대국이 없습니다.');
 await importBooks([seqBook(moves.map(coord).join(''),'대국 연구 '+fmt(Date.now()))])}catch(e){warn(e)}};
 $('versions').disabled=$('allFiles').disabled=!localOK;
 $('allFiles').onclick=async()=>{try{
    checkpointStudy(true);const when=Date.now();const docs=[];for(const b of await Store.list())if(!b.trash)docs.push(b.id===book.id?book:await Store.load(b.id));
    if(docs.length>2000)throw Error('전체 용량이 큽니다. 기보별로 저장해 주세요.');
    download(await Format.pack(docs),'수담 기보함 '+new Date().toISOString().slice(0,10)+'.sudam');remember('export-all',when);backupNotice();notice('전체 백업 다운로드를 요청했습니다. 다운로드 폴더를 확인하세요.')
 }catch(e){warn(e)}};
 $('versions').onclick=async()=>{
  try{const old=await Store.versions(book.id);dialog('이전 버전','<p>기보를 다시 열거나 분기를 삭제하기 전의 기록을 최근 5개까지 보관합니다. 선택하면 새 사본이 열립니다.</p><div id="old"></div>');
   if(!old.length)text('old','복구할 이전 버전이 없습니다.');
   for(const b of old)item($('old'),b.title,fmt(b.date)+' · '+(b.rows.length-1)+'개 자리',()=>importBooks([Format.clean(b)]))
  }catch(e){warn(e)}
 };

}
$('files').onclick=filesDialog;

$('prefs').onclick=()=>{
 const options=threadChoices.slice(1).filter(n=>n<=cores||n===settings.threads).map(n=>'<option value="'+n+'">'+n+'개</option>').join('');
 const warning=canShare&&!singlePage?'발열이 크면 스레드 수를 줄여 주세요.':'이 환경에서는 엔진별로 스레드 1개를 사용합니다.';
 dialog('분석 설정','<p id="prefSaved" role="status" aria-live="polite" style="margin:0;color:var(--dark);font-weight:600">변경 즉시 저장 · 다음 분석부터 적용</p><label>CPU 스레드 수<select id="cpuLimit"><option value="0">자동 · 최대 '+Math.min(cores,singlePage||!canShare?Math.min(2,safeBudget):safeBudget)+'개</option>'+options+'</select></label><p>'+warning+'</p><label>첫 수 비교 후보 수<select id="pvCount"><option value="3">3개</option><option value="5">5개</option><option value="8">8개</option><option value="10">10개</option></select></label><label>대응 채우기 후보 수<select id="replyCount"><option value="5">5개</option><option value="10">10개</option><option value="15">15개</option></select></label><p>후보 수를 늘리면 여러 수를 비교하는 데 시간이 더 걸립니다. 실제 후보가 적으면 가능한 수만 표시합니다.</p><label>랩피 탐색 메모리<select id="memory"><option value="16">16 MB</option><option value="32">32 MB</option><option value="64">64 MB</option><option value="128">128 MB</option></select></label><label>점수·승률 기준<select id="pov"><option value="black">항상 흑 기준</option><option value="turn">현재 착수할 쪽</option></select></label><label><input type="checkbox" id="rate">평가를 추정 승률로 표시</label><label><input type="checkbox" id="learned">자동 연구에서 학습 모델로 후보 추천</label><p>주변 돌 모양에서 공격 후보와 더 오래 버틸 수 있는 방어 후보를 골라 먼저 검토합니다. 이 기능은 DB를 열지 않아도 작동합니다. 승패는 엔진이 별도로 확인합니다.</p><label>자동 연구 방식<select id="parallel"><option value="adaptive">자동 · V4 / V2</option><option value="v2">V2 고정</option><option value="paired">V1 · 두 엔진 병행</option><option value="tree">V1 · 분기 탐색만</option></select></label><p>자동은 실제 배정된 스레드가 16개 이하면 V4, 17개 이상이면 V2를 사용합니다. 1개일 때는 보조 스레드 없이 시작 국면을 읽습니다. 공유 메모리를 쓸 수 없으면 호환 모드로 분석합니다.</p><p>메모리는 탐색 표에만 해당합니다. 모델과 브라우저가 추가로 메모리를 씁니다. 탐색 설정은 다음 분석부터 적용됩니다.</p><button id="apply" class="primary">확인</button>');
 $('cpuLimit').value=settings.threads||0;$('pvCount').value=Math.max(3,settings.count);$('replyCount').value=settings.replies;$('memory').value=settings.hash;$('pov').value=settings.view;$('rate').checked=settings.pct;$('learned').checked=settings.learned===true;$('parallel').value=!settings.parallel?'tree':settings.studyV2===false?'paired':settings.pinV2?'v2':'adaptive';
 function savePrefs(){
   const next={threads:+$('cpuLimit').value,count:+$('pvCount').value,replies:+$('replyCount').value,hash:+$('memory').value,pct:$('rate').checked,view:$('pov').value,learned:$('learned').checked,parallel:$('parallel').value!=='tree',studyV2:['adaptive','v2'].includes($('parallel').value),pinV2:$('parallel').value==='v2'};
   if(Object.keys(next).every(k=>next[k]===settings[k]))return;
   const redraw=next.pct!==settings.pct||next.view!==settings.view||next.studyV2!==settings.studyV2||next.pinV2!==settings.pinV2||next.parallel!==settings.parallel||next.threads!==settings.threads;
   const changed=next.threads!==settings.threads;
   settings=next;
   const encoded=JSON.stringify(settings);
   remember('analysis',encoded);
   if(changed)remember(threadPref,String(settings.threads));
   const stored=get('analysis')===encoded&&get(threadPref,String(settings.threads))===String(settings.threads);
   const detail=changed?(settings.threads?settings.threads+'개':'자동')+' · ':'';
   text('prefSaved',stored?(detail+'저장됨 · '+(busy?'분석을 다시 시작하면 적용됩니다':'다음 분석부터 적용')):'기기 저장 실패 · 이 탭에서만 적용됩니다');
   if(redraw){renderAnalysis();renderTree(true);draw()}
 }
 for(const key of ['cpuLimit','pvCount','replyCount','memory','pov','rate','learned','parallel'])$(key).onchange=savePrefs;
 $('cpuLimit').oninput=savePrefs;
 $('apply').onclick=()=>{savePrefs();$('modal').close();renderAnalysis();renderTree(true);draw()}
};
$('help').onclick=$('about').onclick=()=>{
 dialog('연구판 사용법','<h3>기보 편집</h3><p>빈 곳을 눌러 흑백을 번갈아 둡니다. 기존 돌이나 수순을 누르면 해당 시점으로 이동합니다. 앞에서 다른 수를 두면 원래 갈래가 남습니다. 좌우 방향키는 한 수, 위아래는 분기 사이를 이동합니다.</p><p>자리 표시를 고른 뒤 판을 누르면 글자만 기록합니다. 휴지통 버튼은 현재 수부터 이어지는 갈래를 지웁니다. 기보함에서는 기보 전체를 휴지통에 옮기거나 복구할 수 있습니다.</p><h3>자동 연구</h3><p>기본 설정에서는 16스레드까지 V4, 17스레드부터 V2가 실행됩니다. 시작 국면을 계속 읽으면서 보조 스레드가 하위 분기를 조사합니다. V4는 예상 응수가 다르면 다른 방어도 따로 검토합니다. 세 깊이 연속 같은 첫 수와 승자가 나오거나 엔진이 승패를 최종 반환하면 결과를 저장합니다. 퀸텟이 검증한 연속 공격도 바로 반영합니다. 분기에서 읽은 결과는 탐색표에 쌓여 다른 스레드도 활용할 수 있습니다. 이전에 찍어 둔 수순은 검토 순서를 정할 때 활용합니다. 예측과 잠정 평가는 승패로 확정하지 않습니다.</p><p>V1에서 두 엔진 병행을 선택하면 한 엔진이 분기를 살피는 동안 다른 엔진은 시작 국면을 깊이 읽습니다. 공유 메모리를 지원하는 브라우저에서는 충분히 깊게 읽은 집중 탐색을 한 곳 더 보관할 수 있습니다. 같은 기보의 해당 위치로 돌아와 자동 연구를 누르면  깊이 …에서 이어 읽기가 표시됩니다. 이때 쉬는 동안에는 탐색 시간을 쓰지 않습니다.</p><p>기기 메모리가 부족하거나 기보·엔진 설정을 바꿨거나 탭을 새로 열면 기록된 수순과 평가를 바탕으로 다시 읽습니다. 기기 파일에는 실행 중인 엔진의 메모리가 들어가지 않습니다.</p><p>같은 기보에서 앞뒤로 이동해도 분석한 후보와 평가를 남깁니다. 예를 들어 14수에서 연구한 뒤 28수로 가서 더 읽었다면, 다시 14수에서 자동 연구를 누르세요. 방금 본 분기를 따라 앞 국면을 재검토합니다. 아직 승패가 나오지 않은 분기도 연결합니다.</p><p> 기록 재사용은 같은 탭에서 엔진의 탐색 메모리도 계속 사용한다는 뜻입니다. 메모리가 차면 일부 기록은 바뀔 수 있습니다. 기보나 엔진 설정을 바꾸거나 탭을 새로 열면 저장한 수순과 평가를 참고해 다시 탐색합니다. 수담 파일에는 미확정 분석과 이어 볼 수순도 담깁니다.</p><p>Quintet으로 검증한 공격과 대응은 W와 L로 저장됩니다. W는 그 수를 두는 쪽의 승리, L은 패배입니다. 거리가 확인되지 않은 수에는 숫자를 붙이지 않습니다. 같은 기기에서 저장한 검증 결과는 다시 사용할 수 있습니다.</p><p>상대의 오목이나 열린 사를 막아야 하는 국면에서는 가능한 반격도 확인합니다. 예를 들어 방어 5/5 확인은 남은 다섯 수가 모두 패배로 평가됐다는 뜻입니다.</p><p>V1의 분기 탐색은 다음 후보를 스스로 따라가서 읽고, 앞 국면으로 돌아와 다른 대응을 조사합니다. 방어가 여러 갈래로 나뉘면 각각 깊이 읽고 앞 국면으로 돌아가 재검토합니다. 두 곳 이상에서 통했던 공격은 새 방어에도 직접 놓아 봅니다.</p><p> 흑 응수 12곳 검토 · 3곳에서 백승 표시는 이번 연구에서 살핀 흑의 응수 중 세 곳에 백이 이기는 수가 나왔다는 뜻입니다. 남은 응수와 전체 승패는 따로 확인합니다. 멈춘 뒤에는 기보에서 흑 응수를 하나씩 눌러 보세요. 수순이 달라도 같은 돌 배치라면 이미 들인 탐색량을 합산합니다. 장시간 풀리지 않으면 처음의 다른 후보도 비교합니다. 주요 수순은 기보에 남습니다.</p><p>V1에서 두 엔진을 병행하면 랩피가 시작 국면도 따로 읽습니다. 첫 후보들을 직접 확인한 뒤 순위를 갱신합니다. 평가가 비슷하면 사를 만드는 수와 응수를 깊게 확인한 수를 우선합니다. 바로 막아야 할 곳이 하나뿐이면 보조 엔진은 그 방어를 둔 뒤부터 읽습니다. 집중 탐색이 승패를 내고 끝나거나 연속 세 깊이에서 승자와 첫 수가 같으면 결과를 받아 대응 수순을 저장합니다. 메모리와 배터리를 더 사용하므로 분석 설정에서 끌 수 있습니다.</p><p>목표 지정을 누르고 더 진행한 뒤 역분석을 누르면 선택한 경로를 뒤에서부터 분석합니다. 대응 채우기는 주요 응수를 기본 5개, 설정에 따라 최대 15개까지 비교합니다. 자동 연구에서는 새로운 수를 찾을 때마다 평가 목록이 늘어납니다. 방어 후보를 확인할 수 있는 국면에서는 아직 평가하지 않은 자리만 따로 분석할 수 있습니다. 분석 중 다른 앱으로 이동하면 브라우저가 작업을 멈출 수 있습니다.</p><h3>랩피 DB</h3><p>DB 열기에서 .sdb 또는 정렬된 Yixin 형식의 .db 파일을 선택합니다. 변환이 끝나면 .sdb로 저장할 수 있습니다. 보라색 후보는 DB 기록입니다. DB 수순 보기에서 원하시는 경우에만 기보에 추가합니다. 탭을 다시 열면 DB도 다시 선택해 주세요.</p><h3>평가 읽기</h3><p>점수를 누르면 평가값과 추정 승률을 전환합니다. 더 깊게 읽은 다음 국면의 평가는 한 수 전으로 돌아가면 그 자리에 반영됩니다. 흑과 백 관점이 바뀌면 76%는 24%가 됩니다. 그 수를 두는 쪽이 이기면 W, 지면 L입니다. 숫자는 표시한 수를 포함합니다. 예전 렌주에딧 W?와 L?는 탐색이 끝나기 전의 잠정 결과입니다. 숫자가 붙은 W와 L도 엔진이 예상한 수순 길이입니다. 파일에 직접 적혀 있는 B와 W는 원문 그대로 유지합니다. 이전은 후보별 마지막 평가이며 다음 국면은 그 수를 둔 뒤의 판정을 현재 차례에 맞게 환산한 값입니다. 빈 원은 평가가 없는 기보 분기입니다. 한 가지 방어가 지더라도 다른 방어가 남아 있으면 전체 패배로 판정하지 않습니다. 수담이 붙이는 W와 L은 그 수를 둔 쪽의 승리와 패배를 뜻합니다. 판 위 숫자는 그 수를 포함합니다. M은 랩피가 탐색한 승패와 남은 수의 추정치입니다. 출력 수순은 더 짧을 수 있습니다. VCT 검사는 Quintet이 찾은 공격과 주요 대응을 별도 확인합니다. 미확정은 승리가 없다는 뜻이 아닙니다. 패스나 모든 합법 방어를 망라하는 수학적 증명은 제공하지 않습니다.</p><h3>저장</h3><p>자동 연구 도중에도 약 30초마다 바뀐 평가를 기기에 저장합니다. 파일을 내려받거나 다른 탭으로 이동할 때도 미확정 분석을 남깁니다. 잘못 연결된 기보는 원본과 별개로 복구 사본을 엽니다. 불러온 평가에 금수나 잘못된 착수가 있으면 해당 예상 수순은 표시하지 않습니다.</p><p>자동 저장은 이 브라우저에서만 유지됩니다. 기보함 전체 백업으로 파일을 정기적으로 보관하세요. 다른 사람과 공유할 때는 기보와 메모를 먼저 확인하세요.</p><p>수담 5.6.0 · Rapfi 0.45.3 (GPL v3) · Quintet 수담 개선판 · rif_rays1 + strict-three (MIT, © 2020 Renju Note) · Rapfi Networks (CC0)</p><a href="https://github.com/khflower/sudam/archive/refs/tags/source-5.6.0.zip" target="_blank" rel="noopener">소스와 라이선스 다운로드</a><a href="privacy.html">개인정보 처리 안내</a>')
};

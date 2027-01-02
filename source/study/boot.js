// Register before opening IndexedDB or accepting user input. Never reload an active book.
async function prepareThreads(){
 if(!self.isSecureContext||!('serviceWorker' in navigator)||window.top!==window||location.protocol==='file:')return;
 const sw=navigator.serviceWorker;
 const key='sd-thread-reload-v1';
 const shared=self.crossOriginIsolated&&typeof SharedArrayBuffer==='function';
 try{
   if(shared){sessionStorage.removeItem(key);return}
   if(sessionStorage.getItem(key)||new URLSearchParams(location.search).has('lite'))return;
   if(sw.controller&&new URL(sw.controller.scriptURL).pathname!==new URL('./isolate.js',location.href).pathname)return;
   const controller=async()=>{
     const old=await sw.getRegistration();
     if(old&&[old.active,old.installing,old.waiting].some(w=>w&&new URL(w.scriptURL).href!==new URL('./isolate.js',location.href).href))return false;
     await sw.register('./isolate.js',{scope:'./',updateViaCache:'none'});
     if(!sw.controller)await new Promise(resolve=>sw.addEventListener('controllerchange',resolve,{once:true}));
     return sw.controller&&new URL(sw.controller.scriptURL).pathname===new URL('./isolate.js',location.href).pathname
   };
   const ok=await Promise.race([controller(),new Promise(resolve=>setTimeout(()=>resolve(false),2600))]);
   if(ok){
     sessionStorage.setItem(key,'1');
     location.reload();
     return true
   }
 }catch{}
}

async function bootStudy(){
 if(await prepareThreads())return;
 wood();R=(await WebAssembly.instantiate(ruleData)).instance.exports;
 try{await Store.open();localOK=true}catch(e){console.warn('Storage unavailable')}
 let open,issue;
 if(location.hash.startsWith('#game=')||location.hash.startsWith('#g:')){
   try{open=Store.fresh(seqBook(decodeURIComponent(location.hash.slice(location.hash.startsWith('#game=')?6:3)),'대국 연구 '+fmt(Date.now())))}catch(e){issue=e.message}
   history.replaceState(null,'',location.pathname+location.search)
 }
 if(localOK&&!open){
   const last=(await Store.list()).filter(m=>!m.trash),old=last.find(b=>b.id===get('last'))||last[0];
   if(old)try{
     const candidate=old.count===1&&!old.fav&&old.title==='새 연구'?await Store.interrupted(last):null;
     open=await Store.load(candidate?.id||old.id)
   }catch(e){issue=e.message}
 }
 setBook(open||Store.fresh(),!open?.v);
 document.querySelector('main').inert=false;document.querySelector('header').inert=false;document.body.dataset.ready='yes';
 if(issue)notice(issue);else if(!localOK)notice('이 브라우저에서는 자동 저장이 안 됩니다. 파일로 내려받아 주세요.')
}
window.addEventListener('pagehide',()=>{stopRun('분석이 중지됐습니다.');closeStudies()});
window.addEventListener('beforeunload',e=>{if(dirty||$('save').textContent==='저장 중'){e.preventDefault();e.returnValue=''}});
window.addEventListener('hashchange',()=>{if(/^#(game=|g:)/.test(location.hash))location.reload()});
bootStudy().catch(e=>{console.error(e);text('save','시작 실패');notice('연구판을 열 수 없습니다. 최신 브라우저에서 다시 시도해 주세요.')});

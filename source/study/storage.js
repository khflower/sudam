// Local library. A revision covers header + dirty row chunks in one transaction.
const Store=(()=>{
 const CHUNK=512, key='sudam-study-v1';
 let db,chain=Promise.resolve();const failed=new WeakSet();
 const done=t=>new Promise((resolve,reject)=>{
   t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error('저장할 수 없습니다.'));t.onerror=()=>{}
 });
 function open(){
  return new Promise((yes,no)=>{
    const r=indexedDB.open(key,2);
    r.onupgradeneeded=()=>{for(let k of ['library','rows','versions'])if(!r.result.objectStoreNames.contains(k))r.result.createObjectStore(k)};
    r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('다른 수담 탭을 닫고 다시 열어 주세요.'));
    r.onsuccess=()=>{db=r.result;db.onversionchange=()=>db.close();yes()}
  })
 }
 function meta(b){const {rows,...m}=b;return {...m,count:rows.length}}
 function fresh(v={}){
  return {...v,id:crypto.randomUUID(),v:0,title:v.title||'새 연구',folder:v.folder||'',fav:!!v.fav,
    now:v.now||0,rows:v.rows||[[-1,-1,'','',0]],date:Date.now()}
 }
 const range=id=>IDBKeyRange.bound([id,0],[id,Infinity]);
 async function list(){
  await chain;
  const t=db.transaction('library'),req=t.objectStore('library').getAll();await done(t);
  return req.result.sort((a,b)=>Number(b.fav)-Number(a.fav)||b.date-a.date)
 }
 // A header written by an interrupted append can name rows which never
 // reached IndexedDB. Never repair those records in place or flatten a
 // missing chunk into the next chunk's position.
 const committedRows=new WeakMap();
 function salvage(header,keys,parts){
   const rows=[],remap=[],pathMask=[],used=[];
   for(let i=0;i<parts.length;i++){
     const c=keys[i]?.[1],part=parts[i];
     if(!Number.isSafeInteger(c)||c<0||!Array.isArray(part))continue;
     for(let j=0;j<part.length&&j<CHUNK;j++){
       const old=c*CHUNK+j,r=part[j];
       if(!Array.isArray(r))continue;
       const [parent,m,note='',tag='']=r;
       if(typeof note!=='string'||typeof tag!=='string')continue;
       if(old===0){
         if(parent!==-1||m!==-1)continue;
         remap[0]=0;pathMask[0]=0n;rows.push(r);continue
       }
       if(!Number.isInteger(parent)||parent<0||parent>=old||!Number.isInteger(m)||m<0||m>224)continue;
       const at=remap[parent];if(at===undefined)continue;
       const bit=1n<<BigInt(m);
       if((pathMask[at]&bit)||((used[at]||0n)&bit))continue;
       used[at]=(used[at]||0n)|bit;
       const id=rows.length;
       pathMask[id]=pathMask[at]|bit;remap[old]=id;
       r[0]=at;rows.push(r)
     }
   }
   if(!rows.length||rows.length===1&&header.count>1&&!rows[0][2])return;
   return {rows,now:remap[header.now]??0}
 }
 async function load(id){
  await chain;
  const t=db.transaction(['library','rows']),store=t.objectStore('rows'),m=t.objectStore('library').get(id);
  const keys=store.getAllKeys(range(id)),r=store.getAll(range(id));
  await done(t);if(!m.result)throw Error('기보를 찾지 못했습니다.');
  const h=m.result,parts=r.result;
  const intact=h.count>0&&parts.length===Math.ceil(h.count/CHUNK)&&
    parts.every((v,i)=>keys.result[i][1]===i&&Array.isArray(v)&&v.length===Math.min(CHUNK,h.count-i*CHUNK));
  if(intact){
    const b={...h,rows:parts.flat()};committedRows.set(b,b.rows.length);return b
  }
  let safe=salvage(h,keys.result,parts),previous=false;
  if(!safe){
    for(const v of await versions(id))try{safe=Format.clean(v);previous=true;break}catch{}
  }
  if(!safe)throw Error('연결할 수 있는 수순을 찾지 못했습니다. 원본은 그대로 보관했습니다.');
  return fresh({title:('[복구] '+h.title).slice(0,90),folder:h.folder,fav:h.fav,rows:safe.rows,now:safe.now,
    recovery:{id,rev:h.v,expected:h.count,restored:safe.rows.length,previous}})
 }
 // The old loader could leave an empty book selected after a failed open.
 // Check the most recently used nonempty book without reading its tree.
 async function interrupted(list){
   const h=list.find(x=>!x.trash&&x.count>1);
   if(!h||h.recovery)return;
   const t=db.transaction('rows'),s=t.objectStore('rows'),n=Math.ceil(h.count/CHUNK);
   const last=s.get([h.id,n-1]),count=s.count(range(h.id));
   await done(t);
   return count.result!==n||last.result?.length!==h.count-(n-1)*CHUNK?h:null
 }
 function save(book,dirty){ // null replaces all, [] updates only the cursor or title
   const replace=!dirty, head=meta(book), parts=[];
   let chunks=replace?Array.from({length:Math.ceil(head.count/CHUNK)},(_,i)=>i):new Set(dirty.map(i=>Math.floor(i/CHUNK)));
   // Include any append missed by an interrupted edit, even in a later
   // cursor-only save. Commit the count and all the added rows atomically.
   const old=committedRows.get(book)??0;
   if(!replace&&head.count>old)for(let j=Math.floor(old/CHUNK);j*CHUNK<head.count;j++)chunks.add(j);
   for(let n of chunks)parts.push([n,structuredClone(book.rows.slice(n*CHUNK,n*CHUNK+CHUNK))]);
   const job=chain.then(async()=>{
     if(failed.has(book)&&!replace)throw Error('이전 저장에 실패했습니다. 복구 사본을 만들어 주세요.');
     let clash=false;
     const t=db.transaction(['library','rows'],'readwrite'),m=t.objectStore('library'),r=t.objectStore('rows'),q=m.get(head.id);
     q.onsuccess=()=>{
       if((q.result?.v||0)!==book.v){clash=true;t.abort();return}
       if(replace)r.delete(range(head.id));
       for(let [n,rows] of parts)r.put(rows,[head.id,n]);
       m.put({...head,v:book.v+1},head.id)
     };
     try{await done(t);book.v++;committedRows.set(book,head.count);failed.delete(book)}catch(e){
       if(clash)throw Error('다른 탭에서 수정한 기보입니다. 파일로 내려받은 뒤 다시 열어 주세요.');
       throw e
     }
   });
   chain=job.catch(()=>{failed.add(book)});return job
 }
 async function snapshot(b,force=false){
   if(!db||b.rows.length===1&&!b.rows[0][2])return;
   const key=b.id, stamp=Date.now(), t=db.transaction('versions','readwrite'),s=t.objectStore('versions'),q=s.getAllKeys(range(key));
   q.onsuccess=()=>{
    const keys=q.result;
    if(!force&&keys.length&&stamp-keys.at(-1)[1]<600000)return;
    for(const k of keys.slice(0,Math.max(0,keys.length-4)))s.delete(k);
    s.put({...Format.portable(b),date:stamp},[key,stamp])
   };await done(t)
 }
 async function versions(id){
   const t=db.transaction('versions'),q=t.objectStore('versions').getAll(range(id));await done(t);
   return q.result.reverse()
 }
 async function insertAll(docs){
   await chain;
   const t=db.transaction(['library','rows'],'readwrite'),m=t.objectStore('library'),r=t.objectStore('rows');
   const committed=done(t);
   try{
     for(const b of docs){
       m.add({...meta(b),v:1},b.id);
       for(let i=0;i<b.rows.length;i+=CHUNK)r.add(b.rows.slice(i,i+CHUNK),[b.id,i/CHUNK])
     }
   }catch(e){try{t.abort()}catch{}await committed.catch(()=>{});throw e}
   await committed;for(const b of docs){b.v=1;committedRows.set(b,b.rows.length)}
 }
 return {fresh,open,save,interrupted,insertAll,list,load,versions,snapshot,ready:()=>chain}
})();

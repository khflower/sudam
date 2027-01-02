// Renju Edit compatibility. Only the two SeqTree classes, strings and fixed arrays
// are understood. No general object loader, class lookup or executable data.
const Format=(()=>{
const err=()=>{throw Error('기보 형식 또는 버전을 확인해 주세요. 원본은 변경되지 않았습니다.')};
function ok(b){if(!b)err()}
const TREE="com.renju_note.isoo.SeqTree", NODE=TREE+"$Node", STRING="Ljava/lang/String;", N="L"+NODE.replaceAll(".","/")+";";
const specs=new Map([
 [TREE,["265ff519c3cc408e",[["head",N],["now",N],["now_board","[[I"],["text_box",STRING]]]],
 [NODE,["a7239e41f67f3498",[["x","I"],["y","I"],["boxText",STRING],["chlid",N],["next",N],["parent",N],["text",STRING]]]],
 ["[[I",["17f7e44f198f893c",[]]], ["[I",["4dba602676eab2a5",[]]]
]);

function java(data,title){
 let off=0,refs=[],view=new DataView(data.buffer,data.byteOffset,data.byteLength);
 const u8=()=>view.getUint8(off++),int=()=>{off+=4;return view.getInt32(off-4)},short=()=>u8()*256+u8();
 function ref(){let i=int()-0x7e0000;ok(i>=0&&i<refs.length);return refs[i]}
 function utf(len=short()){
   ok(len>=0&&off+len<=data.length&&len<=4e6);let end=off+len,s="";
   const next=()=>{let b=u8();ok((b&192)===128);return b&63};
   while(off<end){let c=u8();
    if(c>=224){ok(c<240);c=(c&15)<<12|next()<<6|next()}else if(c>=192)c=(c&31)<<6|next();else ok(c<128);
    s+=String.fromCharCode(c)
   }
   ok(off===end);return s
 }
 function str(tag){
   if(tag===113){const v=ref();ok(typeof v==='string');return v}
   ok(tag===116||tag===124);if(tag===124)ok(int()===0);
   const v=utf(tag===124?int():short());refs.push(v);return v
 }
 const seen=new Set();
 function desc(){
   const tag=u8();if(tag===113){let d=ref();ok(seen.has(d));return d}
   ok(tag===114);let name=utf();ok(specs.has(name)&&!seen.has(name));seen.add(name);
   let [uid,fields]=specs.get(name);for(let i=0;i<16;i+=2)ok(u8()===parseInt(uid.slice(i,i+2),16));
   refs.push(name);ok(u8()===2&&short()===fields.length);
   for(let [key,t] of fields){ok(u8()===t.charCodeAt(0)&&utf()===key);if(t!=='I')ok(str(u8())===t)}
   ok(u8()===120&&u8()===112);return name
 }
 ok((int()>>>0)===0xaced0005);
 let top={},stack=[[top,'v',TREE]],objects=0;
 while(stack.length){
   let [parent,k,type]=stack.pop();
   if(type==='I'){parent[k]=int();continue}
   let t=u8();
   if(t===112){parent[k]=null;continue}
   if(type===STRING){parent[k]=str(t);continue}
   if(t===113){let v=ref();ok(v?.type===type);parent[k]=v;continue}
   ok(++objects<=data.byteLength&&t===(type.startsWith('[')?117:115)&&desc()===type);
   const obj={type};refs.push(obj);parent[k]=obj;
   if(t===117){ok(int()===15);for(let j=14;j>=0;j--)stack.push([obj,j,type.slice(1)])}
   else {let fields=specs.get(type)[1];for(let i=fields.length-1;i>=0;i--){let [key,ft]=fields[i];stack.push([obj,key,ft===N?NODE:ft])}}
 }
 let t=top.v;ok(off===data.length&&t?.head&&t.now&&t.head.x===-1&&t.head.y===-1&&!t.head.next&&!t.head.parent);
 const ids=new Map([[t.head,0]]), rows=[[-1,-1,t.text_box??t.head.boxText??'',t.head.text||'',0]],todo=[t.head];
 while(todo.length){
   const p=todo.pop();
   for(let u=p.chlid;u;u=u.next){
    ok(!ids.has(u)&&u.parent===p&&u.x>=0&&u.x<15&&u.y>=0&&u.y<15);
    ids.set(u,rows.length);todo.push(u);
    rows.push([ids.get(p),u.x+u.y*15,u.boxText||'',u.text||'',u.text&&!u.chlid&&!u.boxText&&t.now!==u?1:0])
   }
 }
 ok(ids.has(t.now));return clean({title,rows,now:ids.get(t.now)})
}
function toJava(book){
 const rows=book.rows, list=[],last=[],grid={name:'[[I',items:Array.from({length:15},()=>({name:'[I',items:Array(15).fill(0)}))};
 const wrap=s=>s?{str:s}:null;
 for(let i=0;i<rows.length;i++){
   const [p,m,note,label]=rows[i],parent=list[p]||null;
   const node={name:NODE,x:i?m%15:-1,y:i?Math.floor(m/15):-1,boxText:wrap(note),text:wrap(label),chlid:null,next:null,parent};
   if(i){if(last[p])last[p].next=node;else parent.chlid=node;last[p]=node}
   list.push(node)
 }
 const seq=[];for(let n=list[book.now];n.parent;n=n.parent)seq.push(n);
 seq.reverse().forEach((n,i)=>grid.items[n.x].items[n.y]=(i+2)*(i%2?-1:1));
 const tree={name:TREE,head:list[0],now:list[book.now],now_board:grid,text_box:null};
 let buf=new Uint8Array(Math.max(3000,rows.length*24)),at=0;
 const byte=v=>{if(at===buf.length){let z=new Uint8Array(at*2);z.set(buf);buf=z}buf[at++]=v};
 const int=n=>{byte(n>>>24);byte(n>>>16);byte(n>>>8);byte(n)};
 const refs=new Map(),sig=new Map(),remember=k=>refs.set(k,0x7e0000+refs.size);
 function seen(k){if(!refs.has(k))return false;byte(113);int(refs.get(k));return true}
 function utf(s,tag=false){
   let n=0;for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);n+=c>0&&c<128?1:c<2048?2:3}
   ok(n<=4e6);if(tag)byte(n<65536?116:124);
   if(n>=65536){ok(tag);int(0);int(n)}else{byte(n>>8);byte(n)}
   for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);
    if(c>0&&c<128)byte(c);else{if(c>=2048){byte(224|c>>12);byte(128|c>>6&63)}else byte(192|c>>6);byte(128|c&63)}
   }
 }
 function desc(name){
   if(seen(name))return;
   byte(114);utf(name);let [uid,fields]=specs.get(name);
   for(let i=0;i<16;i+=2)byte(parseInt(uid.slice(i,i+2),16));
   remember(name);byte(2);byte(0);byte(fields.length);
   for(let [key,type]of fields){
    byte(type.charCodeAt(0));utf(key);if(type!=='I'){if(!sig.has(type)){const key={};byte(116);remember(key);sig.set(type,key);utf(type)}else seen(sig.get(type))}
   }
   byte(120);byte(112)
 }
 int(0xaced0005);let stack=[tree];
 while(stack.length){
  let v=stack.pop();
  if(v===null){byte(112);continue}
  if(typeof v==='number'){int(v);continue}
  if(seen(v))continue;
  if(v.str!==undefined){remember(v);utf(v.str,true);continue}
  byte(v.items?117:115);desc(v.name);remember(v);
  if(v.items){int(15);for(let i=14;i>=0;i--)stack.push(v.items[i])}
  else {let fields=specs.get(v.name)[1];for(let i=fields.length-1;i>=0;i--)stack.push(v[fields[i][0]])}
 }
 return buf.slice(0,at)
}
const cell=m=>Number.isInteger(m)&&m>=0&&m<225;
function evaluation(a){
 if(!a)return null;
 const pick=x=>{
   ok(x&&/^([+-]?M\d{1,3}|-?\d{1,6})$/.test(String(x.s))&&Array.isArray(x.pv)&&x.pv.length<=225&&x.pv.every(cell));
   return {foreign:true,liveOnly:x.liveOnly===true,s:String(x.s),d:Number(x.d)||0,n:Number(x.n)||0,t:Number(x.t)||0,w:Math.max(0,Math.min(1,+x.w||0)),pv:x.pv}
 };
 const v=pick(a);v.alts=(a.alts||[]).slice(0,32).map(pick);v.vct=!!a.vct;v.vctLoss=v.vct&&a.vctLoss===true;v.proofVersion=a.proofVersion===421?421:0;v.partial=!!a.partial;v.saved=Number(a.saved)||0;
 v.past=(a.past||[]).slice(0,225).map(pick);v.stamp=Number(a.stamp)||0;return v
}
function clean(obj){
 const {rows,now}=obj;ok(Array.isArray(rows)&&rows.length>0&&Number.isInteger(now)&&now>=0&&now<rows.length);
 const mask=[],sets=[];
 const safe=rows.map((v,i)=>{
   ok(Array.isArray(v));let [p,m,note='',tag='',src=0,ev]=v;ok(typeof note==='string'&&typeof tag==='string'&&note.length<=1e6&&tag.length<8192);
   if(i){
    ok(Number.isInteger(p)&&p>=0&&p<i&&cell(m));let b=1n<<BigInt(m);
    ok(!(mask[p]&b)&&!((sets[p]||0n)&b));mask.push(mask[p]|b);sets[p]=(sets[p]||0n)|b;
   }else{ok(p===-1&&m===-1);mask.push(0n)}
   const dest=[p,m,note,tag,[0,1,2,3,4,5].includes(src)?src:0,evaluation(ev)];
   const history=v[8];
   if(history&&typeof history==='object'){
      const line=arr=>Array.isArray(arr)&&arr.length>0&&arr.length<=225&&arr.every(cell)&&new Set(arr).size===arr.length;
      const hint={};
      if(history.visited===true)hint.visited=true;
      if(line(history.below))hint.below=history.below;
      if(line(history.last))hint.last=history.last;
      if(Array.isArray(history.more))hint.more=history.more.filter(line);
      if(history.deep&&typeof history.deep==='object'&&/^-?\d{1,6}$/.test(String(history.deep.s))&&line(history.deep.pv)){
        const {pv,d,n,s,w,t}=history.deep;
        hint.deep=evaluation({pv,d,n,s,w,t})
      }
      if(Object.keys(hint).length)dest[8]=hint
   }
   return dest
 });
 return {rows:safe,now,title:String(obj.title||'새 연구').slice(0,90),folder:String(obj.folder||'').slice(0,64),fav:!!obj.fav}
}
function coords(s){
 s=s.trim().replace(/^.*?#g:/i,'');const tail=/,\s*c:(\d+)$/i.exec(s);if(tail)s=s.slice(0,tail.index);
 s=s.toUpperCase().replace(/[\s,;·→-]+/g,'');
 const a=s.match(/[A-O](?:1[0-5]|[1-9])/g)||[];
 if(!s||a.join('')!==s||a.length>225||new Set(a).size!==a.length)throw Error('좌표가 잘못됐거나 같은 자리가 두 번 들어갔습니다.');
 return {moves:a.map(p=>p.charCodeAt(0)-65+15*(15-Number(p.slice(1)))),cursor:tail?Math.min(a.length,+tail[1]):a.length}
}
function portableRow([p,m,t,l,k,a,_binding,_closed,h]){
 if(h&&(h.visited||h.deep||h.below||h.last))return [p,m,t,l,k,a,null,null,h];
 return a?[p,m,t,l,k,a]:k||l?[p,m,t,l,k]:t?[p,m,t]:[p,m]
}
function portable(b){
 return {title:b.title,folder:b.folder,fav:b.fav,now:b.now,rows:b.rows.map(portableRow)}
}
async function pack(books){
 // Produce the same v1 JSON in row batches. Capture it before yielding
 // to the engine so rows and cursor describe the same revision.
 const parts=['{"format":"sudam","version":1,"books":['];
 for(const [i,b]of books.entries()){
   if(i)parts.push(',');
   const header=JSON.stringify({title:b.title,folder:b.folder,fav:b.fav,now:b.now});
   parts.push(header.slice(0,-1)+',"rows":[');
   for(let j=0;j<b.rows.length;j+=2048){
     if(j)parts.push(',');
     const batch=b.rows.slice(j,j+2048).map(portableRow);
     parts.push(new Blob([JSON.stringify(batch).slice(1,-1)]))
   }
   parts.push(']}')
 }
 parts.push(']}');
 const blob=new Blob(parts,{type:'application/octet-stream'});
 if(!window.CompressionStream)return blob;
 return new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}
async function unpack(file){
 const head=new Uint8Array(await file.slice(0,2).arrayBuffer());
 if(head[0]===172&&head[1]===237)return [java(new Uint8Array(await file.arrayBuffer()),(file.name||'렌주에딧').replace(/\.[^.]+$/,''))];
 const stream=head[0]===31&&head[1]===139?file.stream().pipeThrough(new DecompressionStream('gzip')):file.stream();
 const f=JSON.parse(await new Response(stream).text());
 ok(f.format==='sudam'&&f.version===1&&Array.isArray(f.books)&&f.books.length&&f.books.length<=2000);
 return f.books.map(clean)
}
return {pack,unpack,toJava,coords,portable,clean}
})();

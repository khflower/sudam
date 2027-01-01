// SudamDB 1. Each page is independent, with an exact D4-canonical bitboard key.
// File objects stay in this worker. Neither query keys nor files use the network.
'use strict';
const PAGE=1024, STRIDE=72, MAX=0xffffffff, enc=new TextEncoder(), dec=new TextDecoder();
const say=(type,data={})=>postMessage({type,...data});
const check=(v,msg='수담 DB 파일이 손상됐거나 지원하지 않는 형식입니다.')=>{if(!v)throw Error(msg)};
const u16=(a,i)=>a[i]|a[i+1]<<8, i16=(a,i)=>u16(a,i)<<16>>16;
const u32=(a,i)=>(a[i]|a[i+1]<<8|a[i+2]<<16|a[i+3]<<24)>>>0;
const le=(a,i,x,n=4)=>{while(n--){a[i++]=x&255;x>>>=8}};
const table=Uint32Array.from({length:256},(_,j)=>{for(let n=8;n;n--)j=j&1?0xedb88320^(j>>>1):j>>>1;return j});
function crc(a,h=0){h=~h;for(let i=0;i<a.length;i++)h=table[(h^a[i])&255]^(h>>>8);return (~h)>>>0}
const read=(file,a,b)=>new Uint8Array(new FileReaderSync().readAsArrayBuffer(file.slice(a,b)));
const masks=Uint8Array.from({length:225},(_,i)=>128>>(i&7));
function cmp(a,i,b,j){
 for(let k=0;k<58;k++){const d=b[j+k]-a[i+k];if(d)return d}
 return 0
}
const maps=Array.from({length:8},(_,d)=>Uint8Array.from({length:225},(_,m)=>{
 let x=m%15,y=(m/15)|0;
 if(d&1)[x,y]=[y,x];if(d&2)x=14-x;if(d&4)y=14-y;return 15*x+y
}));
function keys(seq,next){
 const all=maps.map(()=>new Uint8Array(58)),used=new Set(seq),items=[];
 function flip(m,j){
   for(let t=0;t<8;t++){
     const u=maps[t][m];
     all[t][29*(j%2)+(u>>3)]^=masks[u]
   }
 }
 const emit=(m,n)=>{
   let k=all[0];for(let j=1;j<8;j++)if(cmp(all[j],0,k,0)<0)k=all[j];
   items.push({m,n,k:k.slice()})
 };
 seq.forEach(flip);emit(-1,seq.length);
 if(next)for(let m=0;m<225;m++)if(!used.has(m)){
   flip(m,seq.length);emit(m,seq.length+1);flip(m,seq.length)
 }
 return items
}
function locate(dir,n,k){
 let lo=0,hi=dir.length/STRIDE;
 while(lo<hi){
   const mid=(lo+hi)>>1,j=mid*STRIDE;
   if((dir[j+10]-n||cmp(dir,j+12,k,0))<=0)lo=mid+1;
   else hi=mid
 }
 const j=(lo-1)*STRIDE;
 return j>=0&&dir[j+10]===n?j:-1
}
async function inflate(data){
 const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
 const a=[];let len=0;
 try{
   for(;;){
     const x=await stream.read();if(x.done)break;
     len+=x.value.length;
     if(len>2097152){await stream.cancel();throw Error('DB 압축 묶음의 크기가 잘못됐습니다.')}
     a.push(x.value)
   }
 }finally{stream.releaseLock()}
 if(a.length===1)return a[0];
 const raw=new Uint8Array(len);let at=0;for(const x of a){raw.set(x,at);at+=x.length}
 return raw
}
function decode(a,r){
 const data=new Uint8Array(58*r),texts=new Map();
 let i=0,off=0,bit=0;
 while(off<450*r){
   let z=0,shift=0,b;
   do{check(shift<=14&&i<a.length);b=a[i++];z|=(b&127)<<shift;shift+=7}while(b&128);
   const end=off+z;check(end<=450*r&&(z||i===1));
   if(bit)while(off<end){
     const c=(off/r)|0,p=c%225,base=c*r,idx=(p>>3)+(c>=225?29:0);
     const limit=Math.min(end,base+r),mask=masks[p];
     for(let j=(off-base)*58+idx;j<(limit-base)*58+idx;j+=58)data[j]|=mask;
     off=limit
   }
   off=end;bit^=1
 }
 const cols=i;i+=5*r;check(i<=a.length);
 while(i<a.length){
   check(i+4<=a.length);
   const id=u16(a,i),len=u16(a,i+2);i+=4;
   check(id<r&&i+len<=a.length&&!texts.has(id));
   texts.set(id,a.subarray(i,i+len));i+=len
 }
 return {data,a,r,cols,texts}
}
function lookup(page,key){
 const {data,a,r,cols,texts}=page;
 let lo=0,hi=r;
 while(lo<hi){
   const mid=(lo+hi)>>1,j=mid*58,d=cmp(data,j,key,0);
   if(d<0)lo=mid+1;
   else if(d>0)hi=mid;
   else{
     const i=cols+mid,ext=texts.get(mid);
     const lab=a[i],v=(a[i+r]|a[i+2*r]<<8)<<16>>16,b=(a[i+3*r]|a[i+4*r]<<8)<<16>>16;
     const note=ext?.length>5?dec.decode(ext.subarray(5)).replace(/[\x00-\x08\x0b-\x1f]/g,' ').trim():'';
     return {lab,v,d:b>>2,b:b&3,note:note.slice(0,2500)}
   }
 }
}
async function load(file){
 check(file.size>=40&&file.size<=MAX);
 const end=read(file,file.size-32,file.size);
 check(dec.decode(end.subarray(0,8))==='SDEND001');
 const total=u32(end,8),rows=u32(end,12),num=u32(end,16),extras=u32(end,20),at=file.size-32-STRIDE*num;
 check(num>0&&num<=1000000&&at>=8+extras&&total>=rows&&rows>=num&&rows<=num*PAGE);
 const dir=read(file,at,file.size-32);check(crc(dir)===u32(end,24));
 let count=0,offset=8;
 for(let j=0;j<dir.length;j+=STRIDE){
   const r=u16(dir,j+8),n=dir[j+10],len=u32(dir,j+4);
   check(r>=1&&r<=PAGE&&n<=225&&dir[j+11]===1&&offset===u32(dir,j)&&len>0&&len<=2097152);
   if(j)check(dir[j+10-STRIDE]<n||(dir[j+10-STRIDE]===n&&cmp(dir,j-STRIDE+12,dir,j+12)<0));
   count+=r;offset+=len
 }
 check(count===rows&&offset+extras===at);
 return {file,dir,rows,total,cache:new Map()}
}
async function readPage(db,j){
 const {dir,cache,file}=db;
 if(cache.has(j)){const hit=cache.get(j);cache.delete(j);cache.set(j,hit);return hit}
 const offset=u32(dir,j),len=u32(dir,j+4);
 const pg=decode(await inflate(await file.slice(offset,offset+len).arrayBuffer()),u16(dir,j+8));
 check(!cmp(pg.data,0,dir,j+12));
 cache.set(j,pg);if(cache.size>128)cache.delete(cache.keys().next().value);
 return pg
}
let db,request=0;
async function query(q){
 const id=request=q.id,group=new Map(),hits=[],t=performance.now();
 for(const item of keys(q.seq,q.next)){
   const j=locate(db.dir,item.n,item.k);if(j<0)continue;
   if(!group.has(j))group.set(j,[]);
   group.get(j).push(item)
 }
 const list=Array.from(group);
 for(let s=0;s<list.length;s+=10){
   if(id!==request)return;
   await Promise.all(list.slice(s,s+10).map(async([j,items])=>{
     const page=await readPage(db,j);
     for(const {k,m}of items){const found=lookup(page,k);if(found)hits.push({m,...found})}
   }))
 }
 if(id===request)say('records',{id,hits,ms:performance.now()-t,blocks:group.size})
}
// Import a legacy Yixin/Rapfi stream, including linked LZ4 frames. Read
// bounded slices, retain only a 64 KiB history and the current output block.
function xx32(){
 const A=2654435761,B=2246822519,C=3266489917,D=668265263,E=374761393,m=Math.imul;
 const rot=(v,n)=>v<<n|v>>>(32-n),step=(v,w)=>m(rot((v+m(w,B))|0,13),A);
 let a=(A+B)|0,b=B|0,c=0,d=-A|0,length=0,used=0,tail=new Uint8Array(16);
 function stripe(u,i){a=step(a,u32(u,i));b=step(b,u32(u,i+4));c=step(c,u32(u,i+8));d=step(d,u32(u,i+12))}
 return {update(u){
   let i=0;length+=u.length;
   if(used){
     i=Math.min(16-used,u.length);tail.set(u.subarray(0,i),used);used+=i;
     if(used<16)return;stripe(tail,0);used=0
   }
   for(;i<=u.length-16;i+=16)stripe(u,i);
   used=u.length-i;if(used)tail.set(u.subarray(i))
 },value(){
   let h=length>=16?(rot(a,1)+rot(b,7)+rot(c,12)+rot(d,18))|0:E;
   h=(h+length)|0;let i=0;
   for(;i<=used-4;i+=4)h=m(rot(h+m(u32(tail,i),C),17),D);
   for(;i<used;i++)h=m(rot(h+m(tail[i],E),11),A);
   h=m(h^(h>>>15),B);h=m(h^(h>>>13),C);return (h^h>>>16)>>>0
 }}
}
function hashBlock(a){const x=xx32();x.update(a);return x.value()}
function* frames(file,tracker){
 let buf,base=-1,at=0;
 function take(n){
   check(n>=0&&n<=4194304&&at+n<=file.size,'DB 파일이 잘렸습니다.');
   if(!buf||at+n>base+buf.length){base=at;buf=read(file,at,Math.min(file.size,at+8388608))}
   const part=buf.subarray(at-base,at+n-base);at+=n;tracker.pos=at;return part
 }
 const magic=u32(take(4),0);
 if(magic!==0x184d2204){
   check(magic>0&&magic<750000000&&file.size>=4+7*magic,'정렬된 Rapfi 렌주 DB 또는 수담 .sdb 파일을 선택해 주세요.');
   at=0;while(at<file.size)yield take(Math.min(file.size-at,524288));return
 }
 const flag=take(1)[0],bd=take(1)[0],code=bd>>4;
 check(flag>>6===1&&!(flag&3)&&!(bd&143)&&code>=4&&code<=7,'지원하지 않는 LZ4 헤더입니다.');
 const size=flag&8?take(8):null;
 const expected=size?u32(size,0)+u32(size,4)*4294967296:0;
 const header=read(file,4,at);
 check((hashBlock(header)>>>8&255)===take(1)[0],'DB 헤더 검사에 실패했습니다.');
 const limit=1<<(8+2*code),out=new Uint8Array(65536+limit),content=xx32();
 let history=0,bytes=0;
 for(;;){
   const head=u32(take(4),0);if(!head)break;
   const n=head&2147483647;check(n>0&&n<=limit);
   const a=take(n);
   if(flag&16)check(hashBlock(a)===u32(take(4),0));
   let j=65536;
   if(head>>>31){out.set(a,j);j+=n}
   else{
     let i=0;
     while(i<n){
       let token=a[i++],len=token>>4,t;
       if(len===15){do{check(i<n);t=a[i++];len+=t}while(t===255)}
       check(i+len<=n&&j+len<=out.length);
       if(len>32){out.set(a.subarray(i,i+len),j);i+=len;j+=len}
       else for(let l=0;l<len;l++)out[j++]=a[i++];
       if(i===n)break;
       check(i+2<=n);const back=u16(a,i);i+=2;check(back>0&&back<=j-65536+history);
       len=(token&15)+4;
       if(len===19){do{check(i<n);t=a[i++];len+=t}while(t===255)}
       check(j+len<=out.length);
       if(len>=64&&back>=len){out.copyWithin(j,j-back,j-back+len);j+=len}
       else{const end=j+len;for(;j<end;j++)out[j]=out[j-back]}
     }
   }
   const block=out.subarray(65536,j);bytes+=block.length;
   if(flag&4)content.update(block);
   yield block;
   if(!(flag&32)){history=Math.min(65536,history+block.length);out.copyWithin(65536-history,j-history,j)}
 }
 if(flag&4)check(content.value()===u32(take(4),0),'원본 DB의 LZ4 내용 검사에 실패했습니다.');
 check(at===file.size&&(!size||expected===bytes),'DB의 길이가 올바르지 않습니다.')
}
const deflate=a=>new Response(new Blob([a]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
async function convert(file){
 check(typeof CompressionStream!=='undefined','이 브라우저는 DB 변환을 지원하지 않습니다.');
 const tracker={pos:0},pages=[],parts=[],tail=[],spare=[],prev=new Uint8Array(225);
 const planes=new Uint8Array(450*PAGE),col=new Uint8Array(5*PAGE),first=new Uint8Array(58),lens=new Uint16Array(450);
 const slab=new Uint8Array(450*PAGE+5*PAGE+16);
 let n=-1,r=0,count=0,total=-1,rows=0,dirs,blocks=0,extras=0,sourceCRC=0,tick=0,offset=0,partSize=0;
 function write(a){
   tail.push(a);offset+=a.byteLength;partSize+=a.byteLength;
   check(offset<MAX,'변환 결과가 4GB를 넘었습니다.');
   if(partSize>=4194304){parts.push(new Blob(tail));partSize=0;tail.length=0}
 }
 write(enc.encode('SUDAMDB1'));
 function finishPage(){
   if(!r)return;
   let last=0,pos=0,bit=0;
   const put=v=>{while(v>=128){slab[pos++]=128|(v&127);v>>>=7}slab[pos++]=v};
   // RLE down each square's occupancy column, across consecutive boards.
   for(let c=0;c<450;c++){
     if(!lens[c]||lens[c]===r){
       const next=Number(lens[c]>0);
       if(next!==bit){put(c*r-last);last=c*r;bit=next}
       continue
     }
     const begin=c*PAGE;
     for(let j=0;j<r;j++)if(planes[begin+j]!==bit){
       const z=c*r+j;put(z-last);last=z;bit^=1
     }
   }
   put(450*r-last);
   for(let c=0;c<5;c++){slab.set(col.subarray(c*PAGE,c*PAGE+r),pos);pos+=r}
   let size=pos;for(const a of spare)size+=a.length;check(size<=1900000);
   const data=new Uint8Array(size);data.set(slab.subarray(0,pos));
   for(const a of spare){data.set(a,pos);pos+=a.length}
   pages.push({r,n,data,first:first.slice()});
   spare.length=0;first.fill(0);planes.fill(0);lens.fill(0);col.fill(0);r=0
 }
 async function drain(){
   if(!pages.length)return;
   const chunks=await Promise.all(pages.map(p=>deflate(p.data)));
   for(let i=0;i<chunks.length;i++){
     const x=pages[i],a=chunks[i],k=blocks++*STRIDE;
     check(k+STRIDE<=dirs.length);le(dirs,k,offset);le(dirs,k+4,a.byteLength);le(dirs,k+8,x.r,2);dirs[k+10]=x.n;dirs[k+11]=1;dirs.set(x.first,k+12);write(a)
   }
   pages.length=0
 }
 function special(a,start,end){
   check(extras+4+end-start<=33554432,'다른 규칙의 자료가 너무 많습니다. 렌주 DB를 선택해 주세요.');
   const v=new Uint8Array(end-start+4);le(v,0,count);v.set(a.subarray(start,end),4);partsExtra.push(v);extras+=v.length
 }
 const partsExtra=[];
 function add(a,start,len,l,end){
   const k=start+2,nn=(len-3)/2,f=k+len+2;
   if(a[k]!==2||a[k+1]!==15||a[k+2]!==15||nn>225){special(a,start,end);return}
   // Legacy pass keys have no matching state on the study board.
   for(let j=0;j<nn;j++)if(a[k+3+2*j]===255||a[k+4+2*j]===255){special(a,start,end);return}
   if(nn!==n||r===PAGE)finishPage();
   let order=nn-n;n=nn;
   const black=(n+1)>>1;
   for(let j=0;j<n;j++){
     const x=a[k+3+2*j],y=a[k+4+2*j],m=x*15+y;
     check(x<15&&y<15&&(j===0||j===black||prev[j-1]<m),'정렬되지 않은 DB 좌표입니다.');
     if(!order)order=m-prev[j];prev[j]=m;
     const c=j>=black?1:0,t=c*225+m;
     check(!planes[((1-c)*225+m)*PAGE+r],'중복 좌표가 있습니다.');
     if(!r)first[c*29+(m>>3)]|=masks[m];
     planes[t*PAGE+r]=1;lens[t]++
   }
   check(order>0,'이 DB는 국면 순서가 다른 버전입니다. 정렬된 Yixin 형식만 지원합니다.');
   if(l){
     for(let j=0;j<Math.min(l,5);j++)col[j*PAGE+r]=a[f+j];
     if(l!==5||!a[f]){const q=new Uint8Array(4+l);le(q,0,r,2);le(q,2,l,2);q.set(a.subarray(f,f+l),4);spare.push(q)}
   }
   r++;rows++
 }
 let carry=new Uint8Array();
 for(const block of frames(file,tracker)){
   sourceCRC=crc(block,sourceCRC);
   let a=block;
   if(carry.length){a=new Uint8Array(carry.length+block.length);a.set(carry);a.set(block,carry.length)}
   let i=0;
   if(total===-1){
     if(a.length<4){carry=a.slice();continue}
     total=u32(a,0);check(total>0&&total<=750000000,'지원하지 않는 DB 파일입니다.');i=4;
     dirs=new Uint8Array((Math.ceil(total/PAGE)+226)*STRIDE)
   }
   while(i+4<=a.length){
     const len=u16(a,i);check(len>=3&&len<=1023&&(len&1),'Yixin DB 레코드 형식이 다릅니다.');
     if(i+len+4>a.length)break;
     const l=u16(a,i+2+len),end=i+len+4+l;
     if(end>a.length)break;
     check(count<total);add(a,i,len,l,end);i=end;count++;
     if(pages.length>=16)await drain()
   }
   carry=a.slice(i);
   if(performance.now()-tick>400){tick=performance.now();say('progress',{count,total,bytes:offset})}
 }
 check(count===total&&!carry.length&&rows,'끝까지 읽을 수 있는 15줄 렌주 DB가 아닙니다.');
 finishPage();await drain();
 for(const item of partsExtra)write(item);
 const index=dirs.subarray(0,blocks*STRIDE),end=new Uint8Array(32);
 end.set(enc.encode('SDEND001'));le(end,8,total);le(end,12,rows);le(end,16,blocks);le(end,20,extras);le(end,24,crc(index));le(end,28,sourceCRC);
 write(index);write(end);parts.push(new Blob(tail));
 return new File(parts,(file.name.replace(/\.[^.]+$/,'')||'Sudam')+'.sdb',{type:'application/octet-stream'})
}
self.onmessage=async ({data:q})=>{
 try{
   if(q.type==='open'){
     let file=q.file,converted=false;
     check(file.size>=4,'빈 DB는 열 수 없습니다.');
     if(dec.decode(read(file,0,8))!=='SUDAMDB1'){file=await convert(file);converted=true}
     db=await load(file);
     say('ready',{rows:db.rows,total:db.total,size:file.size,name:file.name,converted,file:converted?file:null})
   }else if(q.type==='query'&&db)await query(q)
 }catch(e){say('error',{id:q.id,message:String(e.message||e).slice(0,185)})}
};

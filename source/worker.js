// Sudam 4.1, GPL-3.0. Only the Rapfi worker includes Emscripten glue.
function aiWorker(){
 let api,rapfi,answer,engineError,nnue=false;
 function unpack(s){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(s);
  const u=atob(s),out=new Uint8Array(u.length);
  for(let i=0;i<u.length;i++)out[i]=u.charCodeAt(i);
  return out;
 }
 async function read(url,payload){
  if(!url)return unpack(payload).buffer;
  const response=await fetch(url);
  if(!response.ok)throw Error('Engine download '+response.status);
  return response.arrayBuffer();
 }
 async function assemble(q){
   const [base,part]=await Promise.all([read(q.url),read(q.part)]);
   const head=new DataView(part);
   const offset=head.getUint32(0,true),size=head.getUint32(4,true),split=head.getUint32(8,true);
   if(offset+size>base.byteLength||size!==24818360||split+12>part.byteLength)throw Error('Model data mismatch');
   const body=new Uint8Array(part.byteLength-12+size);
   body.set(new Uint8Array(part,12,split));
   body.set(new Uint8Array(base,offset,size),split);
   body.set(new Uint8Array(part,12+split),split+size);
   return body;
 }
 async function startRust(q){
   const bytes=q.part?await assemble(q):await read(q.url,q.binary);
   const {instance}=await WebAssembly.instantiate(bytes,{env:{clock_ms:()=>performance.now()}});
   return instance.exports;
 }

 function line(text){
  if(/^ERROR\b/i.test(text)) engineError=text;
  if(/nnue: weight loaded/i.test(text))nnue=true;
  if(/failed to load|evaluator disabled/i.test(text))engineError=text;
  const m=/^(\d+),(\d+)$/.exec(text.trim());
  if(m&&Number(m[1])<15&&Number(m[2])<15)answer=+m[1]+15*Number(m[2]);
 }
 async function startRapfi(q){
  const [module,data]=await Promise.all([
   read(q.url,q.binary).then(bytes=>WebAssembly.compile(bytes)),
   read(q.dataUrl,q.weights)
  ]);
  if(data.byteLength!==__DATA_SIZE__)throw Error('Incomplete weights');
  rapfi=await Rapfi({
   arguments:[],
   instantiateWasm(imports,ready){
    const instance=new WebAssembly.Instance(module,imports);
    ready(instance,module);
    return instance.exports;
   },
   getPreloadedPackage:()=>data,
   onReceiveStdout:line,onReceiveStderr:line
  });
  for(const c of ['START 15','INFO RULE 4','INFO STRENGTH 100','INFO TIMEOUT_MATCH 0',
                  'INFO TIMEOUT_TURN 3000','INFO MAX_DEPTH 99','INFO PONDERING 0']){
    rapfi.sendCommand(c);
  }
 }
 self.onmessage=async({data:q})=>{
  const {arr,l,id}=q;
  try{
   if(q.rap){
    answer=-1;engineError='';
    if(!rapfi)await startRapfi(q);
    if(engineError)throw Error(engineError);
    postMessage({id,started:true});
    const start=performance.now();
    const coords=arr.map((x,j)=>[x%15,Math.floor(x/15),j%2===arr.length%2?1:2].join(','));
    rapfi.sendCommand(arr.length?'BOARD\n'+coords.join('\n')+'\nDONE':'BEGIN');
    if(engineError||answer<0)throw Error(engineError||'Missing Rapfi move');
    if(arr.length>4&&!nnue)throw Error('Renju NNUE not loaded');
    postMessage({id,x:answer,engine:'Rapfi',nnue,time:performance.now()-start});
    return;
   }
   if(!api)api=await startRust(q);
   const start=performance.now();
   api.reset();for(const i of arr)if(api.place(i)!==0)throw Error('finished position');
   if(q.check){
     const x=api.prove(380000);
     postMessage({id,x,stage:api.depth(),work:api.nodes(),time:performance.now()-start});return
   }
   const x=q.nodes<0?api.timed(-q.nodes):q.nodes?api.ranked(q.nodes):api.choose(l,0);
   postMessage({id,x,engine:'Sudam',time:performance.now()-start});
  }catch(e){postMessage({id,error:String(e)})}
 };
}


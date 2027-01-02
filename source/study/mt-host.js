// WebAssembly executes the search inside Emscripten pthreads. Install
// the shared clock before the first module load on each of them.
if(globalThis.name==='em-pthread'){
 self.addEventListener('message',event=>{
    if(event.data?.focusClock instanceof Int32Array){
      globalThis.sudamStudyGate=event.data.focusClock;
      event.stopImmediatePropagation()
    }
 },true)
}
// The Emscripten entry point and all its pthreads share this file.
// Only the owning worker talks to the study scheduler. Never wait on the UI.
if(globalThis.name!=='em-pthread'){
 let signal,stopping=false,clock=null;
 let moduleHost,gate,storeBytes,serial=0,offset=0,active=false,pending='',failed=false;
 const utf8=new TextEncoder();
 function output(s,final=false){
   if(!active)return;
   const bytes=utf8.encode(s);
   if(offset+bytes.length>storeBytes.length){
     active=false; Atomics.store(gate,0,-2147483648);Atomics.notify(gate,0);return;
   }
   storeBytes.set(bytes,offset);offset+=bytes.length;
   Atomics.store(gate,0,final?-offset-1:offset);Atomics.notify(gate,0);
   if(final){active=false;if(clock)Atomics.store(clock,4,0)}
 }
 function fail(error){
   const reason=String(error?.message||error).slice(0,160);failed=true;
   if(active)output('ERROR '+reason+'\n',true);
   else postMessage({failed:reason})
 }
 function onText(s){
   if(!active)return;
   if(/^ERROR|^UNKNOWN|failed to load|evaluator disabled/i.test(s))return fail(s);
   if(s.startsWith('MESSAGE SUDAM2 ')){output(s+'\n');return}
   if(s.startsWith('INFO ')){
     pending+=s+'\n';
     if(s==='INFO PV DONE'){output(pending);pending=''}
   }else if(s.startsWith('MESSAGE Speed'))pending+=s+'\n';
   else if(/^\d+,\d+$/.test(s))output(pending+s+'\n',true)
 }
 self.onunhandledrejection=e=>fail(e.reason);
 self.onmessage=async({data:q})=>{
   try{
     if(q.buffer){
       if(q.studyGate){
         clock=globalThis.sudamStudyGate=q.studyGate;
         const Pthread=globalThis.Worker;
         globalThis.Worker=class extends Pthread{
           constructor(url,opts){
             super(url,opts);
             if(opts?.name==='em-pthread')this.postMessage({focusClock:clock})
           }
         }
       }
       gate=new Int32Array(q.buffer,0,4);storeBytes=new Uint8Array(q.buffer,16);
       moduleHost=await Rapfi({arguments:[],onReceiveStdout:onText,onReceiveStderr:onText,
        onAbort:fail,locateFile:(n,d)=>n.endsWith('.wasm')?d+'__MTWASM__':n.endsWith('.data')?d+'rapfi.data':d+n});
       // The scheduler is waiting for the synchronous result. A board
       // switch stops only its current command. Keep both wasm heaps alive.
       setInterval(()=>{
         if(!signal||!active||failed||stopping)return;
         if(Atomics.load(signal,0)||Atomics.exchange(signal,1,0)){
           stopping=true;moduleHost.sendCommand('STOP')
         }
       },45);
       // A deep iteration can take longer than the output watchdog.
       // Keep this separate from the published byte count.
       setInterval(()=>{if(active)Atomics.add(gate,1,1)},15000);
       if(q.redirect)q.redirect.onmessage=()=>{
         if(active&&!failed&&serial===1)moduleHost.sendCommand('STOP')
       };
       postMessage({ready:true});return
     }
     if(q.settle){
       // A delayed stop for a previous board cannot stop the next one.
       if(active&&!failed&&serial===q.settle)moduleHost.sendCommand('STOP');
       return
     }
     serial=q.serial;signal=q.signal;stopping=false;
     if(!moduleHost||active||failed)throw Error('엔진 준비 상태를 확인해 주세요.');
     pending='';offset=0;active=true;if(clock)Atomics.store(clock,4,1);
     for(const s of q.batch)moduleHost.sendCommand(s)
   }catch(e){fail(e)}
 }
}

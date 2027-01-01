const fs=require('fs'),path=require('path');
const release=path.resolve(process.argv[2]),train=path.resolve(process.argv[3]);
const openings=JSON.parse(fs.readFileSync(path.join(release,'starts.json'),"utf8"));
const rule=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(path.join(release,'rules.wasm')))).exports;
const factory=require(path.join(train,'rapfi-multi-simd128-relaxed.js'));
let finish,log=[],count=0,batches=0;
const line=s=>{if(/^ERROR|^UNKNOWN|disabled/i.test(s))throw Error(s);if(s.startsWith('INFO BESTLINE '))log.push(s.slice(14).trim().split(' '));if(/^\d+,\d+$/.test(s)&&finish){finish(s);finish=null}};
(async()=>{
const M=await factory({arguments:[],onReceiveStdout:line,onReceiveStderr:line,locateFile:(n,d)=>n.endsWith(".data")?path.join(train,'rapfi-multi-simd128-relaxed.data'):d+n});
if(!M._dumpSudamProfile)throw Error('No export');
for(const idx of [7,32,71,97,125,156,183,212]){
 let seq=openings[idx].slice();
 for(let step=0;step<5;step++){
  const msg=seq.map((m,j)=>[m%15,(m/15)|0,j%2===seq.length%2?1:2].join(',')).join('\n');
  log=[];const done=new Promise(ok=>finish=ok);
  for(const s of [count++?'RESTART':'START 15','INFO RULE 4','INFO HASH_SIZE 32768','INFO STRENGTH 100','INFO THREAD_NUM 1','INFO PONDERING 0','INFO SHOW_DETAIL 2','INFO USEDATABASE '+Number(step>1),'INFO MAX_NODE '+(step===0?32000:71000),'INFO MAX_DEPTH 45','INFO TIMEOUT_TURN 0','INFO TIMEOUT_MATCH 0','INFO TIME_LEFT 2147483647','YXHASHCLEAR','YXBOARD\n'+msg+'\nDONE','YXNBEST '+(step%3===1?3:1)])M.sendCommand(s);
  const first=await done;
  const pv=log.findLast(q=>q[0]===first&&q.length>=4)||log.findLast(q=>q[0]===first)||[first];
  rule.reset();for(const m of seq)if(rule.place(m)!==0)throw Error('position');
  let k=0;for(const tok of pv.slice(0,6)){const [x,y]=tok.split(',').map(Number);if(!Number.isInteger(y)||rule.place(x+15*y)!==0)break;seq.push(x+15*y);k++}
  if(k<2)break;
 }
 console.log(idx,count,seq.length);
}
M._dumpSudamProfile();console.log('positions',count,'bytes',fs.statSync('training.raw').size);process.exit(0)
})().catch(e=>{console.error(e.message);process.exit(1)})

// The keys here are full stone sets for one job, separated by colour.
// This transient table never changes the engine's TT or its VCT database.
function branchResults(base,key,rules,announce,cap=4096,memory){
 // Only keep plain data across a same-board resume. Keys are relative to
 // the root, so a different root must never see this table or a callback.
 const id=base.join(',');
 if(memory&&memory.root!==id){
   memory.root=id;memory.known=new Map();memory.blocked=new Set()
 }
 const known=memory?.known||new Map(),blocked=memory?.blocked||new Set();
 // A new request at the root is always allowed an independent review.
 known.delete(key([]));
 const sign=v=>v.s.startsWith('-')?-1:1;
 const usable=v=>!!v?.pv?.length&&!v.liveOnly&&!v.foreign&&!v.partial&&
   /^[+-]?M\d+$/.test(v.s)&&(sign(v)>0||!(v.alts||[]).some(x=>!x.s?.startsWith('-M')));
 const get=p=>known.get(key(p));
 const cache=(p,v)=>{
   const id=key(p);
   if(blocked.has(id))return;
   const prev=known.get(id);
   if(prev&&sign(prev)!==sign(v)){known.delete(id);blocked.add(id);return}
   if(prev)return prev;
   if(known.size===cap)known.delete(known.keys().next().value);
   // Alternatives have already passed the all-loss test. Only the main
   // continuation is consulted on a later visit; do not retain multi-PV
   // arrays for every solved interior node after a board switch.
   known.set(id,p.length>1&&v.alts?.length?{...v,alts:[]}:v);return v
 };
 const back=(m,v,loss=false,unknown=false)=>{
   const d=Number(v.s.split('M')[1]);
   return {s:(loss?'-M':'+M')+(unknown||d>=225?500:d+1),w:loss?0:1,
     pv:[m,...v.pv],alts:[],d:0,n:0,t:0,backed:true}
 };
 function record(p,v){
   if(!usable(v))return;
   // Only a completed, unrestricted search at this node enters the table.
   // No PV suffix, score estimate, preview or imported record is evidence.
   let current=cache(p,v);
   for(let i=p.length-1;i>=0&&current;i--){
      const at=p.slice(0,i),m=p[i],before=get(at);
      if(before){current=before;continue}
      let result;
      if(sign(current)<0){
        // The player can choose this move. A loss for the next side is enough.
        result=back(m,current)
      }else{
        // A win for the opponent rules out just this move. Require a
        // rule-checked set and winning replies to every remaining defence.
        const shape=responseSets.analyse(base.concat(at),rules);
        if(!shape?.remaining.length||!shape.remaining.includes(m))break;
        let reply=null,longest=-1;
        for(const move of shape.remaining){
          const child=get(at.concat(move));
          if(!child||sign(child)<0){reply=null;break}
          const depth=Number(child.s.split('M')[1]);
          if(depth>longest){longest=depth;reply=[move,child]}
        }
        if(!reply)break;
        const exact=shape.remaining.length===1&&shape.excluded.every(x=>x.length===2);
        result=back(reply[0],reply[1],true,!exact)
      }
      current=cache(at,result);
      if(current)announce(at,result)
   }
 }
 return {get,record,usable,has:id=>known.has(id)}
}
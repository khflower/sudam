// A bounded and exhaustive proof of which first moves still need search.
// No assumptions about the engine's candidate list or the last move.
const responseSets=(()=>{
 const segments=[];
 for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]])for(let x=0;x<15;x++)for(let y=0;y<15;y++){
   if(x+4*dx>14||y+4*dy<0||y+4*dy>14)continue;
   const line=[];for(let j=0;j<5;j++)line.push(x+dx*j+15*(y+dy*j));
   segments.push(line)
 }
 const cached=new Map();
 function analyse(seq,rules){
    if(seq.length<6||seq.length>221)return null;
    const key=VctProof.key(seq);
    if(cached.has(key))return cached.get(key);
    if(cached.size>=96)cached.delete(cached.keys().next().value);
    const result=inspect(seq,rules);cached.set(key,result);return result
 }
 function inspect(seq,rules){
   const b=new Uint8Array(225),self=seq.length%2+1,enemy=3-self;
   for(let i=0;i<seq.length;i++)b[seq[i]]=i%2+1;
   const finish=[null,new Set(),new Set()],next=[null,new Map(),new Map()];
   function add(c,m,p){let pool=next[c].get(m);if(!pool)next[c].set(m,pool=new Set());pool.add(p)}
   for(const seg of segments){
     let side=0,gap=-1,other=-1,skip=false;
     for(const m of seg){
       if(!b[m]){
         if(gap<0)gap=m;else if(other<0)other=m;else{skip=true;break}
       }else if(!side)side=b[m];else if(side!==b[m]){skip=true;break}
     }
     if(skip||gap<0||!side)continue;
     if(other<0)finish[side].add(gap);
     else{add(side,gap,other);add(side,other,gap)}
   }
   const direct=[...finish[enemy]], forks=[];
   for(const [move,set] of next[enemy])if(set.size>=2)forks.push([move,[...set]]);
   if(!direct.length&&!forks.length)return null;
   const restore=()=>{rules.reset();for(const m of seq)if(rules.place(m)!==0)return false;return true};
   const remaining=[],excluded=[],banned=[];
   // Refuse to count any dubious black endpoint, including overlines.
   function blackEnd(m){
     let five=false;
     for(const [dx,dy]of [[1,0],[0,1],[1,1],[1,-1]]){
       let len=1;
       for(let q of [-1,1]){
         let x=m%15,y=m/15|0;
         for(;;){x+=dx*q;y+=dy*q;if(x<0||x>=15||y<0||y>=15||b[x+15*y]!==1)break;len++}
       }
       if(len>5)return false;if(len===5)five=true
     }
     return five
   }
   // Keep the position fixed while checking candidate moves. Both
   // calls below use the same rules as placing and replaying the move.
   if(!restore())return null;
   // A five-cell window with a hole could create a black overline.
   // Only legal wins count. Test the actual position for both colours.
   for(const m of finish[self])if(rules.probe(m)===self)return null;
   for(let m=0;m<225;m++){
     if(b[m])continue;
     const result=rules.probe(m);
     if(result===1||result===2)return null;
     if(result!==0){if(self!==1||![3,4,6].includes(result))return null;banned.push(m);continue}
     // The first open endpoint may be an overline. Search all legal
     // replies before considering forks, independent of scan order.
     const win=direct.find(p=>p!==m&&rules.probe_reply(m,p)===enemy);
     if(win!==undefined){excluded.push([m,win]);continue}
     let killed=false;
     const counter=next[self].get(m);
     for(const [f,ends]of forks){
       if(m===f||counter&&(counter.size!==1||!counter.has(f)))continue;
       let live=ends.filter(x=>x!==m);
       if(live.length<2)continue;
       if(enemy===1){
         // A white stone can change whether the attacking black fork is legal.
         const code=rules.probe_reply(m,f);
         if(code===1){excluded.push([m,f]);killed=true;break}
         if(code!==0)continue;
         b[m]=self;b[f]=enemy;
         live=live.filter(blackEnd);b[m]=0;b[f]=0;
         if(live.length<2)continue
       }
       // No counter-five exists, even when considering overlines as potential
       // counters. One stone cannot occupy both winning points.
       excluded.push([m,f,live[0],live[1]]);killed=true;break
     }
     if(!killed)remaining.push(m)
   }
   return excluded.length?{remaining,excluded,banned,side:self-1}:null
 }
 return {analyse}
})();

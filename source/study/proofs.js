// Ephemeral, exact-position proof index. Never hydrate this from a saved book.
const VctProof=(()=>{
 const key=position=>{
   const a=[],b=[];
   for(let i=0;i<position.length;i++)(i%2?b:a).push(position[i]);
   return a.sort((x,y)=>x-y).join('.')+'|'+b.sort((x,y)=>x-y).join('.')
 };
 // A VCF continuation may include two more points after the line has
 // already made five. Validate on the rules board and stop immediately
 // at a legal win by the attacker. Reject a foul or a defender win.
 function checkedLine(rules,start,line){
   if(!line.length)return null;
   rules.reset();
   for(const m of start)if(!Number.isInteger(m)||m<0||m>=225||rules.place(m)!==0)return null;
   const winner=1+start.length%2;
   for(let i=0;i<line.length;i++){
     const m=line[i];
     if(!Number.isInteger(m)||m<0||m>=225)return null;
     const code=rules.place(m);
     if(code===0)continue;
     if(code!==winner||i%2)return null;
     return i+1===line.length?line:line.slice(0,i+1)
   }
   return line
 }
 function replay(rules,start,line){
   return checkedLine(rules,start,line)===line
 }
 // An attacker node needs one winning attack. Its child is a loss for the
 // defender only because Quintet checked the complete defence tree there.
 // Never run this on a PV, on partial output, or on imported annotations.
 function walk(position,lines,put){
   const root={kids:new Map(),loss:false,pv:lines[0]};
   for(const line of lines){
     let node=root;
     for(let i=0;i<line.length;i++){
       const m=line[i];
       if(!node.kids.has(m))node.kids.set(m,{kids:new Map(),loss:!node.loss,pv:line.slice(i+1)});
       node=node.kids.get(m)
     }
   }
   const visit=(node,pos,parent,m)=>{
     const ref=put(pos,node,parent,m);
     for(const [cell,next]of node.kids)visit(next,pos.concat(cell),ref,cell)
   };
   visit(root,position,null,null)
 }
 function index(max=8192){
   const map=new Map();
   function put(board,loss,pv){
     const id=key(board),prior=map.get(id);
     if(prior&&prior.loss!==loss){map.delete(id);return}
     if(prior&&prior.pv.length>=pv.length)return prior;
     if(map.size>=max&&!prior)map.delete(map.keys().next().value);
     const entry={board,loss,pv};
     map.set(id,entry);return entry
   }
   function descendants(start,limit=512){
     if(!map.size)return [];
     const sets=[[],[]];start.forEach((m,i)=>sets[i%2].push(m));
     const results=[];
     for(const x of map.values()){
       if(x.board.length<start.length||x.board.length>start.length+42)continue;
       if(sets.every((set,c)=>set.every(m=>x.board.indexOf(m)%2===c)))results.push(x)
     }
     return results.sort((a,b)=>a.board.length-b.board.length).slice(0,limit)
   }
   return {put,descendants,get:board=>map.size?map.get(key(board)):null,
     clear:()=>map.clear(),get size(){return map.size}}
 }
 return {key,index,walk,replay,checkedLine}
})();

// One stable decision per position. A deeper tier can add neural searches
// but cannot remove one from a shallower hybrid tier on the same position.
function positionFraction(stones) {
  let h = 0x41594931;
  for (let j = 0; j < stones.length; j++) {
    // Include stone color, ignore the order of equivalent positions.
    let x = stones[j] + (j % 2) * 225 + 1;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    h ^= x ^ (x >>> 16);
  }
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// The six fixed anchors keep the original engine, search and budget.
// Calibrated thresholds are deliberately nonuniform in the 5–16 range.
const profiles = [
  [0,0,0], [0,1,.5], [1,1,0], [1,2,.14], [2,2,0],
  [2,3,.15], [2,3,.32], [2,3,.411], [2,3,.60], [2,3,.68],
  [2,3,.75], [2,3,.81], [2,3,.87], [2,3,.93], [2,3,.976],
  [3,3,0], [3,4,.80], [4,4,0], [4,5,.57], [5,5,0]
];
function profileFor(level, stones) {
  if (!Number.isInteger(level) || !profiles[level]) throw RangeError('Invalid level');
  const [lo,hi,cut] = profiles[level];
  return lo===hi || positionFraction(stones)>=cut ? lo : hi;
}
// The original profiles are intentionally unchanged. Rapfi has its own id.
const extensions=__EXTRA__, modules=__MODULES__, rapfiLevel=profiles.length+extensions.length;
function restoreLevel(saved) {
  const legacy=[0,2,4,15,17,19];
  if(saved.opponent==='rapfi'||saved.scale===21&&saved.l===20)return rapfiLevel;
  const i=saved.scale===20||saved.scale===21||saved.scale==='sudam41'?saved.l:legacy[saved.l];
  return Number.isInteger(i)&&i>=0&&i<rapfiLevel?i:14;
}
// One explicit game preference. Match only this move order, including color.
// This is outside the Rust search, hints, the tactical tool and engine arena.
function preferredNinth(stones,random=Math.random){
 const prefix=[112,97,128,96,111,110,95,82]; // H8 H9 I7 G9 G8 F8 F9 H10
 return stones.length===8&&prefix.every((x,i)=>stones[i]===x)?(random()<0.9?124:68):-1;
}

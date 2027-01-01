include!("window.rs");
// 15x15 Renju. Internal coordinates include a five-cell border on all sides.
use std::cell::RefCell;
const D: [i32; 4] = [1, 25, 24, 26];
const WIN: i32 = 2_000_000;
const MAX: usize = 625;
const P: [usize; 10] = [1, 3, 9, 27, 81, 243, 729, 2187, 6561, 19683];
fn pos(i: usize) -> usize {
    130 + i / 15 * 25 + i % 15
}
fn offset(x: usize, d: i32, k: i32) -> usize {
    (x as i32 + d * k) as usize
}
fn external(x: usize) -> usize {
    (x / 25 - 5) * 15 + x % 25 - 5
}
#[derive(Default, Clone, Copy)]
struct Line {
    score: i32,
    four: u8,
    open: bool,
    ext: u16,
    win: bool,
    long: bool,
}
fn line(mut key: usize, black: bool) -> Line {
    let mut a = [1u8; 11];
    for j in 0..10 {
        a[j + usize::from(j >= 5)] = (key % 3) as u8;
        key /= 3;
    }
    let mut l = Line::default();
    let mut left = 5;
    let mut right = 5;
    while left > 0 && a[left - 1] == 1 {
        left -= 1
    }
    while right < 10 && a[right + 1] == 1 {
        right += 1
    }
    if right - left >= 4 {
        l.long = black && right - left > 4;
        l.win = !l.long;
        return l;
    }
    let mut sets = [0u16; 5];
    let mut winning_gaps = 0u16;
    for s in 1..=5 {
        if black && (a[s - 1] == 1 || a[s + 5] == 1) {
            continue;
        }
        let mut mask = 0u16;
        let mut good = true;
        for j in s..s + 5 {
            if a[j] == 2 {
                good = false;
                break;
            }
            if a[j] == 1 {
                mask |= 1 << j
            }
        }
        if !good {
            continue;
        }
        let cnt = mask.count_ones();
        if cnt == 4 {
            // A white six or longer can contain several five-stone windows
            // with the SAME empty point. They require only one defense.
            winning_gaps |= (31u16 << s) & !mask;
            if sets.contains(&mask) {
                l.open = true
            } else {
                sets[l.four as usize] = mask;
                l.four += 1
            }
        }
        l.score += [0, 1, 16, 180, 1100][cnt as usize];
    }
    if !black {
        let count = winning_gaps.count_ones();
        l.four = (count > 0) as u8;
        l.open = count >= 2;
    }
    // A free three must extend to an unblocked four with two winning ends.
    for s in 2..=5 {
        if a[s - 1] != 0 || a[s + 4] != 0 || black && (a[s - 2] == 1 || a[s + 5] == 1) {
            continue;
        }
        let mut gap = 0;
        let mut n = 0;
        for j in s..s + 4 {
            if a[j] == 1 {
                n += 1
            } else if a[j] == 0 {
                gap = j
            }
        }
        if n == 3 && gap > 0 {
            l.ext |= 1 << gap
        }
    }
    l
}
#[derive(Clone, Copy, Default)]
struct Value {
    ev: i32,
    att: i32,
    def: i32,
    mask: u16,
    score: i32,
    win: bool,
    foul: u8,
    force: u8,
}
#[derive(Default, Clone, Copy)]
struct Entry {
    key: u64,
    depth: i32,
    value: i32,
    bound: u8,
    best: usize,
}
const WEIGHTS: &[u8] = include_bytes!("eval.bin");
fn weight(k: usize) -> i32 {
    i16::from_le_bytes([WEIGHTS[k], WEIGHTS[k + 1]]) as i32
}
fn base(t: usize) -> usize {
    118098 + t * (3876 * 6 + 4096)
}
struct Engine {
    model: Vec<Value>,
    b: [u8; MAX],
    lines: [[[Line; 4]; 2]; MAX],
    val: [[Value; 2]; MAX],
    codes: [[[usize; 4]; 2]; MAX],
    cache: Vec<Line>,
    near: [u8; MAX],
    keys: [[u64; 2]; MAX],
    hash: u64,
    tt: Vec<Entry>,
    reached: usize,
    count: usize,
    nodes: usize,
    limit: usize,
    width: usize,
    seed: u32,
    best: usize,
    level: usize,
}
impl Engine {
    fn new() -> Self {
        let mut model = vec![Value::default(); 131072];
        for t in 0..2 {
            let mut idx = base(t);
            for a in 0..16 {
                for b in a..16 {
                    for c in b..16 {
                        for d in c..16 {
                            let mut v = Value::default();
                            v.ev = weight(idx);
                            v.att = weight(idx + 2);
                            v.def = weight(idx + 4);
                            idx += 6;
                            v.mask = if d >= 14 {
                                4
                            } else if d >= 12 {
                                if c >= 5 {
                                    8
                                } else {
                                    16
                                }
                            } else if d >= 10 {
                                if c >= 5 {
                                    32
                                } else {
                                    64
                                }
                            } else {
                                0
                            };
                            for u in [[a, b, c, d], [a, c, b, d], [a, d, b, c]] {
                                for r in 0..8 {
                                    let [mut i, mut j, mut k, mut l] = u;
                                    if r & 1 != 0 {
                                        std::mem::swap(&mut i, &mut j)
                                    }
                                    if r & 2 != 0 {
                                        std::mem::swap(&mut k, &mut l)
                                    }
                                    if r & 4 != 0 {
                                        std::mem::swap(&mut i, &mut k);
                                        std::mem::swap(&mut j, &mut l)
                                    }
                                    model[(t << 16) + (i << 12) + (j << 8) + (k << 4) + l] = v
                                }
                            }
                        }
                    }
                }
            }
        }
        let mut e = Self {
            model,
            b: [3; MAX],
            lines: [[[Line::default(); 4]; 2]; MAX],
            val: [[Value::default(); 2]; MAX],
            codes: [[[0; 4]; 2]; MAX],
            cache: (0..118098).map(|i| line(i % 59049, i < 59049)).collect(),
            near: [0; MAX],
            keys: [[0; 2]; MAX],
            hash: 0,
            tt: vec![Entry::default(); 65536],
            reached: 0,
            count: 0,
            nodes: 0,
            limit: 0,
            width: 0,
            seed: 0,
            best: 0,
            level: 0,
        };
        let mut h = 0xa43bb278eef52e7cu64;
        for i in 0..225 {
            let x = pos(i);
            e.b[x] = 0;
            for j in 0..2 {
                h ^= h << 13;
                h ^= h >> 7;
                h ^= h << 17;
                e.keys[x][j] = h;
            }
        }
        for i in 0..225 {
            let x = pos(i);
            for k in 0..4 {
                e.refresh(x, k)
            }
            e.combine(x)
        }
        e
    }
    fn code(&self, x: usize, k: usize, t: usize) -> usize {
        let mut key = t * 59049;
        for j in 0..10 {
            let v = self.b[offset(x, D[k], j as i32 - 5 + (j >= 5) as i32)];
            key += P[j]
                * if v == 0 {
                    0
                } else if v == t as u8 + 1 {
                    1
                } else {
                    2
                }
        }
        key
    }
    fn pattern(&self, x: usize, k: usize, t: usize) -> Line {
        self.cache[self.code(x, k, t)]
    }
    fn refresh(&mut self, x: usize, k: usize) {
        for t in 0..2 {
            self.codes[x][t][k] = self.code(x, k, t);
            self.lines[x][t][k] = self.cache[self.codes[x][t][k]]
        }
    }
    fn combine(&mut self, x: usize) {
        for t in 0..2 {
            let mut q = t;
            for key in self.codes[x][t] {
                q = q * 16 + WEIGHTS[key] as usize
            }
            let mut v = self.model[q];
            let mut n3 = 0;
            let mut n4 = 0;
            let mut free = false;
            for l in self.lines[x][t] {
                v.win |= l.win;
                if l.long {
                    v.foul = 6
                }
                n3 += (l.ext != 0) as u8;
                n4 += l.four;
                free |= l.open;
                v.score += l.score
            }
            if v.win {
                v.foul = 0;
                v.score = WIN;
                v.force = 5
            } else {
                if t == 0 && v.foul == 0 {
                    if n4 >= 2 {
                        v.foul = 4
                    } else if n3 >= 2 {
                        v.foul = 3
                    }
                }
                v.force = if free || n4 >= 2 {
                    4
                } else if n4 > 0 {
                    3
                } else if n3 > 0 {
                    2
                } else {
                    0
                };
                v.score += if v.force == 4 {
                    150000
                } else if n4 > 0 && n3 > 0 {
                    70000
                } else if n3 > 1 {
                    37000
                } else if n4 > 0 {
                    9500
                } else if n3 > 0 {
                    5000
                } else {
                    0
                };
            }
            self.val[x][t] = v;
        }
    }
    // Recheck apparent double threes recursively, excluding forbidden extensions.
    fn check(&mut self, x: usize) -> u8 {
        let lines = [0, 1, 2, 3].map(|k| self.pattern(x, k, 0));
        if lines.iter().any(|l| l.win) {
            return 0;
        }
        if lines.iter().any(|l| l.long) {
            return 6;
        }
        if lines.iter().map(|l| l.four).sum::<u8>() >= 2 {
            return 4;
        }
        if lines.iter().filter(|l| l.ext != 0).count() < 2 {
            return 0;
        }
        self.b[x] = 1;
        let mut n = 0;
        for k in 0..4 {
            let mut bits = lines[k].ext;
            while bits != 0 {
                let y = offset(x, D[k], bits.trailing_zeros() as i32 - 5);
                bits &= bits - 1;
                if !(0..4).any(|j| self.pattern(y, j, 0).win) && self.check(y) == 0 {
                    n += 1;
                    break;
                }
            }
        }
        self.b[x] = 0;
        if n >= 2 {
            3
        } else {
            0
        }
    }
    fn foul(&mut self, x: usize) -> u8 {
        let f = self.val[x][0].foul;
        if f == 3 {
            self.check(x)
        } else {
            f
        }
    }
    fn change(&mut self, x: usize, t: usize, put: bool) {
        self.hash ^= self.keys[x][t];
        if put {
            self.count += 1;
            self.b[x] = 1 + t as u8
        } else {
            self.count -= 1;
            self.b[x] = 0
        }
        for k in 0..4 {
            for j in -5i32..=5 {
                if j == 0 {
                    continue;
                }
                let y = offset(x, D[k], j);
                if self.b[y] != 0 {
                    continue;
                }
                if j.abs() <= 2 {
                    if put {
                        self.near[y] += 1
                    } else {
                        self.near[y] -= 1
                    }
                }
                let delta = P[(5 - j - (j < 0) as i32) as usize];
                for side in 0..2 {
                    let v = if t == side { delta } else { delta * 2 };
                    let code = &mut self.codes[y][side][k];
                    if put {
                        *code += v
                    } else {
                        *code -= v
                    }
                    self.lines[y][side][k] = self.cache[*code];
                }
                self.combine(y)
            }
        }
    }
    // Continuous fours. After each attack the defender must answer on the unique winning point.
    fn forcing(&mut self, t: usize, left: usize, budget: &mut i32) -> usize {
        if *budget <= 0 || left == 0 {
            return 0;
        }
        *budget -= 1;
        let mut required = 0;
        let mut double = false;
        let mut candidates = [0; 225];
        let mut n = 0;
        for i in 0..225 {
            let x = pos(i);
            if self.b[x] != 0 {
                continue;
            }
            let v = self.val[x][t];
            if v.win {
                return x;
            }
            if self.val[x][1 - t].win {
                if required != 0 {
                    double = true
                }
                required = x
            }
            if v.force >= 3 && (t == 1 || self.foul(x) == 0) {
                candidates[n] = x;
                n += 1
            }
        }
        if double {
            return 0;
        }
        candidates[..n].sort_unstable_by_key(|&x| -self.val[x][t].score);
        for &x in &candidates[..n] {
            if required != 0 && required != x {
                continue;
            }
            if self.val[x][t].force >= 4 {
                return x;
            }
            self.change(x, t, true);
            let mut reply = 0;
            for k in 0..4 {
                if self.lines[x][t][k].four == 0 {
                    continue;
                }
                for j in -4..=4 {
                    let y = offset(x, D[k], j);
                    if self.b[y] == 0 && self.val[y][t].win {
                        reply = y;
                        break;
                    }
                }
                if reply != 0 {
                    break;
                }
            }
            let mut won = false;
            if reply != 0 {
                if t == 1 && self.foul(reply) != 0 {
                    won = true
                } else {
                    self.change(reply, 1 - t, true);
                    won = self.forcing(t, left - 1, budget) != 0;
                    self.change(reply, 1 - t, false);
                }
            }
            self.change(x, t, false);
            if won {
                return x;
            }
            if *budget <= 0 {
                break;
            }
        }
        0
    }
    fn search(&mut self, t: usize, depth: i32, ply: usize, mut alpha: i32, mut beta: i32) -> i32 {
        self.nodes += 1;
        if self.count >= 225 {
            return 0;
        }
        let idx = self.hash as usize & 65535;
        let tt = self.tt[idx];
        let mut pv = 0;
        if tt.key == self.hash && tt.bound != 0 {
            pv = tt.best;
            if ply != 0 && depth > 0 && tt.depth >= depth {
                match tt.bound {
                    1 => return tt.value,
                    2 => alpha = alpha.max(tt.value),
                    _ => beta = beta.min(tt.value),
                }
                if alpha >= beta {
                    return tt.value;
                }
            }
        }
        let a0 = alpha;
        let mut moves = [(0i32, 0usize); 20];
        let mut n = 0;
        let mut block = 0;
        let mut threats = 0;
        let mut winning = 0;
        let mut danger = 0;
        let mut mask = 0;
        let mut balance = 0;
        let mut first = 0;
        let mut second = 0;
        let mut their = 0;
        let mut theirs2 = 0;
        let width = if ply == 0 {
            self.width + 4
        } else if depth <= 0 {
            6
        } else {
            self.width
        };
        for i in 0..225 {
            let x = pos(i);
            if self.b[x] != 0 {
                continue;
            }
            let mine = self.val[x][t];
            let opp = self.val[x][1 - t];
            balance += mine.ev - opp.ev;
            if self.near[x] == 0 {
                continue;
            }
            if mine.win {
                if ply == 0 {
                    self.best = x
                }
                return WIN - ply as i32;
            }
            if opp.win {
                block = x;
                threats += 1
            }
            let ban = if self.val[x][0].foul != 0 {
                self.foul(x) != 0
            } else {
                false
            };
            let defense = if ban && t == 1 { 0 } else { opp.score };
            if defense >= 150000 {
                danger = x
            }
            if defense > their {
                theirs2 = their;
                their = defense
            } else {
                theirs2 = theirs2.max(defense)
            }
            if !ban || t == 0 {
                mask |= if opp.mask == 4 { 4 } else { opp.mask << 4 }
            }
            if ban && t == 0 {
                continue;
            }
            mask |= mine.mask;
            if mine.force == 4 {
                winning = x
            }
            if mine.score > first {
                second = first;
                first = mine.score
            } else {
                second = second.max(mine.score)
            }
            let mut priority = (mine.att + opp.def) * 100;
            if mine.force >= 4 {
                priority += 90000
            }
            if opp.force >= 4 {
                priority += 70000
            }
            if x == pv {
                priority += 3000000
            }
            if ply == 0 {
                let mut q = (x as u32).wrapping_mul(0x85ebca6b) ^ self.seed;
                q ^= q >> 16;
                q = q.wrapping_mul(0x7feb352d);
                q ^= q >> 15;
                priority += ((q % 1000) as i32) * [2, 1, 1, 0, 0, 0][self.level];
            }
            if n == width && moves[n - 1].0 >= priority {
                continue;
            }
            let mut j = n.min(width - 1);
            while j > 0 && moves[j - 1].0 < priority {
                moves[j] = moves[j - 1];
                j -= 1
            }
            moves[j] = (priority, x);
            n = (n + 1).min(width);
        }
        if n == 0 {
            return -WIN + ply as i32;
        }
        if ply == 0 {
            self.best = moves[0].1
        }
        if threats > 0 {
            if t == 0 && self.foul(block) != 0 {
                return -WIN + ply as i32 + 1;
            }
            if ply == 0 {
                self.best = block
            }
            if threats > 1 {
                return -WIN + ply as i32 + 1;
            }
            moves[0] = (0, block);
            n = 1
        } else if winning != 0 {
            if ply == 0 {
                self.best = winning
            }
            return WIN - ply as i32 - 2;
        }
        if block == 0 && danger != 0 {
            // A broken three can be parried on its gap or on either outer liberty.
            // Intercepting only the gap loses counterattacks that occupy an end.
            let mut replies = [(0i32, 0usize); 20];
            let mut count = 0;
            for i in 0..225 {
                let x = pos(i);
                if self.b[x] != 0 {
                    continue;
                }
                let mine = self.val[x][t];
                let opp = self.val[x][1 - t];
                let mut ok = x == danger || mine.force >= 3;
                if !ok {
                    for k in 0..4 {
                        let l = self.lines[danger][1 - t][k];
                        if l.four == 0 {
                            continue;
                        }
                        let diff = x as i32 - danger as i32;
                        if diff % D[k] == 0 && diff.abs() <= 5 * D[k] {
                            let j = diff / D[k];
                            if j.abs() <= 4 || (t == 1 && j.abs() == 5) {
                                ok = true;
                                break;
                            }
                        }
                    }
                }
                if !ok || t == 0 && self.foul(x) != 0 {
                    continue;
                }
                let mut priority = mine.att + opp.def;
                if x == danger {
                    priority += 100
                }
                if x == pv {
                    priority += 10000
                }
                if count == 20 && replies[19].0 >= priority {
                    continue;
                }
                let mut z = count.min(19);
                while z > 0 && replies[z - 1].0 < priority {
                    replies[z] = replies[z - 1];
                    z -= 1
                }
                replies[z] = (priority, x);
                count = (count + 1).min(20);
            }
            if count > 0 {
                n = count;
                moves = replies
            }
        }
        let static_score = balance + weight(base(t) + 3876 * 6 + 2 * mask as usize);
        if ply >= 28 {
            return static_score;
        }
        if depth <= 0 && block == 0 {
            if depth < -[0, 1, 2, 3, 4, 5][self.level] || first < 9500 && their < 150000 {
                return static_score;
            }
            if their < 150000 && static_score >= beta {
                return static_score;
            }
            if their < 150000 {
                alpha = alpha.max(static_score);
            }
        }
        let mut value = if depth <= 0 && block == 0 && their < 150000 {
            static_score
        } else {
            -WIN - 1
        };
        let mut best = moves[0].1;
        for (rank, &(_, x)) in moves[..n].iter().enumerate() {
            if depth <= 0 && block == 0 && self.val[x][t].force < 3 && their < 150000 {
                continue;
            }

            self.change(x, t, true);
            let mut allowance = if ply == 0 { 200 } else { 10 };
            let v = if self.level >= 3
                && ply < 2
                && depth >= 3
                && self.forcing(1 - t, 9, &mut allowance) != 0
            {
                -WIN + ply as i32 + 20
            } else {
                let target = if block != 0 && depth > 0 {
                    depth
                } else {
                    depth - 1
                };
                if rank == 0 || depth < 2 {
                    -self.search(1 - t, target, ply + 1, -beta, -alpha)
                } else {
                    let reduce = if depth >= 3 && rank >= 3 && self.val[x][t].force < 3 {
                        if rank >= 6 || depth >= 6 {
                            2
                        } else {
                            1
                        }
                    } else {
                        0
                    };
                    let mut v = -self.search(1 - t, target - reduce, ply + 1, -alpha - 1, -alpha);
                    if v > alpha && (v < beta || reduce > 0) {
                        v = -self.search(1 - t, target, ply + 1, -beta, -alpha)
                    }
                    v
                }
            };
            self.change(x, t, false);
            if self.nodes >= self.limit {
                return value;
            }
            if v > value {
                value = v;
                best = x;
                if ply == 0 {
                    self.best = x
                }
            }
            alpha = alpha.max(v);
            if alpha >= beta {
                break;
            }
        }
        if depth > 0 {
            self.tt[idx] = Entry {
                key: self.hash,
                depth,
                value,
                bound: if value <= a0 {
                    3
                } else if value >= beta {
                    2
                } else {
                    1
                },
                best,
            }
        }
        value
    }
    fn choose(&mut self, l: usize, seed: u32) -> i32 {
        self.nodes = 0;
        self.reached = 0;
        #[cfg(net)]
        if l >= 3 {
            return self.strong(l);
        }
        let l = l.min(2);
        if self.count == 0 {
            return 112;
        }
        if self.count == 225 {
            return -1;
        }
        self.level = l;
        self.nodes = 0;
        self.seed = seed;
        self.best = 0;
        self.limit = [800, 2000, 5500, 16000, 40000, 165000][l];
        self.width = [5, 6, 7, 8, 10, 12][l];
        self.tt.fill(Entry::default());
        if l >= 2 {
            let mut budget = [0, 0, 60, 300, 1200, 4000][l];
            let x = self.forcing(self.count % 2, 14, &mut budget);
            if x != 0 {
                return external(x) as i32;
            }
        }
        let mut prev = 0;
        for depth in 1..=[4, 6, 7, 9, 11, 18][l] {
            let score = self.search(self.count % 2, depth, 0, -WIN - 1, WIN + 1);
            if self.nodes >= self.limit {
                break;
            }
            prev = self.best;
            if score > WIN - 12 {
                break;
            }
        }
        if prev == 0 {
            prev = self.best
        }
        if prev == 0 || self.b[prev] != 0 || self.count % 2 == 0 && self.foul(prev) != 0 {
            return (0..225)
                .find(|&i| self.b[pos(i)] == 0 && (self.count % 2 == 1 || self.foul(pos(i)) == 0))
                .map_or(-1, |i| i as i32);
        }
        external(prev) as i32
    }
}
thread_local! {static E:RefCell<Engine>=RefCell::new(Engine::new());}
#[no_mangle]
pub extern "C" fn reset() {
    E.with(|e| {
        let mut e = e.borrow_mut();
        e.count = 0;
        e.hash = 0;
        e.near.fill(0);
        for i in 0..225 {
            e.b[pos(i)] = 0
        }
        for i in 0..225 {
            let x = pos(i);
            for k in 0..4 {
                e.refresh(x, k)
            }
            e.combine(x)
        }
    })
}
#[no_mangle]
pub extern "C" fn place(i: usize) -> i32 {
    E.with(|e| {
        let mut e = e.borrow_mut();
        if i >= 225 || e.b[pos(i)] != 0 {
            return -1;
        }
        let x = pos(i);
        let t = e.count % 2;
        let result = if e.val[x][t].win {
            (t + 1) as i32
        } else if t == 0 {
            e.foul(x) as i32
        } else {
            0
        };
        e.change(x, t, true);
        result
    })
}
#[no_mangle]
pub extern "C" fn ban(i: usize) -> i32 {
    E.with(|e| {
        let mut e = e.borrow_mut();
        if i >= 225 || e.b[pos(i)] != 0 {
            return -1;
        }
        e.foul(pos(i)) as i32
    })
}
#[no_mangle]
pub extern "C" fn choose(level: usize, seed: u32) -> i32 {
    E.with(|e| e.borrow_mut().choose(level.min(5), seed))
}
#[no_mangle]
pub extern "C" fn nodes() -> usize {
    E.with(|e| e.borrow().nodes)
}

#[no_mangle]
pub extern "C" fn depth() -> usize {
    E.with(|e| e.borrow().reached)
}
#[cfg(net)]
include!("neural.rs");
#[cfg(net)]
include!("graph.rs");
mod tactical;
#[cfg(test)]
mod tests;

// Standalone tactical analysis. A negative answer is always inconclusive.
// Return value is a legal winning move, not a heuristic evaluation.
// 1 = VCF, 2 = VCT, 3 = extended search with quiet preparations.
#[no_mangle]
pub extern "C" fn prove(budget: usize) -> i32 {
    E.with(|cell| {
        let mut e = cell.borrow_mut();
        let mut s = tactical::Solver::new(&e);
        let t = e.count & 1;
        let limit = budget.clamp(1, 1500000);
        let mut stage = 1;
        let mut x = s.vcf(t, (limit / 12).max(1));
        if x == 0 {
            stage = 2;
            x = s.solve(t, limit / 3, 0).0;
        }
        for q in 1..=2 {
            if x != 0 || s.work >= limit {
                break;
            }
            stage = 3;
            x = s.solve(t, limit - s.work, q).0;
        }
        e.nodes = s.work;
        e.reached = if x == 0 { 0 } else { stage };
        if x == 0 || !e.allowed(x, t) {
            -1
        } else {
            external(x) as i32
        }
    })
}

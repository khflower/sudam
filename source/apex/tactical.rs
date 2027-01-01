//! Incremental Renju threat board. One u32 packs both perspectives.
//! The five fields per side add without carries across the four lines.
use super::{offset, pos, Engine, D, MAX, P};
use std::collections::HashMap;
const FOUR: u16 = 8;
const OPEN: u16 = 128;
const LONG: u16 = 1024;
const FIVE: u16 = 8192;
#[inline]
fn fours(f: u16) -> u16 {
    (f >> 3) & 15
}
#[inline]
fn fork(f: u16) -> bool {
    f & 896 != 0 || fours(f) >= 2
}
#[inline]
fn force(f: u16) -> bool {
    fours(f) > 0 || f >= FIVE
}
#[inline]
fn three(f: u16) -> u16 {
    f & 7
}
#[derive(Copy, Clone, Default, PartialEq, Debug)]
struct Set([u64; 8]);
impl Set {
    #[inline]
    fn flip(&mut self, x: usize) {
        self.0[x >> 6] ^= 1u64 << (x & 63)
    }
    #[inline]
    fn each(&self) -> impl Iterator<Item = usize> + '_ {
        self.0.iter().enumerate().flat_map(|(i, &word)| {
            let mut w = word;
            std::iter::from_fn(move || {
                if w == 0 {
                    None
                } else {
                    let s = w.trailing_zeros() as usize;
                    w &= w - 1;
                    Some(64 * i + s)
                }
            })
        })
    }
}
#[derive(Clone, Copy, Default)]
struct Touch {
    pt: u16,
    dir: u16,
    delta: u32,
}
#[derive(Clone, Copy, Default)]
struct Spot {
    key: [u32; 4],
    sum: u32,
}
struct Board {
    b: [u8; MAX],
    cells: [Spot; MAX],
    keys: [[u64; 2]; MAX],
    hash: u64,
    hot: Set,
    table: Vec<u16>,
    gaps: Vec<u16>,
    adjacent: Vec<Vec<Touch>>,
    count: usize,
}
impl Board {
    fn new(e: &Engine) -> Self {
        let mut table = Vec::with_capacity(118098);
        let mut gaps = Vec::with_capacity(59049);
        for l in &e.cache {
            let f = (l.ext != 0) as u16
                + FOUR * l.four as u16
                + OPEN * l.open as u16
                + LONG * l.long as u16
                + FIVE * l.win as u16;
            table.push(f);
            if gaps.len() < 59049 {
                gaps.push(l.ext)
            }
        }
        let mut adjacent = vec![vec![]; MAX];
        let mut cells = [Spot::default(); MAX];
        let mut hot = Set::default();
        for i in 0..225 {
            let x = pos(i);
            for k in 0..4 {
                if e.b[x] == 0 {
                    let [a, b] = [e.codes[x][0][k], e.codes[x][1][k] - 59049];
                    cells[x].key[k] = a as u32 | ((b as u32) << 16);
                    cells[x].sum += table[a] as u32 + ((table[59049 + b] as u32) << 16);
                }
                for j in -5..=5 {
                    let y = offset(x, D[k], j);
                    if j == 0 || e.b[y] == 3 {
                        continue;
                    }
                    let d = P[(5 - j - (j < 0) as i32) as usize] as u32;
                    adjacent[x].push(Touch {
                        pt: y as u16,
                        dir: k as u16,
                        delta: d,
                    });
                }
            }
            if cells[x].sum != 0 {
                hot.flip(x)
            }
        }
        Self {
            b: e.b,
            cells,
            keys: e.keys,
            hash: e.hash,
            count: e.count,
            hot,
            table,
            gaps,
            adjacent,
        }
    }
    #[inline]
    fn at(&self, x: usize, t: usize) -> u16 {
        (self.cells[x].sum >> (t * 16)) as u16
    }
    #[inline]
    fn code(&self, x: usize, t: usize, k: usize) -> usize {
        ((self.cells[x].key[k] >> (t * 16)) as u16) as usize + t * 59049
    }
    #[inline]
    fn pattern(&self, x: usize, t: usize, k: usize) -> u16 {
        self.table[self.code(x, t, k)]
    }
    #[inline]
    fn push(&mut self, x: usize, t: usize) {
        self.change::<true>(x, t)
    }
    #[inline]
    fn pop(&mut self, x: usize, t: usize) {
        self.change::<false>(x, t)
    }
    fn change<const ADD: bool>(&mut self, x: usize, t: usize) {
        debug_assert_eq!(self.b[x], if ADD { 0 } else { t as u8 + 1 });
        self.hash ^= self.keys[x][t];
        if ADD {
            self.b[x] = t as u8 + 1;
            self.count += 1
        } else {
            self.b[x] = 0;
            self.count -= 1
        }
        if self.cells[x].sum != 0 {
            self.hot.flip(x)
        }
        let scale = if t == 0 { 0x20001u32 } else { 0x10002u32 };
        let feat = |key: u32| -> u32 {
            self.table[key as u16 as usize] as u32
                | ((self.table[59049 + (key >> 16) as usize] as u32) << 16)
        };
        for item in &self.adjacent[x] {
            let y = item.pt as usize;
            if self.b[y] != 0 {
                continue;
            }
            let v = &mut self.cells[y];
            let key = &mut v.key[item.dir as usize];
            let old = *key;
            let d = item.delta * scale;
            *key = if ADD { old + d } else { old - d };
            let prev = v.sum;
            v.sum = prev - feat(old) + feat(*key);
            if (prev == 0) != (v.sum == 0) {
                self.hot.flip(y)
            }
        }
    }
    // A legal five takes precedence. Geometric threes are not counted until
    // an extension to a straight four survives its own recursive foul test.
    #[inline]
    fn legal(&mut self, x: usize, t: usize) -> bool {
        if self.b[x] != 0 {
            return false;
        }
        if t == 1 {
            return true;
        }
        let f = self.at(x, 0);
        if f >= FIVE {
            return true;
        }
        if f >= LONG || fours(f) >= 2 {
            return false;
        }
        if three(f) < 2 {
            return true;
        }
        self.real_threes(x) < 2
    }
    fn real_threes(&mut self, x: usize) -> usize {
        let mut n = 0;
        self.push(x, 0);
        for k in 0..4 {
            let mut bits = self.gaps[self.code(x, 0, k)];
            while bits != 0 {
                let y = offset(x, D[k], bits.trailing_zeros() as i32 - 5);
                bits &= bits - 1;
                if self.at(y, 0) < FIVE && self.legal(y, 0) {
                    n += 1;
                    break;
                }
            }
            if n >= 2 {
                break;
            }
        }
        self.pop(x, 0);
        n
    }
    fn threats(&mut self, t: usize) -> Threats {
        let mut a = Threats::default();
        let hot = self.hot;
        for s in hot.each() {
            let own = self.at(s, t);
            let other = self.at(s, t ^ 1);
            if own >= FIVE {
                a.win = s;
                break;
            }
            if other >= FIVE {
                a.required = s;
                a.blocks += 1
            }
            if fork(own) && self.legal(s, t) {
                a.finish = s
            }
            if fork(other) && self.legal(s, t ^ 1) {
                a.danger = s
            }
        }
        a
    }
    // After a three there is a particular legal winning fork, d. Unless the
    // defender wins, makes a four, or invalidates d, this fork wins next turn.
    fn defenses(&mut self, t: usize, d: usize) -> Vec<usize> {
        let mut out = Vec::with_capacity(8);
        let other = 1 - t;
        let sensitive = other == 0 && three(self.at(d, other)) >= 2;
        if sensitive {
            // Distant changes can make a formerly false black three real.
            for i in 0..225 {
                let x = pos(i);
                if !self.legal(x, t) {
                    continue;
                }
                if x == d || force(self.at(x, t)) {
                    out.push(x);
                    continue;
                }
                self.push(x, t);
                let works = !(fork(self.at(d, other)) && self.legal(d, other));
                self.pop(x, t);
                if works {
                    out.push(x)
                }
            }
            return out;
        }
        if self.legal(d, t) {
            out.push(d)
        }
        let set = self.hot;
        for x in set.each() {
            if x != d && force(self.at(x, t)) && self.legal(x, t) {
                out.push(x)
            }
        }
        let before = self.at(d, other);
        for k in 0..4 {
            let old = self.pattern(d, other, k);
            if fours(old) == 0 {
                continue;
            }
            for j in -4..=4 {
                if j == 0 {
                    continue;
                }
                let x = offset(d, D[k], j);
                if self.b[x] != 0 || force(self.at(x, t)) {
                    continue;
                }
                let idx = self.code(d, other, k) + 2 * P[(5 + j - (j > 0) as i32) as usize];
                if !fork(before - old + self.table[idx]) && self.legal(x, t) {
                    out.push(x)
                }
            }
        }
        out
    }
    fn order(&self, x: usize, t: usize) -> i32 {
        let f = self.at(x, t);
        let b = self.at(x, 1 - t);
        let bonus = if f >= FIVE {
            80000
        } else if fork(f) {
            40000
        } else if fours(f) > 0 && three(f) > 0 {
            14000
        } else if three(f) > 1 {
            13000
        } else if fours(f) > 0 {
            3000
        } else {
            1500
        };
        bonus
            + if b >= FIVE {
                30000
            } else if fork(b) {
                6800
            } else if force(b) {
                800
            } else {
                three(b) as i32 * 300
            }
    }
}
#[derive(Default, Copy, Clone)]
struct Threats {
    win: usize,
    required: usize,
    blocks: usize,
    finish: usize,
    danger: usize,
}

// Heuristics only, never a win certificate. A setup may be quiet now yet
// create several different forcing continuations after the next reply.
#[derive(Copy, Clone, Default, Debug)]
pub(super) struct Plan {
    pub rank: i32,
    pub aim: usize,
    pub kind: u8,
}
impl Board {
    fn next_kind(&mut self, y: usize, t: usize) -> u8 {
        let f = self.at(y, t);
        if f >= FIVE {
            if t == 1 {
                for d in D {
                    let mut n = 1;
                    for dir in [d, -d] {
                        let mut q = y;
                        loop {
                            q = offset(q, dir, 1);
                            if self.b[q] != 2 {
                                break;
                            }
                            n += 1;
                        }
                    }
                    if n >= 6 {
                        return 8;
                    }
                }
            }
            return 7;
        }
        let k = if fork(f) {
            6
        } else if fours(f) > 0 && three(f) > 0 {
            4
        } else if t == 1 && three(f) >= 2 {
            3
        } else {
            0
        };
        if k > 0 && self.legal(y, t) {
            return k;
        }
        if t == 1 && fours(f) > 0 {
            // Is the only blocking square a foul? Re-evaluate after the attack.
            for dir in 0..4 {
                if fours(self.pattern(y, 1, dir)) == 0 {
                    continue;
                }
                for j in -4..=4 {
                    let z = offset(y, D[dir], j);
                    if j == 0 || self.b[z] != 0 || self.at(z, 0) < 2 {
                        continue;
                    }
                    let f2 =
                        self.table[self.code(z, 1, dir) + P[(5 - j - (j < 0) as i32) as usize]];
                    if f2 >= FIVE {
                        self.push(y, 1);
                        let trap = !self.legal(z, 0);
                        self.pop(y, 1);
                        if trap {
                            return 5;
                        }
                    }
                }
            }
        }
        0
    }
    fn plans(&mut self, t: usize, full: bool) -> [Plan; MAX] {
        let mut out = [Plan::default(); MAX];
        // Reverse generation: for each intersection, add a stone in one
        // direction and test whether it raises the joint threat across lines.
        let mut marks = Set::default();
        let mut old = [0; MAX];
        let hot = self.hot;
        for y in hot.each() {
            if self.at(y, t) == 0 {
                continue;
            }
            old[y] = self.next_kind(y, t);
            for k in 0..4 {
                let f = self.at(y, t) - self.pattern(y, t, k);
                if f == 0 {
                    continue;
                }
                for j in -4..=4 {
                    if j == 0 {
                        continue;
                    }
                    let x = offset(y, D[k], j);
                    if self.b[x] != 0 {
                        continue;
                    }
                    let g = self.table[self.code(y, t, k) + P[(5 + j - (j > 0) as i32) as usize]];
                    if g > 0
                        && (fork(g + f)
                            || force(f) && three(g) > 0
                            || three(f) > 0 && force(g)
                            || t == 1 && three(f + g) >= 2)
                    {
                        marks.0[x >> 6] |= 1u64 << (x & 63)
                    }
                }
            }
        }
        for i in 0..225 {
            let x = pos(i);
            if self.b[x] != 0 || self.at(x, t) >= FIVE {
                continue;
            }
            if !full && marks.0[x >> 6] & (1u64 << (x & 63)) == 0 {
                continue;
            }
            if !self.legal(x, t) {
                continue;
            }
            self.push(x, t);
            let after = self.hot;
            let mut plan = Plan::default();
            let mut count = 0;
            for y in after.each() {
                let f = self.at(y, t);
                if f < 2 {
                    continue;
                }
                let kind = self.next_kind(y, t);
                if kind <= old[y] {
                    continue;
                }
                count += 1;
                if kind > plan.kind {
                    plan.kind = kind;
                    plan.aim = y;
                }
            }
            self.pop(x, t);
            if count > 0 {
                plan.rank =
                    [0, 1, 2, 4, 6, 9, 10, 12, 12][plan.kind as usize] + (count - 1).min(3) * 2;
                out[x] = plan
            }
        }
        out
    }
}
const INF: u32 = 100_000_000;
#[derive(Clone, Copy, Debug)]
struct PN {
    p: u32,
    d: u32,
    best: usize,
}
impl PN {
    fn won(x: usize) -> Self {
        Self {
            p: 0,
            d: INF,
            best: x,
        }
    }
    fn lost(x: usize) -> Self {
        Self {
            p: INF,
            d: 0,
            best: x,
        }
    }
    fn fresh() -> Self {
        Self {
            p: 1,
            d: 1,
            best: 0,
        }
    }
    fn done(self) -> bool {
        self.p == 0 || self.d == 0
    }
}
#[derive(Clone, Copy, Default)]
struct Fentry {
    key: u64,
    x: u16,
    len: u8,
    side: u8,
}
#[derive(Clone, Copy, Default)]
struct Win {
    key: u64,
    x: u16,
    side: u8,
}
const TTSIZE: usize = 65536;
pub(super) struct Solver {
    board: Board,
    cf: Vec<Fentry>,
    wins: Vec<Win>,
    pn: HashMap<(u64, u8, u8), PN>,
    pub work: usize,
    pub longest: usize,
    pub hits: usize,
}
impl Solver {
    pub fn new(e: &Engine) -> Self {
        Self {
            board: Board::new(e),
            cf: vec![Fentry::default(); TTSIZE],
            wins: vec![Win::default(); TTSIZE],
            pn: HashMap::with_capacity(4096),
            work: 0,
            longest: 0,
            hits: 0,
        }
    }
    pub fn step(&mut self, x: usize, t: usize, put: bool) {
        if put {
            self.board.push(x, t)
        } else {
            self.board.pop(x, t)
        }
    }
    pub fn plans(&mut self, t: usize, full: bool) -> [Plan; MAX] {
        self.board.plans(t, full)
    }
    // Include quiet moves which actually start a multi-four combination,
    // even if the intervening attack isn't a local 4-3 pattern.
    fn preparations(&mut self, t: usize, full: bool, end: usize) -> [Plan; MAX] {
        let mut a = self.plans(t, full);
        if !full || self.work + 300 >= end || self.continuous(t, 16, end.min(self.work + 64)) != 0 {
            return a;
        }
        let cap = end.min(self.work + 2800);
        for i in 0..225 {
            if self.work >= cap {
                break;
            }
            let x = pos(i);
            if self.board.at(x, t) != 0 || a[x].kind != 0 || !self.legal(x, t) {
                continue;
            }
            self.step(x, t, true);
            let h = self.continuous(t, 12, cap.min(self.work + 16));
            self.step(x, t, false);
            if h != 0 {
                a[x] = Plan {
                    rank: 9,
                    kind: 2,
                    aim: h,
                }
            }
        }
        a
    }
    pub fn alarms(&mut self, t: usize) -> (usize, usize, usize, usize, usize) {
        let a = self.board.threats(t);
        (a.win, a.required, a.blocks, a.finish, a.danger)
    }
    pub fn defenses(&mut self, t: usize, d: usize) -> Vec<usize> {
        self.board.defenses(t, d)
    }
    pub fn legal(&mut self, x: usize, t: usize) -> bool {
        self.board.legal(x, t)
    }
    pub fn flags(&self, x: usize, t: usize) -> (bool, bool) {
        let f = self.board.at(x, t);
        (force(f), fork(f) || three(f) > 0 && fours(f) > 0)
    }
    pub fn hash(&self) -> u64 {
        self.board.hash
    }
    fn index(&self, t: usize) -> usize {
        (self.board.hash as usize ^ t * 0x95cd) & (TTSIZE - 1)
    }
    fn proven(&self, t: usize) -> usize {
        let w = self.wins[self.index(t)];
        if w.key == self.board.hash && w.side as usize == t {
            w.x as usize
        } else {
            0
        }
    }
    fn save(&mut self, t: usize, x: usize) {
        let i = self.index(t);
        self.wins[i] = Win {
            key: self.board.hash,
            x: x as u16,
            side: t as u8,
        };
    }
    // At an attacking node, from a position with no immediate five for us.
    // An exhausted budget returns no evidence and is never cached as failure.
    fn continuous(&mut self, t: usize, left: usize, end: usize) -> usize {
        if self.work >= end || crate::out_of_time(self.work) || left == 0 {
            return 0;
        }
        let idx = self.index(t);
        let rec = self.cf[idx];
        if rec.key == self.board.hash
            && rec.side as usize == t
            && (rec.x != 0 || rec.len as usize >= left)
        {
            self.hits += 1;
            return rec.x as usize;
        }
        self.work += 1;
        let r = self.board.threats(t);
        if r.win != 0 {
            return r.win;
        }
        if r.blocks > 1 {
            return 0;
        }
        if r.finish != 0 && r.required == 0 {
            return r.finish;
        }
        let mut moves = Vec::with_capacity(6);
        let set = self.board.hot;
        for x in set.each() {
            if r.required != 0 && x != r.required {
                continue;
            }
            if fours(self.board.at(x, t)) == 0 || !self.board.legal(x, t) {
                continue;
            }
            if fork(self.board.at(x, t)) {
                return x;
            }
            moves.push((self.board.order(x, t), x))
        }
        moves.sort_unstable_by_key(|a| (-a.0, a.1));
        let mut answer = 0;
        for (_, x) in moves {
            if self.work >= end || crate::out_of_time(self.work) {
                break;
            }
            self.board.push(x, t);
            let b = self.board.threats(t ^ 1);
            let mut good = false;
            if b.win == 0 && b.blocks != 0 {
                if b.blocks > 1 || !self.board.legal(b.required, t ^ 1) {
                    good = true
                } else if left > 1 && b.finish != b.required {
                    self.board.push(b.required, t ^ 1);
                    good = self.continuous(t, left - 1, end) != 0;
                    self.board.pop(b.required, t ^ 1);
                }
            }
            self.board.pop(x, t);
            if good {
                answer = x;
                break;
            }
        }
        if (self.work < end && !crate::late()) || answer != 0 {
            self.cf[idx] = Fentry {
                key: self.board.hash,
                x: answer as u16,
                len: left as u8,
                side: t as u8,
            };
        }
        answer
    }
    pub fn vcf(&mut self, t: usize, budget: usize) -> usize {
        let x = self.proven(t);
        if x != 0 {
            return x;
        }
        let x = self.continuous(t, 24, self.work + budget);
        if x != 0 {
            self.save(t, x)
        }
        x
    }

    // Proof numbers measure work left to prove/refute. OR nodes need one
    // attacking continuation; AND nodes must withstand every legal defense.
    // In quiet mode an AND node without an urgent threat must visit the
    // complete legal board. The move ordering is heuristic, the proof is not.
    fn children(
        &mut self,
        t: usize,
        attack: bool,
        depth: u8,
        mode: u8,
        end: usize,
    ) -> Result<Vec<(usize, u8)>, PN> {
        let r = self.board.threats(t);
        let yes = |x| if attack { PN::won(x) } else { PN::lost(x) };
        let no = |x| if attack { PN::lost(x) } else { PN::won(x) };
        if r.win != 0 {
            return Err(yes(r.win));
        }
        if r.blocks >= 2 || r.blocks == 1 && !self.board.legal(r.required, t) {
            return Err(no(r.required));
        }
        if r.blocks == 0 && r.finish != 0 {
            return Err(yes(r.finish));
        }
        if self.board.count == 225 || depth == 0 {
            return Err(PN::lost(0));
        }
        let known = self.proven(t);
        if known != 0 {
            return Err(yes(known));
        }
        if r.required != 0 {
            if fork(self.board.at(r.required, t)) {
                return Err(yes(r.required));
            }
            return Ok(vec![(r.required, mode & 3)]);
        }
        let quick = if attack {
            if mode & 4 != 0 {
                48
            } else {
                9
            }
        } else {
            5
        };
        let x = self.continuous(t, 18, end.min(self.work + quick));
        if x != 0 {
            self.save(t, x);
            return Err(yes(x));
        }
        let q = mode & 3;
        let mut moves = Vec::with_capacity(16);
        if !attack {
            if r.danger != 0 {
                let replies = self.board.defenses(t, r.danger);
                for x in replies {
                    moves.push((x, q))
                }
            } else if mode & 4 != 0 {
                for i in 0..225 {
                    let x = pos(i);
                    if self.board.legal(x, t) {
                        moves.push((x, q))
                    }
                }
            } else {
                return Err(PN::lost(0));
            }
            if moves.is_empty() {
                return Err(PN::won(0));
            }
            moves.sort_unstable_by_key(|&(x, _)| (-self.board.order(x, t), x));
        } else {
            let blocking = if r.danger != 0 {
                Some(self.board.defenses(t, r.danger))
            } else {
                None
            };
            let set = self.board.hot;
            for x in set.each() {
                if self.board.at(x, t) == 0 || !self.board.legal(x, t) {
                    continue;
                }
                if blocking.as_ref().is_some_and(|b| !b.contains(&x)) {
                    continue;
                }
                moves.push((x, q));
            }
            moves.sort_unstable_by_key(|&(x, _)| (-self.board.order(x, t), x));
            if q > 0 && depth >= 24 && self.work < end {
                let full = depth >= 32;
                self.work += if full { 80 } else { 12 };
                let p = self.preparations(t, full, end);
                let start = moves.len();
                for i in 0..225 {
                    let x = pos(i);
                    if p[x].rank == 0 || self.board.at(x, t) != 0 {
                        continue;
                    }
                    if blocking.as_ref().is_some_and(|b| !b.contains(&x)) {
                        continue;
                    }
                    moves.push((x, (q - 1) | 4));
                }
                moves[start..].sort_unstable_by_key(|&(x, _)| (-p[x].rank, x));
            }
            if moves.is_empty() {
                return Err(PN::lost(0));
            }
        }
        Ok(moves)
    }
    fn visit(
        &mut self,
        t: usize,
        attack: bool,
        depth: u8,
        mode: u8,
        phi: u32,
        delta: u32,
        end: usize,
    ) -> PN {
        let key = (self.board.hash, depth, mode);
        let cached = self.pn.get(&key).copied().unwrap_or(PN::fresh());
        if cached.done()
            || cached.p >= phi
            || cached.d >= delta
            || self.work >= end
            || crate::out_of_time(self.work)
        {
            return cached;
        }
        self.work += 1;
        self.longest = self.longest.max(32usize.saturating_sub(depth as usize));
        let moves = match self.children(t, attack, depth, mode, end) {
            Err(r) => {
                self.pn.insert(key, r);
                return r;
            }
            Ok(m) => m,
        };
        let mut siblings = Vec::with_capacity(moves.len());
        for &(x, md) in &moves {
            let k = (self.board.hash ^ self.board.keys[x][t], depth - 1, md);
            siblings.push(self.pn.get(&k).copied().unwrap_or(PN::fresh()));
        }
        loop {
            let mut first = INF;
            let mut second = INF;
            let mut other = 0u32;
            let mut best = 0;
            for (i, child) in siblings.iter().enumerate() {
                let (a, b) = if attack {
                    (child.p, child.d)
                } else {
                    (child.d, child.p)
                };
                other = other.saturating_add(b).min(INF);
                if a < first {
                    second = first;
                    first = a;
                    best = i
                } else if a < second {
                    second = a
                }
            }
            let (x, md) = moves[best];
            let v = if attack {
                PN {
                    p: first,
                    d: other,
                    best: x,
                }
            } else {
                PN {
                    p: other,
                    d: first,
                    best: x,
                }
            };
            if v.done()
                || v.p >= phi
                || v.d >= delta
                || self.work >= end
                || crate::out_of_time(self.work)
                || self.pn.len() > 125000
            {
                if attack && v.p == 0 {
                    self.save(t, v.best)
                }
                if self.pn.len() > 125000 {
                    self.work = self.work.max(end)
                }
                self.pn.insert(key, v);
                return v;
            }
            // A small widening factor avoids ping-pong across equally ranked lines.
            let limit = (second + 1 + second / 4).min(INF);
            let child = siblings[best];
            let (cp, cd) = if attack {
                (
                    phi.min(limit),
                    delta.saturating_sub(v.d).saturating_add(child.d).min(INF),
                )
            } else {
                (
                    phi.saturating_sub(v.p).saturating_add(child.p).min(INF),
                    delta.min(limit),
                )
            };
            self.board.push(x, t);
            let before = self.work;
            let new = self.visit(1 - t, !attack, depth - 1, md, cp, cd, end);
            self.board.pop(x, t);
            siblings[best] = new;
            if self.work == before {
                self.work += 1
            }
        }
    }
    pub fn solve(&mut self, t: usize, budget: usize, quiet: u8) -> (usize, bool) {
        let x = self.proven(t);
        if x != 0 {
            return (x, true);
        }
        if budget == 0 {
            return (0, false);
        }
        let end = self.work + budget;
        self.pn.clear();
        let r = self.visit(t, true, 32, quiet.min(2), INF, INF, end);
        (if r.p == 0 { r.best } else { 0 }, r.done())
    }
    pub fn attack(&mut self, t: usize, budget: usize, quiet: bool) -> usize {
        let end = self.work + budget;
        let x = self.vcf(t, (budget / 8).clamp(1, 2400));
        if x != 0 || self.work >= end || crate::out_of_time(self.work) {
            return x;
        }
        let n = end - self.work;
        let (x, _) = self.solve(t, if quiet { n * 2 / 3 } else { n }, 0);
        if x != 0 || !quiet || self.work >= end || crate::out_of_time(self.work) {
            return x;
        }
        let (x, done) = self.solve(t, end - self.work, 1);
        if x != 0 || !done || budget < 40000 || self.work >= end || crate::out_of_time(self.work) {
            return x;
        }
        self.solve(t, end - self.work, 2).0
    }
}

#[cfg(test)]
#[path = "verify.rs"]
mod verify;

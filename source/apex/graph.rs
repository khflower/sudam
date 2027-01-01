include!("reply.rs");
include!("carry.rs");
// Sudam: neural graph search with an exact tactical layer. Coordinates in
// the search are padded board indices. Values are for the side to move.
// An edge owns its visit count; equivalent positions share a child node.
use std::collections::HashMap;
const UNKNOWN: i8 = 0;
const WON: i8 = 1;
const LOST: i8 = -1;
const DRAW: i8 = 2;
const NONE: usize = usize::MAX;

#[derive(Clone, Copy)]
struct Edge {
    square: usize,
    prior: f32,
    n: u32,
    to: usize,
}
impl Edge {
    fn new(square: usize, prior: f32) -> Self {
        Self {
            square,
            prior,
            n: 0,
            to: NONE,
        }
    }
}

struct Vertex {
    result: i8,
    choice: usize,
    rest: Vec<u16>,
    edges: Vec<Edge>,
    prior_eval: f32,
    q: f32,
    moment: f32,
    visits: u32,
}
impl Vertex {
    fn leaf(result: i8, choice: usize) -> Self {
        let v = if result == DRAW { 0.0 } else { result as f32 };
        Self {
            result,
            choice,
            rest: Vec::new(),
            edges: Vec::new(),
            prior_eval: v,
            q: v,
            moment: v * v,
            visits: 1,
        }
    }
    fn branch(edges: Vec<Edge>, rest: Vec<u16>, v: f32) -> Self {
        Self {
            result: UNKNOWN,
            choice: edges[0].square,
            rest,
            edges,
            prior_eval: v,
            q: v,
            moment: v * v,
            visits: 1,
        }
    }
    fn deviation(&self) -> f32 {
        (self.moment - self.q * self.q).max(0.0).sqrt()
    }
}
struct Tree {
    proof: tactical::Solver,
    v: Vec<Vertex>,
    index: HashMap<u64, usize>,
    memo: [Features; 2],
    expansions: usize,
    max_ply: usize,
    limit: usize,
    root_side: usize,
    enhanced: bool,
    // Active path in the mutable board. Traversal through old nodes is
    // read-only. Only the difference to the new frontier needs replaying.
    active: Vec<usize>,
}
impl Engine {
    fn in_range(&self, x: usize) -> bool {
        if self.near[x] > 0 {
            return true;
        }
        let stone = |d: i32| matches!(self.b[(x as i32 + d) as usize], 1 | 2);
        // Include knight offsets, long lines and third-ring intersections.
        for d in [23, 27, 49, 51, 3, 75, 72, 78, 4, 100, 96, 104] {
            if stone(d) || stone(-d) {
                return true;
            }
        }
        false
    }
    #[inline]
    fn allowed(&mut self, x: usize, t: usize) -> bool {
        self.b[x] == 0 && (t == 1 || self.val[x][0].foul == 0 || self.foul(x) == 0)
    }
    fn first_legal(&mut self, t: usize) -> usize {
        (0..225).map(pos).find(|&x| self.allowed(x, t)).unwrap_or(0)
    }

    // The proof board maintains all line codes during search. The neural
    // evaluator only needs stone colors and the small candidate neighborhood.
    fn mirror(&mut self, x: usize, t: usize, put: bool) {
        self.hash ^= self.keys[x][t];
        if put {
            self.b[x] = 1 + t as u8;
            self.count += 1
        } else {
            self.b[x] = 0;
            self.count -= 1
        }
        for d in D {
            for j in [-2, -1, 1, 2] {
                let y = offset(x, d, j);
                if self.b[y] == 0 {
                    if put {
                        self.near[y] += 1
                    } else {
                        self.near[y] -= 1
                    }
                }
            }
        }
    }
}
impl Tree {
    fn new(e: &Engine, limit: usize) -> Self {
        Self {
            proof: tactical::Solver::new(e),
            v: Vec::with_capacity(limit * 2),
            index: HashMap::with_capacity(limit * 2),
            memo: [Features::empty(e), Features::empty(e)],
            expansions: 0,
            max_ply: 0,
            limit,
            root_side: e.count % 2,
            enhanced: limit > 6144 || RANK_NODES.get() != 0,
            active: Vec::with_capacity(80),
        }
    }
    fn sync(&mut self, e: &mut Engine, seq: &[usize]) {
        let common = self
            .active
            .iter()
            .zip(seq)
            .take_while(|(a, b)| a == b)
            .count();
        while self.active.len() > common {
            let x = self.active.pop().unwrap();
            let t = self.root_side ^ (self.active.len() & 1);
            e.mirror(x, t, false);
            self.proof.step(x, t, false);
        }
        for &x in &seq[common..] {
            let t = self.root_side ^ (self.active.len() & 1);
            e.mirror(x, t, true);
            self.proof.step(x, t, true);
            self.active.push(x)
        }
    }
    fn expand(&mut self, e: &mut Engine) -> Vertex {
        let t = e.count & 1;
        let ply = self.active.len();
        if e.count == 225 {
            return Vertex::leaf(DRAW, 0);
        }
        debug_assert_eq!(self.proof.hash(), e.hash);
        let (win, block, blocks, fork, danger) = self.proof.alarms(t);
        if win != 0 {
            return Vertex::leaf(WON, win);
        }
        if blocks > 0 {
            if !self.proof.legal(block, t) {
                return Vertex::leaf(
                    LOST,
                    (0..225)
                        .map(pos)
                        .find(|&x| self.proof.legal(x, t))
                        .unwrap_or(0),
                );
            }
            if blocks > 1 {
                return Vertex::leaf(LOST, block);
            }
            return Vertex::branch(vec![Edge::new(block, 1.0)], Vec::new(), 0.0);
        }
        if fork != 0 {
            return Vertex::leaf(WON, fork);
        }
        let effort = if !self.enhanced {
            8
        } else if ply == 0 {
            if RANK_NODES.get() > 0 {
                RANK_NODES.get() * 4
            } else {
                190000
            }
        } else if self.proof.work > 2050000 {
            6
        } else {
            match ply {
                1 => 7500,
                2 => 520,
                3 => 108,
                4..=6 => 22,
                _ => 9,
            }
        };
        let kill = if effort >= 70 {
            self.proof.attack(t, effort, ply <= 1)
        } else {
            self.proof.vcf(t, effort)
        };
        if kill != 0 {
            return Vertex::leaf(WON, kill);
        }
        let mut possible = if danger != 0 {
            self.proof.defenses(t, danger)
        } else {
            (0..225)
                .map(pos)
                .filter(|&x| self.proof.legal(x, t))
                .collect()
        };
        if possible.is_empty() {
            let alt = (0..225)
                .map(pos)
                .find(|&x| self.proof.legal(x, t))
                .unwrap_or(0);
            if danger != 0 || alt == 0 {
                return Vertex::leaf(LOST, alt);
            }
            possible.push(alt)
        }
        if possible.len() == 1 {
            return Vertex::branch(vec![Edge::new(possible[0], 1.0)], Vec::new(), 0.0);
        }
        self.expansions += 1;
        let (v, logits) = NET.with(|pair| {
            pair[t].infer(
                e,
                t,
                &mut self.memo[t],
                if possible.len() < 64 {
                    Some(&possible)
                } else {
                    None
                },
            )
        });
        let mut list = Vec::with_capacity(possible.len());
        let explore = self.enhanced && ply <= 2;
        let own = if explore {
            Some(self.proof.plans(t, ply <= 1))
        } else {
            None
        };
        let their = if explore {
            Some(self.proof.plans(1 - t, ply <= 1))
        } else {
            None
        };
        let mut important = [false; MAX];
        let urgent = if ply == 0 && self.enhanced && danger == 0 {
            self.proof.attack(1 - t, 48000, true)
        } else {
            0
        };
        let mut cold = Vec::new();
        let start = self.proof.work;
        for x in possible {
            let (four, combo) = self.proof.flags(x, t);
            let (_, stop) = self.proof.flags(x, 1 - t);
            let mut p = logits[external(x)];
            if four && combo {
                p += 0.20
            }
            if stop {
                p += 0.12
            }
            if explore {
                let a = own.as_ref().unwrap()[x].rank;
                let b = their.as_ref().unwrap()[x].rank;
                p += 0.026 * a as f32 + 0.014 * b as f32;
                important[x] = a > 0 || b > 0 || combo || stop;
            }
            if urgent != 0 {
                if x == urgent {
                    p += 0.7
                }
                // A known attack after passing is a reason to check each
                // defense. Prune only when a proof survives the actual move.
                if self.proof.work - start < 135000 {
                    self.proof.step(x, t, true);
                    let lost = self.proof.attack(1 - t, 1250, false) != 0;
                    self.proof.step(x, t, false);
                    if lost {
                        cold.push((x, p));
                        continue;
                    }
                }
            }
            list.push((x, p));
        }
        if list.is_empty() {
            list = cold
        }
        list.sort_unstable_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        let full = danger != 0;
        // Keep all legal moves for correctness. Promote the remainder only
        // when every explored alternative is refuted, to avoid false mates.
        let mut rest = Vec::new();
        let cap = if ply == 0 { 44 } else { 18 };
        if !full && list.len() > cap {
            let mut rank = 0;
            list.retain(|&(x, _)| {
                rank += 1;
                if rank <= cap || important[x] {
                    return true;
                }
                rest.push(x as u16);
                false
            });
        }
        let high = list[0].1;
        let scale = if self.enhanced {
            if ply == 0 {
                0.95
            } else {
                1.06
            }
        } else if ply == 0 {
            0.82
        } else {
            0.98
        };
        let mut sum = 0.;
        let mut edges = Vec::with_capacity(list.len());
        for (x, p) in list {
            let mut weight = ((p - high) * scale).max(-20.).exp();
            if self.enhanced && ply == 1 && important[x] {
                weight += 0.0011
            }
            if ply == 0 {
                weight += if important[x] { 0.0018 } else { 0.00035 }
            }
            sum += weight;
            edges.push(Edge::new(x, weight));
        }
        for edge in &mut edges {
            edge.prior /= sum
        }
        Vertex::branch(edges, rest, v.clamp(-0.998, 0.998))
    }
    fn select(&self, i: usize) -> Option<usize> {
        let node = &self.v[i];
        let n = node.visits as f32;
        let c = (1.08 + 0.39 * (1.0 + n / 480.0).ln()) * n.sqrt();
        let c = if self.enhanced {
            let base = if i == 0 { 1.12 } else { 0.89 };
            (base + 0.27 * (1. + n / 750.).ln()) * n.sqrt()
        } else {
            c * if i == 0 { 1.12 } else { 1.0 }
        };
        let mass: f32 = node.edges.iter().filter(|a| a.n > 0).map(|a| a.prior).sum();
        let fpu = (0.85 * node.q + 0.15 * node.prior_eval)
            - if i == 0 { 0.04 } else { 0.14 } * mass.sqrt();
        let mut best = None;
        let mut score = f32::NEG_INFINITY;
        for (j, a) in node.edges.iter().enumerate() {
            let q = if a.to == NONE {
                fpu
            } else {
                let child = &self.v[a.to];
                if child.result == LOST {
                    return Some(j);
                }
                if child.result != UNKNOWN {
                    continue;
                }
                -child.q
            };
            let v = q + c * a.prior / (a.n + 1) as f32;
            if v > score {
                score = v;
                best = Some(j)
            }
            if a.to == NONE && !(i == 0 && self.enhanced) {
                break;
            }
        }
        best
    }
    // Recompute from *current* child utilities rather than retaining a stale
    // mean after a transposition was improved elsewhere in the graph.
    fn backup(&mut self, i: usize) {
        let p = &self.v[i];
        let mut pending = false;
        let mut drawn = 0;
        let mut win = 0;
        // Confidence-weighted soft minimax. Heavily sampled but refuted
        // attacks should not depress the assessment of a good alternative.
        let sharp = self.enhanced && p.visits >= 4 && p.edges.len() > 1;
        let mut best = -1.0f32;
        if sharp {
            for edge in &p.edges {
                if edge.to == NONE {
                    continue;
                }
                let child = &self.v[edge.to];
                let penalty = if child.result == UNKNOWN {
                    0.26 / ((edge.n + 1) as f32).sqrt()
                } else {
                    0.
                };
                best = best.max(-child.q - penalty)
            }
        }
        let mut s = p.prior_eval;
        let mut s2 = s * s;
        let mut sum = 1.;
        for edge in &p.edges {
            if edge.to == NONE {
                pending = true;
                continue;
            }
            let child = &self.v[edge.to];
            match child.result {
                LOST => {
                    win = edge.square;
                    break;
                }
                DRAW => drawn = edge.square,
                UNKNOWN => pending = true,
                _ => {}
            }
            let mut w = edge.n as f32;
            if self.enhanced && child.result == WON && best > -0.95 {
                // A refuted move no longer contributes tens of thousands of
                // stale visits to a position with another sound continuation.
                w = w.min(24.0 + w.sqrt());
            }
            if sharp {
                let gap = (best + child.q).max(0.);
                w /= 1. + gap * (5. + 12. * gap);
            }
            sum += w;
            s -= w * child.q;
            s2 += w * child.moment;
        }
        let p = &mut self.v[i];
        p.visits += 1;
        if win != 0 {
            p.result = WON;
            p.choice = win;
            p.q = 1.;
            p.moment = 1.;
        } else if !pending && !p.rest.is_empty() {
            let low = p.edges.last().unwrap().prior.min(0.0003);
            for x in std::mem::take(&mut p.rest) {
                p.edges.push(Edge::new(x as usize, low));
            }
            p.q = s / sum;
            p.moment = s2 / sum;
        } else if !pending {
            if drawn != 0 {
                p.choice = drawn;
                p.result = DRAW;
                p.q = 0.;
                p.moment = 0.
            } else {
                p.q = -1.;
                p.moment = 1.;
                p.result = LOST
            }
        } else {
            p.q = s / sum;
            p.moment = s2 / sum;
            if drawn != 0 {
                p.q = p.q.max(0.)
            }
        }
    }
    fn root_move(&self) -> usize {
        let r = &self.v[0];
        if r.result == WON || r.result == DRAW {
            return r.choice;
        }
        let mut best = r.choice;
        let mut best_score = f32::NEG_INFINITY;
        let top = r
            .edges
            .iter()
            .filter(|x| !self.enhanced || x.to != NONE && self.v[x.to].result != WON)
            .map(|x| x.n)
            .max()
            .unwrap_or(0);
        for edge in &r.edges {
            if edge.to == NONE {
                continue;
            }
            let child = &self.v[edge.to];
            if child.result == LOST {
                return edge.square;
            }
            if child.result == WON {
                continue;
            }
            let score = if child.result == DRAW {
                0.0
            } else {
                if edge.n < 2 || edge.n * (if self.enhanced { 70 } else { 12 }) < top {
                    continue;
                }
                let n = edge.n as f32;
                let confidence = (child.deviation() + 0.20) / n.sqrt() + 1.2 / n;
                -child.q - 1.55 * confidence + 0.021 * (n / top.max(1) as f32).ln()
            };
            if score > best_score {
                best_score = score;
                best = edge.square
            }
        }
        if !best_score.is_finite() {
            if let Some(a) = r
                .edges
                .iter()
                .filter(|a| a.to == NONE || self.v[a.to].result != WON)
                .max_by(|a, b| a.n.cmp(&b.n).then(a.prior.total_cmp(&b.prior)))
            {
                best = a.square
            }
        }
        best
    }
    fn run(&mut self, e: &mut Engine) -> usize {
        let root_hash = e.hash;
        let root = self.expand(e);
        if root.result != UNKNOWN || root.edges.len() == 1 {
            return root.choice;
        }
        self.v.push(root);
        if self.enhanced {
            self.resume(e);
        }
        if self.v[0].result != UNKNOWN {
            return self.root_move();
        }
        let mut seq = Vec::with_capacity(64);
        let mut path = Vec::with_capacity(64);
        let mut extra = false;
        let mut favorite = 0;
        let mut runner = None;
        let mut passes = 0;
        let total = if self.enhanced {
            self.limit * 2
        } else {
            self.limit
        };
        let timed = BUDGET_MS.get();
        let rank = RANK_NODES.get();
        let total = if timed > 0.0 {
            330000
        } else if rank > 0 {
            rank * 2
        } else {
            total
        };
        let mut recent = [0usize; 6];
        let mut settle = 0;
        for step in 0..total {
            if timed > 0.0 && step % 8 == 0 {
                let left = window_left();
                if left <= timed * 0.029 || self.v.len() > 176000 {
                    break;
                }
                if step % 512 == 0 && step >= 6144 {
                    let r = &self.v[0];
                    let best = self.root_move();
                    let stable = recent.iter().all(|&x| x == best);
                    recent[(step / 512) % 6] = best;
                    if stable && !self.unsettled() && r.q > 0.65 && left < timed * 0.38 {
                        break;
                    }
                }
            }
            if self.v.len() > 110000 && timed == 0.0 {
                break;
            }
            if step % 1024 == 0 && step >= 6144 {
                let r = &self.v[0];
                let close = self.unsettled();
                let trend = (r.q - r.prior_eval).abs() > 0.30;
                if !close && !trend {
                    settle += 1
                } else {
                    settle = 0
                }
            }

            if timed == 0.0 && rank == 0 && step >= self.limit && !extra {
                break;
            }
            if self.enhanced && step > 0 && step % 512 == 0 {
                let now = self.root_move();
                if now != favorite && step >= 6144 {
                    passes += 1
                }
                favorite = now;
                runner = self.contender(0, favorite);
                if step + 512 >= self.limit || self.expansions >= 18500 || timed > 0.0 {
                    extra |= self.unsettled() || passes >= 3;
                }
            }
            let review =
                self.enhanced && step >= 6144 && (extra || step % 4 == 3 || step % 16 == 9);
            let mut id = 0;
            let mut hash = root_hash;
            seq.clear();
            path.clear();
            loop {
                if self.v[id].result != UNKNOWN {
                    break;
                }
                if self.enhanced && id != 0 {
                    self.probe_line(e, id, &seq);
                    if self.v[id].result != UNKNOWN {
                        break;
                    }
                }
                let guide = if review {
                    self.follow(step, id, path.len(), favorite, runner)
                } else {
                    None
                };
                let Some(j) = guide.or_else(|| self.select(id)) else {
                    self.backup(id);
                    break;
                };
                let a = self.v[id].edges[j];
                path.push((id, j));
                hash ^= e.keys[a.square][self.root_side ^ (seq.len() & 1)];
                seq.push(a.square);
                if a.to != NONE {
                    id = a.to;
                    continue;
                }
                let next = if let Some(&other) = self.index.get(&hash) {
                    other
                } else {
                    self.sync(e, &seq);
                    debug_assert_eq!(hash, e.hash);
                    let z = self.v.len();
                    let v = self.expand(e);
                    self.v.push(v);
                    self.index.insert(hash, z);
                    z
                };
                self.v[id].edges[j].to = next;
                id = next;
                if self.v[id].edges.len() != 1 {
                    break;
                }
            }
            self.max_ply = self.max_ply.max(path.len());
            for &(at, j) in path.iter().rev() {
                self.v[at].edges[j].n += 1;
                self.backup(at)
            }
            if self.v[0].result != UNKNOWN {
                break;
            }
            if self.enhanced
                && matches!(
                    step,
                    3583 | 9727
                        | 18943
                        | 27647
                        | 37375
                        | 46591
                        | 56831
                        | 70655
                        | 87039
                        | 106495
                        | 130047
                )
            {
                self.verify_line(e);
                if self.v[0].result != UNKNOWN {
                    break;
                }
            }
            if self.enhanced && timed == 0.0 && step % 256 == 255 {
                if rank > 0 {
                    if self.expansions >= rank {
                        break;
                    }
                    continue;
                }
                let r = &self.v[0];
                let top = r
                    .edges
                    .iter()
                    .filter(|a| a.to != NONE && self.v[a.to].result == UNKNOWN)
                    .map(|a| a.n)
                    .max()
                    .unwrap_or(0);
                // Save work on clear moves, allow full depth on close calls.
                if step >= 5631 && top * 100 > r.visits * 97 && r.q > 0.77 {
                    break;
                }
                if step >= 13311 && top * 100 > r.visits * 94 && r.q > 0.54 && passes < 2 {
                    break;
                }
                if self.expansions >= if extra { 53500 } else { 31000 }
                    || (settle >= 6 && self.expansions > 27000 && self.v[0].q > 0.32)
                {
                    break;
                }
            }
        }
        self.sync(e, &[]);
        self.root_move()
    }
}
impl Engine {
    fn strong(&mut self, level: usize) -> i32 {
        self.nodes = 0;
        self.reached = 0;
        if self.count == 0 {
            return 112;
        }
        if self.count >= 225 {
            return -1;
        }
        let limit = if level < 5 {
            [0, 0, 0, 64, 640][level]
        } else {
            match self.count {
                0..=38 => 39936,
                39..=64 => 35840,
                65..=99 => 23552,
                100..=154 => 15872,
                _ => 8192,
            }
        };
        let limit = if RANK_NODES.get() != 0 {
            RANK_NODES.get().max(7168)
        } else {
            limit
        };
        let mut tree = Tree::new(self, limit);
        let mut x = tree.run(self);
        x = tree.screen(x);
        self.nodes = tree.expansions;
        self.reached = tree.max_ply;
        if tree.enhanced {
            tree.remember(self)
        }
        if x == 0 || !self.allowed(x, self.count & 1) {
            x = self.first_legal(self.count & 1)
        }
        if x == 0 {
            -1
        } else {
            external(x) as i32
        }
    }
}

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
    v: Vec<Vertex>,
    index: HashMap<u64, usize>,
    memo: [Features; 2],
    expansions: usize,
    max_ply: usize,
    limit: usize,
    root_side: usize,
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
    // Return a win, a forced block (including double threats), or a list
    // of points that can create two distinct winning intersections.
    fn alarms(&mut self, t: usize) -> (usize, usize, usize, usize, usize) {
        let (mut win, mut block, mut blocks, mut fork, mut danger) = (0, 0, 0, 0, 0);
        for i in 0..225 {
            let x = pos(i);
            if self.b[x] != 0 {
                continue;
            }
            let [a, b] = [self.val[x][t], self.val[x][t ^ 1]];
            if a.win {
                win = x;
                break;
            }
            if b.win {
                block = x;
                blocks += 1
            }
            if a.force == 4 && self.allowed(x, t) {
                fork = x
            }
            if b.force == 4 && self.allowed(x, t ^ 1) {
                danger = x
            }
        }
        (win, block, blocks, fork, danger)
    }
    // A defense to a live three can cover either outside liberty, plug
    // its gap, strike back with a four, or turn a black attack into a foul.
    // Include all legal forcing replies even if they are far from the line.
    // If in doubt keep the defense; a certificate may never omit one.
    fn defenses(&mut self, t: usize, danger: usize) -> Vec<usize> {
        let mut answers = Vec::with_capacity(12);
        let other = t ^ 1;
        let complex = other == 0 && self.val[danger][other].foul == 3;
        for i in 0..225 {
            let x = pos(i);
            if self.b[x] != 0 {
                continue;
            }
            if x == danger || self.val[x][t].force >= 3 {
                if self.allowed(x, t) {
                    answers.push(x)
                }
                continue;
            }
            let diff = x as i32 - danger as i32;
            if !complex && !D.iter().any(|d| diff % d == 0 && diff.abs() <= 5 * d.abs()) {
                continue;
            }
            if !self.allowed(x, t) {
                continue;
            }
            self.change(x, t, true);
            let still_wins = self.val[danger][other].force >= 4 && self.allowed(danger, other);
            self.change(x, t, false);
            if !still_wins {
                answers.push(x)
            }
        }
        answers
    }
    // Complement continuous fours with a bounded AND/OR proof over free
    // threes and counter-fours. Exhausting the work budget is inconclusive.
    fn chain(&mut self, t: usize, depth: usize, fuel: &mut i32) -> usize {
        if depth == 0 || *fuel <= 0 {
            return 0;
        }
        *fuel -= 1;
        let (win, block, blocks, fork, danger) = self.alarms(t);
        if win != 0 {
            return win;
        }
        if blocks > 1 {
            return 0;
        }
        if blocks == 0 && fork != 0 {
            return fork;
        }
        let mut candidates = Vec::with_capacity(16);
        for i in 0..225 {
            let x = pos(i);
            if self.b[x] != 0 || (block != 0 && block != x) {
                continue;
            }
            let a = self.val[x][t];
            if a.force < 2 || !self.allowed(x, t) {
                continue;
            }
            if danger != 0
                && a.force < 3
                && block == 0
                && !D.iter().any(|&d| {
                    let r = x as i32 - danger as i32;
                    r % d == 0 && r.abs() <= 5 * d
                })
            {
                continue;
            }
            let pr = a.att * 4 + self.val[x][t ^ 1].def + if a.score >= 37000 { 800 } else { 0 };
            candidates.push((-pr, x));
        }
        candidates.sort_unstable();
        for &(_, x) in candidates.iter().take(10) {
            if *fuel <= 0 {
                break;
            }
            self.change(x, t, true);
            let (counter, required, n, refute, threat) = self.alarms(t ^ 1);
            let mut won = false;
            if counter == 0 {
                let replies = if n > 0 {
                    if n > 1 || !self.allowed(required, t ^ 1) {
                        won = true;
                        Vec::new()
                    } else {
                        vec![required]
                    }
                } else if refute == 0 && threat != 0 {
                    let mut a = self.defenses(t ^ 1, threat);
                    a.sort_unstable_by_key(|&s| -(self.val[s][t ^ 1].att + self.val[s][t].def));
                    if a.is_empty() {
                        won = true
                    }
                    a
                } else {
                    Vec::new()
                };
                if !replies.is_empty() && depth > 1 {
                    won = true;
                    for reply in replies {
                        if *fuel <= 0 {
                            won = false;
                            break;
                        }
                        self.change(reply, t ^ 1, true);
                        let mut tiny = (*fuel).min(10);
                        let before = tiny;
                        let vcf = self.forcing(t, 10, &mut tiny) != 0;
                        *fuel -= before - tiny;
                        let next = vcf || self.chain(t, depth - 1, fuel) != 0;
                        self.change(reply, t ^ 1, false);
                        if !next {
                            won = false;
                            break;
                        }
                    }
                }
            }
            self.change(x, t, false);
            if won {
                return x;
            }
        }
        0
    }
}
impl Tree {
    fn new(e: &Engine, limit: usize) -> Self {
        Self {
            v: Vec::with_capacity(limit * 2),
            index: HashMap::with_capacity(limit * 2),
            memo: [Features::empty(e), Features::empty(e)],
            expansions: 0,
            max_ply: 0,
            limit,
            root_side: e.count % 2,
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
            e.change(x, self.root_side ^ (self.active.len() & 1), false);
        }
        for &x in &seq[common..] {
            e.change(x, self.root_side ^ (self.active.len() & 1), true);
            self.active.push(x)
        }
    }
    fn expand(&mut self, e: &mut Engine) -> Vertex {
        let t = e.count & 1;
        let ply = self.active.len();
        if e.count == 225 {
            return Vertex::leaf(DRAW, 0);
        }
        let (win, block, blocks, fork, danger) = e.alarms(t);
        if win != 0 {
            return Vertex::leaf(WON, win);
        }
        if blocks > 0 {
            if !e.allowed(block, t) {
                return Vertex::leaf(LOST, e.first_legal(t));
            }
            if blocks > 1 {
                return Vertex::leaf(LOST, block);
            }
            return Vertex::branch(vec![Edge::new(block, 1.0)], Vec::new(), 0.0);
        }
        if fork != 0 {
            return Vertex::leaf(WON, fork);
        }
        let mut fuel = match ply {
            0 => 4500,
            1 => 500,
            2..=4 => 50,
            _ => 12,
        };
        let kill = e.forcing(t, 16, &mut fuel);
        if kill != 0 {
            return Vertex::leaf(WON, kill);
        }
        if ply <= 1 && self.limit >= 256 {
            let mut fuel = if ply == 0 { 2400 } else { 320 };
            let attack = e.chain(t, 8, &mut fuel);
            if attack != 0 {
                return Vertex::leaf(WON, attack);
            }
        }
        let mut possible = if danger != 0 {
            e.defenses(t, danger)
        } else {
            (0..225).map(pos).filter(|&x| e.allowed(x, t)).collect()
        };
        if possible.is_empty() {
            let alt = e.first_legal(t);
            if danger != 0 || alt == 0 {
                return Vertex::leaf(LOST, alt);
            }
            possible.push(alt)
        }
        if possible.len() == 1 {
            return Vertex::branch(vec![Edge::new(possible[0], 1.0)], Vec::new(), 0.0);
        }
        self.expansions += 1;
        let (v, logits) = NET.with(|pair| pair[t].evaluate(e, t, &mut self.memo[t]));
        let mut list = Vec::with_capacity(possible.len());
        for x in possible {
            let a = e.val[x][t];
            let b = e.val[x][t ^ 1];
            let mut p = logits[external(x)];
            // Retain a small tactical prior even when the net is overconfident.
            if a.force >= 3 && a.score >= 37000 {
                p += 0.18
            }
            if b.force == 4 {
                p += 0.16
            }
            list.push((x, p));
        }
        list.sort_unstable_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        let full = danger != 0;
        // Keep all legal moves for correctness. Promote the remainder only
        // when every explored alternative is refuted, to avoid false mates.
        let mut rest = Vec::new();
        let cap = if ply == 0 { 40 } else { 18 };
        if !full && list.len() > cap {
            rest = list.drain(cap..).map(|(x, _)| x as u16).collect();
        }
        let high = list[0].1;
        let scale = if ply == 0 { 0.82 } else { 0.98 };
        let mut sum = 0.;
        let mut edges = Vec::with_capacity(list.len());
        for (x, p) in list {
            let mut weight = ((p - high) * scale).max(-20.).exp();
            if ply == 0 {
                weight += 0.00045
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
        let c = c * if i == 0 { 1.12 } else { 1.0 };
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
            if a.to == NONE {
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
            let w = edge.n as f32;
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
        let top = r.edges.iter().map(|x| x.n).max().unwrap_or(0);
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
                if edge.n < 2 || edge.n * 12 < top {
                    continue;
                }
                let n = edge.n as f32;
                let confidence = (child.deviation() + 0.14) / n.sqrt() + 1.2 / n;
                -child.q - 1.6 * confidence + 0.032 * (n / top.max(1) as f32).ln()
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
        let mut seq = Vec::with_capacity(64);
        let mut path = Vec::with_capacity(64);
        for _ in 0..self.limit {
            let mut id = 0;
            let mut hash = root_hash;
            seq.clear();
            path.clear();
            loop {
                if self.v[id].result != UNKNOWN {
                    break;
                }
                let Some(j) = self.select(id) else {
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
        let limit = [0, 0, 0, 64, 640, 6144][level];
        let mut tree = Tree::new(self, limit);
        let mut x = tree.run(self);
        self.nodes = tree.expansions;
        self.reached = tree.max_ply;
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

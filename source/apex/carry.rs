// Only reachable positions from the last real two plies may survive.
// Rebuild the root: its policy and proof budget are deliberately different.
struct Retained {
    board: [u8; 625],
    count: usize,
    nodes: Vec<Vertex>,
    ids: HashMap<u64, usize>,
}
thread_local! {
 static LAST:RefCell<Option<Retained>>=const{RefCell::new(None)};
}
impl Tree {
    fn resume(&mut self, e: &Engine) {
        let Some(mut old) = LAST.with(|v| v.take()) else {
            return;
        };
        if e.count != old.count + 2 {
            return;
        }
        let mut added = [0; 2];
        for i in 0..225 {
            let x = pos(i);
            if old.board[x] == e.b[x] {
                continue;
            }
            if old.board[x] != 0 || e.b[x] == 0 {
                return;
            }
            added[e.b[x] as usize - 1] = x;
        }
        let at = |v: &Vertex, x| {
            v.edges
                .iter()
                .find(|a| a.square == x && a.to != NONE)
                .map(|a| a.to)
        };
        let Some(one) = at(&old.nodes[0], added[self.root_side]) else {
            return;
        };
        let Some(two) = at(&old.nodes[one], added[self.root_side ^ 1]) else {
            return;
        };
        if old.ids.get(&e.hash) != Some(&two) {
            return;
        }
        let mut remap = vec![NONE; old.nodes.len()];
        remap[two] = 0;
        let mut hashes = vec![0; old.nodes.len()];
        for (k, id) in old.ids {
            hashes[id] = k
        }
        let mut queue = vec![two];
        for a in &mut self.v[0].edges {
            if let Some(child) = old.nodes[two]
                .edges
                .iter()
                .find(|c| c.square == a.square && c.to != NONE)
            {
                a.n = child.n;
                a.to = child.to;
            }
        }
        let mut i = 0;
        while i < queue.len() {
            if i > 0 {
                let src = queue[i];
                self.index.insert(hashes[src], i);
                self.v.push(std::mem::replace(
                    &mut old.nodes[src],
                    Vertex::leaf(DRAW, 0),
                ));
            }
            for edge in &mut self.v[i].edges {
                let child = edge.to;
                if child == NONE {
                    continue;
                }
                if remap[child] == NONE {
                    remap[child] = queue.len();
                    queue.push(child);
                }
                edge.to = remap[child];
            }
            i += 1;
        }
        // Retain prior work but allow new principal variations to replace
        // early evaluations after the actual two moves are known.
        for node in &mut self.v {
            if node.result == UNKNOWN {
                for edge in &mut node.edges {
                    edge.n = (edge.n * 3 + 3) / 4;
                }
                node.visits = 1 + node.edges.iter().map(|a| a.n).sum::<u32>();
            }
        }
        self.backup(0);
    }
    fn remember(self, e: &Engine) {
        // Bound retention on mobile. Large forced trees can be dropped entirely.
        if self.v.len() > 1 && self.v.len() < 110000 && self.v[0].result == UNKNOWN {
            LAST.with(|v| {
                v.replace(Some(Retained {
                    board: e.b,
                    count: e.count,
                    nodes: self.v,
                    ids: self.index,
                }))
            });
        } else {
            LAST.with(|v| v.take());
        }
    }
    // Spend more tactical work when a variation keeps surviving selection.
    // A refutation is only returned if every legal answer was covered.
    fn probe_line(&mut self, e: &mut Engine, id: usize, seq: &[usize]) {
        let n = self.v[id].visits;

        if !matches!(n, 40 | 320 | 2048 | 8192 | 22528)
            || seq.len() > 20
            || self.proof.work > 2500000
        {
            return;
        }
        self.sync(e, seq);
        let t = e.count & 1;
        let budget = match n {
            40 => 145,
            320 => 980,
            2048 => 6200,
            8192 => 36000,
            _ => 78000,
        };
        let kill = self.proof.attack(t, budget, n >= 2048);
        if kill != 0 {
            self.v[id] = Vertex::leaf(WON, kill)
        }
    }
    // A quiet-looking policy favorite is never accepted on visit count alone.
    // If its reply has a certificate, back up that loss and test the new best.
    fn screen(&mut self, first: usize) -> usize {
        if !self.enhanced || self.v.is_empty() || self.v[0].result != UNKNOWN {
            return first;
        }
        let t = self.root_side;
        let mut x = first;
        let start = self.proof.work;
        for _ in 0..12 {
            if window_left() < 8.0 {
                return x;
            }
            let Some(a) = self.v[0].edges.iter().find(|a| a.square == x) else {
                return x;
            };
            let child = a.to;
            if child != NONE && self.v[child].result != UNKNOWN {
                return x;
            }
            self.proof.step(x, t, true);
            let response = self.proof.attack(1 - t, 150000, true);
            self.proof.step(x, t, false);
            if response == 0 {
                return x;
            }
            if child == NONE {
                let child = self.v.len();
                self.v.push(Vertex::leaf(WON, response));
                self.v[0]
                    .edges
                    .iter_mut()
                    .find(|a| a.square == x)
                    .unwrap()
                    .to = child;
            } else {
                self.v[child] = Vertex::leaf(WON, response);
            }
            self.backup(0);
            if self.v[0].result == LOST {
                return first;
            }
            x = self.root_move();
            if self.proof.work - start > 260000 {
                break;
            }
        }
        x
    }
}

// Resolve tactical uncertainty on the most visited line *during* search.
// After a refutation the remaining visits can move to the next candidate.
impl Tree {
    fn verify_line(&mut self, e: &mut Engine) {
        let mut path = Vec::with_capacity(12);
        let mut seq = Vec::with_capacity(12);
        let first = self.root_move();
        let start = self.proof.work;
        let mut at = 0;
        for ply in 0..11 {
            if window_left() < 15.0 {
                break;
            }
            let Some(edge) = self.v[at]
                .edges
                .iter()
                .filter(|a| {
                    a.to != NONE
                        && self.v[a.to].result == UNKNOWN
                        && a.n >= 18
                        && (ply != 0 || a.square == first)
                })
                .max_by_key(|a| a.n)
                .copied()
            else {
                break;
            };
            seq.push(edge.square);
            path.push(at);
            at = edge.to;
            if self.v[at].edges.len() < 2 {
                continue;
            }
            self.sync(e, &seq);
            let budget = match ply {
                0 => 32000,
                1..=3 => 14500,
                _ => 3850,
            };
            let x = self.proof.attack(e.count & 1, budget, ply < 4);
            if x != 0 {
                self.v[at] = Vertex::leaf(WON, x);
                for &id in path.iter().rev() {
                    self.backup(id)
                }
                break;
            }
            if self.proof.work - start > 74000 {
                break;
            }
        }
    }
}

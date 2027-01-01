// A second pass at the front of the tree. Treat the opponent's first
// non-forced choice as its own decision. Include alternatives that a
// sharp policy prior could leave virtually unexamined in normal PUCT.
impl Tree {
    fn contender(&self, id: usize, exclude: usize) -> Option<usize> {
        let mut best = f32::NEG_INFINITY;
        let mut index = None;
        for (j, a) in self.v[id].edges.iter().enumerate() {
            if a.square == exclude || a.to == NONE {
                continue;
            }
            let ch = &self.v[a.to];
            if ch.result != UNKNOWN {
                continue;
            }
            let n = a.n as f32;
            // Lower confidence bound, so a solitary noisy leaf isn't preferred.
            let u = -ch.q - (0.31 + ch.deviation()) / (n + 1.).sqrt() - 1.1 / (n + 1.);
            if u > best {
                index = Some(j);
                best = u
            }
        }
        index
    }
    fn challenge(&self, id: usize) -> Option<usize> {
        let r = &self.v[id];
        if r.edges.len() < 2 {
            return None;
        }
        let mut best = None;
        let mut hi = f32::NEG_INFINITY;
        let visits = (r.visits as f32).sqrt();
        let explore = (0.26 * visits).clamp(2., 24.);
        for (j, a) in r.edges.iter().enumerate() {
            let n = a.n as f32;
            let mut q = r.q - 0.10;
            let mut uncertainty = 0.42;
            if a.to != NONE {
                let ch = &self.v[a.to];
                if ch.result == LOST {
                    return Some(j);
                }
                if ch.result != UNKNOWN {
                    continue;
                }
                q = -ch.q;
                uncertainty = 0.34 + ch.deviation().min(0.8);
            }
            // A low prior may delay a counterattack, but cannot exclude it.
            let val =
                q + uncertainty / (1. + n).sqrt() + explore * (a.prior.sqrt() + 0.022) / (1. + n);
            if val > hi {
                hi = val;
                best = Some(j)
            }
        }
        best
    }
    // Risk depends only on this search, never on the opening or the opponent.
    fn unsettled(&self) -> bool {
        let r = &self.v[0];
        if r.result != UNKNOWN {
            return false;
        }
        if r.q < 0.07 || (r.prior_eval - r.q).abs() > 0.29 {
            return true;
        }
        let fav = self.root_move();
        if let Some(j) = self.contender(0, fav) {
            let a = r.edges[j];
            if a.n > 150 && -self.v[a.to].q + 0.105 > r.q {
                return true;
            }
        }
        r.q < 0.50 && r.prior_eval > r.q + 0.10
    }
    // Widen both players' response sets before the final decision. Weak policy
    // moves get only exploratory probes; most resources go to the best defense.
    fn follow(
        &self,
        step: usize,
        at: usize,
        depth: usize,
        root: usize,
        alt: Option<usize>,
    ) -> Option<usize> {
        match depth {
            0 if step % 8 == 1 => alt.filter(|&i| {
                let a = self.v[0].edges[i];
                a.to != NONE && self.v[a.to].result == UNKNOWN
            }),
            0 if step % 4 == 3 => self.v[0]
                .edges
                .iter()
                .position(|a| a.square == root && a.to != NONE && self.v[a.to].result == UNKNOWN),
            1 if step % 4 == 3 => self.challenge(at),
            2 if step % 16 == 9 => self.challenge(at),
            3 | 5 if step % 16 == 7 => self.challenge(at),
            _ => None,
        }
    }
}

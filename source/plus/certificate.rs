// Stand-alone cross-check: allow the solver to propose an attacking move,
// but never consult its list of relevant defense points. At an open three
// and after a quiet move check the entire board, including distant fours.
include!("engine.rs");
fn name(x: usize) -> String {
    let k = external(x);
    format!("{}{}", (65 + k % 15) as u8 as char, 15 - k / 15)
}
fn finishes(e: &Engine, t: usize) -> Vec<usize> {
    (0..225)
        .map(pos)
        .filter(|&x| e.b[x] == 0 && e.val[x][t].win)
        .collect()
}
#[derive(Default)]
struct Audit {
    nodes: usize,
    replies: usize,
    counter: usize,
    top: usize,
    depth: usize,
    memo: std::collections::HashSet<([u8; 625], usize)>,
}
impl Audit {
    fn go(
        &mut self,
        e: &mut Engine,
        s: &mut tactical::Solver,
        t: usize,
        depth: usize,
        root: usize,
    ) -> bool {
        self.depth = self.depth.max(depth);
        self.nodes += 1;
        if !finishes(e, t).is_empty() {
            return true;
        }
        if depth > 36 || self.nodes > 2500000 {
            return false;
        }
        if self.memo.contains(&(e.b, t)) {
            return true;
        }
        let enemy = finishes(e, 1 - t);
        let mut x = root;
        if x == 0 && enemy.len() <= 1 {
            x = (0..225)
                .map(pos)
                .find(|&m| {
                    e.b[m] == 0
                        && e.val[m][t].force == 4
                        && (enemy.is_empty() || enemy[0] == m)
                        && e.allowed(m, t)
                })
                .unwrap_or(0)
        }
        if x == 0 && enemy.len() == 1 && e.allowed(enemy[0], t) {
            x = enemy[0]
        }
        if x == 0 {
            x = s.attack(t, 200000, true)
        }
        if x == 0 || !e.allowed(x, t) {
            println!("missing attacker {}", depth);
            return false;
        }
        s.step(x, t, true);
        e.change(x, t, true);
        let direct = finishes(e, t);
        let mut ok = finishes(e, 1 - t).is_empty();
        let mut count = 0;
        if ok && direct.len() < 2 {
            for i in 0..225 {
                let y = pos(i);
                if !e.allowed(y, 1 - t) {
                    continue;
                }
                if !direct.is_empty() && y != direct[0] {
                    continue;
                } // leaves immediate five
                count += 1;
                self.replies += 1;
                if depth == 0 {
                    self.top += 1
                }
                if e.val[y][1 - t].force >= 3 {
                    self.counter += 1
                }
                e.change(y, 1 - t, true);
                s.step(y, 1 - t, true);
                ok = self.go(e, s, t, depth + 1, 0);
                s.step(y, 1 - t, false);
                e.change(y, 1 - t, false);
                if !ok {
                    println!("unverified line {} {} {}", depth, name(x), name(y));
                    break;
                }
            }
            if count == 0 && e.count == 225 {
                ok = false
            }
        }
        s.step(x, t, false);
        e.change(x, t, false);
        if ok {
            self.memo.insert((e.b, t));
        }
        ok
    }
}
fn main() {
    let fixtures: &[(&[usize], usize)] = &[
        (
            &[
                187, 48, 139, 80, 99, 82, 108, 124, 141, 143, 127, 144, 106, 173, 25, 176, 146,
            ],
            113,
        ),
        (
            &[
                31, 48, 186, 50, 200, 92, 196, 96, 76, 142, 140, 156, 205, 160, 61, 176, 159,
            ],
            46,
        ),
        (&[112, 98, 99, 114, 129, 130, 82, 115, 127, 97, 116], 162),
    ];
    for &(m, x) in fixtures {
        let mut e = Engine::new();
        for &i in m {
            e.change(pos(i), e.count % 2, true)
        }
        let mut s = tactical::Solver::new(&e);
        let ans = s.attack(1, 115000, true);
        assert_eq!(ans, pos(x));
        let mut a = Audit::default();
        let ok = a.go(&mut e, &mut s, 1, 0, ans);
        println!(
            "{} verified {} legal-replies-at-root {} replies {} counter-fours {} depth {} memo {}",
            name(ans),
            ok,
            a.top,
            a.replies,
            a.counter,
            a.depth,
            a.memo.len()
        );
        assert!(ok)
    }
    let mut e = Engine::new();
    for x in [112, 31, 113, 33, 115, 35, 210] {
        e.change(pos(x), e.count % 2, true)
    }
    let mut s = tactical::Solver::new(&e);
    let r = s.alarms(1);
    let mut ds = s.defenses(1, r.4);
    ds.sort();
    println!(
        "broken three {} defenses {:?}",
        name(r.4),
        ds.into_iter().map(name).collect::<Vec<_>>()
    );
}

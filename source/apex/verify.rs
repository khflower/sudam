use super::*;
use crate::external;
fn from_moves(seq: &[usize]) -> Engine {
    let mut e = Engine::new();
    for &i in seq {
        let x = pos(i);
        let t = e.count % 2;
        assert!(e.allowed(x, t));
        assert!(!e.val[x][t].win);
        e.change(x, t, true)
    }
    e
}
fn ns(x: usize) -> String {
    if x == 0 {
        return "-".into();
    }
    let i = external(x);
    format!("{}{}", (65 + i % 15) as u8 as char, 15 - i / 15)
}
#[test]
fn counterfours_and_direct_blocks() {
    // H8 I8 J8 for black; white has a forcing four elsewhere.
    let e = from_moves(&[112, 31, 113, 32, 114, 33]);
    let mut p = Solver::new(&e);
    let danger = p.board.threats(1).danger;
    let a = p.board.defenses(1, danger);
    for x in [111, 115, 30, 34] {
        assert!(a.contains(&pos(x)), "{} {:?}", x, a)
    }
    assert!(!a.contains(&pos(224)));
}
#[test]
fn incremental_equivalence_and_defender_coverage() {
    let mut n = 0;
    let mut nd = 0;
    for seed in 0..15 {
        let mut e = Engine::new();
        let mut p = Solver::new(&e);
        let mut moves = vec![];
        let mut state = 374 + seed * 117;
        for j in 0..132 {
            let t = j % 2;
            state = (state * 48271) % 2147483647;
            let Some(x) = (0..225)
                .map(|k| pos((state + k * 47) % 225))
                .find(|&x| e.allowed(x, t) && !e.val[x][t].win)
            else {
                break;
            };
            moves.push(x);
            e.change(x, t, true);
            p.step(x, t, true);
            assert_eq!(e.hash, p.hash());
            for i in 0..225 {
                let y = pos(i);
                if e.b[y] != 0 {
                    continue;
                }
                assert_eq!(e.allowed(y, 0), p.legal(y, 0));
                for u in 0..2 {
                    let v = e.val[y][u];
                    let f = p.board.at(y, u);
                    assert_eq!(v.win, f >= FIVE);
                    if !v.win {
                        assert_eq!(v.force == 4, fork(f));
                        assert_eq!(v.force >= 3, force(f));
                        assert_eq!(v.force == 2, three(f) > 0 && !force(f))
                    }
                }
                n += 1;
            }
            let r = p.board.threats(1 - t);
            if r.danger != 0 && r.win == 0 && r.blocks == 0 && r.finish == 0 {
                let d = r.danger;
                let replies = p.defenses(1 - t, d);
                for i in 0..225 {
                    let y = pos(i);
                    if !e.allowed(y, 1 - t) || replies.contains(&y) {
                        continue;
                    }
                    assert!(e.val[y][1 - t].force < 3);
                    e.change(y, 1 - t, true);
                    assert!(e.allowed(d, t) && e.val[d][t].force == 4);
                    e.change(y, 1 - t, false);
                    nd += 1;
                }
            }
        }
        while let Some(x) = moves.pop() {
            let t = moves.len() & 1;
            e.change(x, t, false);
            p.step(x, t, false);
            assert_eq!(e.hash, p.hash());
        }
        assert_eq!(p.board.hot, Set::default());
    }
    println!("cell checks {n} nondefenses {nd}");
    assert!(nd > 0);
}
#[test]
fn no_false_positive_on_budget() {
    let e = from_moves(&[112, 98, 99, 114, 129, 130, 82, 115, 127, 97, 116]);
    let mut s = Solver::new(&e);
    assert_eq!(s.solve(1, 1, 0), (0, false));
    let a = s.attack(1, 64000, true);
    assert_eq!(a, pos(162));
    assert_eq!(s.hash(), e.hash);
}
#[test]
fn white_long_and_foul() {
    // C8 D8 . F8 G8 . leads to white's six through the gap.
    let mut e = Engine::new();
    for i in [107, 108, 110, 111] {
        e.change(pos(i), 1, true)
    }
    let mut s = Solver::new(&e);
    s.step(pos(112), 1, true);
    assert_eq!(s.board.next_kind(pos(109), 1), 8);
    assert_eq!(s.vcf(1, 20), pos(109));
    s.step(pos(112), 1, false);
    assert_eq!(s.plans(1, true)[pos(112)].kind, 8);
    // White forces a block on a black overline.
    let mut e = Engine::new();
    for i in [109, 110, 111, 113, 114] {
        e.change(pos(i), 0, true)
    }
    for i in [67, 82, 97, 127] {
        e.change(pos(i), 1, true)
    }
    let mut s = Solver::new(&e);
    assert!(!s.legal(pos(112), 0));
    assert_eq!(s.board.threats(0).required, pos(112));
    assert_eq!(s.board.threats(1).win, pos(112));
}
#[test]
fn quiet_four_three_setup() {
    let examples = [
        (
            vec![
                187, 48, 139, 80, 99, 82, 108, 124, 141, 143, 127, 144, 106, 173, 25, 176, 146,
            ],
            113,
        ),
        (
            vec![
                31, 48, 186, 50, 200, 92, 196, 96, 76, 142, 140, 156, 205, 160, 61, 176, 159,
            ],
            46,
        ),
    ];
    for (m, x) in examples {
        let e = from_moves(&m);
        assert_eq!(e.val[pos(x)][1].force, 0);
        let mut p = Solver::new(&e);
        assert_eq!(p.solve(1, 1000, 0), (0, true));
        let plan = p.plans(1, true)[pos(x)];
        assert_eq!(plan.kind, 4);
        let (choice, done) = p.solve(1, 115000, 1);
        println!(
            "{} -> {} kind {} chosen {} done {} effort {}",
            ns(pos(x)),
            ns(plan.aim),
            plan.kind,
            ns(choice),
            done,
            p.work
        );
        assert!(done && choice == pos(x));
        let mut v = Solver::new(&e);
        let z = v.attack(1, 115000, true);
        println!("production {} in {}", ns(z), v.work);
        assert_eq!(z, pos(x));
    }
}
#[test]
fn fake_three_and_overline() {
    for (b, w, allow) in [
        ("G8 I8 H7 H9", "", false),
        ("G8 I8 H7 H9", "E8 K8", true),
        ("G8 I8 H7 H9 J7 J9 J10", "E8", true),
        ("G8 I8 H7 H9 J7 J9 I7 K9", "E8", true),
        ("G8 I8 H7 H9 J6 J7 J9 J10 J11", "E8", true),
        ("G8 I8 H7 H9 J6 J7 J9 J10", "E8", true),
        ("G8 I8 H7 H9 J7 J9 J10", "", false),
        ("G8 I8 J8 H7 H9 H10", "", false),
        ("E8 G8 I8 K8", "", false),
        ("E8 F8 G8 I8 J8", "", false),
        ("F8 G8 I8 J8 H6 H7 H9 H10 H11", "", true),
    ] {
        for r in 0..8 {
            let mut e = Engine::new();
            for (t, s) in [b, w].into_iter().enumerate() {
                for a in s.split_whitespace() {
                    let mut x = (a.as_bytes()[0] - 65) as usize;
                    let mut y = 15 - a[1..].parse::<usize>().unwrap();
                    if r & 1 != 0 {
                        x = 14 - x
                    }
                    if r & 2 != 0 {
                        y = 14 - y
                    }
                    if r & 4 != 0 {
                        std::mem::swap(&mut x, &mut y)
                    }
                    e.change(pos(y * 15 + x), t, true)
                }
            }
            let mut p = Solver::new(&e);
            assert_eq!(p.legal(pos(112), 0), allow, "{b} {w} {r}");
        }
    }
}

// Independent exhaustive oracle for white. Enumerate the 3^10 local
// surroundings and count distinct winning destinations by filling gaps.
#[test]
fn white_distinct_finishes() {
    for key in 0..59049usize {
        let l = crate::line(key, false);
        let mut a = [1u8; 11];
        let mut v = key;
        for j in 0..10 {
            a[j + usize::from(j >= 5)] = (v % 3) as u8;
            v /= 3;
        }
        let wins = |a: &[u8; 11], i: usize| {
            (1..=5).any(|j| j <= i && i < j + 5 && a[j..j + 5].iter().all(|&c| c == 1))
        };
        assert_eq!(l.win, wins(&a, 5));
        if l.win {
            continue;
        }
        let mut n = 0;
        for j in 0..11 {
            if a[j] == 0 {
                a[j] = 1;
                if wins(&a, j) {
                    n += 1
                }
                a[j] = 0;
            }
        }
        assert_eq!(l.four > 0, n > 0, "{key}");
        assert_eq!(l.open, n > 1, "{key}");
    }
}
#[test]
fn broken_four_with_one_shared_gap() {
    let mut e = Engine::new();
    for i in [108, 110, 112, 113] {
        e.change(pos(i), 1, true)
    }
    // D8 E8 F8 _ H8 I8 after E8. Filling G8 wins, nowhere else does.
    let mut p = Solver::new(&e);
    let x = pos(109);
    assert_eq!(e.val[x][1].force, 3);
    assert!(!fork(p.board.at(x, 1)));
    p.step(x, 1, true);
    let r = p.board.threats(0);
    assert_eq!((r.required, r.blocks), (pos(111), 1));
    assert!(p.legal(r.required, 0));
}

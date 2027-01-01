use super::*;
fn setup(arr: &[usize]) -> Engine {
    let mut e = Engine::new();
    for &p in arr {
        e.change(pos(p), e.count % 2, true)
    }
    e
}
#[test]
fn forbidden_rules() {
    for (offsets, f) in [
        (vec![-1, 1, -15, 15], 3),
        (vec![-2, -1, 1, -30, -15, 15], 4),
        (vec![-3, -2, -1, 1, 2], 6),
        (vec![-2, -1, 1, 2], 0),
        (vec![-2, -1, 1, 2, -45, -30, -15, 15, 30], 0),
    ] {
        let mut e = setup(&[]);
        for o in offsets {
            e.change(pos((112 + o) as usize), 0, true)
        }
        assert_eq!(e.foul(pos(112)), f);
        if f == 0 {
            assert!(e.val[pos(112)][0].win)
        }
    }
    let mut w = setup(&[]);
    for i in [109, 110, 111, 113, 114] {
        w.change(pos(i), 1, true)
    }
    assert!(w.val[pos(112)][1].win);
    // The horizontal three can only extend into an overline or a double four.
    let mut e = setup(&[]);
    for i in [111, 113, 97, 127, 80, 95, 125, 82 + 2, 99, 129] {
        e.change(pos(i), 0, true)
    }
    assert_ne!(e.foul(pos(112)), 3);
}
#[test]
fn tactical_priority() {
    for (seq, ans) in [
        (vec![110, 14, 111, 2, 112, 3, 113, 7], vec![109, 114]),
        (vec![109, 110, 31, 111, 48, 112, 172, 113], vec![114]),
        (vec![110, 1, 111, 4, 112, 7], vec![109, 113]),
        (vec![112, 111, 14, 110, 204, 109, 2, 108, 88], vec![107]),
    ] {
        let mut e = setup(&seq);
        let x = e.choose(5, 1);
        assert!(ans.contains(&x), "sequence {:?} -> {}", seq, x);
    }
}
#[test]
fn neural_delta() {
    let mut e = setup(&[]);
    let mut memo = [Features::empty(&e), Features::empty(&e)];
    let mut hist = vec![];
    for n in 0..96 {
        let t = e.count & 1;
        NET.with(|net| {
            let old = net[t].evaluate(&e, t, &mut memo[t]);
            let full = net[t].evaluate(&e, t, &mut Features::empty(&e));
            assert_eq!(old, full);
            assert!(old.0.is_finite() && old.0.abs() <= 1.00001);
        });
        if n < 48 {
            let x = pos(n * 89 % 225);
            hist.push(x);
            e.change(x, t, true)
        } else {
            e.change(hist.pop().unwrap(), 1 - t, false)
        }
        for i in 0..225 {
            let x = pos(i);
            if e.b[x] == 0 {
                for d in 0..4 {
                    for u in 0..2 {
                        assert_eq!(e.codes[x][u][d], e.code(x, d, u))
                    }
                }
            }
        }
    }
    assert_eq!(e.hash, 0);
}
#[test]
fn search_restores_state() {
    let mut e = setup(&[112, 96, 114, 82, 126, 140]);
    let hash = e.hash;
    let b = e.b;
    let code = e.codes;
    let near = e.near;
    for l in [0, 1, 2, 3, 4, 5] {
        let x = e.choose(l, 111);
        assert!((0..225).contains(&x) && e.allowed(pos(x as usize), 0));
        assert_eq!(e.hash, hash);
        assert_eq!(e.b, b);
        assert_eq!(e.near, near);
        for i in 0..225 {
            let y = pos(i);
            if e.b[y] == 0 {
                assert_eq!(e.codes[y], code[y])
            }
        }
    }
}

#[test]
fn probe_restores_position() {
    reset();
    let mut hist=Vec::new();
    let mut tested=0;
    for k in 0..65 {
        let first=(k*67+195)%225;
        if probe(first)!=0{continue;}
        let mut state=Vec::new();
        for x in 0..225{
            state.push((ban(x),probe(x)));
        }
        assert_eq!(probe_reply(first,first),-1);
        assert_eq!(probe_reply(225,first),-1);
        assert_eq!(probe(226),-1);
        let next:Vec<_>=(0..225).map(|x|probe_reply(first,x)).collect();
        for x in 0..225{
            assert_eq!((ban(x),probe(x)),state[x]);
        }
        assert_eq!(place(first),0);
        hist.push(first);
        for x in 0..225{
            assert_eq!(next[x],probe(x));tested+=1;
        }
    }
    assert!(tested>=12000);
}


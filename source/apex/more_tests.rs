#[test]
fn reuse_is_scoped_to_exact_position_and_color() {
    let start = [112, 97, 82, 83, 110];
    let mut e = setup(&start);
    let mut tree = Tree::new(&e, 640);
    let answer = tree.run(&mut e);
    let a = *tree.v[0].edges.iter().find(|a| a.square == answer).unwrap();
    let b = *tree.v[a.to]
        .edges
        .iter()
        .filter(|a| a.to != NONE)
        .max_by_key(|a| a.n)
        .unwrap();
    assert!(tree.v[b.to].visits > 3);
    tree.remember(&e);
    e.change(answer, 1, true);
    e.change(b.square, 0, true);
    let mut next = Tree::new(&e, 10000);
    let root = next.expand(&mut e);
    next.v.push(root);
    next.resume(&e);
    assert!(next.v.len() > 1);
    assert!(next.v[0].visits > 2);
    assert!(next.v[0].edges.iter().any(|a| a.to != NONE));
    // Check all retained edges, including transpositions, after compaction.
    let mut keys = vec![e.hash; next.v.len()];
    for (&k, &id) in &next.index {
        keys[id] = k
    }
    let mut turns = vec![2; next.v.len()];
    turns[0] = 1;
    for i in 0..next.v.len() {
        assert_ne!(turns[i], 2);
        for a in &next.v[i].edges {
            if a.to == NONE {
                continue;
            }
            assert_eq!(keys[i] ^ e.keys[a.square][turns[i]], keys[a.to]);
            turns[a.to] = 1 - turns[i];
        }
    }
    next.remember(&e);
    let mut other = setup(&[112, 97, 82, 83, 109, 85, 86, 87, 88]);
    let mut unrelated = Tree::new(&other, 10000);
    let root = unrelated.expand(&mut other);
    unrelated.v.push(root);
    unrelated.resume(&other);
    assert_eq!(unrelated.v.len(), 1);
    assert!(unrelated.index.is_empty());
    assert!(LAST.with(|v| v.borrow().is_none()));
}

#[test]
fn simd_input_range_and_dot() {
    let input: [i16; 64] = std::array::from_fn(|i| i as i16 * 4 - 128);
    let weights: [i16; 64] = std::array::from_fn(|i| 127 - (i as i16) * 3);
    let reference: i32 = (0..64)
        .map(|i| i32::from(input[i]) * i32::from(weights[i]))
        .sum();
    assert_eq!(dot16(&weights, &input), reference);
}

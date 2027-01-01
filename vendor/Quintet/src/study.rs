// Sudam 4.2. Small allocation-free JS interface for a single Web Worker.
use crate::{board::*,mate::*};
use std::cell::RefCell;
thread_local! {
    static STATE:RefCell<([u8;225],Vec<u8>)>=RefCell::new(([0;225],Vec::new()));
}
#[unsafe(no_mangle)]
pub extern "C" fn input() -> *mut u8 { STATE.with(|s|s.borrow_mut().0.as_mut_ptr()) }
#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 { STATE.with(|s|s.borrow().1.as_ptr()) }
#[unsafe(no_mangle)]
pub extern "C" fn length() -> usize { STATE.with(|s|s.borrow().1.len()) }
#[unsafe(no_mangle)]
pub extern "C" fn check(n:usize,depth:u8,nodes:u32)->i32 {
    if n>224 || depth==0 || depth>40 {return 0}
    STATE.with(|s|{
        let mut s=s.borrow_mut();
        s.1.clear();
        let mut board=Board::new();
        for (j,i) in s.0[..n].iter().enumerate() {
            if *i>=225 {return 0}
            board.put(Player::from(j%2==0),Point::new(*i%15,14-*i/15).unwrap());
        }
        let attacker=Player::from(n%2==0);
        let mut solver=DFPNSVCTSolver::new();
        let mut state=VCTState::from_board(&board,attacker,depth,3);
        let mut budget=NodeBudget::new(nodes as u64);
        let Outcome::Proven(solution)=solver.solve(&mut state,&mut budget) else {return 0};
        let mut extra=NodeBudget::new(nodes as u64);
        if let Some(tree)=solver.proof_tree(&mut state,&mut extra) {
            if solver.proves(&mut state,&tree,&mut NodeBudget::new(nodes as u64)) {
                let complete=tree.lines(&mut s.1);
                if !s.1.is_empty(){return if complete {2} else {3}}
            }
        }
        if !solution.path.is_empty() {
            s.1.push(solution.path.len() as u8);
            s.1.extend(solution.path.iter().map(|p| (14-p.y())*15+p.x()));
        }
        1
    })
}

#[cfg(test)]
mod regression {
    use super::*;
    #[test]
    fn indirect_j8_restores_h7() {
        let mut board = Board::new();
        for (ply, coord) in "H8 I9 I6 G9 H5 H9 J9 J7 I8 F7 H6 E9 F9 G7".split_whitespace().enumerate() {
            board.put(Player::from(ply%2 == 0),coord.parse().unwrap());
        }
        let point = |s:&str| s.parse::<Point>().unwrap();
        let attack = solve_attack_with_budget(SolveMode::VCFDFS,&board,Player::White,point("I7"),
            SolveLimits::new(1),PathOptions::default(),&mut NodeBudget::new(128)).into_mate().unwrap();
        assert!(matches!(attack.end,End::Forbidden(p) if p == point("H7")));
        let replies=VCTState::defending(&board,Player::White,24,3).threat_defences(&attack);
        assert!(replies.contains(&point("J8")));
        assert!(!replies.contains(&point("A1")));
        board.put(Player::Black,point("J8"));
        board.put(Player::White,point("I7"));
        assert!(board.forbidden_strict(point("H7")).is_none());
        board.put(Player::Black,point("H7"));
        assert!(board.forbidden_strict(point("G8")).is_some());
    }
}

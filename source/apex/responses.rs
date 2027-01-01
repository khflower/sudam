// Small companion module for the VCT overlay, independent of the NN.
include!("engine.rs");
#[cfg(not(net))]
impl Engine {
    fn allowed(&mut self, x: usize, t: usize) -> bool {
        self.b[x] == 0 && (t != 0 || self.foul(x) == 0)
    }
}
thread_local! {static REPLIES: RefCell<[i32;225]>=const{RefCell::new([0;225])};}
// Return the number of urgent threats as 1 (live three), 2 (four).
// A move that both blocks and makes a four is categorized as a counter-four.
#[no_mangle]
pub extern "C" fn examine() -> i32 {
    E.with(|slot| {
        let e = slot.borrow();
        let t = e.count % 2;
        let mut s = tactical::Solver::new(&e);
        let mut out = [0; 225];
        let (win, block, blocks, finish, danger) = s.alarms(t);
        let mut reason = 0;
        if win == 0 && blocks == 1 {
            if s.legal(block, t) {
                out[external(block)] = 1;
            }
            reason = 2;
        } else if win == 0 && blocks == 0 && finish == 0 && danger != 0 {
            let choices = s.defenses(t, danger);
            for x in choices {
                out[external(x)] = if s.flags(x, t).0 { 2 } else { 1 }
            }
            reason = 1;
        }
        REPLIES.with(|v| *v.borrow_mut() = out);
        reason
    })
}
#[no_mangle]
pub extern "C" fn point(i: usize) -> i32 {
    REPLIES.with(|v| v.borrow().get(i).copied().unwrap_or(0))
}

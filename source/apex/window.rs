// Explicit wall-clock search is used for the time-control arena only.
// Ranked levels are deterministic and do not depend on a device's timer.
use std::cell::Cell;
#[cfg(all(target_arch = "wasm32", arena_clock))]
#[link(wasm_import_module = "env")]
extern "C" {
    fn clock_ms() -> f64;
}
fn now_ms() -> f64 {
    #[cfg(all(target_arch = "wasm32", arena_clock))]
    {
        unsafe { clock_ms() }
    }
    #[cfg(not(all(target_arch = "wasm32", arena_clock)))]
    {
        0.0
    }
}
thread_local! {
 static EXPIRED:Cell<bool>=const{Cell::new(false)};
 static END_MS:Cell<f64>=const {Cell::new(0.0)};
 static BUDGET_MS:Cell<f64>=const {Cell::new(0.0)};
 static RANK_NODES:Cell<usize>=const {Cell::new(0)};
}
fn window_left() -> f64 {
    let end = END_MS.get();
    if end == 0.0 {
        f64::INFINITY
    } else {
        end - now_ms()
    }
}
#[inline]
fn late() -> bool {
    EXPIRED.get()
}
#[inline]
fn out_of_time(work: usize) -> bool {
    if work & 127 == 0 && END_MS.get() > 0.0 && window_left() <= 0.0 {
        EXPIRED.set(true)
    }
    late()
}
#[cfg(all(target_arch = "wasm32", arena_clock))]
#[no_mangle]
pub extern "C" fn timed(ms: usize) -> i32 {
    let window = ms.clamp(100, 10000) as f64;
    BUDGET_MS.set(window);
    END_MS.set(now_ms() + window - (window * 0.007).max(20.0));
    let x = choose(5, 0);
    EXPIRED.set(false);
    END_MS.set(0.0);
    BUDGET_MS.set(0.0);
    x
}
#[no_mangle]
pub extern "C" fn ranked(expansions: usize) -> i32 {
    RANK_NODES.set(expansions.clamp(512, 60000));
    let x = choose(5, 0);
    RANK_NODES.set(0);
    x
}

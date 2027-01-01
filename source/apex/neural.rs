// Sudam neural inference. CC0 Mix9sVQ parameters, 64 channels, 15x15, Renju.
const PARAM: [&[u8]; 2] = [include_bytes!("black.dat"), include_bytes!("white.dat")];
const HEAD: usize = 12409180 - 153408;
fn short(a: &[u8], p: usize) -> i16 {
    i16::from_le_bytes([a[p], a[p + 1]])
}
fn word(a: &[u8], p: usize) -> i32 {
    i32::from_le_bytes(a[p..p + 4].try_into().unwrap())
}
struct Network {
    map: Vec<[i16; 64]>,
    dw: [[i32; 32]; 9],
    bias: [i32; 32],
    id: Vec<u16>,
    expanded: Vec<i16>,
    head: &'static [u8],
}
impl Network {
    fn new(side: usize) -> Self {
        let a = PARAM[side];
        let mut map = vec![[0i16; 64]; 131072];
        for (i, r) in map.iter_mut().enumerate() {
            for j in 0..64 {
                let k = i * 80 + j * 10 / 8;
                r[j] = (((short(a, k) as u16) << (6 - j * 2 % 8)) as i16) >> 6
            }
        }
        let head = &a[HEAD..];
        let dw =
            std::array::from_fn(|i| std::array::from_fn(|j| short(head, i * 64 + j * 2) as i32));
        let bias = std::array::from_fn(|j| short(head, 576 + j * 2) as i32);
        let id = (0..885006)
            .map(|i| short(a, 10485760 + i * 2) as u16)
            .collect();
        Self {
            expanded: head.iter().map(|v| *v as i8 as i16).collect(),
            map,
            dw,
            bias,
            id,
            head,
        }
    }
    fn dense<const I: usize, const O: usize>(&self, base: usize, v: &[i8; I]) -> [i32; O] {
        let mut a = [0; O];
        // Pre-extend constant weights once. Four independent accumulators
        // keep the SIMD multiply-add pipeline occupied on each 64-wide block.
        let input = v.map(|x| x as i16);
        let weights = &self.expanded[base..base + I * O];
        for (j, row) in weights.chunks_exact(I).enumerate() {
            a[j] = dot16(row, &input) + word(self.head, base + I * O + 4 * j)
        }
        a
    }
    fn star(&self, index: usize, x: &[i8; 64]) -> [i8; 64] {
        let off = 40896 + index * 21760;
        let a = self.dense::<64, 128>(off, x);
        let b = self.dense::<64, 128>(off + 8704, x);
        let prod = |i: usize| (a[i] >> 7).clamp(0, 127) * (b[i] >> 7).clamp(-128, 127);
        let z =
            std::array::from_fn(|i| ((prod(2 * i) + prod(2 * i + 1)) >> 7).clamp(-128, 127) as i8);
        self.dense::<64, 64>(off + 17408, &z)
            .map(|v| (v >> 7).clamp(0, 127) as i8)
    }
    #[cfg(test)]
    fn evaluate(&self, e: &Engine, t: usize, mem: &mut Features) -> (f32, [f32; 225]) {
        self.infer(e, t, mem, None)
    }
    fn infer(
        &self,
        e: &Engine,
        t: usize,
        mem: &mut Features,
        shortlist: Option<&[usize]>,
    ) -> (f32, [f32; 225]) {
        mem.sync(e, t, self);
        let mut pool = mem.pool;
        let hidden = &mem.hidden;
        let mut conv = [[0i16; 32]; 225];
        let mut total = [0i32; 64];
        for i in 0..225 {
            let x = pos(i);
            let mut h = self.bias;
            for (k, o) in [-26, -25, -24, -1, 0, 1, 24, 25, 26].iter().enumerate() {
                let v = &hidden[(x as i32 + o) as usize];
                for j in 0..32 {
                    h[j] += (v[j] as i32 * self.dw[k][j]) >> 14
                }
            }
            let g = &mut pool[i / 75 * 3 + i % 15 / 5];
            for j in 0..32 {
                h[j] = h[j].max(0);
                g[j] += h[j]
            }
            conv[i] = h.map(|x| x.min(32767) as i16);
        }
        for g in &pool {
            for j in 0..64 {
                total[j] += g[j]
            }
        }
        let global = total.map(|v| (v >> 8).clamp(0, 127) as i8);
        let y = self
            .dense::<64, 64>(640, &global)
            .map(|v| (v >> 7).clamp(0, 127) as i8);
        let p = self.dense::<64, 528>(4992, &y);
        let pw: [i16; 512] = std::array::from_fn(|i| p[i].clamp(-32768, 32767) as i16);
        let mut logits = [-1000.; 225];
        let w: [f32; 16] =
            std::array::from_fn(|k| f32::from_bits(word(self.head, 153296 + 4 * k) as u32));
        let count = shortlist.map_or(225, |a| a.len());
        for j in 0..count {
            let i = shortlist.map_or(j, |a| external(a[j]));
            if e.b[pos(i)] != 0 || !e.in_range(pos(i)) {
                continue;
            }
            let mut s = 0.;
            for k in 0..16 {
                let dot = (p[512 + k] << 7) + dot16(&pw[32 * k..32 * k + 32], &conv[i]);
                s += dot.max(0) as f32 * w[k]
            }
            logits[i] = s
        }
        let mut g = [[0i8; 64]; 9];
        for i in 0..9 {
            g[i] = mem.cached(
                self,
                if i == 4 { 2 } else { i % 2 },
                &pool[i].map(|v| (v >> 5).clamp(0, 127) as i8),
            )
        }
        let mut vec = [0i8; 320];
        vec[..64].copy_from_slice(&global);
        for (n, &i) in [0, 1, 3, 4].iter().enumerate() {
            let h = std::array::from_fn(|j| {
                let av = |k: usize| (1 + g[k][j] as i32 + g[k + 1][j] as i32) / 2;
                ((av(i) + av(i + 3) + 1) / 2) as i8
            });
            vec[64 + n * 64..128 + n * 64].copy_from_slice(&mem.cached(self, 3, &h))
        }
        let a = self
            .dense::<320, 64>(127936, &vec)
            .map(|v| (v >> 7).clamp(0, 127) as i8);
        let b = self
            .dense::<64, 64>(148672, &a)
            .map(|v| (v >> 7).clamp(0, 127) as i8);
        let raw = self.dense::<64, 4>(153024, &b);
        let top = raw[0].max(raw[1]).max(raw[2]);
        let v = raw.map(|v| ((v - top) as f32 / 16384.).exp());
        ((v[0] - v[1]) / (v[0] + v[1] + v[2]), logits)
    }
}
thread_local! {static NET:[Network;2]=[Network::new(0),Network::new(1)];}

// Adjacent leaves usually differ at just a few stones. Keep one cache per
// perspective and update only those line descriptors touched by the changes.
// Reused feature vectors are frequent in distant groups during a local fight.
// Check all 64 bytes before reuse; collisions only affect cache efficiency.
#[derive(Clone)]
struct Group {
    tag: usize,
    input: [i8; 64],
    output: [i8; 64],
}
struct Features {
    groups: Vec<Group>,
    board: [u8; 625],
    shape: [[u32; 4]; 625],
    hidden: [[i16; 32]; 625],
    high: [[i16; 32]; 225],
    pool: [[i32; 64]; 9],
    first: bool,
}
const ND: [i32; 4] = [1, 25, -24, 26];
const POWER: [u32; 12] = [1, 3, 9, 27, 81, 243, 729, 2187, 6561, 19683, 59049, 177147];
fn edge_code(l: usize, r: usize) -> u32 {
    if r == 0 {
        if l == 0 {
            return 0;
        }
        return 2 * POWER[11] + (1..l).map(|i| POWER[11 - i]).sum::<u32>();
    }
    let mut z = POWER[11];
    for i in 0..r {
        z += POWER[i]
            * if i < l {
                2
            } else if i + 1 < r {
                1
            } else {
                0
            }
    }
    for i in 0..l {
        z += POWER[10 - i]
            * if i + 1 < r {
                2
            } else if i + 1 < l {
                1
            } else {
                0
            }
    }
    z
}
impl Features {
    fn cached(&mut self, model: &Network, tag: usize, input: &[i8; 64]) -> [i8; 64] {
        let mut h = tag as u64;
        for b in input.chunks_exact(8) {
            h = h.rotate_left(13) ^ u64::from_le_bytes(<[i8;8]>::try_from(b).unwrap().map(|v| v as u8));
        }
        let i = (h.wrapping_mul(0x9e3779b97f4a7c15) >> 53) as usize;
        let g = &mut self.groups[i];
        if g.tag != tag || g.input != *input {
            g.tag = tag;
            g.input = *input;
            g.output = model.star(tag, input);
        }
        g.output
    }
    fn empty(e: &Engine) -> Self {
        let mut shape = [[0; 4]; 625];
        for i in 0..225 {
            let x = pos(i);
            for k in 0..4 {
                let miss = |sign| {
                    (1..=5)
                        .filter(|&j| e.b[offset(x, ND[k], sign * j)] == 3)
                        .count()
                };
                shape[x][k] = edge_code(miss(-1), miss(1));
            }
        }
        Self {
            shape,
            board: [0; 625],
            hidden: [[0; 32]; 625],
            high: [[0; 32]; 225],
            pool: [[0; 64]; 9],
            groups: vec![
                Group {
                    tag: 99,
                    input: [0; 64],
                    output: [0; 64]
                };
                2048
            ],
            first: true,
        }
    }
    fn sync(&mut self, e: &Engine, t: usize, model: &Network) {
        let mut dirty = [self.first; 625];
        self.first = false;
        let digit = |c: u8| {
            if c == 0 {
                0i32
            } else if c as usize == t + 1 {
                1
            } else {
                2
            }
        };
        for i in 0..225 {
            let x = pos(i);
            if e.b[x] == self.board[x] {
                continue;
            }
            let diff = digit(e.b[x]) - digit(self.board[x]);
            self.board[x] = e.b[x];
            for k in 0..4 {
                for j in -5..=5 {
                    let y = offset(x, ND[k], j);
                    if e.b[y] != 3 {
                        self.shape[y][k] = (self.shape[y][k] as i32
                            + diff * POWER[(j + 5) as usize] as i32)
                            as u32;
                        dirty[y] = true;
                    }
                }
            }
        }
        for i in 0..225 {
            let x = pos(i);
            if !dirty[x] {
                continue;
            }
            let v = self.shape[x];
            let [a, b, c, d] = [0, 1, 2, 3].map(|k| {
                let bank = k / 2;
                let j = model.id[442503 * bank + v[k] as usize] as usize;
                &model.map[j + 65536 * bank]
            });
            let h = &mut self.hidden[x];
            let group = &mut self.pool[i / 75 * 3 + i % 15 / 5];
            for j in 0..32 {
                h[j] = (a[j] + b[j] + c[j] + d[j]).max(0)
            }
            for j in 32..64 {
                let new = (a[j] + b[j] + c[j] + d[j]).max(0);
                group[j] += (new - self.high[i][j - 32]) as i32;
                self.high[i][j - 32] = new
            }
        }
    }
}
#[inline(always)]

fn dot16<const N: usize>(weights: &[i16], x: &[i16; N]) -> i32 {
    assert!(weights.len() == N && N % 32 == 0);
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        use std::arch::wasm32::*;
        let mut a = i32x4_splat(0);
        let (mut b, mut c, mut d) = (a, a, a);
        for k in (0..N).step_by(32) {
            // Every vector is within the checked slices, no alignment required.
            let mul = |j: usize| unsafe {
                i32x4_dot_i16x8(
                    v128_load(weights.as_ptr().add(k + j).cast()),
                    v128_load(x.as_ptr().add(k + j).cast()),
                )
            };
            a = i32x4_add(a, mul(0));
            b = i32x4_add(b, mul(8));
            c = i32x4_add(c, mul(16));
            d = i32x4_add(d, mul(24));
        }
        let v = i32x4_add(i32x4_add(a, b), i32x4_add(c, d));
        i32x4_extract_lane::<0>(v)
            + i32x4_extract_lane::<1>(v)
            + i32x4_extract_lane::<2>(v)
            + i32x4_extract_lane::<3>(v)
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    {
        weights
            .iter()
            .zip(x)
            .map(|(&a, &b)| (a as i32) * (b as i32))
            .sum()
    }
}


//! Plasticity's chatbot: a 2-layer integer transformer that answers questions about the pool.
//!
//! Same idea as an earlier project's the earlier chatbot (an INT8 transformer inside a contract, one token per read
//! call), rebuilt for Soroban: int8 weights compiled into the Wasm, int32 biases, a right shift
//! after every projection instead of layer norm, and a 32-entry table of 2^(-d/2) instead of
//! softmax. `training/chat/model.py` is the spec; `tests` checks this crate against vectors it
//! wrote, bit for bit.
//!
//! The engine keeps a key/value cache, so a whole answer costs about one pass over the context.
#![cfg_attr(not(test), no_std)]

mod meta;
pub use meta::{VOCAB, WEIGHTS_SHA256};

pub const D: usize = 48;
pub const H: usize = 2;
pub const HD: usize = 24;
pub const FF: usize = 96;
pub const CTX: usize = 80;
pub const L: usize = 2;
pub const ASH: u32 = 12;

pub const EOS: u32 = 0;
pub const BOS: u32 = 1;
pub const SEP: u32 = 2;
/// Tool tokens: the answer says "[price]", the contract's caller fills in the live value.
pub const TOOL_PRICE: u32 = 4;
pub const TOOL_ORACLE: u32 = 5;
pub const TOOL_TRADES: u32 = 6;
pub const TOOL_STEPS: u32 = 7;

const LUT: [i32; 32] = {
    // floor(65536 * 2^(-d/2)), written out so the contract carries no float maths.
    [65536, 46340, 32768, 23170, 16384, 11585, 8192, 5792, 4096, 2896, 2048, 1448, 1024, 724, 512, 362,
     256, 181, 128, 90, 64, 45, 32, 22, 16, 11, 8, 5, 4, 2, 2, 1]
};

static BLOB: &[u8] = include_bytes!("weights.bin");

// Offsets into BLOB: int8 embeddings [token][D] and [position][D], int8 projections stored
// [out][in], in this order, then int32 LE biases.
const E: usize = 0;
const P: usize = E + VOCAB * D;
const fn lw(l: usize) -> usize { P + CTX * D + l * (4 * D * D + 2 * D * FF) }
const WQ: usize = 0;
const WK: usize = D * D;
const WV: usize = 2 * D * D;
const WO: usize = 3 * D * D;
const WUP: usize = 4 * D * D;
const WDOWN: usize = 4 * D * D + D * FF;
const HEAD: usize = lw(L);
const B0: usize = HEAD + D * VOCAB;
const fn lb(l: usize) -> usize { B0 + 4 * l * (4 * D + FF + D) }
const BQ: usize = 0;
const BK: usize = 4 * D;
const BV: usize = 8 * D;
const BO: usize = 12 * D;
const BUP: usize = 16 * D;
const BDOWN: usize = 16 * D + 4 * FF;
const BHEAD: usize = lb(L);
pub const BLOB_LEN: usize = BHEAD + 4 * VOCAB;

#[inline(always)]
fn w8(off: usize) -> i32 { BLOB[off] as i8 as i32 }
#[inline(always)]
fn b32(off: usize) -> i32 {
    i32::from_le_bytes([BLOB[off], BLOB[off + 1], BLOB[off + 2], BLOB[off + 3]])
}

/// y = x @ W + b. The matrix at `w` is stored one output row at a time ([out][in]), so each
/// output is one contiguous dot product.
fn matvec<const N: usize>(x: &[i32], w: usize, b: usize, out: &mut [i32; N]) {
    let n_in = x.len();
    for (j, o) in out.iter_mut().enumerate() {
        let row = &BLOB[w + j * n_in..w + (j + 1) * n_in];
        let mut acc = b32(b + 4 * j);
        for (xi, wi) in x.iter().zip(row) {
            acc += xi * (*wi as i8 as i32);
        }
        *o = acc;
    }
}

/// The same, for an input that is mostly zeros (the feed-forward block after ReLU): only the
/// non-zero inputs are visited.
fn matvec_sparse<const N: usize>(x: &[i32], w: usize, b: usize, out: &mut [i32; N]) {
    let n_in = x.len();
    let mut idx = [0usize; FF];
    let mut val = [0i32; FF];
    let mut k = 0;
    for (i, &xi) in x.iter().enumerate() {
        if xi != 0 {
            idx[k] = i;
            val[k] = xi;
            k += 1;
        }
    }
    for (j, o) in out.iter_mut().enumerate() {
        let row = &BLOB[w + j * n_in..w + (j + 1) * n_in];
        let mut acc = b32(b + 4 * j);
        for t in 0..k {
            acc += val[t] * (row[idx[t]] as i8 as i32);
        }
        *o = acc;
    }
}

/// The smallest right shift that brings max |v| to 127 or less, then clip.
fn shift_to_127(v: &mut [i32]) {
    let mut amax: i32 = 0;
    for &x in v.iter() {
        let a = x.wrapping_abs();
        if a > amax {
            amax = a;
        }
    }
    let mut s = 0;
    while (amax >> s) > 127 {
        s += 1;
    }
    for x in v.iter_mut() {
        *x = (*x >> s).clamp(-127, 127);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Empty,
    TooLong,
    BadToken,
}

/// One conversation's state: cached keys and values for every position seen so far.
pub struct Engine {
    n: usize,
    k: [[[i8; D]; CTX]; L],
    v: [[[i8; D]; CTX]; L],
    last: [i32; D],
}

impl Default for Engine {
    fn default() -> Self { Self::new() }
}

impl Engine {
    pub const fn new() -> Self {
        Engine { n: 0, k: [[[0; D]; CTX]; L], v: [[[0; D]; CTX]; L], last: [0; D] }
    }

    pub fn len(&self) -> usize { self.n }
    pub fn is_empty(&self) -> bool { self.n == 0 }

    /// Feed one token. `need_out` is false for prompt tokens whose output nobody reads: the last
    /// layer then only stores their keys and values, as the spec does.
    pub fn push(&mut self, tok: u32, need_out: bool) -> Result<(), Error> {
        if tok as usize >= VOCAB {
            return Err(Error::BadToken);
        }
        if self.n >= CTX {
            return Err(Error::TooLong);
        }
        let i = self.n;
        let mut x = [0i32; D];
        for c in 0..D {
            x[c] = (w8(E + tok as usize * D + c) + w8(P + i * D + c)).clamp(-127, 127);
        }
        for l in 0..L {
            let (w, b) = (lw(l), lb(l));
            let mut k = [0i32; D];
            let mut v = [0i32; D];
            matvec(&x, w + WK, b + BK, &mut k);
            shift_to_127(&mut k);
            matvec(&x, w + WV, b + BV, &mut v);
            shift_to_127(&mut v);
            for c in 0..D {
                self.k[l][i][c] = k[c] as i8;
                self.v[l][i][c] = v[c] as i8;
            }
            if l == L - 1 && !need_out {
                break;
            }
            let mut q = [0i32; D];
            matvec(&x, w + WQ, b + BQ, &mut q);
            shift_to_127(&mut q);
            let mut z = [0i32; D];
            let mut s = [0i32; CTX];
            for h in 0..H {
                let o = h * HD;
                let qh = &q[o..o + HD];
                let mut m = i32::MIN;
                for j in 0..=i {
                    // |q|, |k| <= 127 over 24 dims: at most 387,096, fits i32
                    let kh = &self.k[l][j][o..o + HD];
                    let mut dot = 0i32;
                    for (a, b) in qh.iter().zip(kh) {
                        dot += a * (*b as i32);
                    }
                    s[j] = dot;
                    if dot > m {
                        m = dot;
                    }
                }
                // weights <= 65,536 and |v| <= 127 over at most 80 keys: under 2^31
                let mut den = 0i32;
                let mut num = [0i32; HD];
                for j in 0..=i {
                    let d = (m - s[j]) >> ASH;
                    if d >= 32 {
                        continue;
                    }
                    let wt = LUT[d as usize];
                    den += wt;
                    let vh = &self.v[l][j][o..o + HD];
                    for (n, v) in num.iter_mut().zip(vh) {
                        *n += wt * (*v as i32);
                    }
                }
                for c in 0..HD {
                    z[o + c] = num[c].div_euclid(den);
                }
            }
            let mut a = [0i32; D];
            matvec(&z, w + WO, b + BO, &mut a);
            shift_to_127(&mut a);
            let mut r = [0i32; D];
            for c in 0..D {
                r[c] = (x[c] + a[c]).clamp(-127, 127);
            }
            let mut hdn = [0i32; FF];
            matvec(&r, w + WUP, b + BUP, &mut hdn);
            for t in hdn.iter_mut() {
                if *t < 0 {
                    *t = 0;
                }
            }
            shift_to_127(&mut hdn);
            let mut dn = [0i32; D];
            matvec_sparse(&hdn, w + WDOWN, b + BDOWN, &mut dn);
            shift_to_127(&mut dn);
            for c in 0..D {
                x[c] = (r[c] + dn[c]).clamp(-127, 127);
            }
        }
        if need_out {
            self.last = x;
        }
        self.n += 1;
        Ok(())
    }

    /// The most likely next token after the last token pushed with `need_out`, and its logit.
    /// Ties go to the lowest id.
    pub fn predict(&self) -> (u32, i32) {
        let mut best = (0u32, i32::MIN);
        for t in 0..VOCAB {
            let row = &BLOB[HEAD + t * D..HEAD + (t + 1) * D];
            let mut acc = b32(BHEAD + 4 * t);
            for (x, w) in self.last.iter().zip(row) {
                acc += x * (*w as i8 as i32);
            }
            if acc > best.1 {
                best = (t as u32, acc);
            }
        }
        best
    }
}

/// The next token after `history` (token ids), and its logit.
pub fn next_token(history: &[u32]) -> Result<(u32, i32), Error> {
    if history.is_empty() {
        return Err(Error::Empty);
    }
    if history.len() > CTX {
        return Err(Error::TooLong);
    }
    let mut e = Engine::new();
    let n = history.len();
    for (i, &t) in history.iter().enumerate() {
        e.push(t, i == n - 1)?;
    }
    Ok(e.predict())
}

/// Generate after `history` until EOS, `max_new` tokens, or a full context. Writes the tokens
/// into `out` and returns how many, and why it stopped: 0 EOS, 1 context full, 2 max tokens.
pub fn reply(history: &[u32], max_new: usize, out: &mut [u32]) -> Result<(usize, u8), Error> {
    if history.is_empty() {
        return Err(Error::Empty);
    }
    if history.len() > CTX {
        return Err(Error::TooLong);
    }
    let mut e = Engine::new();
    let n = history.len();
    for (i, &t) in history.iter().enumerate() {
        e.push(t, i == n - 1)?;
    }
    let max_new = max_new.min(out.len());
    let mut k = 0;
    loop {
        if k >= max_new {
            return Ok((k, 2));
        }
        if e.len() >= CTX {
            return Ok((k, 1));
        }
        let (t, _) = e.predict();
        if t == EOS {
            return Ok((k, 0));
        }
        out[k] = t;
        k += 1;
        e.push(t, true)?;
    }
}

#[cfg(test)]
mod golden;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blob_is_the_expected_size() {
        assert_eq!(BLOB.len(), BLOB_LEN);
    }

    #[test]
    fn next_token_matches_the_spec() {
        for (h, tok, logit) in golden::NEXT {
            assert_eq!(next_token(h).unwrap(), (*tok, *logit), "history {:?}", h);
        }
    }

    #[test]
    fn replies_match_the_spec() {
        let mut out = [0u32; CTX];
        for (h, want) in golden::REPLIES {
            let (n, _) = reply(h, CTX, &mut out).unwrap();
            assert_eq!(&out[..n], *want, "history {:?}", h);
        }
    }

    #[test]
    fn bad_histories_are_refused() {
        assert_eq!(next_token(&[]), Err(Error::Empty));
        assert_eq!(next_token(&[BOS, VOCAB as u32]), Err(Error::BadToken));
        assert_eq!(next_token(&[BOS; CTX + 1]), Err(Error::TooLong));
    }
}

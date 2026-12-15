//! Deterministic pseudo-random numbers for reproducible seed data.
//!
//! This is **not** a cryptographic generator. Security-sensitive randomness
//! (session tokens, salts, nonces, MFA secrets) comes from the operating system
//! via `getrandom` in `orbital-security`.
//!
//! The algorithm is SplitMix64 (Steele, Lea & Flood, 2014). It is implemented
//! here rather than taken from a library so that seeded data stays identical
//! across dependency upgrades.

/// SplitMix64 generator.
#[derive(Clone, Debug)]
pub struct DeterministicRng {
    state: u64,
}

impl DeterministicRng {
    /// Creates a generator from a seed.
    pub const fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    /// Next 64 random bits.
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform float in `[0, 1)` with 53 bits of precision.
    pub fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 * (1.0 / (1_u64 << 53) as f64)
    }

    /// Uniform integer in `[0, n)` using Lemire's multiply-shift reduction
    /// (bias below 2^-40 for the small `n` used in seeding). Returns 0 when `n == 0`.
    pub fn below(&mut self, n: u64) -> u64 {
        if n == 0 {
            return 0;
        }
        ((u128::from(self.next_u64()) * u128::from(n)) >> 64) as u64
    }

    /// Uniform integer in `[low, high]` (bounds are swapped if reversed).
    pub fn range_inclusive(&mut self, low: i64, high: i64) -> i64 {
        let (lo, hi) = if low <= high {
            (low, high)
        } else {
            (high, low)
        };
        let span = (hi as i128 - lo as i128 + 1) as u64;
        lo + self.below(span) as i64
    }

    /// True with probability `p` (clamped to `[0, 1]`).
    pub fn chance(&mut self, p: f64) -> bool {
        self.next_f64() < p.clamp(0.0, 1.0)
    }

    /// A uniformly chosen element, or `None` for an empty slice.
    pub fn pick<'a, T>(&mut self, items: &'a [T]) -> Option<&'a T> {
        if items.is_empty() {
            None
        } else {
            items.get(self.below(items.len() as u64) as usize)
        }
    }

    /// Derives an independent child stream labelled by `label`, so that adding
    /// draws in one part of the seed does not perturb another part.
    pub fn fork(&mut self, label: &str) -> Self {
        Self::new(self.next_u64() ^ fnv1a(label.as_bytes()))
    }
}

/// 64-bit FNV-1a hash (used only to mix labels into seeds).
pub fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, b| {
        (hash ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01B3)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_splitmix64_reference_output() {
        // Reference: first output of SplitMix64 seeded with 0 is 0xE220A8397B1DCDAF
        // (as produced by the published C reference implementation).
        let mut rng = DeterministicRng::new(0);
        assert_eq!(rng.next_u64(), 0xE220_A839_7B1D_CDAF);
    }

    #[test]
    fn deterministic_and_bounded() {
        let mut a = DeterministicRng::new(42);
        let mut b = DeterministicRng::new(42);
        for _ in 0..1000 {
            assert_eq!(a.next_u64(), b.next_u64());
            let x = a.range_inclusive(-3, 7);
            assert_eq!(x, b.range_inclusive(-3, 7));
            assert!((-3..=7).contains(&x));
            let f = a.next_f64();
            assert_eq!(f, b.next_f64());
            assert!((0.0..1.0).contains(&f));
        }
        assert_eq!(a.below(0), 0);
        assert!(a.pick::<u8>(&[]).is_none());
    }

    #[test]
    fn roughly_uniform() {
        let mut rng = DeterministicRng::new(7);
        let mut counts = [0_u32; 10];
        for _ in 0..100_000 {
            counts[rng.below(10) as usize] += 1;
        }
        for c in counts {
            assert!(
                (9_000..11_000).contains(&c),
                "bucket count {c} not near 10,000"
            );
        }
    }

    #[test]
    fn forks_are_independent_but_reproducible() {
        let mut parent1 = DeterministicRng::new(1);
        let mut parent2 = DeterministicRng::new(1);
        let mut c1 = parent1.fork("employees");
        let mut c2 = parent2.fork("employees");
        assert_eq!(c1.next_u64(), c2.next_u64());
        let mut parent3 = DeterministicRng::new(1);
        let mut c3 = parent3.fork("budgets");
        assert_ne!(
            c3.next_u64(),
            DeterministicRng::new(1).fork("employees").next_u64()
        );
    }
}

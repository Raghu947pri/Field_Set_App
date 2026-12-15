//! Criterion benchmarks for the propulsion models.
// `criterion_group!` generates public functions that cannot carry doc comments.
#![allow(missing_docs)]

use std::hint::black_box;

use criterion::{Criterion, criterion_group, criterion_main};
use orbital_propulsion::examples::{olv_1, omv_2};
use orbital_propulsion::{analyse_vehicle, max_payload_for_delta_v_kg};

fn staging(c: &mut Criterion) {
    let olv = olv_1();
    let omv = omv_2();
    c.bench_function("analyse_olv_1", |b| {
        b.iter(|| analyse_vehicle(black_box(&olv)))
    });
    c.bench_function("analyse_omv_2", |b| {
        b.iter(|| analyse_vehicle(black_box(&omv)))
    });
    c.bench_function("max_payload_olv_1_9500", |b| {
        b.iter(|| max_payload_for_delta_v_kg(black_box(&olv), black_box(9_500.0)))
    });
}

criterion_group!(benches, staging);
criterion_main!(benches);

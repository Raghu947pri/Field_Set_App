//! Criterion benchmarks for the orbital mechanics models.
// `criterion_group!` generates public functions that cannot carry doc comments.
#![allow(missing_docs)]

use std::hint::black_box;

use criterion::{Criterion, criterion_group, criterion_main};
use orbital_mechanics::{
    EARTH, ForceModel, IntegratorChoice, KeplerianElements, PropagationRequest, elements_to_state,
    hohmann_transfer, orbital_period_s, propagate, solve_kepler_elliptic, state_to_elements,
};

fn leo() -> KeplerianElements {
    KeplerianElements {
        semi_major_axis_m: 7_000_000.0,
        eccentricity: 0.001,
        inclination_rad: 51.6_f64.to_radians(),
        raan_rad: 0.4,
        arg_periapsis_rad: 0.2,
        true_anomaly_rad: 0.1,
    }
}

fn kepler(c: &mut Criterion) {
    c.bench_function("kepler_solve_e0.7", |b| {
        b.iter(|| solve_kepler_elliptic(black_box(2.5), black_box(0.7)))
    });
}

fn conversions(c: &mut Criterion) {
    let el = leo();
    let state = elements_to_state(&el, EARTH.mu_m3_s2).expect("valid elements");
    c.bench_function("elements_to_state", |b| {
        b.iter(|| elements_to_state(black_box(&el), EARTH.mu_m3_s2))
    });
    c.bench_function("state_to_elements", |b| {
        b.iter(|| state_to_elements(black_box(&state), EARTH.mu_m3_s2))
    });
    c.bench_function("hohmann_leo_geo", |b| {
        b.iter(|| {
            hohmann_transfer(
                black_box(6_678_137.0),
                black_box(42_164_137.0),
                EARTH.mu_m3_s2,
            )
        })
    });
}

fn propagation(c: &mut Criterion) {
    let state = elements_to_state(&leo(), EARTH.mu_m3_s2).expect("valid elements");
    let period = orbital_period_s(7_000_000.0, EARTH.mu_m3_s2).expect("valid orbit");
    let request = |force_model, integrator| PropagationRequest {
        initial: state,
        body: EARTH,
        force_model,
        integrator,
        duration_s: period,
        output_step_s: 60.0,
    };
    let rk4 = IntegratorChoice::Rk4 { step_s: 10.0 };
    let dopri = IntegratorChoice::DormandPrince45 {
        rel_tol: 1e-10,
        abs_tol: 1e-4,
    };
    c.bench_function("propagate_one_leo_orbit_rk4_two_body", |b| {
        b.iter(|| propagate(black_box(&request(ForceModel::TwoBody, rk4))))
    });
    c.bench_function("propagate_one_leo_orbit_dopri45_two_body", |b| {
        b.iter(|| propagate(black_box(&request(ForceModel::TwoBody, dopri))))
    });
    c.bench_function("propagate_one_leo_orbit_dopri45_j2", |b| {
        b.iter(|| propagate(black_box(&request(ForceModel::TwoBodyJ2, dopri))))
    });
}

criterion_group!(benches, kepler, conversions, propagation);
criterion_main!(benches);

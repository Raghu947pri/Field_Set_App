"""Multizone airflow (pressurisation) network - the method used by NIST CONTAM-type
models (AIRFLOW_NETWORK), solved here with Newton-Raphson.

Each space i is a node with an unknown pressure p_i (Pa, relative to outdoors) or a
fixed pressure. Each leakage path or opening is a link with the power law

    Q = C * sign(dp) * |dp|^n,     dp = p_a - p_b,  Q > 0 flows from a to b

(n = 0.5 for orifice-like openings and open doors, n ~ 0.65 for cracks). Mass
balance at every free node:  supply_i - exhaust_i - sum(outflows) + sum(inflows) = 0.
Below a small |dp| the law is linearised (as CONTAM does) so the Jacobian stays finite.

SIMPLIFIED: steady state per evaluation, constant air density, no stack or wind
pressures, flows in m3/s.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

from .constants import AIR_DENSITY_KG_M3

DP_LINEAR = 0.01  # Pa, below this the power law is linearised


@dataclass
class Link:
    a: int
    b: int
    c: float  # flow coefficient, m3/s / Pa^n
    n: float  # flow exponent


def flow_coefficient(area_m2: float, n: float = 0.5, cd: float = 0.61, dp_ref: float = 4.0,
                     rho: float = AIR_DENSITY_KG_M3) -> float:
    """Coefficient C of Q = C dp^n for an effective leakage area defined at dp_ref:
    Q(dp_ref) = cd * A * sqrt(2 dp_ref / rho). For n = 0.5 this is the orifice equation."""
    q_ref = cd * area_m2 * math.sqrt(2.0 * dp_ref / rho)
    return q_ref / dp_ref**n


def link_flow(link: Link, dp: float) -> float:
    if abs(dp) < DP_LINEAR:
        return link.c * DP_LINEAR ** (link.n - 1.0) * dp
    return math.copysign(link.c * abs(dp) ** link.n, dp)


def _link_slope(link: Link, dp: float) -> float:
    adp = max(abs(dp), DP_LINEAR)
    if abs(dp) < DP_LINEAR:
        return link.c * DP_LINEAR ** (link.n - 1.0)
    return link.n * link.c * adp ** (link.n - 1.0)


def _solve_linear(a: list[list[float]], b: list[float]) -> list[float]:
    """Gaussian elimination with partial pivoting (small dense systems)."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(m[r][col]))
        if abs(m[piv][col]) < 1e-15:
            raise ValueError("singular airflow network (a node has no flow path)")
        m[col], m[piv] = m[piv], m[col]
        for r in range(col + 1, n):
            f = m[r][col] / m[col][col]
            if f:
                for k in range(col, n + 1):
                    m[r][k] -= f * m[col][k]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        x[r] = (m[r][n] - sum(m[r][k] * x[k] for k in range(r + 1, n))) / m[r][r]
    return x


@dataclass
class NetworkSolution:
    pressures: list[float]
    flows: list[float]
    residual: float
    iterations: int


def solve_network(n_nodes: int, links: Sequence[Link], net_supply: Sequence[float], fixed: dict[int, float],
                  initial: Sequence[float] | None = None, tol: float = 1e-8, max_iter: int = 80) -> NetworkSolution:
    """Solve node pressures. ``net_supply[i]`` = mechanical supply - exhaust (m3/s) at node i."""
    p = list(initial) if initial is not None else [0.0] * n_nodes
    for i, val in fixed.items():
        p[i] = val
    free = [i for i in range(n_nodes) if i not in fixed]
    index = {node: k for k, node in enumerate(free)}
    residual = math.inf
    it = 0
    for it in range(1, max_iter + 1):
        f = [net_supply[i] for i in free]
        jac = [[0.0] * len(free) for _ in free]
        for link in links:
            dp = p[link.a] - p[link.b]
            q = link_flow(link, dp)
            g = _link_slope(link, dp)
            ia, ib = index.get(link.a), index.get(link.b)
            if ia is not None:
                f[ia] -= q
                jac[ia][ia] -= g
                if ib is not None:
                    jac[ia][ib] += g
            if ib is not None:
                f[ib] += q
                jac[ib][ib] -= g
                if ia is not None:
                    jac[ib][ia] += g
        residual = max((abs(v) for v in f), default=0.0)
        if residual < tol:
            break
        step = _solve_linear(jac, [-v for v in f])
        biggest = max((abs(s) for s in step), default=0.0)
        scale = 1.0 if biggest < 50.0 else 50.0 / biggest  # damping for robustness
        for node, s in zip(free, step):
            p[node] += scale * s
    flows = [link_flow(link, p[link.a] - p[link.b]) for link in links]
    return NetworkSolution(p, flows, residual, it)

"""Performance-critical raster kernels (Numba-compiled).

All kernels operate on *flattened* row-major grids (``idx = row * ncols + col``,
row 0 = north) with square cells and 8-connectivity (D8).  Keeping the kernels
free of Python objects makes them straightforward to port to the C++
simulation core later (see docs/architecture/01-system-architecture.md, ADR-0003).

Conventions
-----------
* ``valid``  - cells that are part of the computational domain (not NoData).
* ``seeds``  - valid cells where water leaves the domain (sea, open boundaries,
  edges of a real DEM).  Seeds have no receiver (``rec[i] == i``).
* ``rec``    - D8 receiver (steepest-descent downstream neighbour) of each cell.
* ``order``  - topological order of valid cells, *downstream first*
  (every receiver precedes its donors).  Iterate it forwards to propagate
  information downstream->upstream and backwards for upstream->downstream
  accumulation.
"""
from __future__ import annotations

import math

import numpy as np
from numba import njit

# D8 neighbour offsets in ESRI order: E, SE, S, SW, W, NW, N, NE.
# Even indices are cardinal neighbours (distance dx), odd ones diagonal (dx*sqrt2).
DR = np.array([0, 1, 1, 1, 0, -1, -1, -1], dtype=np.int64)
DC = np.array([1, 1, 0, -1, -1, -1, 0, 1], dtype=np.int64)
ESRI_CODES = np.array([1, 2, 4, 8, 16, 32, 64, 128], dtype=np.uint8)


# ---------------------------------------------------------------------------
# Binary min-heap keyed on (elevation, insertion sequence) for deterministic
# tie-breaking (FIFO among equal keys).
# ---------------------------------------------------------------------------
@njit(cache=True, inline="always")
def _less(keys, seqs, a, b):
    return keys[a] < keys[b] or (keys[a] == keys[b] and seqs[a] < seqs[b])


@njit(cache=True)
def _heap_push(keys, seqs, vals, size, key, seq, val):
    i = size
    keys[i] = key
    seqs[i] = seq
    vals[i] = val
    while i > 0:
        p = (i - 1) >> 1
        if _less(keys, seqs, p, i):
            break
        keys[i], keys[p] = keys[p], keys[i]
        seqs[i], seqs[p] = seqs[p], seqs[i]
        vals[i], vals[p] = vals[p], vals[i]
        i = p
    return size + 1


@njit(cache=True)
def _heap_pop(keys, seqs, vals, size):
    top = vals[0]
    size -= 1
    if size > 0:
        keys[0] = keys[size]
        seqs[0] = seqs[size]
        vals[0] = vals[size]
        i = 0
        while True:
            left = 2 * i + 1
            if left >= size:
                break
            small = left
            right = left + 1
            if right < size and _less(keys, seqs, right, left):
                small = right
            if _less(keys, seqs, i, small):
                break
            keys[i], keys[small] = keys[small], keys[i]
            seqs[i], seqs[small] = seqs[small], seqs[i]
            vals[i], vals[small] = vals[small], vals[i]
            i = small
    return top, size


# ---------------------------------------------------------------------------
# Depression handling: Priority-Flood (Barnes, Lehman & Mulla, 2014)
# ---------------------------------------------------------------------------
@njit(cache=True)
def priority_flood(z, valid, seeds, nrows, ncols, epsilon):
    """Fill depressions so every valid cell can drain to a seed.

    Parameters
    ----------
    epsilon : bool
        ``False`` -> classic Priority-Flood: depressions become exactly flat at
        their spill elevation (used to measure lakes).
        ``True``  -> Priority-Flood+epsilon: filled areas receive a minimal
        strictly increasing gradient (``nextafter``) so that every non-seed
        cell has a strictly lower neighbour (used for flow routing).

    Returns the filled elevation array (input is not modified).
    """
    n = nrows * ncols
    out = z.copy()
    closed = np.zeros(n, dtype=np.bool_)
    keys = np.empty(n, dtype=np.float64)
    seqs = np.empty(n, dtype=np.int64)
    vals = np.empty(n, dtype=np.int64)
    pit = np.empty(n, dtype=np.int64)
    size = 0
    seq = 0
    ph = 0  # pit queue head
    pt = 0  # pit queue tail
    for i in range(n):
        if not valid[i]:
            closed[i] = True
        elif seeds[i]:
            closed[i] = True
            size = _heap_push(keys, seqs, vals, size, out[i], seq, i)
            seq += 1
    while size > 0 or ph < pt:
        if ph < pt and size > 0 and keys[0] == out[pit[ph]]:
            c, size = _heap_pop(keys, seqs, vals, size)
        elif ph < pt:
            c = pit[ph]
            ph += 1
        else:
            c, size = _heap_pop(keys, seqs, vals, size)
        zc = out[c]
        zlim = np.nextafter(zc, np.inf) if epsilon else zc
        r = c // ncols
        col = c - r * ncols
        for d in range(8):
            rr = r + DR[d]
            cc = col + DC[d]
            if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols:
                continue
            nb = rr * ncols + cc
            if closed[nb]:
                continue
            closed[nb] = True
            if out[nb] <= zlim:
                out[nb] = zlim
                pit[pt] = nb
                pt += 1
            else:
                size = _heap_push(keys, seqs, vals, size, out[nb], seq, nb)
                seq += 1
    return out


# ---------------------------------------------------------------------------
# Flow routing
# ---------------------------------------------------------------------------
@njit(cache=True)
def d8_receivers(zf, valid, seeds, nrows, ncols, dx):
    """Steepest-descent (D8) receivers on a (conditioned) surface.

    Returns ``rec`` (receiver index, self for outlets/pits), ``dist`` (distance
    to the receiver in metres, 0 for outlets) and ``code`` (ESRI D8 code,
    0 for outlets).
    """
    n = nrows * ncols
    rec = np.arange(n)
    dist = np.zeros(n, dtype=np.float64)
    code = np.zeros(n, dtype=np.uint8)
    diag = dx * math.sqrt(2.0)
    for i in range(n):
        if not valid[i] or seeds[i]:
            continue
        r = i // ncols
        c = i - r * ncols
        best = 0.0
        bi = i
        bd = 0.0
        bk = 0
        for d in range(8):
            rr = r + DR[d]
            cc = c + DC[d]
            if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols:
                continue
            nb = rr * ncols + cc
            if not valid[nb]:
                continue
            dd = dx if (d & 1) == 0 else diag
            s = (zf[i] - zf[nb]) / dd
            if s > best:
                best = s
                bi = nb
                bd = dd
                bk = d
        rec[i] = bi
        if bi != i:
            dist[i] = bd
            code[i] = ESRI_CODES[bk]
    return rec, dist, code


def topological_order(zf: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Valid cells sorted by ascending conditioned elevation (downstream first).

    Because every receiver is *strictly* lower than its donor, ascending
    elevation is a valid topological order of the D8 flow graph.
    """
    idx = np.flatnonzero(valid)
    return idx[np.argsort(zf[idx], kind="stable")]


@njit(cache=True)
def accumulate(order, rec, weights):
    """Sum ``weights`` downstream along the flow graph (e.g. drainage area)."""
    acc = weights.copy()
    for k in range(order.size - 1, -1, -1):
        i = order[k]
        r = rec[i]
        if r != i:
            acc[r] += acc[i]
    return acc


@njit(cache=True)
def propagate_labels_down(order, rec, labels):
    """Give every unlabelled (<0) cell the label of its receiver.

    Used for basin membership (label outlets), link catchments (label stream
    cells) and pour-point delineation.
    """
    out = labels.copy()
    for k in range(order.size):
        i = order[k]
        if out[i] < 0:
            r = rec[i]
            if r != i:
                out[i] = out[r]
    return out


@njit(cache=True)
def propagate_values_down(order, rec, values, is_source):
    """Copy ``values`` from the nearest downstream cell where ``is_source``.

    Example: elevation of the drainage cell a hillslope cell drains to (HAND).
    Cells that never reach a source get NaN.
    """
    out = np.full(values.size, np.nan)
    for k in range(order.size):
        i = order[k]
        if is_source[i]:
            out[i] = values[i]
        else:
            r = rec[i]
            if r != i:
                out[i] = out[r]
    return out


@njit(cache=True)
def downstream_distance(order, rec, dist, is_target):
    """Flow-path distance (m) from each cell to the first downstream target cell."""
    out = np.full(rec.size, np.nan)
    for k in range(order.size):
        i = order[k]
        if is_target[i]:
            out[i] = 0.0
        else:
            r = rec[i]
            if r != i and not np.isnan(out[r]):
                out[i] = out[r] + dist[i]
    return out


@njit(cache=True)
def longest_upstream_length(order, rec, dist):
    """Length (m) of the longest flow path ending at each cell (Hack's L)."""
    lup = np.zeros(rec.size, dtype=np.float64)
    for k in range(order.size - 1, -1, -1):
        i = order[k]
        r = rec[i]
        if r != i:
            cand = lup[i] + dist[i]
            if cand > lup[r]:
                lup[r] = cand
    return lup


# ---------------------------------------------------------------------------
# Landscape evolution: stream-power incision (Braun & Willett, 2013)
# ---------------------------------------------------------------------------
@njit(cache=True)
def stream_power_implicit(z, order, rec, dist, area, kf, m, uplift, dt, fixed):
    """One implicit O(N) step of dz/dt = U - K A^m S  (n = 1), in place.

    Unconditionally stable (Braun & Willett, 2013, Geomorphology 180-181).
    Cells processed downstream-first so the receiver elevation is already at
    the new time level.
    """
    for k in range(order.size):
        i = order[k]
        if fixed[i]:
            continue
        r = rec[i]
        if r == i:
            z[i] += uplift[i] * dt
            continue
        f = kf[i] * dt * area[i] ** m / dist[i]
        z[i] = (z[i] + uplift[i] * dt + f * z[r]) / (1.0 + f)


@njit(cache=True)
def limit_slopes(z, order, rec, dist, s_crit, fixed):
    """Threshold-hillslope limiter: slope to receiver never exceeds ``s_crit``.

    Approximates landsliding in rapidly uplifting ranges, where hillslopes sit
    at a critical angle (Burbank et al., 1996; Montgomery, 2001).
    """
    for k in range(order.size):
        i = order[k]
        if fixed[i]:
            continue
        r = rec[i]
        if r == i:
            continue
        zmax = z[r] + s_crit * dist[i]
        if z[i] > zmax:
            z[i] = zmax


@njit(cache=True)
def diffuse_explicit(z, valid, fixed, nrows, ncols, kd, dt, dx):
    """Linear hillslope diffusion (dz/dt = D lap z), explicit with sub-steps.

    Zero-flux across invalid cells and grid edges; ``fixed`` cells unchanged.
    """
    lim = 0.2 * dx * dx / max(kd, 1e-30)
    nsub = int(math.ceil(dt / lim)) if dt > lim else 1
    h = dt / nsub
    coef = kd * h / (dx * dx)
    n = nrows * ncols
    tmp = np.empty(n, dtype=np.float64)
    for _ in range(nsub):
        for i in range(n):
            tmp[i] = z[i]
        for i in range(n):
            if not valid[i] or fixed[i]:
                continue
            r = i // ncols
            c = i - r * ncols
            lap = 0.0
            for d in range(0, 8, 2):
                rr = r + DR[d]
                cc = c + DC[d]
                if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols:
                    continue
                nb = rr * ncols + cc
                if not valid[nb]:
                    continue
                lap += tmp[nb] - tmp[i]
            z[i] = tmp[i] + coef * lap


# ---------------------------------------------------------------------------
# Stream network topology
# ---------------------------------------------------------------------------
@njit(cache=True)
def stream_donor_count(order, rec, stream):
    """Number of stream cells draining directly into each stream cell."""
    ndon = np.zeros(rec.size, dtype=np.int64)
    for k in range(order.size):
        i = order[k]
        if stream[i]:
            r = rec[i]
            if r != i and stream[r]:
                ndon[r] += 1
    return ndon


@njit(cache=True)
def strahler_shreve(order, rec, stream):
    """Strahler order and Shreve magnitude of every stream cell (0 elsewhere)."""
    n = rec.size
    strahler = np.zeros(n, dtype=np.int64)
    shreve = np.zeros(n, dtype=np.int64)
    maxo = np.zeros(n, dtype=np.int64)
    cnt = np.zeros(n, dtype=np.int64)
    for k in range(order.size - 1, -1, -1):
        i = order[k]
        if not stream[i]:
            continue
        if maxo[i] == 0:
            o = 1
        elif cnt[i] >= 2:
            o = maxo[i] + 1
        else:
            o = maxo[i]
        strahler[i] = o
        if shreve[i] == 0:
            shreve[i] = 1
        r = rec[i]
        if r != i and stream[r]:
            if o > maxo[r]:
                maxo[r] = o
                cnt[r] = 1
            elif o == maxo[r]:
                cnt[r] += 1
            shreve[r] += shreve[i]
    return strahler, shreve


@njit(cache=True)
def label_links(order, rec, stream, ndon):
    """Split the stream network into links.

    A link starts at a source (no stream donors) or a junction (>= 2 stream
    donors) and runs downstream through single-donor cells.  Returns per-cell
    link ids (-1 off-network), the head cell of every link and the number of
    links.  Link ids are assigned upstream-first.
    """
    n = rec.size
    link = np.full(n, -1, dtype=np.int64)
    head = np.empty(n, dtype=np.int64)
    nlinks = 0
    for k in range(order.size - 1, -1, -1):
        i = order[k]
        if not stream[i]:
            continue
        if link[i] < 0:
            link[i] = nlinks
            head[nlinks] = i
            nlinks += 1
        r = rec[i]
        if r != i and stream[r] and ndon[r] == 1:
            link[r] = link[i]
    return link, head[:nlinks].copy(), nlinks


@njit(cache=True)
def link_cells_csr(order, link, nlinks):
    """Cells of every link ordered upstream -> downstream (CSR layout)."""
    counts = np.zeros(nlinks + 1, dtype=np.int64)
    for k in range(order.size):
        lk = link[order[k]]
        if lk >= 0:
            counts[lk + 1] += 1
    ptr = np.cumsum(counts)
    fill = ptr[:-1].copy()
    cells = np.empty(ptr[-1], dtype=np.int64)
    for k in range(order.size - 1, -1, -1):
        i = order[k]
        lk = link[i]
        if lk >= 0:
            cells[fill[lk]] = i
            fill[lk] += 1
    return ptr, cells


# ---------------------------------------------------------------------------
# Glacier mass-balance routing (steady-state extent along flow paths)
# ---------------------------------------------------------------------------
@njit(cache=True)
def route_ice(order, rec, balance, cellsize, accum_ok, width_coef, width_max):
    """Route surface mass balance downslope to find steady-state glacier extent.

    ``balance`` is the specific surface mass balance (m w.e. / yr).  Snow that
    falls on rock walls too steep to hold ice (``accum_ok`` False) is passed
    downslope (avalanche nourishment) without glacierising the wall.  Any cell
    receiving ice from upstream is glacierised (icefalls included) while the
    cumulative upstream mass balance stays positive.  Below the ELA a tongue
    is wider than one cell: its ablating width scales with the ice flux,
    W = width_coef * sqrt(Q), clipped to [cellsize, width_max].
    Returns (glacier mask, outgoing ice flux in m^3 w.e./yr, tongue width in m).
    """
    n = rec.size
    qin = np.zeros(n, dtype=np.float64)
    qout = np.zeros(n, dtype=np.float64)
    width = np.zeros(n, dtype=np.float64)
    glacier = np.zeros(n, dtype=np.bool_)
    area = cellsize * cellsize
    for k in range(order.size - 1, -1, -1):
        i = order[k]
        bi = balance[i]
        if qin[i] > 0.0:
            glacier[i] = True
            if bi < 0.0:
                w = width_coef * math.sqrt(qin[i])
                w = min(max(w, cellsize), width_max)
                width[i] = w
                q = qin[i] + bi * w * cellsize
            else:
                width[i] = cellsize
                q = qin[i] + bi * area
            qout[i] = q if q > 0.0 else 0.0
        elif bi > 0.0:
            qout[i] = bi * area
            if accum_ok[i]:
                glacier[i] = True
                width[i] = cellsize
        r = rec[i]
        if r != i and qout[i] > 0.0:
            qin[r] += qout[i]
    return glacier, qout, width

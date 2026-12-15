"""River network topology and watershed partitioning.

Produces the *topological skeleton* of the river system: links (reaches
between confluences), nodes (sources, confluences, outlets), Strahler order,
Shreve magnitude, link catchments and hierarchical Pfafstetter sub-basin codes
(Verdin & Verdin, 1999).  Channel geometry, cross-sections and the hydraulic
reach graph are built on top of this skeleton in Phase 2.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from . import kernels as K
from .routing import FlowRouting

NODE_SOURCE, NODE_CONFLUENCE, NODE_OUTLET = 1, 2, 3
NODE_TYPES = {NODE_SOURCE: "source", NODE_CONFLUENCE: "confluence", NODE_OUTLET: "outlet"}


@dataclass
class StreamNetwork:
    threshold_m2: float
    stream: np.ndarray  # 2-D bool
    link_of_cell: np.ndarray  # 2-D int, -1 off-network
    strahler: np.ndarray  # 2-D int
    shreve: np.ndarray  # 2-D int
    link_catchment: np.ndarray  # 2-D int: link whose catchment the cell belongs to (-1 none)
    links: dict  # column name -> 1-D array (one row per link)
    link_cells_ptr: np.ndarray  # CSR pointer into link_cells
    link_cells: np.ndarray  # cells of each link, upstream -> downstream
    nodes: dict  # column name -> 1-D array (one row per node)
    upstream_links: list = field(repr=False, default_factory=list)

    @property
    def nlinks(self) -> int:
        return int(self.links["link_id"].size)

    def cells_of(self, link_id: int) -> np.ndarray:
        return self.link_cells[self.link_cells_ptr[link_id] : self.link_cells_ptr[link_id + 1]]


def extract_network(fr: FlowRouting, threshold_m2: float, land: np.ndarray | None = None) -> StreamNetwork:
    """Channels where drainage area >= ``threshold_m2`` (constant-area initiation)."""
    grid = fr.grid
    if land is None:
        land = fr.valid
    stream = (fr.area >= threshold_m2) & land & fr.valid
    s1 = stream.ravel()
    ndon = K.stream_donor_count(fr.order, fr.rec, s1)
    strahler, shreve = K.strahler_shreve(fr.order, fr.rec, s1)
    link, heads, nlinks = K.label_links(fr.order, fr.rec, s1, ndon)
    ptr, cells = K.link_cells_csr(fr.order, link, nlinks)

    tails = cells[ptr[1:] - 1]
    outs = fr.rec[tails]
    is_out = (outs == tails) | ~s1[outs]
    down = np.where(is_out, -1, link[outs])
    area = fr.area.ravel()
    zf = fr.filled.ravel()
    # Link length includes the step from its last cell to the downstream node.
    length = np.add.reduceat(fr.dist[cells], ptr[:-1]) if nlinks else np.zeros(0)
    x_h, y_h = grid.xy_flat(heads)
    x_o, y_o = grid.xy_flat(outs)
    z_head = zf[heads]
    z_out = zf[outs]
    with np.errstate(divide="ignore", invalid="ignore"):
        slope = np.where(length > 0, (z_head - z_out) / length, 0.0)

    upstream = [[] for _ in range(nlinks)]
    for lk in np.flatnonzero(down >= 0):
        upstream[down[lk]].append(int(lk))

    links = {
        "link_id": np.arange(nlinks, dtype=np.int64),
        "down_link": down.astype(np.int64),
        "head_cell": heads.astype(np.int64),
        "tail_cell": tails.astype(np.int64),
        "out_cell": outs.astype(np.int64),
        "strahler": strahler[tails].astype(np.int64),
        "shreve": shreve[tails].astype(np.int64),
        "n_cells": np.diff(ptr).astype(np.int64),
        "length_m": length,
        "z_head_m": z_head,
        "z_out_m": z_out,
        "slope": slope,
        "area_head_km2": area[heads] / 1e6,
        "area_out_km2": area[tails] / 1e6,
        "x_head": x_h,
        "y_head": y_h,
        "x_out": x_o,
        "y_out": y_o,
    }

    # Nodes: sources (heads of first-order source links), confluences (heads
    # with >= 2 stream donors) and outlets (where a link leaves the network).
    node_cells, node_type = [], []
    src = heads[ndon[heads] == 0]
    conf = heads[ndon[heads] >= 2]
    out_cells = np.unique(outs[is_out])
    for arr, typ in ((src, NODE_SOURCE), (conf, NODE_CONFLUENCE), (out_cells, NODE_OUTLET)):
        node_cells.append(arr)
        node_type.append(np.full(arr.size, typ, dtype=np.int64))
    node_cells = np.concatenate(node_cells) if node_cells else np.zeros(0, np.int64)
    node_type = np.concatenate(node_type) if node_type else np.zeros(0, np.int64)
    nx_, ny_ = grid.xy_flat(node_cells)
    node_id_of_cell = {int(c): i for i, c in enumerate(node_cells)}
    nodes = {
        "node_id": np.arange(node_cells.size, dtype=np.int64),
        "cell": node_cells.astype(np.int64),
        "type": node_type,
        "x": nx_,
        "y": ny_,
        "z_m": zf[node_cells],
        "area_km2": area[node_cells] / 1e6,
    }
    links["from_node"] = np.array([node_id_of_cell.get(int(h), -1) for h in heads], dtype=np.int64)
    # Downstream node: the head of the downstream link (a confluence) or an outlet.
    to_node = np.full(nlinks, -1, dtype=np.int64)
    for lk in range(nlinks):
        to_node[lk] = node_id_of_cell.get(int(heads[down[lk]]) if down[lk] >= 0 else int(outs[lk]), -1)
    links["to_node"] = to_node.astype(np.int64)

    lab = np.where(s1, link, -1).astype(np.int64)
    catch = K.propagate_labels_down(fr.order, fr.rec, lab).reshape(grid.shape)
    return StreamNetwork(
        threshold_m2=threshold_m2,
        stream=stream,
        link_of_cell=link.reshape(grid.shape),
        strahler=strahler.reshape(grid.shape),
        shreve=shreve.reshape(grid.shape),
        link_catchment=catch,
        links=links,
        link_cells_ptr=ptr,
        link_cells=cells,
        nodes=nodes,
        upstream_links=upstream,
    )


def link_geometry(net: StreamNetwork, grid, link_id: int, smooth: bool = True) -> np.ndarray:
    """Polyline (N x 2, projected metres) of a link, head -> downstream node.

    Cell-centre staircases are lightly smoothed (Chaikin, 2 passes) for display;
    topology and lengths always come from the raw D8 path.
    """
    cells = net.cells_of(link_id)
    pts = np.concatenate([cells, [net.links["out_cell"][link_id]]])
    x, y = grid.xy_flat(pts)
    xy = np.column_stack([x, y])
    if smooth and len(xy) > 2:
        for _ in range(2):
            q = 0.75 * xy[:-1] + 0.25 * xy[1:]
            r = 0.25 * xy[:-1] + 0.75 * xy[1:]
            mid = np.empty((2 * len(q), 2))
            mid[0::2], mid[1::2] = q, r
            xy = np.vstack([xy[:1], mid, xy[-1:]])
    return xy


def drainage_basins(fr: FlowRouting, land: np.ndarray):
    """Label every cell with the outlet (seed or pit) it drains to.

    Returns (labels 2-D int (0 = none), outlet cell per label, area km2 per label);
    labels are ranked by drainage area (1 = largest basin).
    """
    n = fr.grid.size
    terminal = np.flatnonzero(fr.rec == np.arange(n))
    terminal = terminal[fr.valid.ravel()[terminal]]
    area = fr.area.ravel()[terminal]
    rank = np.argsort(-area, kind="stable")
    terminal, area = terminal[rank], area[rank]
    lab = np.full(n, -1, dtype=np.int64)
    lab[terminal] = np.arange(1, terminal.size + 1)
    out = K.propagate_labels_down(fr.order, fr.rec, lab)
    out = np.where(land.ravel(), np.maximum(out, 0), 0).reshape(fr.grid.shape)
    return out, terminal, area / 1e6


# ---------------------------------------------------------------------------
# Pfafstetter coding (Verdin & Verdin, 1999)
# ---------------------------------------------------------------------------
def pfafstetter(net: StreamNetwork, root_link: int, levels: int) -> np.ndarray:
    """Hierarchical Pfafstetter codes of the links upstream of ``root_link``.

    Returns an (nlinks, levels) int array; column k holds the (k+1)-digit code
    (0 for links outside the basin).  At each level the four largest
    tributaries of the unit's main stem become basins 2, 4, 6, 8 (numbered
    upstream from the outlet) and the main-stem stretches between them the
    inter-basins 1, 3, 5, 7, 9.  Units that cannot be split further keep
    digit 1 (a single inter-basin).
    """
    up = net.upstream_links
    area = net.links["area_out_km2"]
    codes = np.zeros((net.nlinks, levels), dtype=np.int64)

    def main_stem_from(link):
        stem = [link]
        while up[stem[-1]]:
            stem.append(max(up[stem[-1]], key=lambda l: area[l]))
        return stem

    def side_tribs(stem):
        out = []
        for j, lk in enumerate(stem):
            nxt = stem[j + 1] if j + 1 < len(stem) else None
            for t in up[lk]:
                if t != nxt:
                    out.append((j, t))
        return out

    def subtree(link):
        res, stack = [], [link]
        while stack:
            lk = stack.pop()
            res.append(lk)
            stack.extend(up[lk])
        return res

    def assign(stem, tribs, code, level):
        members = list(stem)
        for _, t in tribs:
            members.extend(subtree(t))
        for lv in range(level, levels):
            codes[members, lv] = code * 10 ** (lv - level + 1) + (10 ** (lv - level + 1) - 1) // 9
        return members

    def recurse(stem, tribs, code, level):
        # code: integer prefix at depth `level` (level 0 = whole basin, code 0)
        if level >= levels:
            return
        if not tribs:
            assign(stem, tribs, code, level)  # pads with 1s
            return
        chosen = sorted(tribs, key=lambda jt: -area[jt[1]])[:4]
        chosen.sort(key=lambda jt: (jt[0], -area[jt[1]]))
        bounds = [jt[0] for jt in chosen]
        chosen_set = {jt[1] for jt in chosen}
        # tributary basins: digits 2, 4, 6, 8
        for k, (_, t) in enumerate(chosen):
            sub = code * 10 + 2 * (k + 1)
            members = subtree(t)
            codes[members, level] = sub
            tstem = main_stem_from(t)
            recurse(tstem, side_tribs(tstem), sub, level + 1)
        # inter-basins: digits 1, 3, 5, 7, 9 (or fewer)
        lo = 0
        for k in range(len(chosen) + 1):
            hi = bounds[k] if k < len(chosen) else len(stem) - 1
            seg = stem[lo : hi + 1]
            # Unchosen tributaries joining at a boundary junction stay downstream.
            seg_tribs = [(j - lo, t) for j, t in tribs if lo <= j <= hi and t not in chosen_set]
            sub = code * 10 + 2 * k + 1
            members = list(seg)
            for _, t in seg_tribs:
                members.extend(subtree(t))
            if members:
                codes[members, level] = sub
                recurse(seg, seg_tribs, sub, level + 1)
            lo = hi + 1

    stem = main_stem_from(root_link)
    recurse(stem, side_tribs(stem), 0, 0)
    return codes


def rasterize_link_attribute(net: StreamNetwork, values: np.ndarray, fill=0) -> np.ndarray:
    """Spread a per-link value over each link's catchment."""
    lc = net.link_catchment
    out = np.full(lc.shape, fill, dtype=np.asarray(values).dtype)
    m = lc >= 0
    out[m] = values[lc[m]]
    return out

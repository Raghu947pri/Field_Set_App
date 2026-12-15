"""Static quicklook figures of a Basin Data Package (matplotlib, light mode).

Colour roles follow the project's charting rules: one-hue sequential ramps for
magnitude, a blue-red diverging ramp with a grey midpoint for temperature
around 0 C, categorical slots in fixed order, direct labels instead of
colour-only identity, and never a second y-axis.  The land-cover map keeps
the official ESA WorldCover palette because the class codes *are* WorldCover.
"""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.patheffects as pe  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.colors import LinearSegmentedColormap, ListedColormap, TwoSlopeNorm  # noqa: E402
from matplotlib.patches import Patch  # noqa: E402

from .landcover import WORLDCOVER  # noqa: E402
from .morphometry import hillshade  # noqa: E402
from .network import link_geometry  # noqa: E402

INK = "#191919"
INK2 = "#666666"
GRID = "#e7e7e7"
AXIS = "#c2c2c2"
SLOT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]
BLUES = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"]
REDS = ["#fde0dd", "#f9a9a0", "#f07470", "#ec4647", "#c9302f", "#9e2122"]
WORLDCOVER_COLORS = {10: "#006400", 20: "#ffbb22", 30: "#ffff4c", 40: "#f096ff", 50: "#fa0000", 60: "#b4b4b4",
                     70: "#f0f0f0", 80: "#0064c8", 90: "#0096a0", 95: "#00cf75", 100: "#fae6a0"}
EARTH = LinearSegmentedColormap.from_list("earth", ["#f4eee0", "#e2d3b4", "#c9ae83", "#a5835a", "#7a5c3e", "#4e3a28"])
SEQ_BLUE = LinearSegmentedColormap.from_list("seq_blue", BLUES)
DIVERGING = LinearSegmentedColormap.from_list("div", ["#0e3d7e", "#2370cd", "#84b9f3", "#efefef", "#f9a9a0", "#ec4647", "#9e2122"])
HALO = [pe.withStroke(linewidth=2.5, foreground="white")]

plt.rcParams.update({
    "font.family": "sans-serif",
    "font.size": 9,
    "text.color": INK,
    "axes.labelcolor": INK2,
    "axes.edgecolor": AXIS,
    "axes.linewidth": 0.8,
    "xtick.color": INK2,
    "ytick.color": INK2,
    "axes.titlesize": 10,
    "axes.titleweight": "bold",
    "axes.titlecolor": INK,
    "axes.titlelocation": "left",
    "figure.facecolor": "white",
    "savefig.facecolor": "white",
    "axes.grid": False,
    "grid.color": GRID,
    "grid.linewidth": 0.6,
    "grid.linestyle": "-",
})


def _extent_km(grid):
    w, s, e, n = grid.bounds
    return [w / 1e3, e / 1e3, s / 1e3, n / 1e3]


def _z_filled(prod):
    """Elevation with no-data filled (for shading) and the validity mask."""
    z = prod.layers["elevation"].data.astype(np.float64)
    nod = prod.layers["elevation"].nodata
    valid = np.isfinite(z) & ((z != nod) if nod is not None else True)
    return np.where(valid, z, np.nanmin(np.where(valid, z, np.nan))), valid


def _shaded_relief(prod, ax):
    grid = prod.grid
    z, valid = _z_filled(prod)
    sea = prod.layers["sea_mask"].data.astype(bool) if "sea_mask" in prod.layers else np.zeros(z.shape, bool)
    zfactor = 2.0 if prod.synthetic else 1.0
    hs = hillshade(np.where(sea, 0.0, z), grid.cellsize, z_factor=zfactor)
    zl = np.clip(np.where(sea, 0.0, z), 0, None)
    tint = EARTH(np.sqrt(zl / max(zl.max(), 1.0)))[..., :3]
    shade = 0.55 + 0.45 * hs[..., None]
    rgb = tint * shade
    rgb = np.where(valid[..., None], rgb, 1.0)
    if sea.any():
        depth = np.clip(-z / 150.0, 0, 1)
        sea_rgb = SEQ_BLUE(0.15 + 0.35 * depth)[..., :3]
        rgb = np.where(sea[..., None], sea_rgb, rgb)
    if "glacier_mask" in prod.layers:
        gl = prod.layers["glacier_mask"].data.astype(bool)
        ice = (0.86 + 0.14 * hs[..., None]) * np.ones(3)
        rgb = np.where(gl[..., None], ice, rgb)
    if "lake_id" in prod.layers:
        lk = prod.layers["lake_id"].data > 0
        rgb = np.where(lk[..., None], np.array([0x25, 0x7D, 0xE0]) / 255.0, rgb)
    ax.imshow(np.clip(rgb, 0, 1), extent=_extent_km(grid), interpolation="bilinear")


def _rivers(prod, ax, min_order=3, color=SLOT[0], scale=0.45, main_only=False):
    net = prod.network
    L = net.links
    top = int(L["strahler"].max())
    for lk in np.flatnonzero(L["strahler"] >= min_order):
        if main_only and not L["in_main_basin"][lk]:
            continue
        xy = link_geometry(net, prod.grid, lk) / 1e3
        ax.plot(xy[:, 0], xy[:, 1], color=color, lw=0.25 + scale * (L["strahler"][lk] - min_order) / max(top - min_order, 1) * 4,
                solid_capstyle="round", zorder=3)


def _outline(prod, ax, mask, color=INK, lw=0.8, zorder=4):
    ax.contour(mask.astype(float), levels=[0.5], colors=[color], linewidths=lw, extent=_extent_km(prod.grid),
               origin="upper", zorder=zorder)


def _frame(ax, title=None):
    ax.set_xlabel("Easting (km)")
    ax.set_ylabel("Northing (km)")
    if title:
        ax.set_title(title)
    for s in ax.spines.values():
        s.set_color(AXIS)


def _scalebar(ax, km=50):
    x0, x1 = ax.get_xlim()
    y0, y1 = ax.get_ylim()
    xs = x0 + 0.04 * (x1 - x0)
    ys = y0 + 0.05 * (y1 - y0)
    ax.plot([xs, xs + km], [ys, ys], color=INK, lw=2, solid_capstyle="butt", zorder=6)
    ax.text(xs + km / 2, ys + 0.015 * (y1 - y0), f"{km} km", ha="center", va="bottom", fontsize=8, path_effects=HALO, zorder=6)


def fig_overview(prod, path):
    fig, ax = plt.subplots(figsize=(11, 7.6))
    _shaded_relief(prod, ax)
    _rivers(prod, ax, min_order=3)
    _outline(prod, ax, prod.main_basin, lw=1.0)
    sett = prod.tables.get("settlements", [])
    for s in sett:
        size = 6 + 26 * (s["population"] / max(t["population"] for t in sett)) ** 0.5
        ax.scatter(s["x"] / 1e3, s["y"] / 1e3, s=size, color=INK, edgecolor="white", linewidth=0.8, zorder=7)
    for s in sett[:8]:
        ax.annotate(s["name"], (s["x"] / 1e3, s["y"] / 1e3), xytext=(5, 4), textcoords="offset points", fontsize=8,
                    color=INK, path_effects=HALO, zorder=8)
    r = prod.report
    parts = ["terrain", "rivers (Strahler >= 3)", "lakes"]
    if "glacier_mask" in prod.layers:
        parts.insert(2, "glaciers")
    if sett:
        parts.append("settlements")
    _frame(ax, f"{prod.name}: " + ", ".join(parts))
    _scalebar(ax)
    ax.text(0.995, 0.012, f"Basin {r['basin']['area_km2']:,.0f} km$^2$ · relief {r['relief_m']:,.0f} m · main stem {r['main_stem']['length_km']:,.0f} km",
            transform=ax.transAxes, ha="right", va="bottom", fontsize=8, color=INK2, path_effects=HALO)
    if prod.synthetic:
        ax.text(0.995, 0.985, "SYNTHETIC BASIN - not a real place", transform=ax.transAxes, ha="right", va="top",
                fontsize=8, color=INK2, path_effects=HALO)
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)


def fig_subbasins(prod, path):
    fig, ax = plt.subplots(figsize=(11, 7.6))
    grid = prod.grid
    z, valid = _z_filled(prod)
    hs = hillshade(z, grid.cellsize, z_factor=2.0 if prod.synthetic else 1.0)
    ax.imshow(np.ma.masked_where(~valid, hs), cmap="gray", vmin=-0.3, vmax=1.2, extent=_extent_km(grid))
    pf = prod.layers["pfafstetter_l1"].data
    kind = np.where(pf > 0, np.where(pf % 2 == 0, 1, 2), 0)
    cmap = ListedColormap(["#00000000", SLOT[0], SLOT[1]])
    ax.imshow(np.ma.masked_where(kind == 0, kind), cmap=cmap, vmin=0, vmax=2, alpha=0.45, extent=_extent_km(grid), interpolation="nearest")
    if "pfafstetter_l2" in prod.layers:
        p2 = prod.layers["pfafstetter_l2"].data
        edges = (np.diff(p2, axis=0, prepend=p2[:1]) != 0) | (np.diff(p2, axis=1, prepend=p2[:, :1]) != 0)
        ax.imshow(np.ma.masked_where(~(edges & (p2 > 0)), np.ones_like(p2)), cmap=ListedColormap([INK2]), alpha=0.6,
                  extent=_extent_km(grid), interpolation="nearest")
    for code in np.unique(pf[pf > 0]):
        _outline(prod, ax, pf == code, lw=0.9)
        rr, cc = np.nonzero(pf == code)
        x, y = grid.xy(np.median(rr), np.median(cc))
        ax.text(x / 1e3, y / 1e3, str(code), ha="center", va="center", fontsize=12, fontweight="bold", color=INK, path_effects=HALO, zorder=8)
    _rivers(prod, ax, min_order=4, color="#0e3d7e", main_only=True)
    ax.legend(handles=[Patch(color=SLOT[0], alpha=0.6, label="Tributary basin (even code)"),
                       Patch(color=SLOT[1], alpha=0.6, label="Inter-basin on the main stem (odd code)")],
              loc="lower right", frameon=True, fontsize=8)
    _frame(ax, "Pfafstetter sub-basins: level 1 (labelled), level 2 (thin lines)")
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)


def fig_climate(prod, path):
    grid = prod.grid
    fig, axes = plt.subplots(1, 2, figsize=(13, 4.9))
    p = prod.layers["precip_annual_mm"].data
    im = axes[0].imshow(p, cmap=SEQ_BLUE, extent=_extent_km(grid), vmin=0, vmax=float(np.nanpercentile(p, 99.5)))
    cb = fig.colorbar(im, ax=axes[0], fraction=0.035, pad=0.02)
    cb.set_label("mm / yr", color=INK2)
    cb.outline.set_edgecolor(AXIS)
    c = prod.config["climate"]
    to = np.radians(c["wind_from_deg"] + 180.0)
    x0, x1, y0, y1 = _extent_km(grid)
    ax0 = axes[0]
    ax0.annotate("", xy=(x1 - 60 + 40 * np.sin(to), y0 + 40 + 40 * np.cos(to)), xytext=(x1 - 60, y0 + 40),
                 arrowprops=dict(arrowstyle="-|>", color=INK, lw=1.5))
    ax0.text(x1 - 60, y0 + 18, "moist flow", ha="center", fontsize=8, path_effects=HALO)
    _outline(prod, ax0, prod.main_basin, lw=0.7)
    _frame(ax0, "Mean annual precipitation (linear orographic model)")
    t = prod.layers["t_annual_c"].data
    norm = TwoSlopeNorm(vcenter=0.0, vmin=float(np.nanmin(t)), vmax=float(np.nanmax(t)))
    im = axes[1].imshow(t, cmap=DIVERGING, norm=norm, extent=_extent_km(grid))
    cb = fig.colorbar(im, ax=axes[1], fraction=0.035, pad=0.02)
    cb.set_label("deg C", color=INK2)
    cb.outline.set_edgecolor(AXIS)
    _outline(prod, axes[1], prod.layers["glacier_mask"].data.astype(bool), color=INK, lw=0.5)
    _frame(axes[1], "Mean annual temperature, glaciers outlined")
    fig.tight_layout()
    fig.savefig(path, dpi=120)
    plt.close(fig)


def fig_landcover(prod, path):
    grid = prod.grid
    lc = prod.layers["landcover"].data
    codes = sorted(WORLDCOVER)
    lut = np.zeros(256, dtype=np.int32)
    for i, c in enumerate(codes):
        lut[c] = i
    cmap = ListedColormap([WORLDCOVER_COLORS[c] for c in codes])
    fig, ax = plt.subplots(figsize=(12, 7.4))
    ax.imshow(lut[lc], cmap=cmap, vmin=-0.5, vmax=len(codes) - 0.5, extent=_extent_km(grid), interpolation="nearest")
    _outline(prod, ax, prod.main_basin, lw=0.9)
    frac = prod.report.get("landcover_fraction", {})
    handles = [Patch(facecolor=WORLDCOVER_COLORS[c], edgecolor=AXIS, label=f"{c:>3}  {WORLDCOVER[c]}  ({100 * frac.get(WORLDCOVER[c], 0):.1f} %)") for c in codes]
    ax.legend(handles=handles, loc="upper left", bbox_to_anchor=(1.01, 1.0), frameon=False, fontsize=8,
              title="ESA WorldCover class (share of main basin)", title_fontsize=8)
    _frame(ax, "Land cover (rule-based, WorldCover classes)")
    fig.savefig(path, dpi=120, bbox_inches="tight")
    plt.close(fig)


def fig_profile(prod, path):
    p = prod.profile
    d, z, a = p["distance_km"], p["z_m"], p["area_km2"]
    fig, (ax, ax2) = plt.subplots(2, 1, figsize=(10, 6.2), sharex=True, gridspec_kw={"height_ratios": [2.2, 1]})
    ax.plot(d, z, color=SLOT[0], lw=2)
    ax.set_ylabel("Elevation (m)")
    ax.grid(True, axis="y")
    lake = prod.layers["lake_id"].data.ravel()[p["cells"]] > 0
    if lake.any():
        ax.scatter(d[lake], z[lake], s=10, color="#0e3d7e", zorder=4)
        k = np.flatnonzero(lake)[0]
        ax.annotate("lake", (d[k], z[k]), xytext=(6, 8), textcoords="offset points", fontsize=8)
    ax.annotate(f"source {z[-1]:,.0f} m", (d[-1], z[-1]), xytext=(-6, 4), textcoords="offset points", ha="right", fontsize=8)
    ax.annotate("mouth", (d[0], z[0]), xytext=(4, 8), textcoords="offset points", fontsize=8)
    ax.set_title("Main stem longitudinal profile (distance upstream from the mouth)")
    ax2.plot(d, a, color=SLOT[0], lw=2)
    ax2.set_yscale("log")
    ax2.set_ylabel("Drainage area (km$^2$)")
    ax2.set_xlabel("Distance from mouth (km)")
    ax2.grid(True, axis="y", which="major")
    for a_ in (ax, ax2):
        for s in ("top", "right"):
            a_.spines[s].set_visible(False)
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)


def fig_validation(prod, path):
    r = prod.report
    fig = plt.figure(figsize=(13, 7.4))
    gs = fig.add_gridspec(2, 3, hspace=0.42, wspace=0.3)
    ax = fig.add_subplot(gs[0, 0])
    sa = np.array(r["slope_area"]["bins"])
    if sa.size:
        ax.loglog(sa[:, 0] / 1e6, sa[:, 1], "o", color=SLOT[0], ms=4)
        th, ks = r["slope_area"]["concavity_theta"], r["slope_area"]["steepness_ks"]
        xx = np.array([sa[:, 0].min(), sa[:, 0].max()])
        ax.loglog(xx / 1e6, ks * xx ** (-th), color=INK, lw=1)
        ax.text(0.97, 0.95, f"S = k$_s$ A$^{{-\\theta}}$\n$\\theta$ = {th:.2f}", transform=ax.transAxes, ha="right", va="top", fontsize=8)
    ax.set_xlabel("Drainage area (km$^2$)")
    ax.set_ylabel("Channel slope (median)")
    ax.set_title("Flint's slope-area law")
    ax = fig.add_subplot(gs[0, 1])
    fr, net, main = prod.routing, prod.network, prod.main_basin
    from . import kernels as K

    lup = K.longest_upstream_length(fr.order, fr.rec, fr.dist).reshape(fr.shape)
    m = net.stream & main
    a = fr.area[m] / 1e6
    L = lup[m] / 1e3
    sel = np.random.default_rng(0).choice(a.size, size=min(a.size, 4000), replace=False)
    ax.loglog(a[sel], L[sel], ".", color=SLOT[0], ms=2, alpha=0.35)
    h, c = r["hack"]["exponent_h"], r["hack"]["coefficient_km"]
    xx = np.array([a.min(), a.max()])
    ax.loglog(xx, c * xx**h, color=INK, lw=1)
    ax.text(0.03, 0.95, f"L = {c:.2f} A$^{{{h:.2f}}}$", transform=ax.transAxes, va="top", fontsize=8)
    ax.set_xlabel("Drainage area (km$^2$)")
    ax.set_ylabel("Longest flow path (km)")
    ax.set_title("Hack's law")
    ax = fig.add_subplot(gs[0, 2])
    ax.axis("off")
    rows = [[c_["metric"], "-" if c_["value"] is None else f"{c_['value']:.2f}", f"{c_['expected'][0]}-{c_['expected'][1]}", "pass" if c_["pass"] else "FAIL"] for c_ in r.get("checks", [])]
    if rows:
        tb = ax.table(cellText=rows, colLabels=["Metric", "Value", "Observed range", "Check"], loc="center", cellLoc="left",
                      colLoc="left", colWidths=[0.52, 0.14, 0.22, 0.12])
        tb.auto_set_font_size(False)
        tb.set_fontsize(8)
        tb.scale(1.0, 1.5)
        for (i, j), cell in tb.get_celld().items():
            cell.set_edgecolor(GRID)
            if i == 0:
                cell.set_text_props(fontweight="bold", color=INK)
    ax.set_title("Checks against real river systems")
    H = r["horton"]["orders"]
    w = np.array(sorted(int(k) for k in H))
    for j, (key, lab, ratio) in enumerate((("count", "Number of streams", "bifurcation_ratio"),
                                           ("mean_length_km", "Mean stream length (km)", "length_ratio"),
                                           ("mean_area_km2", "Mean drainage area (km$^2$)", "area_ratio"))):
        ax = fig.add_subplot(gs[1, j])
        vals = np.array([H[k][key] if k in H else H[str(k)][key] for k in w])
        ax.semilogy(w, vals, "-o", color=SLOT[0], lw=2, ms=5)
        ax.set_xlabel("Strahler order")
        ax.set_title(lab)
        ax.grid(True, axis="y", which="major")
        if ratio in r["horton"]:
            ax.text(0.97 if j == 0 else 0.03, 0.95, f"ratio = {r['horton'][ratio]:.2f}", transform=ax.transAxes,
                    ha="right" if j == 0 else "left", va="top", fontsize=8)
    fig.suptitle("Geomorphic validation (Horton's laws: one panel per measure)", x=0.01, ha="left", fontweight="bold", fontsize=11)
    fig.savefig(path, dpi=120, bbox_inches="tight")
    plt.close(fig)


def fig_subsurface(prod, path, col_frac=0.55):
    grid = prod.grid
    col = int(col_frac * grid.ncols)
    z = prod.layers["elevation"].data[:, col].astype(float)
    bed = prod.layers["bedrock_top_m"].data[:, col].astype(float)
    ice = prod.layers["ice_thickness_m"].data[:, col].astype(float)
    sea = prod.layers["sea_mask"].data[:, col].astype(bool)
    _, y = grid.xy(np.arange(grid.nrows), np.full(grid.nrows, col))
    y = y / 1e3
    fig = plt.figure(figsize=(13, 5.2))
    gs = fig.add_gridspec(1, 2, width_ratios=[1, 3.2], wspace=0.15)
    axm = fig.add_subplot(gs[0, 0])
    zf, _ = _z_filled(prod)
    hs = hillshade(zf, grid.cellsize, z_factor=2.0)
    axm.imshow(hs, cmap="gray", extent=_extent_km(grid))
    _outline(prod, axm, prod.main_basin, lw=0.6)
    x_km = grid.xy(0, col)[0] / 1e3
    axm.plot([x_km, x_km], [y.min(), y.max()], color=SLOT[1], lw=2)
    axm.text(x_km, y.max(), " N", color=INK, va="top", fontsize=8, path_effects=HALO)
    axm.text(x_km, y.min(), " S", color=INK, va="bottom", fontsize=8, path_effects=HALO)
    axm.set_title("Transect")
    axm.set_xticks([])
    axm.set_yticks([])
    ax = fig.add_subplot(gs[0, 1])
    base = np.nanmin(bed) - 600.0
    ground = np.where(ice > 0, z - ice, z)
    ax.fill_between(y, base, bed, color="#9a9a9a", lw=0)
    ax.fill_between(y, bed, ground, where=(ground - bed) > 1.0, color=SLOT[3], lw=0)
    ax.fill_between(y, ground, z, where=ice > 0, color="white", edgecolor=INK, lw=0.6)
    ax.fill_between(y, np.minimum(z, 0), 0, where=sea, color=SLOT[0], lw=0)
    ax.plot(y, z, color=INK, lw=0.8)
    ax.set_xlim(y.min(), y.max())
    ax.invert_xaxis()  # north on the left
    ax.set_xlabel("Northing (km)  [north on the left]")
    ax.set_ylabel("Elevation (m)")
    fig.canvas.draw()
    bb = ax.get_window_extent()
    ylo, yhi = ax.get_ylim()
    ve = (bb.height / (yhi - ylo)) / (bb.width / ((y.max() - y.min()) * 1e3))
    ax.set_title(f"Hydrogeological cross-section (vertical exaggeration ~{ve:.0f}x)")
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    # direct labels
    k = int(np.argmax(ground - bed))
    ax.annotate("alluvial aquifer", (y[k], 0.5 * (ground[k] + bed[k])), xytext=(0, -28), textcoords="offset points",
                ha="center", fontsize=8, arrowprops=dict(arrowstyle="-", color=INK2, lw=0.6))
    kb = int(np.argmin(bed))
    ax.text(y[kb], base + 0.25 * (bed[kb] - base), "fractured bedrock", ha="center", fontsize=8, color=INK)
    if (ice > 0).any():
        ki = int(np.argmax(ice))
        ax.annotate("glacier ice", (y[ki], z[ki]), xytext=(10, 12), textcoords="offset points", fontsize=8,
                    arrowprops=dict(arrowstyle="-", color=INK2, lw=0.6))
    fig.savefig(path, dpi=120, bbox_inches="tight")
    plt.close(fig)


def fig_hand(prod, path):
    grid = prod.grid
    hand = prod.layers["hand_m"].data
    main = prod.main_basin
    rows, cols = np.nonzero(main)
    # zoom on the lower basin: the third of the basin closest to the outlet
    dist = prod.layers["flow_distance_to_outlet_km"].data
    near = main & (dist >= 0) & (dist < np.percentile(dist[main & (dist >= 0)], 35))
    rr, cc = np.nonzero(near)
    r0, r1 = max(rr.min() - 20, 0), min(rr.max() + 20, grid.nrows)
    c0, c1 = max(cc.min() - 20, 0), min(cc.max() + 60, grid.ncols)
    sub = grid.subgrid(r0, r1, c0, c1)
    fig, ax = plt.subplots(figsize=(12, 6.4))
    h = np.clip(hand[r0:r1, c0:c1], 0, 30)
    cmap = LinearSegmentedColormap.from_list("hand", BLUES[::-1] + ["#f4f4f4"])
    sea = prod.layers["sea_mask"].data[r0:r1, c0:c1].astype(bool)
    im = ax.imshow(np.ma.masked_where(sea, h), cmap=cmap, vmin=0, vmax=30, extent=_extent_km(sub))
    ax.imshow(np.ma.masked_where(~sea, np.ones_like(h)), cmap=ListedColormap(["#ffffff"]), extent=_extent_km(sub))
    fp = prod.layers["floodplain_mask"].data[r0:r1, c0:c1].astype(bool) if "floodplain_mask" in prod.layers else None
    if fp is not None and fp.any():
        ax.contour(fp.astype(float), levels=[0.5], colors=[SLOT[1]], linewidths=0.8, extent=_extent_km(sub), origin="upper")
    cb = fig.colorbar(im, ax=ax, fraction=0.03, pad=0.02)
    cb.set_label("Height above nearest drainage (m, capped at 30)", color=INK2)
    cb.outline.set_edgecolor(AXIS)
    ax.legend(handles=[Patch(facecolor="none", edgecolor=SLOT[1], label="Geomorphic floodplain"),
                       Patch(facecolor="white", edgecolor=AXIS, label="Sea")], loc="lower left", fontsize=8)
    _frame(ax, "Flood-prone terrain in the lower basin (HAND)")
    fig.savefig(path, dpi=130, bbox_inches="tight")
    plt.close(fig)


def render_all(prod, out_dir) -> list[Path]:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    jobs = [("overview.png", fig_overview), ("subbasins.png", fig_subbasins), ("profile.png", fig_profile),
            ("validation.png", fig_validation), ("hand_floodplain.png", fig_hand)]
    if "precip_annual_mm" in prod.layers:
        jobs.append(("climate.png", fig_climate))
    if "landcover" in prod.layers:
        jobs.append(("landcover.png", fig_landcover))
    if "bedrock_top_m" in prod.layers:
        jobs.append(("subsurface.png", fig_subsurface))
    paths = []
    for name, fn in jobs:
        p = out / name
        fn(prod, p)
        paths.append(p)
    return paths

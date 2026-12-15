"""Render the master plan and the Fab 1 cleanroom layout as SVG (dependency-free).

The drawings are generated from the same master data the simulation and the 3D
clients use, so documentation can never drift from the model.
"""

from __future__ import annotations

from html import escape
from pathlib import Path
from typing import Any

from .fab.model import FabModel
from .provenance import value_of

CATEGORY_COLORS = {
    "fab": "#3b6ea8", "expansion": "#dfe6ee", "support": "#8aa1b8", "office": "#b39ddb", "lab": "#7e57c2",
    "backend": "#2e9e77", "logistics": "#c58f3d", "utility": "#e08a3c", "hazmat": "#d9534f", "power": "#f0c419",
    "site": "#cfd8dc",
}


def _y(y: float, height: float) -> float:
    return height - y


def site_plan_svg(model: FabModel, scale: float = 0.8) -> str:
    campus = model.data.campus
    w, h = campus["site"]["extent_m"]
    W, H = w * scale, h * scale
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H + 40:.0f}" font-family="Segoe UI, Arial, sans-serif">',
           f'<rect x="0" y="0" width="{W:.0f}" height="{H:.0f}" fill="#eef3e8" stroke="#555" stroke-width="2"/>']
    for road in campus.get("roads", []):
        pts = " ".join(f"{x * scale:.1f},{_y(y, h) * scale:.1f}" for x, y in road["points"])
        out.append(f'<polyline points="{pts}" fill="none" stroke="#9e9e9e" stroke-width="{road["width_m"] * scale:.1f}" stroke-linejoin="round"/>')
    for b in model.campus.buildings.values():
        x0, y0, x1, y1 = b.rect
        color = CATEGORY_COLORS.get(b.category, "#999")
        dash = ' stroke-dasharray="6 4"' if b.category == "expansion" else ""
        fill_op = "0.35" if b.yard else "0.9"
        out.append(f'<rect x="{x0 * scale:.1f}" y="{_y(y1, h) * scale:.1f}" width="{(x1 - x0) * scale:.1f}" height="{(y1 - y0) * scale:.1f}" '
                   f'fill="{color}" fill-opacity="{fill_op}" stroke="#333" stroke-width="1"{dash}><title>{escape(b.name)}</title></rect>')
        if b.block:
            bx0, by0, bx1, by1 = b.block
            out.append(f'<rect x="{bx0 * scale:.1f}" y="{_y(by1, h) * scale:.1f}" width="{(bx1 - bx0) * scale:.1f}" '
                       f'height="{(by1 - by0) * scale:.1f}" fill="{color}" stroke="#333" stroke-width="1"/>')
        cx, cy = b.center
        size = 9 if (x1 - x0) > 60 else 7
        out.append(f'<text x="{cx * scale:.1f}" y="{_y(cy, h) * scale:.1f}" font-size="{size}" text-anchor="middle" fill="#111">{escape(b.id)}</text>')
    for tank in campus.get("tanks", []):
        cx, cy = tank["center"]
        out.append(f'<circle cx="{cx * scale:.1f}" cy="{_y(cy, h) * scale:.1f}" r="{tank["diameter_m"] / 2 * scale:.1f}" fill="#cfd8dc" stroke="#455a64"><title>{escape(tank["label"])}</title></circle>')
    for rack in campus.get("pipe_racks", []):
        pts = " ".join(f"{x * scale:.1f},{_y(y, h) * scale:.1f}" for x, y in rack["points"])
        out.append(f'<polyline points="{pts}" fill="none" stroke="#6d4c41" stroke-width="2.2" stroke-dasharray="5 2"><title>{escape(rack["name"])}</title></polyline>')
    for br in campus.get("bridges", []):
        pts = " ".join(f"{x * scale:.1f},{_y(y, h) * scale:.1f}" for x, y in br["points"])
        out.append(f'<polyline points="{pts}" fill="none" stroke="#00838f" stroke-width="3"><title>{escape(br["name"])}</title></polyline>')
    # north arrow, wind, scale bar (in the legend strip below the plan)
    out.append(f'<g transform="translate({W - 30:.0f},{H + 22:.0f})"><polygon points="0,-14 6,6 0,2 -6,6" fill="#222"/><text x="12" y="4" font-size="11">N</text></g>')
    out.append(f'<g transform="translate({W - 200:.0f},{H + 18:.0f})"><line x1="0" y1="0" x2="30" y2="0" stroke="#1565c0" stroke-width="3"/>'
               f'<polygon points="30,-5 40,0 30,5" fill="#1565c0"/><text x="46" y="4" font-size="10">prevailing wind (fictional)</text></g>')
    out.append(f'<g transform="translate(20,{H - 20:.0f})"><rect x="0" y="-6" width="{200 * scale:.1f}" height="6" fill="#222"/>'
               f'<text x="{100 * scale:.1f}" y="-10" font-size="10" text-anchor="middle">200 m</text></g>')
    lx = 10
    for cat, color in CATEGORY_COLORS.items():
        out.append(f'<rect x="{lx}" y="{H + 12:.0f}" width="12" height="12" fill="{color}" stroke="#333"/><text x="{lx + 16}" y="{H + 22:.0f}" font-size="11">{cat}</text>')
        lx += 22 + 7 * len(cat)
    out.append("</svg>")
    return "\n".join(out)


def fab_plan_svg(model: FabModel, scale: float = 2.2) -> str:
    fab = model.campus.buildings["FAB1"]
    fx0, fy0, fx1, fy1 = fab.rect
    W, H = (fx1 - fx0) * scale, (fy1 - fy0) * scale

    def px(x: float) -> float:
        return (x - fx0) * scale

    def py(y: float) -> float:
        return (fy1 - y) * scale

    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 {W + 20:.0f} {H + 20:.0f}" font-family="Segoe UI, Arial, sans-serif">',
           f'<rect x="0" y="0" width="{W:.0f}" height="{H:.0f}" fill="#fafafa" stroke="#333" stroke-width="2"/>']
    layout = model.layout()
    for z in layout["zones"]:
        if z["building"] != "FAB1":
            continue
        x0, y0, x1, y1 = z["rect"]
        out.append(f'<rect x="{px(x0):.1f}" y="{py(y1):.1f}" width="{(x1 - x0) * scale:.1f}" height="{(y1 - y0) * scale:.1f}" '
                   f'fill="{z["color"]}" fill-opacity="0.15" stroke="{z["color"]}" stroke-width="1.5"/>')
        label_y = py(y1) + 13 if z["side"] == "N" else py(y0) - 6
        out.append(f'<text x="{px((x0 + x1) / 2):.1f}" y="{label_y:.1f}" font-size="9" text-anchor="middle" font-weight="bold">'
                   f'{escape(z["name"].split(" (")[0])} - ISO {z["iso_class"]:g}</text>')
    rail = layout["rail"]
    nodes = rail["nodes"]
    for a, b in rail["edges"]:
        (ax, ay, _), (bx, by, _) = nodes[a], nodes[b]
        if fx0 <= ax <= fx1 and fy0 <= ay <= fy1 and fx0 <= bx <= fx1 and fy0 <= by <= fy1:
            out.append(f'<line x1="{px(ax):.1f}" y1="{py(ay):.1f}" x2="{px(bx):.1f}" y2="{py(by):.1f}" stroke="#00838f" stroke-width="0.8"/>')
    for t in layout["tools"]:
        if t["building"] != "FAB1":
            continue
        x, y, sx, sy = t["x"], t["y"], t["sx"], t["sy"]
        out.append(f'<rect x="{px(x - sx / 2):.1f}" y="{py(y + sy / 2):.1f}" width="{sx * scale:.1f}" height="{sy * scale:.1f}" '
                   f'fill="#546e7a" stroke="#263238" stroke-width="0.4"><title>{escape(t["id"])}</title></rect>')
    for s in layout["stockers"]:
        if s["building"] != "FAB1":
            continue
        out.append(f'<rect x="{px(s["x"] - s["sx"] / 2):.1f}" y="{py(s["y"] + s["sy"] / 2):.1f}" width="{s["sx"] * scale:.1f}" '
                   f'height="{s["sy"] * scale:.1f}" fill="#ffb300" stroke="#6d4c00" stroke-width="0.6"><title>{escape(s["id"])}</title></rect>')
    for al in layout["airlocks"]:
        if al["building"] != "FAB1":
            continue
        x0, y0, x1, y1 = al["rect"]
        out.append(f'<rect x="{px(x0):.1f}" y="{py(y1):.1f}" width="{(x1 - x0) * scale:.1f}" height="{(y1 - y0) * scale:.1f}" fill="#e53935"><title>{escape(al["name"])}</title></rect>')
    arch = model.cleanroom.arch
    for c in arch.chases:
        x0, y0, x1, y1 = c["rect"]
        out.append(f'<rect x="{px(x0):.1f}" y="{py(y1):.1f}" width="{(x1 - x0) * scale:.1f}" height="{(y1 - y0) * scale:.1f}" '
                   f'fill="#ffccbc" stroke="#e64a19" stroke-width="0.6"><title>{escape(c["name"])}: {c["dcc_modules"]} dry-coil modules</title></rect>')
    for b in arch.dcc:
        out.append(f'<rect x="{px(b.x - b.sx / 2):.1f}" y="{py(b.y + b.sy / 2):.1f}" width="{b.sx * scale:.1f}" height="{b.sy * scale:.1f}" '
                   f'fill="#4dd0e1" fill-opacity="0.7"/>')
    out.append(f'<text x="8" y="{H - 8:.0f}" font-size="11">Fab 1 cleanroom level - {len([t for t in layout["tools"] if t["building"] == "FAB1"])} tools, '
               f'OHT track {rail["track_length_m"]:.0f} m (teal), stockers (amber), airlocks (red), return chases with dry cooling coils (orange / cyan)</text>')
    out.append("</svg>")
    return "\n".join(out)


def _densest_cut(model: FabModel) -> float:
    """Plan x through the most Fab 1 tools and sub-fab support units (ties: nearest the fab centre)."""
    tools = [t.placement for t in model.tools.values() if t.building == "FAB1"]
    boxes = model.cleanroom.arch.subfab_boxes
    fx0, _, fx1, _ = model.campus.buildings["FAB1"].rect
    mid = (fx0 + fx1) / 2.0

    def score(x: float) -> tuple[int, float]:
        n = sum(1 for t in tools if t.x - t.sx / 2 <= x <= t.x + t.sx / 2)
        n += sum(1 for b in boxes if b.x - b.sx / 2 <= x <= b.x + b.sx / 2)
        return n, -abs(x - mid)

    return float(max(sorted({round(b.x, 1) for b in boxes} | {round(t.x, 1) for t in tools}), key=score))


def section_svg(model: FabModel, x_cut: float | None = None, sy: float = 4.0, sz: float = 12.0) -> str:
    """North-south section through Fab 1 at plan x = x_cut, generated from the cleanroom architecture.
    Vertical scale exaggerated (sz / sy) so the thin levels stay readable."""
    fab = model.campus.buildings["FAB1"]
    fx0, fy0, fx1, fy1 = fab.rect
    top = float(fab.height_m)
    arch = model.cleanroom.arch
    x_cut = _densest_cut(model) if x_cut is None else x_cut
    levels = {lv["id"]: lv for lv in fab.raw.get("levels", [])}
    short = {"SUBFAB": "Sub-fab", "WAFFLE": "Waffle slab", "RAISED": "Raised floor", "CLEANROOM": "Cleanroom",
             "PLENUM": "Supply plenum", "INTERSTITIAL": "Interstitial"}
    left, bottom = 170.0, 56.0
    W, H = left + (fy1 - fy0) * sy + 30, top * sz + bottom + 70

    def px(y: float) -> float:
        return left + (y - fy0) * sy

    def pz(z: float) -> float:
        return H - bottom - z * sz

    def rect(y0: float, z0: float, y1: float, z1: float, fill: str, extra: str = "") -> str:
        return (f'<rect x="{px(y0):.1f}" y="{pz(z1):.1f}" width="{(y1 - y0) * sy:.1f}" height="{(z1 - z0) * sz:.1f}" fill="{fill}" {extra}/>')

    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" font-family="Segoe UI, Arial, sans-serif">',
           '<defs><marker id="ah" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#1565c0"/></marker>'
           '<marker id="ar" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#d84315"/></marker>'
           '<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           '<line x1="0" y1="0" x2="0" y2="6" stroke="#455a64" stroke-width="1.2"/></pattern></defs>',
           f'<rect x="0" y="0" width="{W:.0f}" height="{H:.0f}" fill="#ffffff"/>']
    fills = {"SUBFAB": "#eceff1", "WAFFLE": "url(#hatch)", "RAISED": "#cfd8dc", "CLEANROOM": "#ffffff", "PLENUM": "#e1f5fe", "INTERSTITIAL": "#f5f5f5"}
    for lid, lv in levels.items():
        out.append(rect(fy0, lv["z0"], fy1, lv["z1"], fills.get(lid, "#fafafa"), 'stroke="#90a4ae" stroke-width="0.5"'))
        thin = lv["z1"] - lv["z0"] < 1.0
        dy = {"WAFFLE": 6, "RAISED": -4}.get(lid, 0) if thin else 0
        out.append(f'<text x="{left - 8:.0f}" y="{(pz(lv["z0"]) + pz(lv["z1"])) / 2 + 4 + dy:.1f}" font-size="10" text-anchor="end">'
                   f'{escape(short.get(lid, lv["name"].split(" (")[0]))} {lv["z0"]:g}-{lv["z1"]:g} m</text>')
    # zones on the cleanroom level with their FFU ceiling (opacity = coverage)
    for zl in model.zone_layouts:
        z = zl.zone
        x0, y0, x1, y1 = z["rect"]
        if z["building"] != "FAB1" or not (x0 <= x_cut <= x1):
            continue
        cov = float(value_of(z["ffu_coverage"]))
        ceil = zl.stocker.z + 7.0
        out.append(rect(y0, ceil - 0.05, y1, ceil + 0.35, "#455a64", f'fill-opacity="{0.25 + cov:.2f}"'))
        out.append(f'<text x="{(px(y0) + px(y1)) / 2:.1f}" y="{pz(ceil) - 6:.1f}" font-size="9" text-anchor="middle">'
                   f'{escape(z["name"].split(" (")[0])} · ISO {float(value_of(z["iso_class"])):g} · FFU {cov:.0%} · '
                   f'{"ULPA" if float(value_of(z["iso_class"])) <= 5 else "HEPA"}</text>')
        for tp in zl.tools:
            if tp.x - tp.sx / 2 <= x_cut <= tp.x + tp.sx / 2:
                out.append(rect(tp.y - tp.sy / 2, tp.z, tp.y + tp.sy / 2, tp.z + tp.h, "#78909c", 'stroke="#263238" stroke-width="0.5"'))
    colors = {"dry_pump": "#5c6bc0", "abatement": "#ffa726", "chiller": "#29b6f6", "rf_rack": "#455a64", "euv_source": "#ab47bc"}
    for b in arch.subfab_boxes:
        if b.x - b.sx / 2 <= x_cut <= b.x + b.sx / 2:
            out.append(rect(b.y - b.sy / 2, b.z, b.y + b.sy / 2, b.z + b.h, colors.get(b.kind, "#90a4ae"), 'stroke="#263238" stroke-width="0.4"'))
    grid = float(value_of(model.data.cleanroom["structure"]["subfab_column_grid_m"]))
    size = float(value_of(model.data.cleanroom["structure"]["column_size_m"]))
    wz0 = levels.get("WAFFLE", {"z0": 8.1})["z0"]
    for cy in sorted({round(y, 2) for _, y in arch.columns}):
        out.append(rect(cy - size / 2, 0, cy + size / 2, wz0, "#b0bec5", 'fill-opacity="0.6"'))
    mcol = {"pcw_supply": "#1e88e5", "pcw_return": "#90caf9", "upw_supply": "#00acc1", "upw_return": "#80deea", "cda": "#fdd835", "n2": "#66bb6a",
            "exhaust_acid": "#ef5350", "exhaust_alkaline": "#ab47bc", "exhaust_solvent": "#8d6e63", "exhaust_general": "#9e9e9e"}
    for m in arch.mains:
        (ax, ay, az), (bx, by, bz) = m.points[0], m.points[-1]
        if abs(ay - by) > 0.01 or not (min(ax, bx) <= x_cut <= max(ax, bx)):
            continue  # only mains running east-west cross this section
        if m.kind == "pipe":
            r = m.size[0] / 2
            out.append(f'<ellipse cx="{px(ay):.1f}" cy="{pz(az):.1f}" rx="{r * sy:.1f}" ry="{r * sz:.1f}" fill="{mcol.get(m.service, "#999")}" stroke="#263238" stroke-width="0.4"><title>{escape(m.id)}</title></ellipse>')
        else:
            w, h = m.size
            out.append(f'<rect x="{px(ay - w / 2):.1f}" y="{pz(az + h / 2):.1f}" width="{w * sy:.1f}" height="{h * sz:.1f}" '
                       f'fill="{mcol.get(m.service, "#999")}" stroke="#263238" stroke-width="0.4"><title>{escape(m.id)}</title></rect>')
    for c in arch.chases:
        x0, y0, x1, y1 = c["rect"]
        if not (x0 <= x_cut <= x1):
            continue
        out.append(rect(y0, c["z0"], y1, c["z1"], "#ffccbc", 'fill-opacity="0.8" stroke="#e64a19" stroke-width="0.6"'))
    for b in arch.dcc:
        if b.x - b.sx / 2 <= x_cut <= b.x + b.sx / 2:
            out.append(rect(b.y - b.sy / 2, b.z, b.y + b.sy / 2, b.z + b.h, "#4dd0e1", 'stroke="#00838f" stroke-width="0.6"'))
    # airflow loop arrows (schematic)
    def arrow(y0: float, z0: float, y1: float, z1: float, ret: bool) -> str:
        return (f'<line x1="{px(y0):.1f}" y1="{pz(z0):.1f}" x2="{px(y1):.1f}" y2="{pz(z1):.1f}" stroke="{"#d84315" if ret else "#1565c0"}" '
                f'stroke-width="1.6" marker-end="url(#{"ar" if ret else "ah"})"/>')
    for y in range(440, 630, 20):
        if 520 <= y <= 540:
            continue
        out.append(arrow(y, 16.2, y, 10.4, False))
        out.append(arrow(y, 9.4, y, 7.6, True))
    for side, yc in (("S", 424.0), ("N", 636.0)):
        mid = 482.0 if side == "S" else 584.0
        out.append(arrow(mid, 5.0, yc + (4 if side == "S" else -4), 5.0, True))
        out.append(arrow(yc, 6.0, yc, 15.0, True))
        out.append(arrow(yc, 16.0, yc, 18.5, False))
        out.append(arrow(yc + (6 if side == "S" else -6), 18.6, mid, 18.6, False))
    out.append(f'<text x="{px(fy0) + 2:.1f}" y="{pz(22.5):.1f}" font-size="9" fill="#bf360c">▾ return chase with dry cooling coils (both sides)</text>')
    out.append(f'<text x="{left:.0f}" y="18" font-size="13" font-weight="bold">Fab 1 north-south section at x = {x_cut:g} m (south left, north right)</text>')
    out.append(f'<text x="{left:.0f}" y="{H - 26:.0f}" font-size="10">Vertical scale x{sz / sy:g}. Blue: filtered supply air; orange: return air through '
               f'raised floor, waffle slab, sub-fab and return chases (dry coils in cyan) to the supply plenum.</text>')
    out.append(f'<text x="{left:.0f}" y="{H - 12:.0f}" font-size="10">Sub-fab: dry pumps (indigo), abatement (orange), chillers (cyan), RF racks (grey), '
               f'EUV source modules (purple); utility mains and exhaust ducts in section. Design levels ESTIMATED.</text>')
    out.append("</svg>")
    return "\n".join(out)


def render_all(out_dir: str | Path, model: FabModel | None = None) -> list[Path]:
    model = model or FabModel()
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, svg in (("site_plan.svg", site_plan_svg(model)), ("fab1_cleanroom_plan.svg", fab_plan_svg(model)),
                      ("fab1_section.svg", section_svg(model))):
        path = out / name
        path.write_text(svg, encoding="utf-8")
        paths.append(path)
    return paths

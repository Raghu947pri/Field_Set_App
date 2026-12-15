"""Render the master plan and the Fab 1 cleanroom layout as SVG (dependency-free).

The drawings are generated from the same master data the simulation and the 3D
clients use, so documentation can never drift from the model.
"""

from __future__ import annotations

from html import escape
from pathlib import Path
from typing import Any

from .fab.model import FabModel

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
    out.append(f'<text x="8" y="{H - 8:.0f}" font-size="11">Fab 1 cleanroom level - {len([t for t in layout["tools"] if t["building"] == "FAB1"])} tools, '
               f'OHT track {rail["track_length_m"]:.0f} m (teal), stockers (amber), airlocks (red)</text>')
    out.append("</svg>")
    return "\n".join(out)


def render_all(out_dir: str | Path, model: FabModel | None = None) -> list[Path]:
    model = model or FabModel()
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, svg in (("site_plan.svg", site_plan_svg(model)), ("fab1_cleanroom_plan.svg", fab_plan_svg(model))):
        path = out / name
        path.write_text(svg, encoding="utf-8")
        paths.append(path)
    return paths

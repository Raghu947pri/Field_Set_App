"""Parsers for small official files: PPAC PMUY workbook, IOCL price pages, PMUY portal
home page counters and the PMUY portal's Basic Safety Check campaign workbooks."""
from __future__ import annotations

import html as htmllib
import io
import re
from datetime import date, datetime
from pathlib import Path

import openpyxl
import pandas as pd

from ..states import is_aggregate_row, state_code


# ------------------------------------------------------------------ PPAC PMUY workbook
def parse_ppac_pmuy_xlsx(path: str | Path) -> pd.DataFrame:
    """State-wise cumulative PMUY connections; the header cell of column B is the as-on date."""
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb.worksheets[0]
    as_on: date | None = None
    rows = []
    for name, val in ws.iter_rows(min_col=1, max_col=2, values_only=True):
        if name is None:
            continue
        name = str(name).strip()
        if name.upper().startswith("STATE/UT"):
            as_on = val.date() if isinstance(val, datetime) else None
            continue
        if as_on is None or not isinstance(val, (int, float)):
            continue
        agg = is_aggregate_row(name)
        rows.append({
            "row_label": name,
            "state_code": None if agg else state_code(name),
            "is_aggregate": agg,
            "pmuy_connections": float(val),
        })
    if as_on is None:
        raise ValueError("as-on date header not found in PPAC PMUY workbook")
    df = pd.DataFrame(rows)
    df["as_on"] = as_on.isoformat()
    return df


# --------------------------------------------------------------------------- IOCL prices
_CITIES = ("Delhi", "Kolkata", "Mumbai", "Chennai")


def _price(tok) -> float | None:
    s = str(tok).strip()
    if not s or s.lower().startswith("no change") or s.lower() == "nan":
        return None
    return float(s.replace(",", ""))


def parse_iocl_price_history(path: str | Path) -> pd.DataFrame:
    """Return one row per (revision date, city). 'No Change' cells carry the prior price."""
    tables = pd.read_html(io.StringIO(Path(path).read_text(encoding="utf-8")), flavor="lxml")
    t = next(t for t in tables if {"Month", *_CITIES} <= set(map(str, t.columns)))
    t = t.copy()
    t["effective_date"] = pd.to_datetime(t["Month"].str.strip(), format="%B %d, %Y").dt.date
    t = t.sort_values("effective_date")
    recs = []
    last: dict[str, float | None] = {c: None for c in _CITIES}
    for _, r in t.iterrows():
        for c in _CITIES:
            v = _price(r[c])
            carried = v is None
            if carried:
                v = last[c]
            if v is None:
                continue
            last[c] = v
            recs.append({"effective_date": r["effective_date"].isoformat(), "city": c,
                         "price_rs": v, "carried_forward": carried})
    return pd.DataFrame(recs)


def parse_iocl_current_14kg(path: str | Path) -> pd.DataFrame:
    """Current 14.2 kg prices and the page's 'Last updated on' date for that table."""
    s = Path(path).read_text(encoding="utf-8")
    m = re.search(r"Non-Subsidised Prices of Indane in Metros\s*\(Rs\./14\.2 kg cylinder\)(.*?)</table>", s, flags=re.S | re.I)
    if not m:
        txt = htmllib.unescape(re.sub(r"<[^>]+>", " ", s))
        m2 = re.search(r"Non-Subsidised Prices of Indane in Metros\s*\(Rs\./14\.2 kg cylinder\)", txt)
        raise ValueError("14.2 kg table not found" if not m2 else "14.2 kg table markup changed")
    block = m.group(0)
    upd = re.search(r"Last updated on\s+([A-Z][a-z]+ \d{1,2}, \d{4})", htmllib.unescape(re.sub(r"<[^>]+>", " ", block)))
    if not upd:
        raise ValueError("'Last updated on' date not found for 14.2 kg table")
    eff = datetime.strptime(upd.group(1), "%B %d, %Y").date().isoformat()
    table = pd.read_html(io.StringIO(block[block.find("<table"):]), flavor="lxml")[0]
    recs = [{"effective_date": eff, "city": str(r["Metros"]).strip(), "price_rs": _price(r["Prices"]),
             "carried_forward": False} for _, r in table.iterrows()]
    return pd.DataFrame(recs)


# --------------------------------------------------------------------- PMUY portal home
def parse_pmuy_portal_counters(path: str | Path) -> list[dict]:
    s = Path(path).read_text(encoding="utf-8", errors="ignore")
    txt = htmllib.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r"<script.*?</script>|<style.*?</style>", "", s, flags=re.S))))
    out = []
    pats = [
        ("pmuy_connections_released_total", r"(Total Connections Released under Pradhan Mantri Ujjwala Yojana) \*as on (\d{1,2} \w{3} \d{4}) ([\d,]+)"),
        ("pmuy_connections_latest_extension", r"(Connections released under the latest PMUY extension \(25 lakh\)) \*as on (\d{1,2} \w{3} \d{4}) ([\d,]+)"),
    ]
    for metric, pat in pats:
        m = re.search(pat, txt)
        if not m:
            raise ValueError(f"PMUY portal counter not found: {metric}")
        out.append({
            "metric": metric,
            "label": m.group(1),
            "as_on": datetime.strptime(m.group(2), "%d %b %Y").date().isoformat(),
            "value": float(m.group(3).replace(",", "")),
            "quote": m.group(0),
        })
    m = re.search(r"(conducting free door-to-door safety checks covering about ([\d.]+) crore households\. During the campaign, ([\d.]+) Crore old/spurious LPG hoses were replaced)", txt)
    if m:
        out.append({"metric": "bsc_campaign_households_crore", "label": "Basic Safety Check campaign FY 2024-25", "as_on": None,
                    "value": float(m.group(2)), "quote": m.group(1)})
    return out


# ----------------------------------------------------------- Basic Safety Check campaign
def parse_bsc_state(path: str | Path) -> pd.DataFrame:
    df = pd.read_excel(path, engine="openpyxl")
    df.columns = ["row_label", "bsc_done", "hoses_replaced"]
    df["row_label"] = df["row_label"].astype(str).str.strip()
    df["is_aggregate"] = df["row_label"].map(is_aggregate_row)
    df["state_code"] = [None if a else state_code(n) for n, a in zip(df["row_label"], df["is_aggregate"])]
    return df


def parse_bsc_district(path: str | Path) -> pd.DataFrame:
    raw = pd.read_excel(path, engine="openpyxl", header=None)
    hdr = raw.index[raw.iloc[:, 0].astype(str).str.strip().eq("State")][0]
    df = raw.iloc[hdr + 1:, :4].copy()
    df.columns = ["state_label", "district_label", "bsc_done", "hoses_replaced"]
    df = df.dropna(subset=["state_label"])
    df["state_label"] = df["state_label"].astype(str).str.strip()
    df["is_aggregate"] = df["state_label"].map(is_aggregate_row)
    df["state_code"] = [None if a else state_code(n) for n, a in zip(df["state_label"], df["is_aggregate"])]
    df["district_label"] = df["district_label"].astype("string").str.strip()
    for c in ("bsc_done", "hoses_replaced"):
        df[c] = pd.to_numeric(df[c])
    return df.reset_index(drop=True)

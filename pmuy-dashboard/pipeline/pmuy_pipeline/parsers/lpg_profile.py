"""Parser for PPAC's half-yearly / quarterly *LPG Profile Report* PDFs.

Text is extracted with poppler's ``pdftotext -layout`` (keeps table columns on one
line). Each State/UT table is located by its caption, then rows are read until the
``All India`` row. Sub-total rows are kept (flagged ``is_aggregate``) so validation can
re-add States and compare with PPAC's own regional and national totals.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

import pandas as pd

from ..states import is_aggregate_row, state_code

NUM = r"(?:-?\d[\d,]*\.?\d*|-)"
ROW_RE = re.compile(rf"^(?P<name>.*?[A-Za-z)\]*^#&])\s+(?P<nums>{NUM}(?:\s+{NUM})*)\s*$")


def extract_text(pdf_path: str | Path) -> str:
    """Return layout-preserving text of a PDF (requires poppler-utils' pdftotext)."""
    exe = shutil.which("pdftotext")
    if exe is None:
        raise RuntimeError("pdftotext (poppler-utils) is required to parse PPAC PDFs")
    out = subprocess.run([exe, "-layout", str(pdf_path), "-"], check=True, capture_output=True)
    return out.stdout.decode("utf-8", errors="replace")


def _num(tok: str) -> float | None:
    tok = tok.replace(",", "").lstrip("*")
    if tok in {"-", ""}:
        return None
    return float(tok)


def _clean_name(name: str) -> str:
    return re.sub(r"[*^#]+", "", name).strip()


@dataclass
class TableSpec:
    key: str
    caption: str  # regex matched against a line; may capture an as-on date (dd.mm.yyyy)
    columns: tuple[str, ...]
    unit: str


def _caption_line(lines: list[str], caption: str) -> tuple[int, re.Match]:
    """Index of the caption line of the table itself (skipping table-of-contents entries)."""
    rx = re.compile(caption, re.I)
    hits = [(i, m) for i, ln in enumerate(lines) if (m := rx.search(ln))]
    hits = [(i, m) for i, m in hits if "...." not in lines[i] and "…" not in lines[i]]
    if not hits:
        raise ValueError(f"caption not found: {caption}")
    return hits[-1]


def parse_state_table(text: str, spec: TableSpec) -> pd.DataFrame:
    lines = text.splitlines()
    start, m = _caption_line(lines, spec.caption)
    as_on = None
    if m.groups():
        as_on = datetime.strptime(m.group(1), "%d.%m.%Y").date().isoformat()
    rows = []
    for ln in lines[start + 1: start + 200]:
        mm = ROW_RE.match(ln.strip())
        if not mm:
            continue
        nums = mm.group("nums").split()
        if len(nums) != len(spec.columns):
            continue
        name = _clean_name(mm.group("name"))
        agg = is_aggregate_row(name)
        code = None if agg else state_code(name)
        rows.append({
            "table": spec.key,
            "row_label": name,
            "state_code": code,
            "is_aggregate": agg,
            **{c: _num(v) for c, v in zip(spec.columns, nums)},
        })
        if agg and name.lower().replace(" ", "") in {"allindia"}:
            break
    df = pd.DataFrame(rows)
    if df.empty or not df["row_label"].str.lower().str.replace(" ", "").eq("allindia").any():
        raise ValueError(f"{spec.key}: table not parsed completely (no All India row)")
    df["as_on"] = as_on
    df["unit"] = spec.unit
    return df


H1_TABLES = (
    TableSpec("pmuy_connections", r"Table\s*12\s*:\s*State-wise PMUY connections as on (\d{2}\.\d{2}\.\d{4})", ("pmuy_connections",), "Nos."),
    TableSpec("active_domestic_customers", r"Table\s*6\s*:\s*Active domestic LPG customer population in Lakhs as on (\d{2}\.\d{2}\.\d{4})", ("active_domestic_customers_lakh",), "lakh"),
    TableSpec("distributors", r"Number of LPG distributors as on (\d{2}\.\d{2}\.\d{4})", ("sheheri", "rurban", "gramin", "durgam", "total"), "Nos."),
    TableSpec("domestic_sales", r"Table\s*4\s*:\s*Domestic LPG Sales during Apr-Sep", ("packed_domestic_tmt",), "TMT"),
    TableSpec("scheme_beneficiaries", r"Table\s*11\s*:\s*Beneficiaries covered under various schemes", ("state_scheme", "csr_funds", "pmuy"), "Nos."),
    TableSpec("waiting_list", r"Table\s*10\s*:\s*LPG Waiting List in Numbers as on (\d{2}\.\d{2}\.\d{4})", ("waiting_list",), "Nos."),
    TableSpec("bottling", r"Table\s*2\s*:\s*Number of bottling plants & bottling capacity as on (\d{2}\.\d{2}\.\d{4})", ("bottling_plants", "bottling_capacity_tmtpa"), "Nos. / TMTPA"),
)

Q1_TABLES = (
    TableSpec("pmuy_connections", r"Table\s*12\s*:\s*State-wise PMUY connections as on (\d{2}\.\d{2}\.\d{4})", ("pmuy_connections",), "Nos."),
    TableSpec("active_domestic_customers", r"Table\s*7\s*:\s*Active domestic LPG customer population(?: in Lakhs)? as on (\d{2}\.\d{2}\.\d{4})", ("active_domestic_customers_lakh",), "lakh"),
    TableSpec("distributors", r"Table\s*4\s*:\s*Number of LPG distributors as on (\d{2}\.\d{2}\.\d{4})", ("sheheri", "rurban", "gramin", "durgam", "total"), "Nos."),
)


def parse_tables(text: str, specs: tuple[TableSpec, ...], report_as_on: str) -> dict[str, pd.DataFrame]:
    out = {}
    for spec in specs:
        df = parse_state_table(text, spec)
        if df["as_on"].isna().all():
            df["as_on"] = report_as_on
        out[spec.key] = df
    return out


# --------------------------------------------------------------------------- Table 1
_YEAR_COLS = [*(str(y) for y in range(2008, 2027))]


def _glance_columns(text: str) -> list[str]:
    """Column labels of 'Table 1: LPG marketing at a glance' (years as on 1 April + latest date)."""
    m = re.search(r"UNIT\s+((?:20\d\d\s+)+)(\d{2}\.\d{2}\.\d{4})", text)
    if not m:
        raise ValueError("Table 1 header not found")
    years = m.group(1).split()
    return [*years, m.group(2)]


def _values_after(line: str, marker: str) -> list[str]:
    tail = line.split(marker, 1)[1]
    return re.findall(r"\*?-?\d[\d,]*\.?\d*%?|(?<!\S)-(?!\S)", tail)


def parse_marketing_at_a_glance(text: str) -> pd.DataFrame:
    """National time series from Table 1 (values as on 1 April of each year + latest date).

    Rows are right-aligned in the PDF (early years blank), so N values map to the last N
    column labels. Coverage values marked '*' are flagged.
    """
    cols = _glance_columns(text)
    lines = text.splitlines()
    i0 = next(i for i, ln in enumerate(lines) if "Table 1: LPG marketing at a glance" in ln and "...." not in ln)
    block = lines[i0: i0 + 60]

    def series(metric: str, unit: str, tokens: list[str]) -> list[dict]:
        labels = cols[-len(tokens):]
        recs = []
        for lab, tok in zip(labels, tokens):
            flag = tok.startswith("*")
            val = _num(tok.rstrip("%")) if tok != "-" else None
            as_on = f"{lab}-04-01" if re.fullmatch(r"20\d\d", lab) else datetime.strptime(lab, "%d.%m.%Y").date().isoformat()
            recs.append({"metric": metric, "unit": unit, "as_on": as_on, "column_label": lab,
                         "value": val, "flag": "estimate marked * in source" if flag else None})
        return recs

    recs: list[dict] = []
    for j, ln in enumerate(block):
        s = ln.strip()
        if s.startswith("LPG Active") and "(Lakh)" in s:
            recs += series("active_domestic_customers", "lakh", _values_after(s, "(Lakh)"))
        elif s.startswith("(Percent)"):
            recs += series("lpg_coverage_estimated", "%", _values_after(s, "(Percent)"))
        elif s.startswith("(Lakh)") and j + 1 < len(block) and "PMUY Beneficiaries" in block[j + 1]:
            recs += series("pmuy_beneficiaries", "lakh", _values_after(s, "(Lakh)"))
        elif s.startswith("LPG Distributors") and "(No.)" in s:
            recs += series("lpg_distributors", "Nos.", _values_after(s, "(No.)"))
        elif s.startswith("LPG Sales") and "(MMT)" in s:
            recs += series("domestic_lpg_sales_fy", "MMT", _values_after(s, "(MMT)"))
        elif s.startswith("Enrolment") and "(Lakh)" in s:
            recs += series("domestic_enrolment_fy", "lakh", _values_after(s, "(Lakh)"))
    df = pd.DataFrame(recs)
    needed = {"active_domestic_customers", "pmuy_beneficiaries", "lpg_distributors", "lpg_coverage_estimated"}
    missing = needed - set(df["metric"]) if not df.empty else needed
    if missing:
        raise ValueError(f"Table 1 rows not parsed: {sorted(missing)}")
    return df


def parse_headlines(text: str) -> dict:
    """Headline statements from the report's summary (exact sentences kept as evidence)."""
    flat = re.sub(r"\s+", " ", text)
    out: dict = {}
    m = re.search(r"LPG access saturation of the country estimated based on active domestic connections and estimated households as on (\d{2}\.\d{2}\.\d{4}),? is around ([\d.]+)%", flat)
    if m:
        out["lpg_access_saturation_pct"] = {"value": float(m.group(2)), "as_on": datetime.strptime(m.group(1), "%d.%m.%Y").date().isoformat(), "quote": m.group(0)}
    m = re.search(r"total ([\d.]+) lakhs connections have issued under PMUY-II extended scheme \(Sept.25 Extension\)", flat)
    if m:
        out["pmuy_extension_2025_lakh"] = {"value": float(m.group(1)), "quote": m.group(0)}
    m = re.search(r"As on (\d{2}\.\d{2}\.\d{4}) PSU OMCs \(IOCL, BPCL and HPCL\) together have ([\d.]+) crore active LPG customers in the domestic category who are being served by ([\d,]+) LPG distributors", flat)
    if m:
        out["active_customers_crore"] = {"value": float(m.group(2)), "as_on": datetime.strptime(m.group(1), "%d.%m.%Y").date().isoformat(), "quote": m.group(0)}
    m = re.search(r"(issuance new Connections has been put on hold since the West Asia Crisis began[^.]*\.)", flat)
    if m:
        out["new_connections_on_hold_note"] = {"quote": m.group(1)}
    m = re.search(r"(PSU OMCs sold nearly [\d.]+ MMT of LPG in Apr-Sep.26 and recorded a de-growth of [\d.]+% in total LPG sales as compared to Apr-Sep.25\.)", flat)
    if m:
        out["sales_degrowth_note"] = {"quote": m.group(1)}
    return out


def report_as_on(text: str) -> date:
    m = re.search(r"Table\s*12\s*:\s*State-wise PMUY connections as on (\d{2}\.\d{2}\.\d{4})", text)
    if not m:
        raise ValueError("cannot determine report date")
    return datetime.strptime(m.group(1), "%d.%m.%Y").date()

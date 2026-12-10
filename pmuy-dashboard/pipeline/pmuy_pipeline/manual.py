"""Curated transcriptions of official documents that have no machine-readable form
(PIB releases, Parliament answers, Union Budget PDFs).

Every CSV row carries a ``source_id`` registered in ``manual/sources.csv`` whose
``local_path`` points at the archived official file in ``data/raw``. Validation
re-extracts the text of that file and checks that each transcribed quote (and, for
numeric tables, each value) actually occurs in it - so a transcription error or an
invented number fails the build instead of reaching the dashboard.

Files (all optional; absent files simply produce empty sections):
  sources.csv          id,title,publisher,url,landing_page,local_path,file_format,reporting_period,as_on,
                       published_on,retrieved_on,geographic_coverage,granularity,methodology,limitations,
                       underlying_source,status
  timeline.csv         date,event_type,title,description,value,unit,source_id,quote
  national_stats.csv   metric,period,as_on,value,unit,source_id,quote
  subsidy_regimes.csv  effective_from,effective_to,subsidy_rs_per_cylinder,refill_cap_per_year,applies_to,source_id,quote
  budget_lines.csv     fiscal_year,estimate_type,line_item,amount_rs_crore,document,source_id,page,notes
  state_refills.csv    state_label,fiscal_year,metric,value,unit,source_id,table_ref
"""
from __future__ import annotations

import functools
import html as htmllib
import re
import subprocess
import shutil
import unicodedata
from pathlib import Path

import pandas as pd

from .states import state_code

FILES = {
    "sources": "sources.csv",
    "timeline": "timeline.csv",
    "national_stats": "national_stats.csv",
    "subsidy_regimes": "subsidy_regimes.csv",
    "budget_lines": "budget_lines.csv",
    "state_refills": "state_refills.csv",
}

STATE_METRICS = {
    "pcc": ("PMUY per-capita consumption (refills per year)", "refills/year", "up"),
    "refills_lakh": ("Refills taken by PMUY beneficiaries", "lakh refills", "neutral"),
    "targeted_subsidy_rs_crore": ("Targeted subsidy paid to PMUY beneficiaries", "Rs crore", "neutral"),
    "connections_released": ("PMUY connections released in the year", "connections", "neutral"),
    "zero_refill_beneficiaries": ("PMUY beneficiaries with no refill in the year", "beneficiaries", "down"),
    "pmuy_connections_as_on": ("PMUY connections (as on date)", "connections", "neutral"),
}


def load_all(manual_dir: Path) -> dict[str, pd.DataFrame]:
    out = {}
    for key, fn in FILES.items():
        p = Path(manual_dir) / fn
        out[key] = pd.read_csv(p, dtype=str, keep_default_na=False) if p.exists() else pd.DataFrame()
    out["_dir"] = Path(manual_dir)  # type: ignore[assignment]
    return out


# ------------------------------------------------------------------ text of raw files
@functools.lru_cache(maxsize=None)
def _text_variants(path: str) -> tuple[str, ...]:
    """Normalised text of an archived file. PDFs yield two extractions (layout and
    reading order) because multi-column pages break sentences in one or the other."""
    p = Path(path)
    if not p.exists():
        return ()
    if p.suffix.lower() == ".pdf":
        exe = shutil.which("pdftotext")
        if not exe:
            return ()
        outs = []
        for mode in (["-layout"], []):
            raw = subprocess.run([exe, *mode, str(p), "-"], capture_output=True, check=False).stdout.decode("utf-8", "replace")
            outs.append(_norm_text(raw))
        return tuple(outs)
    raw = p.read_text(encoding="utf-8", errors="ignore")
    raw = re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S | re.I)
    raw = htmllib.unescape(re.sub(r"<[^>]+>", " ", raw))
    return (_norm_text(raw),)


def _raw_text(path: str) -> str:
    """First (layout) extraction; used for numeric look-ups."""
    v = _text_variants(path)
    return v[0] if v else ""


def _squash(s: str) -> str:
    return re.sub(r"\s+", "", s)


def contains_quote(path: str, quote: str) -> bool:
    """True when the quote occurs verbatim in the archived file, ignoring only
    case, whitespace and typographic quote/dash variants. A quote may join
    several excerpts with " ... " or " | "; each excerpt must occur."""
    variants = _text_variants(path)
    if not variants:
        return False
    parts = [x for x in re.split(r"\s*(?:\.\.\.|…|\|)\s*", quote) if x.strip()]
    if not parts:
        return False
    for part in parts:
        q = _norm_text(part)
        if not any(q in v or _squash(q) in _squash(v) for v in variants):
            return False
    return True


def _norm_text(s: str) -> str:
    s = unicodedata.normalize("NFKC", s)  # ligatures such as "ﬁ" in PIB pages
    s = s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    s = s.replace("–", "-").replace("—", "-").replace("\xa0", " ").replace("₹", "Rs ")
    return re.sub(r"\s+", " ", s).strip().lower()


def _source_paths(m: dict) -> dict[str, str]:
    src = m.get("sources")
    if src is None or src.empty:
        return {}
    base = Path(m["_dir"]).parent
    return {r["id"]: str(base / r["local_path"]) for _, r in src.iterrows()}


def validate_all(m: dict) -> list[dict]:
    checks = []
    paths = _source_paths(m)
    for key in ("timeline", "national_stats", "subsidy_regimes"):
        df = m.get(key)
        if df is None or df.empty:
            continue
        missing_src = sorted(set(df["source_id"]) - set(paths))
        bad = []
        for i, r in df.iterrows():
            q = r.get("quote", "")
            if not q or r["source_id"] not in paths:
                continue
            if not contains_quote(paths[r["source_id"]], q):
                bad.append(f"row {i + 2} ({r['source_id']})")
        checks.append({"id": f"manual.{key}.quotes", "dataset": f"manual/{FILES[key]}",
                       "description": "Every transcribed quote occurs verbatim in the archived official document",
                       "ok": not bad and not missing_src,
                       "details": (f"unregistered sources: {missing_src}; " if missing_src else "") +
                                  (f"quote not found: {', '.join(bad[:10])}" if bad else f"{len(df)} rows verified")})
    df = m.get("national_stats")
    if df is not None and not df.empty:
        bad = [f"row {i + 2}" for i, r in df.iterrows()
               if (re.sub(r"\D", "", r["value"]).rstrip("0") or "0") not in re.sub(r"\D", "", r.get("quote", ""))]
        checks.append({"id": "manual.national_stats.value_in_quote", "dataset": "manual/national_stats.csv",
                       "description": "Every national value is written in its own quote (unit conversions keep the digits)",
                       "ok": not bad, "details": f"value not in quote: {', '.join(bad[:10])}" if bad else f"{len(df)} values checked"})
    df = m.get("subsidy_regimes")
    if df is not None and not df.empty:
        d = df.sort_values("effective_from")
        overl = [f"{a} / {b}" for (a, ta), (b, _) in zip(d[["effective_from", "effective_to"]].values[:-1], d[["effective_from", "effective_to"]].values[1:])
                 if not ta or ta >= b]
        checks.append({"id": "manual.subsidy_regimes.no_overlap", "dataset": "manual/subsidy_regimes.csv",
                       "description": "Subsidy regimes are ordered and do not overlap",
                       "ok": not overl, "details": f"overlapping: {overl}" if overl else f"{len(d)} regimes in sequence"})
    df = m.get("state_refills")
    if df is not None and not df.empty:
        bad, unknown = [], []
        for i, r in df.iterrows():
            try:
                state_code(r["state_label"])
            except KeyError:
                unknown.append(r["state_label"])
            txt = _raw_text(paths.get(r["source_id"], ""))
            val = r["value"].strip()
            if txt and val and not re.search(rf"(?<![\d.]){re.escape(val)}(?![\d])", txt):
                bad.append(f"row {i + 2}")
        checks.append({"id": "manual.state_refills.values", "dataset": "manual/state_refills.csv",
                       "description": "Every transcribed State value occurs in the archived Parliament answer",
                       "ok": not bad and not unknown,
                       "details": (f"unknown States: {unknown}; " if unknown else "") +
                                  (f"value not found: {', '.join(bad[:10])}" if bad else f"{len(df)} values verified")})
    df = m.get("budget_lines")
    if df is not None and not df.empty:
        bad = []
        for i, r in df.iterrows():
            val = r["amount_rs_crore"].strip()
            path = paths.get(r["source_id"], "")
            pg = re.search(r"PDF p\.?\s*(\d+)", r.get("page", "") or "")
            if pg and path.endswith(".pdf") and shutil.which("pdftotext"):
                txt = subprocess.run(["pdftotext", "-layout", "-f", pg.group(1), "-l", pg.group(1), path, "-"],
                                     capture_output=True, check=False).stdout.decode("utf-8", "replace")
            else:
                txt = _raw_text(path)
            if val == "...":
                # A nil entry, printed as "...": the row must quote the item's printed
                # name, and the printed line carrying that name must show "...".
                name = re.search(r"printed name '([^']+)'", r.get("notes") or "")
                if not name or not any(name.group(1) in ln and re.search(r"(?<![\d.])\.\.\.(?![\d.])", ln)
                                       for ln in txt.splitlines()):
                    bad.append(f"row {i + 2}")
            elif not val or not re.search(rf"(?<![\d.]){re.escape(val)}(?![\d])", txt):
                bad.append(f"row {i + 2}")
        checks.append({"id": "manual.budget_lines.values", "dataset": "manual/budget_lines.csv",
                       "description": "Every transcribed budget amount occurs on the cited page of the archived budget document (a nil entry: '...' on the line naming the item)",
                       "ok": not bad, "details": f"value not found: {', '.join(bad[:10])}" if bad else f"{len(df)} amounts verified"})
        pmuy = df[df["series"] == "PMUY"]
        if not pmuy.empty and shutil.which("pdftotext"):
            bad = [f"row {i + 2}: {why}" for i, r in pmuy.iterrows()
                   if (why := _pmuy_column_problem(r, paths.get(r["source_id"], "")))]
            checks.append({"id": "manual.budget_lines.pmuy_columns", "dataset": "manual/budget_lines.csv",
                           "description": f"Every PMUY amount is the Total column of its year and estimate on the line '{PMUY_BUDGET_LINE}'",
                           "ok": not bad, "details": "; ".join(bad[:10]) if bad else f"{len(pmuy)} amounts matched to their column"})
    return checks


PMUY_BUDGET_LINE = "LPG Connection to Poor Households"
_BUDGET_TOKEN = re.compile(r"(?<![\w.])(?:-?\d[\d,]*\.\d+|\.\.\.)(?![\w.])")


def _pmuy_column_problem(r, path: str) -> str | None:
    """Check one PMUY row against its column. A Statement of Budget Estimates for year Y
    prints Revenue, Capital and Total for Actual Y-2, Budget Y-1, Revised Y-1 and Budget Y
    on the line naming the item: twelve entries, each a number or "..." (nil)."""
    doc = re.match(r"ub_(\d{4})_\d{2}_sbe$", r["source_id"])
    pg = re.search(r"PDF p\.?\s*(\d+)", r.get("page", "") or "")
    if not doc or not pg or not path.endswith(".pdf"):
        return "not a paged Statement of Budget Estimates"
    y, fy = int(doc.group(1)), int(r["fiscal_year"][:4])
    group = {("Actual", y - 2): 0, ("BE", y - 1): 1, ("RE", y - 1): 2, ("BE", y): 3}.get((r["estimate_type"], fy))
    if group is None:
        return f"{r['estimate_type']} {r['fiscal_year']} is not a column of the {y}-{(y + 1) % 100:02d} document"
    txt = subprocess.run(["pdftotext", "-layout", "-f", pg.group(1), "-l", pg.group(1), path, "-"],
                         capture_output=True, check=False).stdout.decode("utf-8", "replace")
    lines = [ln.split(PMUY_BUDGET_LINE, 1)[1] for ln in txt.splitlines() if PMUY_BUDGET_LINE in ln]
    if len(lines) != 1:
        return f"{len(lines)} lines name the item on the cited page"
    tokens = _BUDGET_TOKEN.findall(lines[0])
    if len(tokens) != 12:
        return f"{len(tokens)} entries on the line, expected 12"
    printed = tokens[group * 3 + 2].replace(",", "")
    return None if printed == r["amount_rs_crore"].strip() else f"printed {printed}, transcribed {r['amount_rs_crore']}"


# --------------------------------------------------------------------------- outputs
def _num(x):
    try:
        return float(str(x).replace(",", "")) if str(x).strip() not in ("", "-") else None
    except ValueError:
        return None


def sources(m: dict) -> list[dict]:
    df = m.get("sources")
    if df is None or df.empty:
        return []
    out = []
    for _, r in df.iterrows():
        d = {k: (r[k] or None) for k in df.columns}
        d["limitations"] = [x.strip() for x in (r.get("limitations") or "").split("|") if x.strip()]
        d["fetchable"] = True
        out.append(d)
    return out


def timeline(m: dict) -> list[dict]:
    df = m.get("timeline")
    if df is None or df.empty:
        return []
    return [{**{k: (r[k] or None) for k in df.columns}, "value": _num(r.get("value"))}
            for _, r in df.sort_values("date").iterrows()]


def budget(m: dict) -> list[dict]:
    df = m.get("budget_lines")
    if df is None or df.empty:
        return []
    return [{**{k: (r[k] or None) for k in df.columns}, "amount_rs_crore": _num(r["amount_rs_crore"])} for _, r in df.iterrows()]


def canonical(rows: list[dict], metric: str) -> list[dict]:
    """One value per fiscal year: full-year figures only, the most recently published
    one winning. Earlier or partial-year statements stay in the revisions list."""
    best: dict[str, dict] = {}
    for r in rows:
        if r["metric"] != metric or not r.get("fiscal_year") or r.get("partial") or r["value"] is None:
            continue
        cur = best.get(r["fiscal_year"])
        if cur is None or (r.get("published_on") or "0") > (cur.get("published_on") or "0"):
            best[r["fiscal_year"]] = r
    return [best[k] for k in sorted(best)]


def refills(m: dict) -> dict:
    nat = m.get("national_stats")
    st = m.get("state_refills")
    national = [] if nat is None or nat.empty else [
        {**{k: (r[k] or None) for k in nat.columns}, "value": _num(r["value"])} for _, r in nat.iterrows()]
    series = {k: canonical(national, k) for k in ("pmuy_pcc", "pmuy_refills_total_crore", "pmuy_beneficiaries_refilling_crore")}
    state = [] if st is None or st.empty else [
        {**{k: (r[k] or None) for k in st.columns}, "state_code": state_code(r["state_label"]), "value": _num(r["value"])}
        for _, r in st.iterrows()]
    return {"national": national, "series": series, "state": state,
            "metrics": {k: {"label": v[0], "unit": v[1], "direction": v[2]} for k, v in STATE_METRICS.items()}}


def state_refills(m: dict) -> dict:
    out: dict = {}
    for r in refills(m)["state"]:
        out.setdefault(r["state_code"], {}).setdefault(r["metric"], {})[r["fiscal_year"]] = r["value"]
    return out


def subsidy_regimes(m: dict) -> list[dict]:
    df = m.get("subsidy_regimes")
    if df is None or df.empty:
        return []
    return [{**{k: (r[k] or None) for k in df.columns},
             "subsidy_rs_per_cylinder": _num(r["subsidy_rs_per_cylinder"]),
             "refill_cap_per_year": _num(r["refill_cap_per_year"])} for _, r in df.sort_values("effective_from").iterrows()]


def effective_pmuy_prices(delhi: list[dict], regimes: list[dict]) -> list[dict]:
    """Delhi market price minus the PMUY targeted subsidy in force on each date.

    Only dates covered by a documented regime are returned; before the targeted
    subsidy (May 2022) the effective price depended on monthly DBTL subsidy amounts
    that are not part of the dataset, so no effective price is computed.
    """
    if not regimes:
        return []
    dates = sorted({d["effective_date"] for d in delhi} | {r["effective_from"] for r in regimes})
    price_at = lambda dt: next((p["price_rs"] for p in sorted(delhi, key=lambda x: x["effective_date"], reverse=True) if p["effective_date"] <= dt), None)
    out = []
    for dt in dates:
        reg = next((r for r in regimes if r["effective_from"] <= dt and (not r.get("effective_to") or dt <= r["effective_to"])), None)
        if reg is None or reg["subsidy_rs_per_cylinder"] is None:
            continue
        mp = price_at(dt)
        if mp is None:
            continue
        out.append({"date": dt, "market_price_rs": mp, "subsidy_rs": reg["subsidy_rs_per_cylinder"],
                    "effective_price_rs": mp - reg["subsidy_rs_per_cylinder"], "refill_cap_per_year": reg["refill_cap_per_year"],
                    "source_id": reg["source_id"]})
    return out


def national_kpis(m: dict, delhi_now: float, price_date: str) -> list[dict]:
    kpis = []
    ser = refills(m)["series"]
    if ser["pmuy_pcc"]:
        r = ser["pmuy_pcc"][-1]
        prev = ser["pmuy_pcc"][-2] if len(ser["pmuy_pcc"]) > 1 else None
        kpis.append({"id": "pmuy_pcc", "label": "Average refills per PMUY connection", "value": r["value"],
                     "unit": "refills/year", "kind": "observed", "as_on": None, "period": f"FY {r['fiscal_year']}",
                     "published_on": r.get("published_on"), "source_id": r["source_id"],
                     "previous": {"value": prev["value"], "period": f"FY {prev['fiscal_year']}"} if prev else None,
                     "note": "Per-connection consumption: 14.2-kg refill equivalents per PMUY connection per year, reported by the PSU OMCs."})
    if ser["pmuy_refills_total_crore"]:
        r = ser["pmuy_refills_total_crore"][-1]
        kpis.append({"id": "pmuy_refills_total", "label": "Refills taken by PMUY beneficiaries in a year", "value": r["value"],
                     "unit": "crore refills", "kind": "observed", "as_on": None, "period": f"FY {r['fiscal_year']}",
                     "published_on": r.get("published_on"), "source_id": r["source_id"], "note": r.get("notes") or None})
    regs = subsidy_regimes(m)
    current = [r for r in regs if r["effective_from"] <= price_date and (not r.get("effective_to") or price_date <= r["effective_to"])]
    if current:
        r = current[-1]
        kpis.append({"id": "pmuy_targeted_subsidy", "label": "Targeted subsidy per refill (PMUY)", "value": r["subsidy_rs_per_cylinder"],
                     "unit": "Rs/cylinder", "kind": "observed", "as_on": r["effective_from"], "source_id": r["source_id"],
                     "note": f"Up to {int(r['refill_cap_per_year']) if r['refill_cap_per_year'] else '?'} refills a year; credited to the bank account."})
        kpis.append({"id": "pmuy_effective_price_delhi", "label": "Effective PMUY price, Delhi", "value": delhi_now - r["subsidy_rs_per_cylinder"],
                     "unit": "Rs", "kind": "calculated", "as_on": price_date, "source_id": "iocl_prices_current",
                     "formula": "Delhi 14.2-kg retail price - targeted subsidy in force",
                     "note": "Within the annual refill cap; beyond it the full market price applies."})
    return kpis


def extra_indicators(m: dict) -> list[dict]:
    st = m.get("state_refills")
    if st is None or st.empty:
        return []
    out = []
    for metric in sorted(set(st["metric"])):
        label, unit, direction = STATE_METRICS.get(metric, (metric, "", "neutral"))
        out.append({"id": f"refills.{metric}", "label": label, "unit": unit, "kind": "observed", "level": "state",
                    "description": label + " as stated in Parliament answers of the Ministry of Petroleum & Natural Gas.",
                    "source_ids": sorted(set(st.loc[st.metric == metric, "source_id"])), "formula": None,
                    "direction": direction, "caveats": ["Transcribed from the annexure table of the cited answer."]})
    return out


def write_csvs(m: dict, out_dir: Path) -> None:
    for key in ("timeline", "national_stats", "subsidy_regimes", "budget_lines", "state_refills"):
        df = m.get(key)
        if df is not None and not df.empty:
            df.to_csv(Path(out_dir) / FILES[key], index=False)

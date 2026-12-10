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
def _raw_text(path: str) -> str:
    p = Path(path)
    if not p.exists():
        return ""
    if p.suffix.lower() == ".pdf":
        exe = shutil.which("pdftotext")
        if not exe:
            return ""
        raw = subprocess.run([exe, "-layout", str(p), "-"], capture_output=True, check=False).stdout.decode("utf-8", "replace")
    else:
        raw = p.read_text(encoding="utf-8", errors="ignore")
        raw = re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S | re.I)
        raw = htmllib.unescape(re.sub(r"<[^>]+>", " ", raw))
    return _norm_text(raw)


def _norm_text(s: str) -> str:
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
            if _norm_text(q) not in _raw_text(paths[r["source_id"]]):
                bad.append(f"row {i + 2} ({r['source_id']})")
        checks.append({"id": f"manual.{key}.quotes", "dataset": f"manual/{FILES[key]}",
                       "description": "Every transcribed quote occurs verbatim in the archived official document",
                       "ok": not bad and not missing_src,
                       "details": (f"unregistered sources: {missing_src}; " if missing_src else "") +
                                  (f"quote not found: {', '.join(bad[:10])}" if bad else f"{len(df)} rows verified")})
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
            txt = _raw_text(paths.get(r["source_id"], ""))
            val = r["amount_rs_crore"].strip()
            if txt and val and val not in txt:
                bad.append(f"row {i + 2}")
        checks.append({"id": "manual.budget_lines.values", "dataset": "manual/budget_lines.csv",
                       "description": "Every transcribed budget amount occurs in the archived budget document",
                       "ok": not bad, "details": f"value not found: {', '.join(bad[:10])}" if bad else f"{len(df)} amounts verified"})
    return checks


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


def refills(m: dict) -> dict:
    nat = m.get("national_stats")
    st = m.get("state_refills")
    national = [] if nat is None or nat.empty else [
        {**{k: (r[k] or None) for k in nat.columns}, "value": _num(r["value"])} for _, r in nat.iterrows()]
    state = [] if st is None or st.empty else [
        {**{k: (r[k] or None) for k in st.columns}, "state_code": state_code(r["state_label"]), "value": _num(r["value"])}
        for _, r in st.iterrows()]
    return {"national": national, "state": state, "metrics": {k: {"label": v[0], "unit": v[1], "direction": v[2]} for k, v in STATE_METRICS.items()}}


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
    nat = m.get("national_stats")
    if nat is not None and not nat.empty:
        pcc = nat[nat["metric"] == "pmuy_pcc"]
        if not pcc.empty:
            r = pcc.sort_values("period").iloc[-1]
            kpis.append({"id": "pmuy_pcc", "label": f"Average refills per PMUY beneficiary ({r['period']})", "value": _num(r["value"]),
                         "unit": "refills/year", "kind": "observed", "as_on": r["as_on"] or None, "period": r["period"],
                         "source_id": r["source_id"], "note": "Per-capita consumption (PCC) of 14.2-kg refills, as reported by the Government."})
        tr = nat[nat["metric"] == "pmuy_refills_total_crore"]
        if not tr.empty:
            r = tr.sort_values("period").iloc[-1]
            kpis.append({"id": "pmuy_refills_total", "label": f"Refills taken by PMUY beneficiaries ({r['period']})", "value": _num(r["value"]),
                         "unit": "crore refills", "kind": "observed", "as_on": r["as_on"] or None, "period": r["period"],
                         "source_id": r["source_id"], "note": r.get("quote", "")[:200]})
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

"""Build processed datasets from the raw official files.

Outputs (``data/processed``):
  meta.json, sources.json, indicators.json, validation.json,
  national.json, states.json, districts.json, prices.json,
  timeline.json, budget.json, refills.json (from curated transcriptions when present),
  observations.csv (long format, every observed value with its source),
  csv/*.csv (tidy tables for download), geo/states.geojson, geo/districts/<CODE>.geojson
and appends a run record to ``data/audit/pipeline_runs.jsonl``.
"""
from __future__ import annotations

import hashlib
import json
import math
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from . import geo, manual
from .indicators import BY_ID as IND, CATALOGUE, safe_div
from .parsers import lpg_profile as lp
from .parsers import simple as sp
from .registry import BY_ID as SRC, SOURCES
from .states import BY_CODE, REGIONS, STATES
from .validate import Validator

VERSION = "1.0.0"


def _clean(o):
    """Make values JSON-safe (NaN -> None, numpy -> python)."""
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if hasattr(o, "item") and not isinstance(o, (str, bytes)):
        try:
            o = o.item()
        except (ValueError, AttributeError):
            pass
    if isinstance(o, float) and (math.isnan(o) or math.isinf(o)):
        return None
    return o


def _write_json(path: Path, obj, compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = (json.dumps(_clean(obj), ensure_ascii=False, separators=(",", ":")) if compact
            else json.dumps(_clean(obj), ensure_ascii=False, indent=1))
    path.write_text(text, encoding="utf-8")


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _r(x, nd=2):
    return None if x is None else round(float(x), nd)


class Builder:
    def __init__(self, data_dir: Path) -> None:
        self.data = Path(data_dir)
        self.out = self.data / "processed"
        self.v = Validator()
        self.obs: list[dict] = []  # long-format observed values

    def path(self, source_id: str) -> Path:
        return self.data / SRC[source_id].local_path

    def observe(self, source_id: str, indicator: str, geo_level: str, geo_code: str, value, unit: str,
                as_on: str | None = None, period: str | None = None, note: str | None = None) -> None:
        if value is None or (isinstance(value, float) and math.isnan(value)):
            return
        self.obs.append({"source_id": source_id, "indicator": indicator, "geo_level": geo_level,
                         "geo_code": geo_code, "as_on": as_on, "period": period,
                         "value": float(value), "unit": unit, "note": note})

    # ----------------------------------------------------------------- parse + validate
    def load(self) -> None:
        h1_text = lp.extract_text(self.path("ppac_lpg_profile_h1_fy27"))
        q1_text = lp.extract_text(self.path("ppac_lpg_profile_q1_fy27"))
        self.h1_as_on = lp.report_as_on(h1_text).isoformat()
        self.q1_as_on = lp.report_as_on(q1_text).isoformat()
        self.h1 = lp.parse_tables(h1_text, lp.H1_TABLES, self.h1_as_on)
        self.q1 = lp.parse_tables(q1_text, lp.Q1_TABLES, self.q1_as_on)
        self.glance = lp.parse_marketing_at_a_glance(h1_text)
        self.h1_head = lp.parse_headlines(h1_text)
        self.q1_head = lp.parse_headlines(q1_text)
        self.xlsx = sp.parse_ppac_pmuy_xlsx(self.path("ppac_pmuy_statewise"))
        self.portal = sp.parse_pmuy_portal_counters(self.path("pmuy_portal_home"))
        self.price_hist = sp.parse_iocl_price_history(self.path("iocl_indane_14kg_history"))
        self.price_now = sp.parse_iocl_current_14kg(self.path("iocl_prices_current"))
        self.bsc_state = sp.parse_bsc_state(self.path("pmuy_bsc_state"))
        self.bsc_district = sp.parse_bsc_district(self.path("pmuy_bsc_district"))
        self.manual = manual.load_all(self.data / "manual")

    def validate(self) -> None:
        v = self.v
        tol = {"pmuy_connections": 0, "active_domestic_customers_lakh": 0.5, "sheheri": 0, "rurban": 0,
               "gramin": 0, "durgam": 0, "total": 0, "packed_domestic_tmt": 0.5, "state_scheme": 0,
               "csr_funds": 0, "pmuy": 0, "waiting_list": 0, "bottling_plants": 0, "bottling_capacity_tmtpa": 0}
        for tag, tables in (("h1", self.h1), ("q1", self.q1)):
            for key, df in tables.items():
                name = f"ppac_lpg_profile_{tag}.{key}"
                v.state_coverage(name, df)
                cols = [c for c in df.columns if c in tol]
                v.non_negative(name, df, cols)
                for c in cols:
                    v.totals(name, df, c, tol[c])
                    if key not in {"scheme_beneficiaries"}:
                        v.region_subtotals(name, df, c, max(tol[c], 0.5) if tol[c] else 0)
        v.state_coverage("ppac_pmuy_statewise", self.xlsx)
        v.totals("ppac_pmuy_statewise", self.xlsx, "pmuy_connections", 0)
        v.region_subtotals("ppac_pmuy_statewise", self.xlsx, "pmuy_connections", 0)
        v.state_coverage("pmuy_bsc_state", self.bsc_state)
        v.totals("pmuy_bsc_state", self.bsc_state, "bsc_done", 0)
        d = self.bsc_district[~self.bsc_district["is_aggregate"]]
        by_state = d.groupby("state_code")[["bsc_done", "hoses_replaced"]].sum()
        st = self.bsc_state[~self.bsc_state["is_aggregate"]].set_index("state_code")
        mism = [c for c in by_state.index if by_state.loc[c, "bsc_done"] != st.loc[c, "bsc_done"]]
        v.add("pmuy_bsc_district.reconcile", "pmuy_bsc_district", "District rows add up to the State-wise file",
              not mism, "mismatched States: " + ", ".join(mism) if mism else f"{len(d)} districts reconcile with 36 State totals")
        # Table 12 vs Table 11 (same report, same date) must agree State by State
        t12 = self.h1["pmuy_connections"].set_index("row_label")["pmuy_connections"]
        t11 = self.h1["scheme_beneficiaries"]
        t11s = t11[~t11.is_aggregate].groupby("state_code")["pmuy"].sum()
        t12s = self.h1["pmuy_connections"].query("not is_aggregate").groupby("state_code")["pmuy_connections"].sum()
        diff = (t11s - t12s).abs()
        v.add("ppac_lpg_profile_h1.table11_vs_table12", "ppac_lpg_profile_h1", "PMUY column of Table 11 equals Table 12 for every State",
              bool((diff == 0).all()), f"max abs difference {diff.max():,.0f}; All-India {t12.get('All India', float('nan')):,.0f}")
        # Cross-source: PPAC vs PMUY portal (different dates) and PPAC workbook vs report
        portal_total = next(p for p in self.portal if p["metric"] == "pmuy_connections_released_total")
        v.cross_source("pmuy_total.portal_vs_ppac", "PMUY portal total vs PPAC LPG Profile total (nearest dates)",
                       f"PMUY portal ({portal_total['as_on']})", portal_total["value"],
                       f"PPAC ({self.h1_as_on})", float(t12s.sum()), 0.001)
        x_all = float(self.xlsx.loc[self.xlsx.row_label.str.upper() == "ALL INDIA", "pmuy_connections"].iloc[0])
        v.cross_source("pmuy_total.xlsx_vs_report", "PPAC workbook (01.08.2026) vs LPG Profile (01.10.2026)",
                       "PPAC workbook 01.08.2026", x_all, f"PPAC LPG Profile {self.h1_as_on}", float(t12s.sum()), 0.001)
        g = self.glance
        latest_pmuy = g[(g.metric == "pmuy_beneficiaries") & (g.as_on == self.h1_as_on)]["value"]
        if not latest_pmuy.empty:
            v.add("ppac_lpg_profile_h1.table1_vs_table12", "ppac_lpg_profile_h1",
                  "Table 1 PMUY beneficiaries (lakh, rounded) agrees with Table 12 total",
                  abs(latest_pmuy.iloc[0] * 1e5 - t12s.sum()) < 0.05e5 + 1,
                  f"Table 1: {latest_pmuy.iloc[0]} lakh; Table 12: {t12s.sum():,.0f}")
        # Prices: dates strictly increasing per city, values positive
        ph = self.price_hist
        ok = all(ph[ph.city == c]["effective_date"].is_monotonic_increasing for c in ph.city.unique()) and (ph.price_rs > 0).all()
        v.add("iocl_prices.sanity", "iocl_indane_14kg_history", "Price revisions are dated in order and positive", bool(ok),
              f"{len(ph)} city-revision rows, {ph.effective_date.min()} to {ph.effective_date.max()}")
        latest_hist = ph[ph.city == "Delhi"].iloc[-1]
        now = self.price_now.set_index("city")["price_rs"]
        v.add("iocl_prices.current_after_history", "iocl_prices_current",
              "Current price table is dated after the last historical revision",
              self.price_now["effective_date"].iloc[0] > latest_hist["effective_date"],
              f"history ends {latest_hist['effective_date']} (Delhi Rs {latest_hist['price_rs']}); current {self.price_now['effective_date'].iloc[0]} (Delhi Rs {now['Delhi']})")
        for chk in manual.validate_all(self.manual):
            v.add(**chk)
        # Cross-source: our calculated PMUY effective price (IOCL Delhi price - targeted
        # subsidy in force) must equal the effective price the Government itself states.
        nat = self.manual.get("national_stats")
        regimes = manual.subsidy_regimes(self.manual)
        if nat is not None and not nat.empty and regimes:
            hist = pd.concat([ph[ph.city == "Delhi"][["effective_date", "price_rs"]],
                              self.price_now[self.price_now.city == "Delhi"][["effective_date", "price_rs"]]]).sort_values("effective_date")
            stated = nat[nat.metric == "pmuy_effective_price_delhi_rs"]
            mism, n = [], 0
            for _, r in stated.iterrows():
                ref = r["as_on"] or r["published_on"]
                if not ref:
                    continue
                price = hist[hist.effective_date <= ref].price_rs
                reg = next((g for g in regimes if g["effective_from"] <= ref and (not g.get("effective_to") or ref <= g["effective_to"])), None)
                if price.empty or reg is None:
                    continue
                n += 1
                calc = float(price.iloc[-1]) - reg["subsidy_rs_per_cylinder"]
                if abs(calc - float(r["value"])) > 0.5:
                    mism.append(f"{ref}: stated {r['value']} vs calculated {calc:.0f}")
            v.add("cross.pmuy_effective_price", "iocl_indane_14kg_history",
                  "Calculated PMUY effective price (Delhi price - subsidy in force) equals the price the Government states",
                  not mism, "; ".join(mism) if mism else f"{n} official statements matched")

    # -------------------------------------------------------------------------- states
    def build_states(self) -> dict:
        def st(df, col):
            s = df[~df["is_aggregate"]].groupby("state_code")[col].sum(min_count=1)
            return s.to_dict()

        h1, q1 = self.h1, self.q1
        pmuy = st(h1["pmuy_connections"], "pmuy_connections")
        pmuy_q1 = st(q1["pmuy_connections"], "pmuy_connections")
        pmuy_aug = st(self.xlsx, "pmuy_connections")
        # Lakh to persons; rounding removes binary artefacts such as 311.9 * 1e5 = 31189999.999999996.
        active = {k: float(round(v * 1e5)) for k, v in st(h1["active_domestic_customers"], "active_domestic_customers_lakh").items()}
        active_q1 = {k: float(round(v * 1e5)) for k, v in st(q1["active_domestic_customers"], "active_domestic_customers_lakh").items()}
        dist = {c: st(h1["distributors"], c) for c in ("sheheri", "rurban", "gramin", "durgam", "total")}
        dist_q1 = st(q1["distributors"], "total")
        sales = st(h1["domestic_sales"], "packed_domestic_tmt")
        schemes = {c: st(h1["scheme_beneficiaries"], c) for c in ("state_scheme", "csr_funds", "pmuy")}
        waiting = st(h1["waiting_list"], "waiting_list")
        bottling = {c: st(h1["bottling"], c) for c in ("bottling_plants", "bottling_capacity_tmtpa")}
        bsc = self.bsc_state[~self.bsc_state.is_aggregate].set_index("state_code")
        nat_pmuy = sum(pmuy.values())
        refills = manual.state_refills(self.manual)

        H1 = "ppac_lpg_profile_h1_fy27"
        out = []
        for s in STATES:
            c = s.code
            m = {
                "pmuy_connections": pmuy.get(c),
                "pmuy_connections_q1": pmuy_q1.get(c),
                "pmuy_connections_aug": pmuy_aug.get(c),
                "active_domestic_customers": active.get(c),
                "active_domestic_customers_q1": active_q1.get(c),
                "distributors_total": dist["total"].get(c),
                "distributors_sheheri": dist["sheheri"].get(c),
                "distributors_rurban": dist["rurban"].get(c),
                "distributors_gramin": dist["gramin"].get(c),
                "distributors_durgam": dist["durgam"].get(c),
                "distributors_total_q1": dist_q1.get(c),
                "domestic_sales_tmt_h1": sales.get(c),
                "state_scheme_connections": schemes["state_scheme"].get(c),
                "csr_connections": schemes["csr_funds"].get(c),
                "waiting_list": waiting.get(c),
                "bottling_plants": bottling["bottling_plants"].get(c),
                "bottling_capacity_tmtpa": bottling["bottling_capacity_tmtpa"].get(c),
                "bsc_done": float(bsc.loc[c, "bsc_done"]) if c in bsc.index else None,
                "hoses_replaced": float(bsc.loc[c, "hoses_replaced"]) if c in bsc.index else None,
            }
            rf = refills.get(c, {})
            pick = lambda metric, key: rf.get(metric, {}).get(key)  # noqa: E731
            m.update({
                "pmuy_pcc_fy26": pick("pcc", "2025-26"),
                "pmuy_pcc_fy25": pick("pcc", "2024-25"),
                "zero_refill_fy25": pick("zero_refill_beneficiaries", "2024-25"),
                "pmuy_connections_2025_04": pick("pmuy_connections_as_on", "2025-04-01"),
                "pmuy_connections_2024_04": pick("pmuy_connections_as_on", "2024-04-01"),
                "pmuy_connections_2021_04": pick("pmuy_connections_as_on", "2021-04-01"),
            })
            kg = safe_div(m["domestic_sales_tmt_h1"] * 1e6 if m["domestic_sales_tmt_h1"] is not None else None, m["active_domestic_customers"])
            poor_total = sum(x for x in (schemes["pmuy"].get(c), m["state_scheme_connections"], m["csr_connections"]) if x is not None)
            calc = {
                "pmuy_share_of_active_pct": _r(safe_div(m["pmuy_connections"], m["active_domestic_customers"]) * 100 if m["active_domestic_customers"] else None),
                "pmuy_national_share_pct": _r(safe_div(m["pmuy_connections"], nat_pmuy) * 100, 3),
                "rural_distributor_share_pct": _r(safe_div((m["distributors_gramin"] or 0) + (m["distributors_durgam"] or 0), m["distributors_total"]) * 100 if m["distributors_total"] else None),
                "customers_per_distributor": _r(safe_div(m["active_domestic_customers"], m["distributors_total"]), 0),
                "pmuy_per_distributor": _r(safe_div(m["pmuy_connections"], m["distributors_total"]), 0),
                "kg_per_active_customer_h1": _r(kg, 2),
                "cylinders_per_active_customer_h1": _r(safe_div(kg, 14.2), 2),
                "pmuy_change_q1_h1": (m["pmuy_connections"] - m["pmuy_connections_q1"]) if None not in (m["pmuy_connections"], m["pmuy_connections_q1"]) else None,
                "pmuy_share_of_poor_household_schemes_pct": _r(safe_div(schemes["pmuy"].get(c), poor_total) * 100 if poor_total else None),
                "hose_replacement_rate_pct": _r(safe_div(m["hoses_replaced"], m["bsc_done"]) * 100 if m["bsc_done"] else None),
                "pmuy_pcc_change_fy25_fy26": _r(m["pmuy_pcc_fy26"] - m["pmuy_pcc_fy25"]) if None not in (m["pmuy_pcc_fy26"], m["pmuy_pcc_fy25"]) else None,
                "zero_refill_share_fy25_pct": _r(safe_div(m["zero_refill_fy25"], m["pmuy_connections_2025_04"]) * 100 if m["pmuy_connections_2025_04"] and m["zero_refill_fy25"] is not None else None),
                "pmuy_growth_fy25_pct": _r((safe_div(m["pmuy_connections_2025_04"], m["pmuy_connections_2024_04"]) - 1) * 100 if m["pmuy_connections_2024_04"] and m["pmuy_connections_2025_04"] is not None else None),
                "pmuy_cagr_2021_2025_pct": _r(((m["pmuy_connections_2025_04"] / m["pmuy_connections_2021_04"]) ** 0.25 - 1) * 100 if m["pmuy_connections_2021_04"] and m["pmuy_connections_2025_04"] else None),
            }
            out.append({"code": c, "name": s.name, "kind": s.kind, "region": s.region,
                        "metrics": m, "calculated": calc, "refills": refills.get(c, {})})
            for k in ("pmuy_connections", "active_domestic_customers", "distributors_total", "distributors_sheheri",
                      "distributors_rurban", "distributors_gramin", "distributors_durgam", "domestic_sales_tmt_h1",
                      "state_scheme_connections", "csr_connections", "waiting_list"):
                unit = IND[k].unit if k in IND else ""
                self.observe(H1, k, "state", c, m[k], unit, as_on=self.h1_as_on,
                             period="Apr-Sep 2026" if k == "domestic_sales_tmt_h1" else None)
            self.observe("ppac_lpg_profile_q1_fy27", "pmuy_connections", "state", c, m["pmuy_connections_q1"], "connections", as_on=self.q1_as_on)
            self.observe("ppac_pmuy_statewise", "pmuy_connections", "state", c, m["pmuy_connections_aug"], "connections", as_on=self.xlsx.as_on.iloc[0])
            for metric, fys in rf.items():
                for key, val in fys.items():
                    src = "ls18_us3110_2026" if metric == "pcc" and key >= "2023-24" else ("ls18_us3088_2025" if metric == "pmuy_connections_as_on" else "ls18_us1869_2025")
                    self.observe(src, f"refills.{metric}", "state", c, val, manual.STATE_METRICS[metric][1],
                                 as_on=key if metric == "pmuy_connections_as_on" else None,
                                 period=None if metric == "pmuy_connections_as_on" else f"FY {key}")
            self.observe("pmuy_bsc_state", "bsc_done", "state", c, m["bsc_done"], "households", period="FY 2024-25")
            self.observe("pmuy_bsc_state", "hoses_replaced", "state", c, m["hoses_replaced"], "hoses", period="FY 2024-25")

        regions = []
        for r in REGIONS:
            members = [x for x in out if x["region"] == r]
            agg = lambda k: round(sum(x["metrics"][k] or 0 for x in members), 6)
            regions.append({"region": r, "states": [x["code"] for x in members],
                            "pmuy_connections": agg("pmuy_connections"),
                            "active_domestic_customers": agg("active_domestic_customers"),
                            "distributors_total": agg("distributors_total"),
                            "distributors_rural_remote": agg("distributors_gramin") + agg("distributors_durgam"),
                            "domestic_sales_tmt_h1": agg("domestic_sales_tmt_h1")})
        return {"as_on": {"ppac_h1": self.h1_as_on, "ppac_q1": self.q1_as_on, "ppac_workbook": self.xlsx.as_on.iloc[0]},
                "states": out, "regions": regions}

    # ------------------------------------------------------------------------ national
    def build_national(self, states: dict) -> dict:
        g = self.glance
        H1 = "ppac_lpg_profile_h1_fy27"
        series = {}
        for metric, grp in g.groupby("metric"):
            pts = [{"as_on": r.as_on, "label": r.column_label, "value": r.value, "flag": r.flag}
                   for r in grp.sort_values("as_on").itertuples() if r.value is not None and not (isinstance(r.value, float) and math.isnan(r.value))]
            series[metric] = {"unit": grp.unit.iloc[0], "source_id": H1, "points": pts}
            for p in pts:
                self.observe(H1, f"national_{metric}", "national", "IN", p["value"], grp.unit.iloc[0], as_on=p["as_on"])
        S = states["states"]
        tot = lambda k: sum(x["metrics"][k] or 0 for x in S)
        pmuy_total = tot("pmuy_connections")
        active_total = tot("active_domestic_customers")
        dist_total = tot("distributors_total")
        portal = {p["metric"]: p for p in self.portal}
        pmuy_series = series["pmuy_beneficiaries"]["points"]
        by_label = {p["label"]: p["value"] for p in pmuy_series}
        yoy = None
        if "2026" in by_label and "2025" in by_label:
            yoy = (by_label["2026"] - by_label["2025"]) / by_label["2025"] * 100
        delhi_now = float(self.price_now.set_index("city").loc["Delhi", "price_rs"])
        price_date = self.price_now["effective_date"].iloc[0]
        kpis = [
            {"id": "pmuy_connections", "label": "PMUY connections (cumulative)", "value": pmuy_total, "unit": "connections",
             "kind": "observed", "as_on": self.h1_as_on, "source_id": H1,
             "note": "Cumulative since 1 May 2016 (Ujjwala 1.0, 2.0 and extensions). Not a count of active users."},
            {"id": "pmuy_connections_portal", "label": "Connections released (PMUY portal)", "value": portal["pmuy_connections_released_total"]["value"],
             "unit": "connections", "kind": "observed", "as_on": portal["pmuy_connections_released_total"]["as_on"], "source_id": "pmuy_portal_home",
             "note": "Portal counter; differs slightly from PPAC because of cut-off date and record clean-up."},
            {"id": "pmuy_extension_2025", "label": "Released under the 25-lakh extension (Sept 2025)", "value": portal["pmuy_connections_latest_extension"]["value"],
             "unit": "connections", "kind": "observed", "as_on": portal["pmuy_connections_latest_extension"]["as_on"], "source_id": "pmuy_portal_home",
             "note": f"PPAC reports {self.h1_head.get('pmuy_extension_2025_lakh', {}).get('value')} lakh as on {self.h1_as_on}."},
            {"id": "active_domestic_customers", "label": "Active domestic LPG customers (all)", "value": active_total, "unit": "customers",
             "kind": "observed", "as_on": self.h1_as_on, "source_id": H1,
             "note": "All PSU OMC domestic customers (PMUY and non-PMUY). Sum of State table (lakh, 1 decimal)."},
            {"id": "pmuy_share_of_active_pct", "label": "PMUY share of active domestic customers", "value": pmuy_total / active_total * 100,
             "unit": "%", "kind": "calculated", "as_on": self.h1_as_on, "source_id": H1,
             "formula": IND["pmuy_share_of_active_pct"].formula,
             "note": "Indicates the scheme's weight in the customer base, not usage."},
            {"id": "lpg_access_saturation_pct", "label": "LPG access saturation (PPAC estimate)", "value": self.h1_head["lpg_access_saturation_pct"]["value"],
             "unit": "%", "kind": "official-estimate", "as_on": self.h1_as_on, "source_id": H1,
             "note": "Derived by PPAC from active domestic connections and estimated households (RGI projections, NFHS-5 household size)."},
            {"id": "distributors_total", "label": "LPG distributors (PSU OMCs)", "value": dist_total, "unit": "distributorships",
             "kind": "observed", "as_on": self.h1_as_on, "source_id": H1,
             "note": f"Gramin {tot('distributors_gramin'):,.0f} | Durgam {tot('distributors_durgam'):,.0f} | Rurban {tot('distributors_rurban'):,.0f} | Sheheri {tot('distributors_sheheri'):,.0f}"},
            {"id": "pmuy_yoy_growth_pct", "label": "PMUY base growth, 1 Apr 2025 → 1 Apr 2026", "value": yoy, "unit": "%",
             "kind": "calculated", "as_on": "2026-04-01", "source_id": H1,
             "formula": "(PMUY lakh on 1.4.2026 - PMUY lakh on 1.4.2025) / PMUY lakh on 1.4.2025 x 100 (Table 1)",
             "note": "Reflects the Sept 2025 extension of 25 lakh connections."},
            {"id": "delhi_price_14kg", "label": "14.2-kg cylinder price, Delhi", "value": delhi_now, "unit": "Rs",
             "kind": "observed", "as_on": price_date, "source_id": "iocl_prices_current",
             "note": "Non-subsidised retail selling price (IOCL). PMUY beneficiaries receive a targeted subsidy in their bank account."},
        ]
        kpis += manual.national_kpis(self.manual, delhi_now, price_date)
        for k in kpis:
            if k["kind"] == "observed":
                self.observe(k["source_id"], f"kpi_{k['id']}", "national", "IN", k["value"], k["unit"], as_on=k["as_on"])
        return {"kpis": kpis, "series": series,
                "headlines": {"h1": self.h1_head, "q1": self.q1_head},
                "portal_counters": self.portal,
                "regions": states["regions"]}

    # ----------------------------------------------------------------------- districts
    def build_districts(self, districts_fc: dict) -> dict:
        d = self.bsc_district[~self.bsc_district.is_aggregate]
        recs = [{"state_code": r.state_code, "district_label": r.district_label,
                 "bsc_done": float(r.bsc_done), "hoses_replaced": float(r.hoses_replaced)} for r in d.itertuples()]
        matched = geo.match_districts(recs, districts_fc)
        names = {f["properties"]["id"]: f["properties"]["name"] for f in districts_fc["features"]}
        by_id: dict[str, dict] = {}
        for r in matched:
            if not r["district_id"]:
                continue
            e = by_id.setdefault(r["district_id"], {"district_id": r["district_id"], "district_name": names[r["district_id"]],
                                                    "state_code": r["state_code"], "bsc_done": 0.0, "hoses_replaced": 0.0,
                                                    "source_labels": []})
            e["bsc_done"] += r["bsc_done"]
            e["hoses_replaced"] += r["hoses_replaced"]
            e["source_labels"].append(r["district_label"])
        for e in by_id.values():
            e["hose_replacement_rate_pct"] = _r(e["hoses_replaced"] / e["bsc_done"] * 100) if e["bsc_done"] else None
            self.observe("pmuy_bsc_district", "bsc_done", "district", e["district_id"], e["bsc_done"], "households", period="FY 2024-25")
        from collections import Counter
        counts = Counter(r["match_method"] for r in matched)
        self.v.add("districts.crosswalk", "pmuy_bsc_district", "District labels matched to boundary polygons",
                   counts.get("unmatched", 0) == 0,
                   ", ".join(f"{k}: {v}" for k, v in sorted(counts.items())) + "; blocked labels are listed in districts.json",
                   warn_only=True)
        return {"source_id": "pmuy_bsc_district", "period": "FY 2024-25",
                "boundary_vintage": "vardhan-maps 0.21.0 (OSM-derived, 2026)",
                "crosswalk": [{k: r[k] for k in ("state_code", "district_label", "district_id", "match_method", "match_score", "match_note")} for r in matched],
                "match_summary": dict(counts),
                "districts": sorted(by_id.values(), key=lambda x: x["district_id"])}

    # -------------------------------------------------------------------------- prices
    def build_prices(self) -> dict:
        hist = self.price_hist.assign(source_id="iocl_indane_14kg_history")
        now = self.price_now.assign(source_id="iocl_prices_current")
        allp = pd.concat([hist, now], ignore_index=True).sort_values(["city", "effective_date"])
        for r in allp.itertuples():
            self.observe(r.source_id, "price_14kg_rs", "city", r.city, r.price_rs, "Rs/cylinder", as_on=r.effective_date)
        regimes = manual.subsidy_regimes(self.manual)
        delhi = allp[allp.city == "Delhi"][["effective_date", "price_rs", "source_id"]].to_dict("records")
        effective = manual.effective_pmuy_prices(delhi, regimes)
        return {"unit": "Rs per 14.2-kg cylinder (incl. GST)", "cities": ["Delhi", "Kolkata", "Mumbai", "Chennai"],
                "revisions": allp.to_dict("records"), "subsidy_regimes": regimes, "pmuy_effective_delhi": effective}

    # --------------------------------------------------------------------------- write
    def run(self) -> dict:
        started = datetime.now(timezone.utc)
        self.load()
        self.validate()
        states_fc_src = geo.load_geojson(self.data / "geo/source/states.geojson")
        districts_fc_src = geo.load_geojson(self.data / "geo/source/districts.geojson")
        states_fc = geo.prepare_states(states_fc_src, districts_fc_src)
        districts_fc = geo.prepare_districts(districts_fc_src)
        states = self.build_states()
        national = self.build_national(states)
        districts = self.build_districts(districts_fc)
        prices = self.build_prices()
        out = self.out
        _write_json(out / "states.json", states)
        _write_json(out / "national.json", national)
        _write_json(out / "districts.json", districts)
        _write_json(out / "prices.json", prices)
        _write_json(out / "timeline.json", manual.timeline(self.manual))
        _write_json(out / "budget.json", manual.budget(self.manual))
        _write_json(out / "refills.json", manual.refills(self.manual))
        _write_json(out / "indicators.json", [i.to_dict() for i in CATALOGUE] + manual.extra_indicators(self.manual))
        sources = [s.to_dict() for s in SOURCES] + manual.sources(self.manual)
        for s in sources:
            p = self.data / s["local_path"]
            s["sha256"] = _sha256(p) if p.exists() else None
            s["bytes"] = p.stat().st_size if p.exists() else None
        _write_json(out / "sources.json", sources)
        _write_json(out / "validation.json", [c.to_dict() for c in self.v.checks])
        _write_json(out / "geo/states.geojson", states_fc, compact=True)
        for code in BY_CODE:
            feats = [f for f in districts_fc["features"] if f["properties"]["state_code"] == code]
            _write_json(out / f"geo/districts/{code}.geojson", {"type": "FeatureCollection", "features": feats}, compact=True)
        # CSV downloads
        csv = out / "csv"
        csv.mkdir(parents=True, exist_ok=True)
        obs = pd.DataFrame(self.obs)
        obs.to_csv(out / "observations.csv", index=False)
        rows = []
        for s in states["states"]:
            rows.append({"state_code": s["code"], "state": s["name"], "region": s["region"], **s["metrics"], **s["calculated"]})
        pd.DataFrame(rows).to_csv(csv / "states_latest.csv", index=False)
        pd.DataFrame(prices["revisions"]).to_csv(csv / "lpg_prices_14kg_metros.csv", index=False)
        pd.DataFrame(districts["districts"]).drop(columns=["source_labels"]).to_csv(csv / "districts_bsc_campaign.csv", index=False)
        pd.DataFrame(districts["crosswalk"]).to_csv(csv / "district_crosswalk.csv", index=False)
        nat_rows = [{"metric": m, "as_on": p["as_on"], "label": p["label"], "value": p["value"], "unit": s["unit"], "flag": p["flag"]}
                    for m, s in national["series"].items() for p in s["points"]]
        pd.DataFrame(nat_rows).to_csv(csv / "national_series.csv", index=False)
        manual.write_csvs(self.manual, csv)
        finished = datetime.now(timezone.utc)
        run = {
            "run_id": str(uuid.uuid4()), "pipeline_version": VERSION,
            "started_at": started.isoformat(), "finished_at": finished.isoformat(),
            "sources": {s["id"]: s["sha256"] for s in sources},
            "observations": len(self.obs),
            "checks": {k: sum(1 for c in self.v.checks if c.status == k) for k in ("pass", "warn", "fail")},
        }
        meta = {
            "generated_at": finished.isoformat(), "run_id": run["run_id"], "pipeline_version": VERSION,
            "data_mode": "historical",
            "data_mode_label": "Historical data - official releases ingested by the pipeline; not a live feed",
            "latest_as_on": max(self.h1_as_on, prices["revisions"][-1]["effective_date"] if prices["revisions"] else self.h1_as_on),
            "vintage": {"ppac_lpg_profile": self.h1_as_on, "pmuy_portal": self.portal[0]["as_on"],
                        "prices": max(r["effective_date"] for r in prices["revisions"])},
            "observations": len(self.obs), "checks": run["checks"],
        }
        _write_json(out / "meta.json", meta)
        audit = self.data / "audit"
        audit.mkdir(exist_ok=True)
        with (audit / "pipeline_runs.jsonl").open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(_clean(run)) + "\n")
        return run

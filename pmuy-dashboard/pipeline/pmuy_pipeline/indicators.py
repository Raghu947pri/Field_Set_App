"""Indicator catalogue: every metric the dashboard shows, with its type and formula.

``kind`` is one of:
* ``observed``   - published by an official source, shown as published;
* ``official-estimate`` - a derived figure published by the official source itself
  (e.g. PPAC's LPG access saturation);
* ``calculated`` - computed by this pipeline from observed values (formula given);
* ``composite``  - an index built from several calculated indicators (weights given).

``direction`` tells the ranking engine whether a higher value is better ("up"),
worse ("down") or neither ("neutral"; never used to rank performance).
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field


@dataclass(frozen=True)
class Indicator:
    id: str
    label: str
    unit: str
    kind: str
    level: str  # national | state | district
    description: str
    source_ids: tuple[str, ...]
    formula: str | None = None
    direction: str = "neutral"
    caveats: tuple[str, ...] = field(default_factory=tuple)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["source_ids"] = list(self.source_ids)
        d["caveats"] = list(self.caveats)
        return d


H1 = "ppac_lpg_profile_h1_fy27"
Q1 = "ppac_lpg_profile_q1_fy27"
LS3110 = "ls18_us3110_2026"
LS1869 = "ls18_us1869_2025"
LS3088 = "ls18_us3088_2025"

CATALOGUE: tuple[Indicator, ...] = (
    # ----------------------------------------------------------------- observed (state)
    Indicator("pmuy_connections", "PMUY connections (cumulative)", "connections", "observed", "state",
              "Cumulative LPG connections issued under PMUY since 1 May 2016, as reported by PSU OMCs.",
              (H1,), caveats=("Ownership of a connection is not evidence of regular LPG use.",)),
    Indicator("active_domestic_customers", "Active domestic LPG customers (all schemes)", "customers", "observed", "state",
              "Active domestic LPG connections of PSU OMCs (PMUY and non-PMUY). Published in lakh; converted to numbers.",
              (H1,), caveats=("Includes every domestic customer, not just PMUY beneficiaries.",)),
    Indicator("distributors_total", "LPG distributors", "distributorships", "observed", "state",
              "PSU OMC LPG distributorships.", (H1,)),
    Indicator("distributors_sheheri", "Sheheri (urban) vitraks", "distributorships", "observed", "state",
              "Distributorships in the urban category under the 2016 unified selection guidelines.", (H1,)),
    Indicator("distributors_rurban", "Rurban vitraks", "distributorships", "observed", "state",
              "Distributorships serving peri-urban ('rurban') markets.", (H1,)),
    Indicator("distributors_gramin", "Gramin (rural) vitraks", "distributorships", "observed", "state",
              "Distributorships serving rural markets.", (H1,)),
    Indicator("distributors_durgam", "Durgam Kshetriya (remote-area) vitraks", "distributorships", "observed", "state",
              "Distributorships serving difficult/remote areas.", (H1,)),
    Indicator("domestic_sales_tmt_h1", "Packed domestic LPG sales, Apr-Sep 2026", "TMT", "observed", "state",
              "PSU OMC packed domestic LPG sales during April-September 2026 (thousand tonnes).", (H1,),
              caveats=("All domestic consumers, not PMUY only.", "H1 FY 2026-27 was affected by West Asia crisis supply measures.")),
    Indicator("state_scheme_connections", "Connections under State Government schemes", "connections", "observed", "state",
              "Cumulative connections to poor households funded by State Government schemes.", (H1,)),
    Indicator("csr_connections", "Connections under OMC CSR funds", "connections", "observed", "state",
              "Cumulative connections funded from oil companies' CSR budgets.", (H1,)),
    Indicator("waiting_list", "New-connection waiting list", "applications", "observed", "state",
              "Waitlisted applications for new (non-PMUY) connections as on 01.10.2026.", (H1,),
              caveats=("Arose because issue of new connections was put on hold during the West Asia crisis.",)),
    Indicator("bsc_done", "Basic Safety Checks done (FY 2024-25)", "households", "observed", "state",
              "Households whose LPG installation was checked in the OMC safety campaign.", ("pmuy_bsc_state",)),
    Indicator("hoses_replaced", "Suraksha hoses replaced (FY 2024-25)", "hoses", "observed", "state",
              "Old/spurious hoses replaced with BIS-approved Suraksha hoses during the campaign.", ("pmuy_bsc_state",)),
    # --------------------------------------------------------------- calculated (state)
    Indicator("pmuy_share_of_active_pct", "PMUY connections as % of active domestic customers", "%", "calculated", "state",
              "How large the PMUY base is relative to the State's active domestic LPG customer base.",
              (H1,), formula="pmuy_connections / active_domestic_customers x 100 (both as on 01.10.2026)",
              caveats=("Describes how much of the State's LPG customer base came through PMUY; it is not a performance score.", "The numerator counts connections issued, some of which may no longer be active, so the share is an upper bound."),),
    Indicator("pmuy_national_share_pct", "Share of all-India PMUY connections", "%", "calculated", "state",
              "State's share of the national PMUY total.", (H1,), formula="pmuy_connections / All-India pmuy_connections x 100"),
    Indicator("rural_distributor_share_pct", "Rural + remote share of distributorships", "%", "calculated", "state",
              "Share of distributorships in the Gramin and Durgam Kshetriya categories - a proxy for the reach of the delivery network into rural and remote areas.",
              (H1,), formula="(distributors_gramin + distributors_durgam) / distributors_total x 100", direction="up",
              caveats=("Describes the distributor network, not where PMUY beneficiaries live; no official rural/urban split of PMUY beneficiaries is published.",)),
    Indicator("customers_per_distributor", "Active domestic customers per distributor", "customers", "calculated", "state",
              "Average load on a distributorship; lower values suggest denser service coverage.",
              (H1,), formula="active_domestic_customers / distributors_total", direction="down"),
    Indicator("pmuy_per_distributor", "PMUY connections per distributor", "connections", "calculated", "state",
              "PMUY connections served per distributorship.", (H1,), formula="pmuy_connections / distributors_total"),
    Indicator("kg_per_active_customer_h1", "Packed domestic LPG sold per active customer, Apr-Sep 2026", "kg", "calculated", "state",
              "Average domestic LPG sold per active customer in six months - a consumption-intensity indicator for ALL domestic customers.",
              (H1,), formula="domestic_sales_tmt_h1 x 1,000,000 / active_domestic_customers", direction="up",
              caveats=("Not PMUY-specific: PMUY households typically consume less than the average customer.",
                       "Sales are recorded where sold; six-month window affected by supply measures in 2026.")),
    Indicator("cylinders_per_active_customer_h1", "14.2-kg cylinder equivalents per active customer, Apr-Sep 2026", "cylinders", "calculated", "state",
              "kg_per_active_customer_h1 expressed in 14.2-kg cylinder equivalents.", (H1,),
              formula="kg_per_active_customer_h1 / 14.2", direction="up"),
    Indicator("pmuy_change_q1_h1", "Change in PMUY connections, 01.07.2026 -> 01.10.2026", "connections", "calculated", "state",
              "Net change between the two latest PPAC snapshots. Issue of new connections was on hold, so declines indicate records removed (terminated/blocked/de-duplicated).",
              (Q1, H1), formula="pmuy_connections(01.10.2026) - pmuy_connections(01.07.2026)"),
    Indicator("pmuy_share_of_poor_household_schemes_pct", "PMUY share of connections under poor-household schemes", "%", "calculated", "state",
              "PMUY connections as a share of all connections issued to poor households under PMUY, State schemes and OMC CSR funds.",
              (H1,), formula="pmuy / (pmuy + state_scheme_connections + csr_connections) x 100 (Table 11)",
              caveats=("Low values mark States (e.g. Andhra Pradesh, Telangana, Tamil Nadu) where State schemes connected many poor households before or alongside PMUY.",)),
    Indicator("hose_replacement_rate_pct", "Hose replacement rate in safety checks", "%", "calculated", "district",
              "Share of checked households whose hose was replaced with a Suraksha hose (FY 2024-25 campaign).",
              ("pmuy_bsc_district",), formula="hoses_replaced / bsc_done x 100"),
    # ------------------------------------------- PMUY usage (Lok Sabha answers, IOCL for PSU OMCs)
    Indicator("pmuy_pcc_fy26", "PMUY refills per connection, FY 2025-26", "refills/year", "observed", "state",
              "Per-connection consumption of PMUY beneficiaries: 14.2-kg refill equivalents taken per PMUY connection in the year.",
              (LS3110,), direction="up",
              caveats=("An average: it does not show how many households refill regularly.",
                       "Connections released during the year pull the average down because they had less time to refill.")),
    Indicator("pmuy_pcc_fy25", "PMUY refills per connection, FY 2024-25", "refills/year", "observed", "state",
              "Per-connection consumption of PMUY beneficiaries in FY 2024-25 (14.2-kg refill equivalents).",
              (LS3110,), direction="up", caveats=("An average: it does not show how many households refill regularly.",)),
    Indicator("pmuy_pcc_change_fy25_fy26", "Change in PMUY refills per connection, FY 2024-25 -> FY 2025-26", "refills/year", "calculated", "state",
              "Year-on-year change in per-connection consumption. Negative values mark States where PMUY refill use fell.",
              (LS3110,), formula="pmuy_pcc_fy26 - pmuy_pcc_fy25", direction="up",
              caveats=("FY 2025-26 ended as the West Asia supply crisis began (March 2026).",)),
    Indicator("zero_refill_fy25", "PMUY consumers who took no refill, FY 2024-25", "beneficiaries", "observed", "state",
              "Number of PMUY consumers who did not take a single refill during FY 2024-25.", (LS1869,),
              caveats=("A connection with no refill in a year may still be used in other years.",)),
    Indicator("zero_refill_share_fy25_pct", "Share of PMUY connections with no refill, FY 2024-25", "%", "calculated", "state",
              "PMUY consumers who took no refill in FY 2024-25 as a share of PMUY connections at the end of that year.",
              (LS1869, LS3088), formula="zero_refill_fy25 / pmuy_connections_2025_04 x 100", direction="down",
              caveats=("Denominator: PMUY connections as on 01.04.2025 (Lok Sabha US 3088, Annexure-A).",
                       "The two tables come from different answers of the same Ministry; both cite IOCL for the PSU OMCs.")),
    Indicator("pmuy_connections_2025_04", "PMUY connections as on 01.04.2025", "connections", "observed", "state",
              "PMUY connections by State as on 1 April 2025.", (LS3088,)),
    Indicator("pmuy_growth_fy25_pct", "Growth in PMUY connections, 01.04.2024 -> 01.04.2025", "%", "calculated", "state",
              "Year-on-year change in the PMUY connection count.", (LS3088,),
              formula="(pmuy_connections_2025_04 / pmuy_connections_2024_04 - 1) x 100",
              caveats=("Only 0.92 lakh connections were released nationally in FY 2024-25, so changes are small and can be negative after record clean-up.",)),
    Indicator("pmuy_cagr_2021_2025_pct", "Annual growth in PMUY connections, 01.04.2021 -> 01.04.2025 (CAGR)", "%", "calculated", "state",
              "Compound annual growth of the PMUY connection count over the Ujjwala 2.0 and 75-lakh expansion years.", (LS3088,),
              formula="((pmuy_connections_2025_04 / pmuy_connections_2021_04) ^ (1/4) - 1) x 100",
              caveats=("Growth reflects how many new connections were allotted to the State, not demand alone.",)),
)

BY_ID = {i.id: i for i in CATALOGUE}


def safe_div(a, b):
    try:
        if a is None or b in (None, 0):
            return None
        return a / b
    except TypeError:
        return None

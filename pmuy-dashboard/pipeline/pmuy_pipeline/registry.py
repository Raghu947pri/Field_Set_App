"""Registry of every official dataset the pipeline ingests.

Each entry documents provenance (publisher, URLs, dates), coverage, methodology and
known limitations. The registry is exported verbatim to ``data/processed/sources.json``
and rendered on the dashboard's *Data Sources* page, so every number shown can be
traced to a file in ``data/raw`` (or a transcription in ``data/manual``).

Dates use ISO-8601. ``reporting_period`` / ``as_on`` describe the data itself;
``published_on`` is when the publisher released or last modified the file (from the
document or HTTP ``Last-Modified``); ``retrieved_on`` is when this pipeline fetched it.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field


@dataclass(frozen=True)
class Source:
    id: str
    title: str
    publisher: str
    url: str  # direct file URL (what `fetch` downloads)
    landing_page: str
    local_path: str  # relative to data/
    file_format: str
    reporting_period: str
    as_on: str | None
    published_on: str | None
    retrieved_on: str
    geographic_coverage: str
    granularity: str
    methodology: str
    limitations: list[str] = field(default_factory=list)
    underlying_source: str | None = None
    status: str = "official"  # official | official-provisional | official-transcribed
    fetchable: bool = True  # False when the file cannot be fetched automatically

    def to_dict(self) -> dict:
        return asdict(self)


RETRIEVED = "2026-12-10"

SOURCES: tuple[Source, ...] = (
    Source(
        id="ppac_pmuy_statewise",
        title="State-wise PMUY connections (Nos.)",
        publisher="Petroleum Planning & Analysis Cell (PPAC), Ministry of Petroleum & Natural Gas",
        url="https://ppac.gov.in/uploads/page-images/1787123429_pmuy-connections.xlsx",
        landing_page="https://ppac.gov.in/consumption/state-wise-pmuy-data",
        local_path="raw/ppac/pmuy-connections_as-on_2026-08-01.xlsx",
        file_format="xlsx",
        reporting_period="Cumulative since scheme launch (1 May 2016)",
        as_on="2026-08-01",
        published_on="2026-08-19",
        retrieved_on=RETRIEVED,
        geographic_coverage="All 36 States/UTs, five OMC regions, All India",
        granularity="State/UT",
        underlying_source="PSU Oil Marketing Companies (IOCL, BPCL, HPCL)",
        methodology=(
            "Cumulative number of LPG connections issued under PMUY (Ujjwala 1.0, 2.0 and "
            "extensions) as reported by the three PSU OMCs and compiled by PPAC. Column header "
            "of the workbook is the as-on date 01-08-2026. 'published_on' is the HTTP "
            "Last-Modified date of the file."
        ),
        limitations=[
            "Counts connections, not households actively using LPG; says nothing about refills.",
            "PPAC does not state whether connections later terminated, blocked or de-duplicated are excluded; figures can fall slightly between releases.",
            "No district, rural/urban, caste or year-of-release breakdown.",
        ],
    ),
    Source(
        id="ppac_lpg_profile_h1_fy27",
        title="LPG Profile Report, H1 FY 2026-27 (data as on 01.10.2026, provisional)",
        publisher="Petroleum Planning & Analysis Cell (PPAC), Ministry of Petroleum & Natural Gas",
        url="https://ppac.gov.in/download.php?file=rep_studies/1794560760_LPG_Profile_Report_H1_FY_2026-27_Web_Version.pdf",
        landing_page="https://ppac.gov.in/",
        local_path="raw/ppac/LPG_Profile_Report_H1_FY_2026-27.pdf",
        file_format="pdf",
        reporting_period="Stocks as on 01.10.2026; flows for Apr-Sep 2026",
        as_on="2026-10-01",
        published_on="2026-11-13",
        retrieved_on=RETRIEVED,
        geographic_coverage="All 36 States/UTs, five OMC regions, All India",
        granularity="State/UT (tables); national time series as on 1 April 2008-2026",
        underlying_source="PSU OMCs (IOCL, BPCL, HPCL)",
        status="official-provisional",
        methodology=(
            "Half-yearly compilation by PPAC of PSU OMC marketing data. Parsed tables: Table 1 "
            "(LPG marketing at a glance), Table 4 (domestic LPG sales Apr-Sep), Table 6 (active "
            "domestic customers), number of LPG distributors by category (Sheheri/Rurban/Gramin/"
            "Durgam Kshetriya Vitrak, labelled 'Figure 40' in the PDF), Table 10 (waiting list), "
            "Table 11 (beneficiaries under State schemes / CSR / PMUY) and Table 12 (State-wise "
            "PMUY connections). 'published_on' is the PDF creation date."
        ),
        limitations=[
            "Figures are provisional (marked P) and cover PSU OMCs only (private parallel marketers excluded).",
            "Active domestic customers include all domestic consumers, not only PMUY beneficiaries.",
            "LPG 'coverage' is an OMC estimate from projected 2011-Census households; PPAC stopped publishing it after April 2022 (shown as '-').",
            "Distributor categories describe the market a distributorship serves (urban, rurban, rural, remote) under the 2016 selection guidelines; they are not a rural/urban split of PMUY beneficiaries.",
            "Apr-Sep 2026 flows are affected by restrictions linked to the West Asia crisis noted in the report (new connections on hold).",
        ],
    ),
    Source(
        id="ppac_lpg_profile_q1_fy27",
        title="LPG Profile Report, Q1 FY 2026-27 (data as on 01.07.2026, provisional)",
        publisher="Petroleum Planning & Analysis Cell (PPAC), Ministry of Petroleum & Natural Gas",
        url="https://ppac.gov.in/download.php?file=rep_studies/1785837484_LPG_Profile_Report_Q1_FY_2026-27_Final_Web.pdf",
        landing_page="https://ppac.gov.in/",
        local_path="raw/ppac/LPG_Profile_Report_Q1_FY_2026-27.pdf",
        file_format="pdf",
        reporting_period="Stocks as on 01.07.2026; flows for Apr-Jun 2026",
        as_on="2026-07-01",
        published_on="2026-08-04",
        retrieved_on=RETRIEVED,
        geographic_coverage="All 36 States/UTs, five OMC regions, All India",
        granularity="State/UT",
        underlying_source="PSU OMCs (IOCL, BPCL, HPCL)",
        status="official-provisional",
        methodology="Same structure as the H1 report; used for the 01.07.2026 snapshot of State-wise PMUY connections, active customers and distributors.",
        limitations=[
            "Provisional; PSU OMCs only.",
            "Three months apart from the H1 snapshot, so short-term change reflects data clean-up as much as new releases.",
        ],
    ),
    Source(
        id="pmuy_portal_home",
        title="PMUY portal - headline counters ('Achievements')",
        publisher="Pradhan Mantri Ujjwala Yojana portal (PSU OMCs on behalf of MoPNG)",
        url="https://pmuy.gov.in/index.aspx",
        landing_page="https://pmuy.gov.in/",
        local_path="raw/pmuy/pmuy-portal-home.html",
        file_format="html",
        reporting_period="Cumulative",
        as_on="2026-09-23",
        published_on=None,
        retrieved_on=RETRIEVED,
        geographic_coverage="All India",
        granularity="National",
        methodology="Counters published on the portal home page: total connections released under PMUY and connections under the latest 25-lakh extension, each with an 'as on' date.",
        limitations=[
            "National totals only. The portal's State/District data page requires an OTP login and is not used.",
            "Differs slightly from PPAC's figures for nearby dates (different cut-off dates and, possibly, treatment of terminated connections).",
        ],
    ),
    Source(
        id="iocl_indane_14kg_history",
        title="Non-subsidised prices of Indane 14.2 kg cylinder in metros - previous prices",
        publisher="Indian Oil Corporation Ltd (IOCL)",
        url="https://iocl.com/indane-14Kg-nonsubsid-previous-price",
        landing_page="https://iocl.com/prices-of-petroleum-products",
        local_path="raw/iocl/indane-14kg-nonsubsidised-previous-prices.html",
        file_format="html",
        reporting_period="Price revisions 11.12.2013 - 07.03.2026",
        as_on="2026-03-07",
        published_on=None,
        retrieved_on=RETRIEVED,
        geographic_coverage="Delhi, Kolkata, Mumbai, Chennai",
        granularity="City, per price revision",
        methodology="Retail selling price (Rs per 14.2 kg cylinder, incl. GST) at each revision date as listed by IOCL. 'No Change' entries carry the previous price forward. PPAC's price page links here as the reference for 'RSP of Domestic LPG (non-subsidised) at Delhi'.",
        limitations=[
            "Market (non-subsidised) price. Until 2020 most consumers, including PMUY beneficiaries, received a DBTL/PAHAL subsidy in their bank accounts; that monthly subsidy series is not part of this table.",
            "Four metros only; prices elsewhere differ by freight and local factors.",
        ],
    ),
    Source(
        id="iocl_prices_current",
        title="Prices of petroleum products - current Indane 14.2 kg prices in metros",
        publisher="Indian Oil Corporation Ltd (IOCL)",
        url="https://iocl.com/prices-of-petroleum-products",
        landing_page="https://iocl.com/prices-of-petroleum-products",
        local_path="raw/iocl/prices-of-petroleum-products.html",
        file_format="html",
        reporting_period="Current price",
        as_on="2026-06-07",
        published_on="2026-06-07",
        retrieved_on=RETRIEVED,
        geographic_coverage="Delhi, Kolkata, Mumbai, Chennai",
        granularity="City",
        methodology="Current 14.2 kg price table; the page states 'Last updated on June 7, 2026', used as the effective date of the latest revision.",
        limitations=["The 'last updated' date is taken as the effective date of the revision; IOCL does not label it separately."],
    ),
    Source(
        id="pmuy_bsc_district",
        title="Basic Safety Check (BSC) campaign and Suraksha hose replacement - district-wise",
        publisher="PMUY portal (PSU OMCs)",
        url="https://pmuy.gov.in/documents/Safety_campaign_BSC_and_Hose_replacement_data_District-wise.xlsx",
        landing_page="https://pmuy.gov.in/",
        local_path="raw/pmuy/bsc-campaign-districtwise.xlsx",
        file_format="xlsx",
        reporting_period="FY 2024-25 campaign",
        as_on=None,
        published_on=None,
        retrieved_on=RETRIEVED,
        geographic_coverage="All India, ~779 districts",
        granularity="District",
        methodology=(
            "Door-to-door free safety checks of domestic LPG installations by PSU OMCs in FY 2024-25 "
            "(per the portal: about 12.12 crore households checked, 4.65 crore hoses replaced, "
            "'with special focus on PMUY and low-income consumers')."
        ),
        limitations=[
            "Covers all domestic LPG consumers checked in the campaign, not PMUY beneficiaries specifically.",
            "A campaign activity count, not a measure of LPG coverage or usage.",
            "District names follow OMC spellings; they are matched to boundary names with a documented crosswalk and unmatched districts are reported.",
        ],
    ),
    Source(
        id="pmuy_bsc_state",
        title="Basic Safety Check (BSC) campaign and Suraksha hose replacement - State-wise",
        publisher="PMUY portal (PSU OMCs)",
        url="https://pmuy.gov.in/documents/Safety_campaign_BSC_and_Hose_replacement_data-_Statewise.xlsx",
        landing_page="https://pmuy.gov.in/",
        local_path="raw/pmuy/bsc-campaign-statewise.xlsx",
        file_format="xlsx",
        reporting_period="FY 2024-25 campaign",
        as_on=None,
        published_on=None,
        retrieved_on=RETRIEVED,
        geographic_coverage="All India",
        granularity="State/UT",
        methodology="State totals of the same campaign; used to validate the district file.",
        limitations=["Same as the district file."],
    ),
)

BY_ID = {s.id: s for s in SOURCES}

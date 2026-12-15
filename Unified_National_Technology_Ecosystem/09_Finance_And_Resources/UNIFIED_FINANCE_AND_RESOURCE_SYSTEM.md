# Unified Finance and Resource System

**Document ID:** UNTE-FIN-001 · **Version:** 1.0 · **Date:** 2026-12-15 · **Owner:** Group CFO
Tags: **EV** existing verified · **ED** existing documented · **ES** stub · **P** proposed · **B** blocked · Provenance **R/E/S/F**

> **What exists.** ORBITAL's finance domain (fiscal years, budget categories, revenue sources,
> run-rate forecasts, exact integer money; EV, 6 tests) and its delegation-of-authority matrix (EV).
> VF-1's cost model inside the fab simulation (EV in Python, FICTIONAL economics). **The multi-entity
> ledger, intercompany accounting and consolidation are P.** No budget figure for Division A or B
> exists in the accessible plans, and none is invented here.

---

## 1. Principles

1. **Separate ledgers, one structure.** Each division keeps its own complete ledger. The group
   consolidates them; **consolidation never edits a divisional ledger** (directive §6). Eliminations
   and translation adjustments are posted in a separate consolidation entity, `GRP-CONS`.
2. **Exact money** (ORBITAL `Money`, EV): integer minor units with a currency; no arithmetic across
   currencies; translation only at recorded rates (UADR-009).
3. **Every planning figure has a provenance class.** Simulated costs are labelled simulated.
4. **Dashboards read stored data** (ORBITAL rule: "a dashboard is not complete if its displayed values
   are hardcoded").
5. **Segregation of duties** (ORBITAL RBAC, EV): administrators cannot see financial data; nobody
   approves their own spending.

## 2. Entities, currencies, calendar

| Entity | Content | Functional currency | Status |
|--------|---------|---------------------|--------|
| `GRP` | Group holding and shared services | Reporting currency | P |
| `ISRO` | Division A | Reporting currency | B (structure P) |
| `ORB` | Division B | Reporting currency | P (domain EV) |
| `SEMI` | Division C | Reporting currency; equipment and materials priced in USD in the VF-1 data are foreign-currency transactions | P |
| `GRP-CONS` | Eliminations and translation adjustments only | Reporting currency | P |

* **Reporting currency:** proposed INR (UA-03), open question **Q-04**. ORBITAL's authority limits
  are unit-less amounts "of the reporting currency" and must be confirmed in the chosen currency
  (audit GAP-13).
* **Fiscal year:** April to March for every entity (ORBITAL seed convention, UA-04); quarters from
  `orbital-finance::fiscal` (EV).

## 3. Chart of accounts and dimensions

| Dimension | Values | Source |
|-----------|--------|--------|
| Entity | `GRP`, `ISRO`, `ORB`, `SEMI`, `GRP-CONS` | P |
| Account | 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx revenue, 5xxx cost of sales, 6xxx operating expense, 7xxx research and development, 8xxx finance and other, 9xxx statistical | P |
| Cost centre | Every organisation unit (`ORB-B4`, `SEMI-D04`, `GRP-FIN`, …) | Organisation model |
| Budget category | Personnel, Operations, Capital, Research, Procurement, Facilities | `orbital-finance::ledger::BudgetCategory` (EV) |
| Programme / project | ORBITAL programme and project ids | `orbital-programmes` (EV) |
| Facility / asset | `ORB-FAC-nn`, `SEMI-<building>`, tool ids | Organisation and asset registers |
| Intercompany partner | `ISRO`, `ORB`, `SEMI`, `GRP` or none | P |
| Interface | `IF-…` for intercompany flows | Dependency register |

## 4. Revenue streams

| Stream | Entity | Source | Status |
|--------|--------|--------|--------|
| Government appropriation | `GRP` / divisions | ORBITAL KPI `fin.appropriation` ("funding appropriated for the active fiscal year") | EV (KPI definition) |
| Commercial launch services | `ISRO` (launch), `ORB` (spaceport, `ORB-T`) | `RevenueSource::CommercialLaunch` | EV (enum) |
| Satellite services | `ORB` | `RevenueSource::SatelliteServices` | EV (enum) |
| Data products | `ISRO`, `ORB` | `RevenueSource::DataProducts` | EV (enum) |
| Technology licensing | All | `RevenueSource::TechnologyLicensing` | EV (enum) |
| International contributions | `ISRO`, `ORB` | `RevenueSource::InternationalContributions` | EV (enum) |
| Semiconductor product and foundry sales to external customers | `SEMI` | New; VF-1's volume is overwhelmingly external (industrial integration §3.7) | P |
| Computing services to external customers | `ORB` | New | P |
| Infrastructure services (stations, hosting, ground-station time) | `ORB` | New | P |
| **Intercompany revenue** | All | Eliminated on consolidation | P |

## 5. Intercompany trade and transfer pricing

| Flow (interface) | Seller → buyer | Pricing method (P) |
|------------------|----------------|--------------------|
| Space-grade parts (IF-CA-01 to -04, IF-CB-04) | `SEMI` → `ISRO`, `ORB` | Cost plus a policy margin (no external market for the exact part) |
| Data-centre and network chips (IF-CB-01 to -03) | `SEMI` → `ORB` | Comparable external price where one exists |
| Qualification and radiation testing (IF-CA-05) | `SEMI` → buyer | Cost plus |
| Launch services (IF-AB-01) | `ISRO` → `ORB` | Price list shared with external customers |
| Mission operations (IF-AB-02) | `ISRO` → `ORB` | Cost plus per operated spacecraft-month |
| Compute (IF-BA-02, IF-BC-01) | `ORB` → `ISRO`, `SEMI` | Cost plus per core-hour or accelerator-hour |
| Ground passes (IF-BA-03) | `ORB` → `ISRO` | Price per pass by station class |
| Spaceport and test facilities (IF-BA-05, IF-BA-06) | `ORB` → `ISRO` | Price per campaign-day or booking |
| Logistics (IF-BC-02) | `ORB` → `SEMI` | Cost plus |
| Shared services | `GRP` → divisions | Allocation by driver (headcount, usage, floor area) |

The group CFO owns the policy (organisation §8.2); prices are agreed per fiscal year and stored as
data. Every intercompany invoice creates a matched pair of entries (`grp.intercompany.invoice_issued.v1`)
that must agree before consolidation.

## 6. Consolidation

Monthly close (P):

1. Each entity closes its sub-ledgers (payroll, procurement, assets, inventory) and its ledger.
2. Intercompany matching: unmatched pairs block the run (`grp.ic_unreconciled` KPI).
3. Translation of any non-reporting-currency balances at recorded rates.
4. Eliminations in `GRP-CONS`:
   * intercompany revenue against cost;
   * intercompany receivables against payables;
   * **unrealised profit**: the margin on parts sold by `SEMI` that sit in `ISRO` or `ORB` inventory, or
     inside an asset under construction (for example a satellite being built), is eliminated until
     the asset is sold or depreciated;
   * intercompany dividends and investments.
5. Consolidated income statement, balance sheet and cash flow; **segment reports per division
   built from the untouched divisional ledgers**.
6. Board pack for the group ARC.

## 7. Tracking what the directive lists

| Directive item | How it is tracked | Source module | Status |
|----------------|-------------------|---------------|--------|
| Initial capital investment | Capital budgets per facility and programme; asset register at cost | `unte-ledger`, `orbital-infrastructure` | P |
| Construction expenditure | Construction-in-progress per capital project (`ORB-L5` Construction and Capital Works, CIFO) | `unte-ledger` | P |
| Operating expenditure | 6xxx accounts by cost centre | `unte-ledger` | P |
| Research budgets | 7xxx by research project, gated by TRL reviews | `orbital-programmes::trl` (EV), `unte-research` | EV + P |
| Manufacturing costs | Standard cost per wafer, lot and part (`SEMI`); job cost per stage, satellite and vehicle (`ORB-H`) | VF-1 cost model (EV), `unte-manufacturing` | EV + P |
| Equipment costs | Asset register per tool and machine | VF-1 `cost_musd` per type (E) | ED + P |
| Workforce salaries | Payroll by cost centre and position | `unte-workforce` | P |
| Maintenance expenditure | Maintenance orders (fab PM and repairs from E10 events; facility maintenance `ORB-L4`) | VF-1 maintenance model (EV), `orbital-infrastructure` | EV + P |
| Infrastructure expansion | Capital programmes (Fab 2, space-grade line, HPC halls, `ORB-M` … `ORB-T`) | `orbital-programmes` | P |
| Revenue streams | §4 | `orbital-finance` | EV + P |
| Procurement | Commitments from purchase orders, three-way match | `unte-procurement` | P |
| Department budgets | Budget lines per cost centre, category and fiscal year | `orbital-finance` (EV), ORBITAL `budget_lines` table (ED) | EV + P |
| Project profitability | Project P&L plus ORBITAL earned value (planned value, earned value, CPI, SPI, estimate at completion) | `orbital-programmes::evm` (EV) | EV + P |

## 8. Division C worked example (derived from the original plan; USD; E and F)

### 8.1 Capital

| Item | Value | Provenance | Derivation |
|------|------:|-----------|-----------|
| Tool capital, 269 tools at the reference scenario | **4,588 MUSD** | E | Σ (`cost_musd` per type × tool count from `fabsim plan`) |
| of which lithography | 3,315 MUSD | E | EUV 13 × 180 + ArFi 9 × 75 + KrF 15 × 20 |
| Facility capital | **6,000 MUSD** | F | `costs.facility_capex_musd` in `utilities.json` |
| **Total initial capital, Fab 1 campus** | **10,588 MUSD** | E + F | Sum |

### 8.2 Annual cost structure

From the baseline run (day-10 snapshot of the daily cost breakdown, annualised ×365; raw wafers at
3,000 starts per day × 130 USD):

| Cost | MUSD / year | Share | Provenance |
|------|------------:|------:|-----------|
| Tool depreciation (5 years) | 917.6 | 37.9 % | E |
| Labour | 547.5 | 22.6 % | F |
| Facility depreciation (15 years) | 400.0 | 16.5 % | F capital, E life |
| Maintenance (6 % of tool capital a year) | 275.3 | 11.4 % | E |
| Raw wafers | 142.3 | 5.9 % | F |
| Utilities (electricity, water, nitrogen, chemicals) | 140.2 | 5.8 % | F prices, model quantities |
| **Total** | **2,422.9** | 100 % | |

At 1,095,000 wafer outs a year this is ≈ 2,213 USD per wafer; the run's own KPI averaged 2,273 USD
(range 1,826–2,695) over its last 80 %. These are model outputs from FICTIONAL and ESTIMATED inputs,
**not** benchmarks of a real fab.

### 8.3 Space-grade line

Not costed: its route, tools and staffing are designed in WP-4.3. Its cost is dominated by
qualification, screening, radiation testing and lifetime support, not by wafers (industrial
integration §3.7).

## 9. Divisions A and B: what is known and what is needed

| Item | Known | Needed from the owner |
|------|-------|----------------------|
| ORBITAL facility floor areas | 20 facilities, 6,400–120,000 m² each, 716,700 m² in total (EV catalogue) | Capital cost per m² by facility type, with a stated basis |
| ORBITAL delegation of authority | Full matrix (EV) | Currency (Q-04) |
| ORBITAL budgets, appropriation, headcount | Schema and KPIs exist (ED); seed data was not pushed (DEP-003) | The seed, or owner-provided figures |
| Division A | Nothing (B) | The ISRO plan (DEP-001) |

Capital for ORBITAL facilities is computed by formula once unit costs exist:
`capex(facility) = gross_floor_area_m2 × unit_cost(kind) × (1 + equipment_factor(kind))`, every input
tagged with its provenance.

## 10. Resources beyond money

| Resource | Unit | Owner | Source |
|----------|------|-------|--------|
| Wafer capacity | Wafer starts per day by route | `SEMI` | VF-1 capacity plan (EV): 3,000/day reference |
| Tool capacity | Hours per tool group | `SEMI` | VF-1 E10 model (EV) |
| Launch slots | Slots per year by vehicle class | `ISRO` | B |
| Spaceport and range | Pad-days, range windows | `ORB` | P |
| Ground passes | Passes per station per day | `ORB` | P (pass prediction on EV mechanics) |
| Compute | Core-hours, accelerator-hours | `ORB` | P |
| Test facilities | Chamber-days | `ORB` | P |
| Workforce | FTE by competency and certification | `GRP` | P |
| Energy and water | MW, m³/day | Each site | VF-1 simulated ≈ 71 MW mean, ≈ 11,400 m³/day city water (EV model, E inputs) |

All are capacity calendars in one resource model so the federation and the planners can book them.

## 11. Controls

Period locks; intercompany matching before consolidation; dual control on payments; approvals by
delegated authority (ORBITAL routing, EV); every posting audited in the hash-chained log (ORBITAL
migration 0001, ED); reconciliations of sub-ledgers to ledgers each month; segregation of duties.

## 12. Software

| Function | Crate | Status |
|----------|-------|--------|
| Fiscal calendar, budget categories, revenue sources, forecast | `orbital-finance` | EV |
| Money | `orbital-core::money` | EV |
| Delegation of authority | `orbital-executive::authority` | EV |
| Multi-entity ledger, intercompany, consolidation, translation | `unte-ledger` | P |
| Procurement and commitments | `unte-procurement` | P |
| Project accounting and EVM | `orbital-programmes::evm` + `unte-ledger` | EV + P |
| Fab costing | `fabsim.fab.utilities` cost model → `semi-facility` | EV (Python) → P |

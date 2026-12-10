# Methodology

The dashboard reports what official sources publish, calculates a small set of transparent indicators from those
figures, and keeps any reading of the data visibly apart from both. The same rules appear on the dashboard's
Methodology page. The formulas below come from the indicator catalogue (`data/processed/indicators.json`), the
single source for both.

## Five kinds of figure

| Kind | Meaning | How it is shown |
|---|---|---|
| Observed | Published by an official source and reproduced unchanged (units converted only where stated) | "Observed" badge, source and date |
| Official estimate | An estimate published by the source rather than a count, e.g. PPAC's LPG coverage | "Official estimate" badge |
| Calculated | Arithmetic on published figures by this dashboard | Formula printed beside the value |
| Composite | A weighted combination of normalised indicators, with weights the reader sets | Weights shown; never called an official index |
| Interpretation | A reading the data alone cannot prove | Dashed outline, labelled |

## Four things that are never substituted for one another

1. **Ownership.** PMUY connections are counted cumulatively since 1 May 2016. A connection is not evidence that the
   household uses LPG, and some connections are no longer active.
2. **Use.** Refills, and refills per connection (14.2-kg equivalents per connection per year). National figures come
   from the Government's statements; State figures from Lok Sabha annexures prepared by IOCL for the PSU OMCs.
3. **Eligibility.** The targeted subsidy regime: rupees per cylinder and the number of refills a year it covers.
4. **Payment.** Money actually provided: Budget lines (BE, RE, Actual) and Cabinet outlays. No State-wise or
   household-level payment data is published.

PPAC's *active domestic customers* covers every scheme together, so the dashboard never presents it, or any share
derived from it, as a count of active PMUY users.

## One value per year, revisions kept

- **Refill series.** For a series such as refills per connection, the plotted value for a fiscal year is the
  **latest full-year figure published**. Part-year and pro-rated statements are never plotted as the year's value.
  Every statement stays in the revision history (`refills.json → national`, and the `current_pcc_statements` view).
- **Budget amounts.**
  - Each amount is taken from the most recent Budget document that prints it.
  - BE, RE and Actual stay three separate series; an Actual does not overwrite the estimates for its year.
  - An entry printed as "..." is nil, not zero.
- **Stocks and flows.** Stocks (connections, customers, distributors) are dated *as on*. Flows (refills, sales,
  releases) cover a *period*. The dashboard labels which is which.

## Calculated indicators

| Indicator | Formula | Notes |
|---|---|---|
| PMUY connections as % of active domestic customers | `pmuy_connections / active_domestic_customers × 100` (both as on 01.10.2026) | Not a performance score. The numerator includes connections no longer active, so the share is an upper bound |
| Share of all-India PMUY connections | `pmuy_connections / All-India pmuy_connections × 100` | |
| Rural + remote share of distributorships | `(distributors_gramin + distributors_durgam) / distributors_total × 100` | Describes the network, not where beneficiaries live |
| Active domestic customers per distributor | `active_domestic_customers / distributors_total` | Ranked with lower as better (fewer customers per distributor) |
| PMUY connections per distributor | `pmuy_connections / distributors_total` | |
| Packed domestic LPG sold per active customer, Apr–Sep 2026 | `domestic_sales_tmt_h1 × 1,000,000 / active_domestic_customers` | Not PMUY-specific; the six months were affected by supply measures in 2026 |
| 14.2-kg cylinder equivalents per active customer, Apr–Sep 2026 | `kg_per_active_customer_h1 / 14.2` | |
| Change in PMUY connections, 01.07.2026 → 01.10.2026 | `pmuy_connections(01.10.2026) − pmuy_connections(01.07.2026)` | Can be negative after record clean-up |
| PMUY share of connections under poor-household schemes | `pmuy / (pmuy + state_scheme_connections + csr_connections) × 100` (PPAC Table 11) | Low where State schemes connected many poor households |
| Hose replacement rate in safety checks (district) | `hoses_replaced / bsc_done × 100` | Safety campaign, not a PMUY series |
| Change in refills per connection, FY 2024-25 → FY 2025-26 | `pmuy_pcc_fy26 − pmuy_pcc_fy25` | FY 2025-26 ended as the West Asia supply crisis began |
| Share of PMUY connections with no refill, FY 2024-25 | `zero_refill_fy25 / pmuy_connections_2025_04 × 100` | Numerator and denominator come from two Lok Sabha answers |
| Growth in PMUY connections, 01.04.2024 → 01.04.2025 | `(pmuy_connections_2025_04 / pmuy_connections_2024_04 − 1) × 100` | Few connections were released that year |
| Annual growth, 01.04.2021 → 01.04.2025 (CAGR) | `((pmuy_connections_2025_04 / pmuy_connections_2021_04)^(1/4) − 1) × 100` | Reflects allotments, not demand alone |

Affordability:

- **Net price for a PMUY household** = market price of a 14.2-kg cylinder in Delhi − the targeted subsidy in force
  on that date. It is computed at every price change and every subsidy change since 21 May 2022. The prices the
  Government has stated for PMUY households are used to check this calculation, not to draw it.
- **Most subsidy a household can receive in a year** = subsidy per cylinder × refills covered by the cap. The amount
  actually received depends on how many refills the household buys.

**No imputation.** A missing input gives a missing output.

## Ranking and the composite index

```
rank(x) = 1 + number of States/UTs strictly better than x      (competition ranking: 1, 2, 2, 4)

n_i     = (x − min_i) / (max_i − min_i)    higher is better
n_i     = (max_i − x) / (max_i − min_i)    lower is better
score   = Σ w_i · n_i / Σ w_i × 100        w_i ∈ {0 … 5}
```

- **Direction.** Rank 1 is best only for indicators with a defensible direction. Indicators without one, such as
  connection counts, are ordered high to low and called *positions*, not performance.
- **Coverage.** Ranks are computed over every State/UT with data, so filtering a table never changes a rank. A
  State/UT without a value is unranked.
- **Composite index.**
  - Min-max normalises each chosen indicator and inverts it where lower is better.
  - Only intensive indicators (ratios, not counts) with a direction are offered.
  - A State/UT missing any selected indicator gets no score.
- **Map classes.** Five quantile classes, with breaks at the 20th, 40th, 60th and 80th percentiles of all
  States/UTs, or of all districts in India, so colours compare across views.

## Districts

- **Source.** The only official district-level LPG series found is the FY 2024-25 Basic Safety Check and Suraksha
  hose campaign. The district map uses it and says so. No district-level PMUY connections or refills are published.
- **Matching names to boundaries.** District names are matched within their own State:
  1. an exact normalised match;
  2. an alias table, for renamed districts;
  3. a close match above a fixed cut-off (difflib ratio ≥ 0.84), only if it is unique.
- **Blocked matches.** Where none of these applies, the match is *blocked*, not guessed. Every decision is in
  `districts.json → crosswalk`, and the current counts are in `match_summary`.

## Where official figures disagree

These are shown, not reconciled:

- **Refills per connection, FY 2025-26.** The connection-weighted mean of the State figures in Lok Sabha US 3110 is
  4.80, while the same answer states 4.71 for India. For FY 2021-22 to FY 2024-25 the two agree to within 0.01.
- **Refills per connection, FY 2022-23.** Most releases give 3.71. A Cabinet release of August 2025 gives 3.68. The
  later Parliament answer gives 3.71, which is used.
- **PMUY connections.** The PMUY portal counter and PPAC differ by about 0.03%, because of cut-off dates and record
  clean-up. Both are shown.
- **Falling cumulative count.** PPAC's cumulative PMUY count can fall slightly between releases while new issues are
  on hold. PPAC gives no reason.
- **Budget.** The MoPNG demand's "Total-LPG Subsidy" and Statement 7's LPG subsidy differ in some years because of
  reserve-fund lines. Each line keeps a note.

## The PMUY Budget line

The Budget item used is **"LPG Connection to Poor Households"**, under the *LPG Subsidy* heading of the Ministry of
Petroleum and Natural Gas demand. The Budget notes describe it as a scheme to support BPL households to shift to a
cleaner fuel through new connections. No archived Budget uses the name Ujjwala, so reading the line as PMUY is this
dataset's identification. See [DATA_SOURCES.md](DATA_SOURCES.md#the-pmuy-budget-line).

## Validation

Every build runs these checks. The current build has 80 passes, 1 warning and no failure; the warning is that
Ladakh is not listed in PPAC's waiting-list table.

- **Coverage:** all 36 States/UTs are present in each State table, or the gap is reported.
- **Totals:** State tables sum to the published All-India totals and regional subtotals, within the rounding of the
  publication.
- **Ranges:** no negative counts.
- **Cross-source agreement:** for example, the PMUY price stated by the Government against the market price minus
  the subsidy.
- **Transcriptions:**
  - every quote is found verbatim in the archived file;
  - every national value is written in its own quote;
  - every State value is found in its Parliament answer;
  - every Budget amount is printed on the cited page;
  - every PMUY amount sits in its own column of the printed line.
- **Subsidy regimes:** ordered and non-overlapping. The database enforces the same rule with an exclusion constraint.

A failed check stops the build, and the database will not accept the run.

## Limitations

- These are historical releases with a lag of weeks to months, not a live feed. Each figure shows its date.
- PPAC's LPG Profile figures are provisional.
- State refill data come from Parliament answers, which appear irregularly and cover different years.
- Prices are published for the four metros only. Prices elsewhere vary with freight and taxes.
- Boundaries are OpenStreetMap-derived and simplified. They are not an official map of India.

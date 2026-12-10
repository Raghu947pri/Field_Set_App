import type { Metadata } from "next";
import Link from "next/link";
import { getBundle } from "@/lib/data";
import { buildMetrics } from "@/lib/metrics";
import { sourceIndex } from "@/lib/sources";
import { PageHeader, Card, KindBadge, Sources, Definition } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Methodology" };

const GLOSSARY: [string, string][] = [
  ["PMUY connection", "A deposit-free LPG connection released under Pradhan Mantri Ujjwala Yojana to an adult woman of a poor household (Ujjwala 1.0 from May 2016, Ujjwala 2.0 from August 2021, and later extensions). Counts are cumulative."],
  ["Active domestic customer", "A domestic LPG account the PSU oil marketing companies (IOCL, BPCL, HPCL) count as active. PPAC publishes this for all customers together, not for PMUY alone."],
  ["Refill; 14.2-kg equivalent", "One refilled cylinder. Consumption figures convert 5-kg cylinders to 14.2-kg equivalents, so a household on 5-kg cylinders needs about three refills for one equivalent."],
  ["Per-connection consumption (PCC)", "14.2-kg refill equivalents per PMUY connection in a fiscal year, as reported by the Ministry. It averages over every connection, including those that took no refill."],
  ["No-refill connection", "A PMUY consumer who took no refill during the fiscal year (Lok Sabha answers). Not the same as a connection that has never been refilled since installation."],
  ["Targeted subsidy", "A fixed amount per 14.2-kg refill (pro-rated for 5 kg) credited to a PMUY beneficiary's bank account after the refill is bought at the market price, up to a number of refills a year (the cap)."],
  ["PAHAL (DBTL)", "Direct Benefit Transfer for LPG: the general scheme through which LPG subsidy is credited to consumers' bank accounts."],
  ["Market price", "The retail (non-subsidised) price of a 14.2-kg cylinder including GST, as published by Indian Oil for the four metros."],
  ["Under-recovery", "The difference between the cost-based price and the retail price, borne by the PSU OMCs and sometimes compensated by the Government."],
  ["BE / RE / Actual", "Union Budget figures: Budget Estimate (planned), Revised Estimate (mid-year revision) and Actual expenditure (published about two years later)."],
  ["Distributor categories", "PPAC classes LPG distributors as Sheheri (urban), Rurban, Gramin (rural) and Durgam Kshetriya (remote)."],
  ["As on / period", "Stocks (connections, customers, distributors) are counts on a date; flows (sales, refills, releases) are totals over a period, usually a fiscal year (April to March)."],
];

export default async function MethodologyPage() {
  const b = await getBundle();
  const src = sourceIndex(b.sources);
  const metrics = buildMetrics(b.indicators);
  const national = b.indicators.filter((i) => i.level !== "state");
  const levels: { title: string; items: { id: string; label: string; kind: "observed" | "official-estimate" | "calculated" | "composite"; unit: string; direction: string; formula: string | null; description: string; caveats: string[]; sources: string[]; period?: string }[] }[] = [
    {
      title: "State and UT indicators",
      items: [...metrics.values()].map((m) => ({ id: m.id, label: m.label, kind: m.kind, unit: m.unit, direction: m.direction, formula: m.formula, description: m.description, caveats: m.caveats, sources: m.sourceIds, period: m.period })),
    },
    {
      title: "National and district indicators",
      items: national.filter((i) => !metrics.has(i.id)).map((i) => ({ id: i.id, label: i.label, kind: i.kind, unit: i.unit, direction: i.direction, formula: i.formula, description: i.description, caveats: i.caveats, sources: i.source_ids })),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Methodology"
        title="Definitions, formulas and the rules behind every number"
        lede="How data are collected and checked, how each indicator is defined, how States are ranked and combined, and where official figures disagree with each other."
      />

      <nav aria-label="On this page" className="flex flex-wrap gap-2 text-xs">
        {[
          ["#kinds", "Kinds of figure"],
          ["#pipeline", "Data pipeline"],
          ["#canonical", "One value per year"],
          ["#ranking", "Ranking and composite"],
          ["#discrepancies", "Where sources disagree"],
          ["#glossary", "Glossary"],
          ["#indicators", "Indicator catalogue"],
        ].map(([h, l]) => (
          <a key={h} href={h} className="rounded-full border border-line px-2.5 py-1 text-ink-2 hover:bg-surface-2 hover:text-ink">
            {l}
          </a>
        ))}
      </nav>

      <Card id="kinds" title="Five kinds of figure, always labelled" subtitle="Every tile, chart and card carries one of these badges.">
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          <Kind kind="observed" text="Published by an official source and reproduced without change (units converted only where stated)." />
          <Kind kind="official-estimate" text="An estimate published by the source, such as PPAC's LPG coverage, rather than a count." />
          <Kind kind="calculated" text="Arithmetic on published figures by this dashboard. The formula is printed next to the value." />
          <Kind kind="composite" text="A weighted combination of normalised indicators, with weights the reader sets. Not an official index." />
          <Kind kind="interpretation" text="A reading of the data that the data alone cannot prove. Shown with a dashed outline." />
        </dl>
      </Card>

      <Card id="pipeline" title="Data pipeline" subtitle="Python (pandas with openpyxl and lxml, poppler's pdftotext); outputs in data/processed; PostgreSQL/PostGIS and a FastAPI service.">
        <ol className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2 xl:grid-cols-3">
          <Step n={1} title="Fetch and archive">Each registered official file is downloaded with its URL and retrieval date. A changed file never silently replaces the old one: the previous copy is kept and the change is written to an audit log with both checksums.</Step>
          <Step n={2} title="Parse">PPAC reports and workbooks, the PMUY portal, Indian Oil price tables and the safety-campaign tables are parsed by source-specific parsers; State names are mapped to codes through an alias table.</Step>
          <Step n={3} title="Transcribe and verify">Figures from press releases, Parliament answers and Budget documents are transcribed with the exact quote. On every build each quote must be found in the archived file, each value must appear in its quote, and each Budget amount must appear on the cited page. The PMUY Budget amounts are also matched to their exact column (year and estimate) on the printed line.</Step>
          <Step n={4} title="Compute">Calculated indicators are derived with the formulas in the catalogue below. Nothing is imputed: a missing input gives a missing output.</Step>
          <Step n={5} title="Validate">{b.validation.length} checks: coverage of all States/UTs, totals against national figures, agreement between sources (for example the PMUY price stated by the Government against the price minus subsidy), non-overlapping subsidy regimes and verbatim quotes.</Step>
          <Step n={6} title="Publish">JSON and CSV outputs with a run id, observation table and audit trail. The site is rebuilt from them. A build that passes validation can be loaded into PostgreSQL/PostGIS, where earlier runs stay queryable, and the API serves the same documents.</Step>
        </ol>
        <p className="mt-3 text-xs text-ink-2">
          Mode: <strong className="text-ink">historical data</strong>. No official source offers a live API for these series, so the dashboard shows the
          latest ingested releases and labels their dates. <span className="mono">python -m pmuy_pipeline all</span> refreshes everything, and a weekly scheduled job re-downloads every source and proposes any changed release for review before it is published.
        </p>
      </Card>

      <Card id="canonical" title="One value per year, revisions kept" subtitle="Official figures for the same year are often restated.">
        <div className="flex flex-col gap-2 text-sm leading-relaxed text-ink-2">
          <p>
            For a series such as refills per connection, the value plotted for a fiscal year is the <strong className="text-ink">latest full-year figure published</strong>.
            Part-year and pro-rated statements (for example &ldquo;4.85, pro-rated, December 2025&rdquo;) are never plotted as the year&rsquo;s value, and
            earlier statements stay visible as revisions on <Link className="link" href="/affordability#usage">Affordability &amp; usage</Link>.
          </p>
          <p>
            Each Budget amount is taken from the most recent Budget document that prints it. Budget Estimate, Revised Estimate and Actual are kept as three
            separate series: an Actual does not overwrite the estimates for its year. An entry printed as &ldquo;...&rdquo; (nil) is kept as nil, not as zero.
          </p>
          <p>
            The PMUY amounts are the item printed as <q>LPG Connection to Poor Households</q> under the LPG Subsidy heading of the Ministry of Petroleum and
            Natural Gas demand. Every Budget archived here, from 2017-18 to 2026-27, describes it as <q>a scheme to provide support to BPL households</q> to move to a cleaner
            fuel through new connections, but none uses the name Ujjwala, so reading it as the PMUY line is this dashboard&rsquo;s identification.
          </p>
        </div>
      </Card>

      <Card id="ranking" title="Ranking and the composite index" subtitle="The same functions produce every rank on the site.">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="flex flex-col gap-2 text-sm leading-relaxed text-ink-2">
            <p>
              <strong className="text-ink">Ranks</strong> use competition ranking (1, 2, 2, 4): tied values share a rank. Rank 1 is best where an indicator has a defensible
              direction (&ldquo;higher is better&rdquo; or &ldquo;lower is better&rdquo;). Indicators without one, such as connection counts, are ordered high to low and
              called <em>positions</em>, not performance.
            </p>
            <p>Ranks are always computed over every State/UT with data, so filtering a table never changes a rank. States/UTs without a value are left unranked.</p>
            <p>
              <strong className="text-ink">The composite index</strong> min-max normalises each chosen indicator across States/UTs, inverts it where lower is better,
              and takes the weighted mean. A State/UT missing any selected indicator gets no score. Only intensive indicators (ratios, not counts) with a
              direction are offered.
            </p>
          </div>
          <pre className="mono overflow-x-auto rounded-lg border border-line bg-surface-2 p-3 text-[0.75rem] leading-relaxed text-ink">
{`rank(x)   = 1 + number of States/UTs strictly better than x

n_i       = (x − min_i) / (max_i − min_i)   higher is better
n_i       = (max_i − x) / (max_i − min_i)   lower is better
score     = Σ w_i · n_i / Σ w_i × 100       w_i ∈ {0..5}

quantile classes (maps): 5 classes, breaks at the
20th, 40th, 60th and 80th percentiles of the values`}
          </pre>
        </div>
      </Card>

      <Card id="discrepancies" title="Where official figures disagree" subtitle="Shown, not reconciled.">
        <ul className="list-disc space-y-1.5 ps-5 text-sm leading-relaxed text-ink-2">
          <li>Refills per connection, FY 2025-26: the connection-weighted mean of the State figures in Lok Sabha US 3110 is 4.80, while the same answer states 4.71 for India. For FY 2021-22 to FY 2024-25 the two agree to within 0.01.</li>
          <li>Refills per connection, FY 2022-23: most releases give 3.71; a Cabinet release of August 2025 gives 3.68. The later Parliament answer gives 3.71, which is used.</li>
          <li>PMUY connections: the PMUY portal counter and PPAC differ by about 0.03% because of cut-off dates and record clean-up; both are shown.</li>
          <li>PPAC&rsquo;s cumulative PMUY count can fall slightly between releases while new issues are on hold; PPAC gives no reason.</li>
          <li>Budget: the MoPNG demand&rsquo;s &ldquo;Total-LPG Subsidy&rdquo; and Statement 7&rsquo;s LPG subsidy differ in some years because of reserve-fund lines; each line keeps a note.</li>
        </ul>
      </Card>

      <Card id="glossary" title="Glossary">
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {GLOSSARY.map(([t, d]) => (
            <Definition key={t} term={t}>{d}</Definition>
          ))}
        </dl>
      </Card>

      <section id="indicators" aria-labelledby="ind-heading" className="flex scroll-mt-20 flex-col gap-4">
        <div>
          <h2 id="ind-heading" className="text-base font-semibold">Indicator catalogue</h2>
          <p className="text-xs text-ink-2">Each indicator has a permanent anchor (#ind-&lt;id&gt;) used by links across the site.</p>
        </div>
        {levels.map((lv) => (
          <div key={lv.title} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink-2">{lv.title}</h3>
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {lv.items.map((i) => (
                <article key={i.id} id={`ind-${i.id}`} className="card flex scroll-mt-20 flex-col gap-1.5 p-4 target:ring-2 target:ring-accent">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="mono text-[0.6875rem] text-ink-3">{i.id}</p>
                      <h4 className="text-sm font-semibold leading-snug">{i.label}</h4>
                    </div>
                    <KindBadge kind={i.kind} className="shrink-0" />
                  </div>
                  <p className="text-xs text-ink-2">
                    Unit: <span className="text-ink">{i.unit}</span>
                    {i.period ? <> · Period: <span className="text-ink">{i.period}</span></> : null} · Direction:{" "}
                    <span className="text-ink">{i.direction === "up" ? "higher is better" : i.direction === "down" ? "lower is better" : "none (position only)"}</span>
                  </p>
                  {i.formula && <p className="mono rounded bg-surface-2 px-2 py-1 text-[0.6875rem] text-ink">{i.formula}</p>}
                  <p className="text-sm leading-relaxed text-ink-2">{i.description}</p>
                  {i.caveats.length > 0 && (
                    <ul className="list-disc space-y-0.5 ps-5 text-xs leading-relaxed text-ink-2">
                      {i.caveats.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-auto pt-1">
                    <Sources ids={i.sources} index={src} />
                  </div>
                </article>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function Kind({ kind, text }: { kind: "observed" | "official-estimate" | "calculated" | "composite" | "interpretation"; text: string }) {
  return (
    <div className={kind === "interpretation" ? "flex flex-col gap-1.5 rounded-lg border border-dashed border-line-strong p-3" : "flex flex-col gap-1.5 rounded-lg border border-line p-3"}>
      <dt><KindBadge kind={kind} /></dt>
      <dd className="text-xs leading-relaxed text-ink-2">{text}</dd>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-line bg-surface-2 p-3">
      <p className="flex items-center gap-2 font-semibold">
        <span className="mono flex size-5 items-center justify-center rounded bg-surface-3 text-[0.6875rem] text-ink-2">{n}</span>
        {title}
      </p>
      <p className="text-xs leading-relaxed text-ink-2">{children}</p>
    </li>
  );
}

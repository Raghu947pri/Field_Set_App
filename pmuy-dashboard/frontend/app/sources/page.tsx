import type { Metadata } from "next";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Download } from "lucide-react";
import { getBundle, dataBackend } from "@/lib/data";
import { fmtDate, fmtNum } from "@/lib/format";
import { PageHeader, Card, Callout } from "@/components/ui/primitives";
import { SourceRegistry, ValidationTable } from "@/components/pages/SourceRegistry";

export const metadata: Metadata = { title: "Sources & validation" };

const DATA_DIR = path.resolve(
  /*turbopackIgnore: true*/ process.env.PMUY_PROCESSED_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "..", "data", "processed"),
);

async function downloads(): Promise<{ name: string; href: string; bytes: number }[]> {
  try {
    const out: { name: string; href: string; bytes: number }[] = [];
    for (const name of (await readdir(DATA_DIR)).sort()) {
      if (!/\.(json|csv)$/.test(name)) continue;
      out.push({ name, href: `/downloads/${name}`, bytes: (await stat(path.join(/*turbopackIgnore: true*/ DATA_DIR, name))).size });
    }
    for (const name of (await readdir(path.join(/*turbopackIgnore: true*/ DATA_DIR, "csv"))).sort()) {
      out.push({ name: `csv/${name}`, href: `/downloads/csv/${name}`, bytes: (await stat(path.join(/*turbopackIgnore: true*/ DATA_DIR, "csv", name))).size });
    }
    return out;
  } catch {
    return [];
  }
}

const GAPS: { what: string; why: string }[] = [
  { what: "Active PMUY connections", why: "PPAC publishes active domestic customers for all schemes together; no count of PMUY connections still in use was found." },
  { what: "Targeted-subsidy payments by State or household", why: "Only national outlays (Cabinet approvals, Budget lines) are published." },
  { what: "District-level PMUY connections and refills", why: "No official district-wise series was found; the district map uses the LPG safety-check campaign instead." },
  { what: "Rural/urban split of PMUY connections", why: "Not published. Distributor categories (urban to remote) are shown as the nearest official proxy for the network, not for households." },
  { what: "Full-year refill totals after FY 2023-24", why: "Later years are reported only as refills per connection." },
  { what: "PMUY connections released in FY 2020-21 (national)", why: "No statement for that year was found; the series has a gap rather than an estimate." },
  { what: "Cabinet approval and outlay of the targeted subsidy for FY 2026-27", why: "The ₹300 × 4 refills regime is stated on the MoPNG scheme page; no PIB release with an approval or outlay was found." },
  { what: "Budget announcement of PMUY (29 Feb 2016)", why: "No archived official release was found, so the timeline starts with the 1 May 2016 launch." },
  { what: "Detailed Demands for Grants 2026-27 (MoPNG)", why: "The PDF is a scan without a text layer, so its line items could not be verified and were not used." },
  { what: "Prices outside the four metros", why: "IOCL publishes the four metro prices only; State and district prices vary with freight and taxes." },
  { what: "LPG waiting list for Ladakh", why: "Ladakh is not listed in PPAC Table 10 (validation warning)." },
];

export default async function SourcesPage() {
  const b = await getBundle();
  const files = await downloads();
  const { pass, warn, fail } = b.meta.checks;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Sources & validation"
        title="Where every number comes from"
        lede={`${b.sources.length} official sources: PPAC, MoPNG and the PMUY portal, Indian Oil, Press Information Bureau releases, Lok Sabha answers and the Union Budget. Each has an archived copy and a checksum where the file could be stored; quotes and values taken from them are re-checked against the archived file on every build.`}
      />

      <Callout tone={fail ? "critical" : warn ? "warning" : "good"} title={`Latest build: ${pass} checks passed, ${warn} warning${warn === 1 ? "" : "s"}, ${fail} failed`}>
        Run <span className="mono">{b.meta.run_id.slice(0, 8)}</span> on {fmtDate(b.meta.generated_at)}, pipeline {b.meta.pipeline_version}, {fmtNum(b.meta.observations)} observations, served from {dataBackend}.{" "}
        {b.meta.data_mode_label}.
      </Callout>

      <Card id="validation" title="Validation results" subtitle="Coverage, totals, cross-source agreement, verbatim quotes and page-level checks of Budget amounts. The pipeline exits with an error when any check fails, and a failed build is not loaded into the database.">
        <ValidationTable checks={b.validation} />
      </Card>

      <section aria-labelledby="registry-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="registry-heading" className="text-base font-semibold">Source registry</h2>
          <p className="text-xs text-ink-2">Every source chip on the site links here. Dates: &ldquo;as on&rdquo; is the date the data describe, &ldquo;published&rdquo; the release date, &ldquo;retrieved&rdquo; when the pipeline fetched it.</p>
        </div>
        <SourceRegistry sources={b.sources} />
      </section>

      <Card id="gaps" title="Known data gaps" subtitle="Questions the dashboard cannot answer from official data. Nothing is estimated to fill them.">
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {GAPS.map((g) => (
            <li key={g.what} className="rounded-lg border border-dashed border-line-strong bg-surface-2 p-3 text-sm">
              <p className="font-medium">{g.what}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{g.why}</p>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card id="downloads" title="Download the data" subtitle="The processed documents the site is built from (JSON) and flat tables (CSV). Every chart and table also has its own CSV button.">
          {files.length === 0 ? (
            <p className="text-sm text-ink-2">Downloads are served by the API in this deployment.</p>
          ) : (
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {files.map((f) => (
                <li key={f.name}>
                  <a href={f.href} download className="flex items-center justify-between gap-2 rounded-md border border-line px-2.5 py-1.5 text-sm hover:bg-surface-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <Download size={13} aria-hidden="true" className="shrink-0 text-ink-2" />
                      <span className="mono truncate text-xs">{f.name}</span>
                    </span>
                    <span className="num shrink-0 text-[0.6875rem] text-ink-3">{fmtNum(f.bytes / 1024, 0)} KB</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card id="boundaries" title="Boundaries and the map" subtitle="What the map is drawn with, and what it is not.">
          <div className="flex flex-col gap-2 text-sm leading-relaxed text-ink-2">
            <p>
              State and district outlines: <span className="text-ink">{b.districts.boundary_vintage}</span>, derived from OpenStreetMap ©
              OpenStreetMap contributors, available under the Open Database License (ODbL). They are simplified for display and are{" "}
              <strong className="text-ink">not an official or survey-grade map of India</strong>; boundaries shown do not imply any
              position on disputed areas.
            </p>
            <p>
              District names in the safety-check data were matched to boundaries by exact name ({b.districts.match_summary.exact ?? 0}),
              known alias ({b.districts.match_summary.alias ?? 0}) and reviewed fuzzy match ({b.districts.match_summary.fuzzy ?? 0});{" "}
              {b.districts.match_summary.blocked ?? 0} were left unmapped because the district has since been split or reorganised. The
              full crosswalk is in <span className="mono text-xs">csv/district_crosswalk.csv</span>.
            </p>
            <p>The map loads no third-party tiles, fonts or scripts: boundaries are served from this site.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}

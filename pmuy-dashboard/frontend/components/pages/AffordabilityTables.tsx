"use client";
// Tables for the Affordability & usage page (column definitions hold
// functions, so they live in a client module).
import Link from "next/link";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { fmtDate, fmtNum, fmtRs } from "@/lib/format";
import type { RefillRow, SubsidyRegime } from "@/lib/types";
import type { SourceRef } from "@/lib/sources";

function SrcLink({ id, sources }: { id: string; sources: Record<string, SourceRef> }) {
  const s = sources[id];
  return s ? (
    <Link href={`/sources#src-${id}`} className="link whitespace-nowrap text-xs" title={s.title}>
      {s.short}
    </Link>
  ) : (
    <span className="text-xs">{id}</span>
  );
}

/** Source link with the quoted wording behind a disclosure, so long quotes
 *  don't stretch every row; the CSV still carries the full quote. */
function SourceCell({ id, quote, sources }: { id: string; quote: string | null | undefined; sources: Record<string, SourceRef> }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <SrcLink id={id} sources={sources} />
      {quote && (
        <details className="group">
          <summary className="cursor-pointer text-[0.6875rem] text-ink-3 hover:text-ink-2">Wording</summary>
          <p className="mt-1 w-[min(24rem,70vw)] whitespace-normal text-xs italic leading-relaxed text-ink-2">“{quote}”</p>
        </details>
      )}
    </div>
  );
}

export function RegimeTable({ regimes, sources }: { regimes: SubsidyRegime[]; sources: Record<string, SourceRef> }) {
  const columns: Column<SubsidyRegime>[] = [
    { key: "from", header: "From", value: (r) => r.effective_from, render: (r) => <span className="mono whitespace-nowrap text-xs">{fmtDate(r.effective_from)}</span>, rowHeader: true },
    { key: "to", header: "To", value: (r) => r.effective_to ?? "", render: (r) => <span className="mono whitespace-nowrap text-xs">{r.effective_to ? fmtDate(r.effective_to) : "in force"}</span> },
    { key: "subsidy", header: "Per cylinder", csvHeader: "Subsidy per 14.2-kg cylinder (Rs)", title: "Targeted subsidy per 14.2-kg cylinder (pro-rated for 5 kg)", value: (r) => r.subsidy_rs_per_cylinder, render: (r) => fmtRs(r.subsidy_rs_per_cylinder), align: "end" },
    { key: "cap", header: "Refills a year", value: (r) => r.refill_cap_per_year, render: (r) => fmtNum(r.refill_cap_per_year), align: "end" },
    {
      key: "max",
      header: "Most per year",
      csvHeader: "Most a household can receive in a year (Rs, calculated)",
      title: "Most a household can receive in a year = subsidy per cylinder x refills a year (calculated)",
      value: (r) => (r.subsidy_rs_per_cylinder ?? 0) * (r.refill_cap_per_year ?? 0),
      render: (r) => fmtRs((r.subsidy_rs_per_cylinder ?? 0) * (r.refill_cap_per_year ?? 0)),
      align: "end",
    },
    { key: "src", header: "Source", value: (r) => r.source_id, render: (r) => <SourceCell id={r.source_id} quote={r.quote} sources={sources} />, sortable: false },
    { key: "quote", header: "Official wording", value: (r) => r.quote, sortable: false, hidden: true },
  ];
  return (
    <DataTable
      caption="PMUY targeted subsidy regimes"
      columns={columns}
      rows={regimes}
      rowKey={(r) => r.effective_from}
      csvName="pmuy-subsidy-regimes"
      csvProvenance={["PMUY targeted subsidy regimes", "Most a household can receive in a year = subsidy x refill cap (calculated)"]}
      dense
    />
  );
}

export interface StatementRow extends RefillRow {
  canonical: boolean;
}

export function RevisionTable({ rows, sources, caption, unit, csvName }: { rows: StatementRow[]; sources: Record<string, SourceRef>; caption: string; unit: string; csvName: string }) {
  const columns: Column<StatementRow>[] = [
    { key: "fy", header: "Year", value: (r) => r.fiscal_year ?? r.period ?? "", render: (r) => <span className="mono text-xs">{r.period}</span>, rowHeader: true },
    { key: "value", header: `Value (${unit})`, value: (r) => r.value, render: (r) => <span className="num">{fmtNum(r.value, 2)}</span>, align: "end" },
    {
      key: "status",
      header: "Status",
      value: (r) => (r.canonical ? "used" : r.partial ? "part-year" : "revised"),
      render: (r) =>
        r.canonical ? (
          <span className="text-xs font-medium text-ink">Used in charts</span>
        ) : (
          <span className="text-xs text-ink-2">{r.partial ? "Part-year or pro-rated" : "Earlier or alternative statement"}</span>
        ),
    },
    { key: "published", header: "Published", value: (r) => r.published_on ?? "", render: (r) => <span className="mono whitespace-nowrap text-xs">{r.published_on ? fmtDate(r.published_on) : "undated page"}</span> },
    { key: "src", header: "Source", value: (r) => r.source_id, render: (r) => <SrcLink id={r.source_id} sources={sources} />, sortable: false },
    {
      key: "quote",
      header: "Wording",
      value: (r) => r.quote ?? "",
      sortable: false,
      // A minimum width keeps quotes from being squeezed into a tall, narrow column.
      render: (r) => (r.quote ? <span className="block min-w-[20rem] max-w-xl whitespace-normal text-xs italic leading-relaxed text-ink-2">“{r.quote}”</span> : null),
    },
  ];
  return (
    <DataTable
      caption={caption}
      columns={columns}
      rows={rows}
      rowKey={(r) => `${r.fiscal_year}-${r.source_id}-${r.period}`}
      csvName={csvName}
      csvProvenance={[caption, "Status 'used' = the canonical full-year value (latest publication); others are kept as revisions"]}
      initialSort={{ key: "fy", dir: "ascending" }}
      maxHeight="26rem"
      dense
    />
  );
}

export interface FactRow {
  id: string;
  label: string;
  period: string;
  value: number;
  unit: string;
  sourceId: string;
  quote: string | null;
  note: string | null;
}

export function FactTable({ rows, sources, caption, csvName }: { rows: FactRow[]; sources: Record<string, SourceRef>; caption: string; csvName: string }) {
  const columns: Column<FactRow>[] = [
    { key: "label", header: "Statement", value: (r) => r.label, rowHeader: true },
    { key: "period", header: "Period", value: (r) => r.period, render: (r) => <span className="text-xs text-ink-2">{r.period}</span> },
    { key: "value", header: "Value", value: (r) => r.value, render: (r) => <span className="num whitespace-nowrap">{fmtNum(r.value, r.value % 1 === 0 ? 0 : 2)} <span className="text-xs text-ink-2">{r.unit}</span></span>, align: "end" },
    { key: "src", header: "Source", value: (r) => r.sourceId, render: (r) => <SourceCell id={r.sourceId} quote={r.quote} sources={sources} />, sortable: false },
    { key: "quote", header: "Wording", value: (r) => r.quote ?? "", sortable: false, hidden: true },
  ];
  return <DataTable caption={caption} columns={columns} rows={rows} rowKey={(r) => r.id} csvName={csvName} csvProvenance={[caption]} dense maxHeight="28rem" />;
}

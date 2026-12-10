"use client";
// Tables on the State profile. Column definitions hold functions, so they
// live in a client module; the server page passes plain rows.
import Link from "next/link";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { KindBadge } from "@/components/ui/primitives";
import { fmtNum, fmtPct, fmtSigned, fmtValue } from "@/lib/format";
import type { Direction, IndicatorKind } from "@/lib/types";

export interface YearRow {
  fy: string;
  released: number | null;
  stockEnd: number | null;
  pcc: number | null;
  pccIndia: number | null;
  zero: number | null;
  zeroShare: number | null;
  zeroShareIndia: number | null;
}

export function YearTable({ rows, stateName, code }: { rows: YearRow[]; stateName: string; code: string }) {
  const columns: Column<YearRow>[] = [
    { key: "fy", header: "Fiscal year", value: (r) => r.fy, render: (r) => <span className="mono text-xs">FY {r.fy}</span>, rowHeader: true },
    { key: "released", header: "Connections released", value: (r) => r.released, render: (r) => fmtNum(r.released), align: "end", title: "PMUY connections released in the year (Lok Sabha US 1869, Annexure-A)" },
    { key: "stock", header: "Connections at year end", value: (r) => r.stockEnd, render: (r) => fmtNum(r.stockEnd), align: "end", title: "PMUY connections as on 1 April after the year (Lok Sabha US 3088, Annexure-A)" },
    { key: "pcc", header: "Refills per connection", value: (r) => r.pcc, render: (r) => fmtNum(r.pcc, 2), align: "end", title: "14.2-kg refill equivalents per PMUY connection in the year" },
    { key: "pccIndia", header: "All-India", value: (r) => r.pccIndia, render: (r) => fmtNum(r.pccIndia, 2), align: "end", title: "All-India figure as stated by the Government" },
    { key: "zero", header: "No-refill connections", value: (r) => r.zero, render: (r) => fmtNum(r.zero), align: "end", title: "PMUY consumers who took no refill in the year (Lok Sabha US 3088, Annexure-C)" },
    { key: "zeroShare", header: "No-refill share", value: (r) => r.zeroShare, render: (r) => fmtPct(r.zeroShare), align: "end", title: "No-refill connections / connections at year end x 100 (calculated)" },
    { key: "zeroShareIndia", header: "All-India share", value: (r) => r.zeroShareIndia, render: (r) => fmtPct(r.zeroShareIndia), align: "end", title: "Sum over States/UTs, same formula (calculated)" },
  ];
  return (
    <DataTable
      caption={`${stateName}: PMUY connections and refills by fiscal year`}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.fy}
      csvName={`pmuy-${code.toLowerCase()}-by-year`}
      csvProvenance={[
        `${stateName}: PMUY connections and refills by fiscal year`,
        "Sources: Lok Sabha Unstarred Questions 1869 (11.12.2025), 3088 (18.12.2025) and 3110 (06.08.2026), annexures",
        "No-refill share = no-refill connections / connections as on 1 April after the year x 100 (calculated)",
      ]}
      dense
    />
  );
}

export interface IndicatorRow {
  id: string;
  label: string;
  unit: string;
  kind: IndicatorKind;
  direction: Direction;
  period: string;
  value: number | null;
  india: number | null;
  rank: number | null;
  of: number;
  formula: string | null;
}

const DIR: Record<Direction, string> = { up: "higher is better", down: "lower is better", neutral: "no better direction" };

export function IndicatorTable({ rows, stateName, code }: { rows: IndicatorRow[]; stateName: string; code: string }) {
  const columns: Column<IndicatorRow>[] = [
    {
      key: "label",
      header: "Indicator",
      value: (r) => r.label,
      rowHeader: true,
      render: (r) => (
        <Link href={`/methodology#ind-${r.id}`} className="link" title={r.formula ?? undefined}>
          {r.label}
        </Link>
      ),
    },
    { key: "kind", header: "Kind", value: (r) => r.kind, render: (r) => <KindBadge kind={r.kind} />, sortable: false },
    { key: "period", header: "Period", value: (r) => r.period, render: (r) => <span className="text-xs text-ink-2">{r.period}</span> },
    { key: "value", header: stateName, value: (r) => r.value, render: (r) => fmtValue(r.value, r.unit), align: "end" },
    { key: "india", header: "All-India", value: (r) => r.india, render: (r) => fmtValue(r.india, r.unit), align: "end" },
    {
      key: "diff",
      header: "Difference",
      value: (r) => (r.value !== null && r.india !== null ? r.value - r.india : null),
      render: (r) => (r.value !== null && r.india !== null ? fmtSigned(r.value - r.india, Math.abs(r.value - r.india) < 10 ? 2 : 0) : "—"),
      align: "end",
    },
    {
      key: "rank",
      header: "Rank",
      value: (r) => r.rank,
      render: (r) =>
        r.rank === null ? "—" : (
          <span title={DIR[r.direction]} className="whitespace-nowrap">
            {r.direction === "neutral" ? "pos. " : "#"}
            {r.rank}
            <span className="text-ink-3"> / {r.of}</span>
          </span>
        ),
      align: "end",
    },
  ];
  return (
    <DataTable
      caption={`${stateName}: every State-level indicator, with All-India value and rank`}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      csvName={`pmuy-${code.toLowerCase()}-indicators`}
      csvProvenance={[`${stateName}: State-level indicators`, "Ranks: competition ranking over all States/UTs with data; neutral indicators are positions (high to low)"]}
      maxHeight="30rem"
      dense
    />
  );
}

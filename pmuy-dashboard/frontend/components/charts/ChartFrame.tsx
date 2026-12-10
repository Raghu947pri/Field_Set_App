"use client";
// Card chrome for every chart: title states what is plotted, a Chart/Table
// switch (the table is the accessible twin and the home of every value), PNG
// export of the rendered chart and CSV export of the underlying rows.
import { useId, useState, type ReactNode, type RefObject } from "react";
import { BarChart3, Download, ImageDown, Table2 } from "lucide-react";
import clsx from "clsx";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { downloadDataUrl } from "@/lib/csv";
import { PALETTES } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import type { EChartHandle } from "./EChart";

export interface FrameTable<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  initialSort?: { key: string; dir: "ascending" | "descending" };
}

export interface ChartFrameProps<T> {
  title: ReactNode;
  subtitle?: ReactNode;
  badges?: ReactNode;
  footer?: ReactNode;
  filename: string;
  chartRef: RefObject<EChartHandle | null>;
  table: FrameTable<T>;
  csvProvenance?: string[];
  children: ReactNode;
  controls?: ReactNode;
  className?: string;
}

export function ChartFrame<T>({
  title, subtitle, badges, footer, filename, chartRef, table, csvProvenance, children, controls, className,
}: ChartFrameProps<T>) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const scheme = useScheme();
  const headingId = useId();

  function exportPng() {
    const url = chartRef.current?.toPng(PALETTES[scheme].surface);
    if (url) downloadDataUrl(`${filename}.png`, url);
  }

  return (
    <section aria-labelledby={headingId} className={clsx("card flex min-w-0 flex-col", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        {/* 16rem basis: below that the toolbar wraps under the title instead of squeezing it. */}
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 id={headingId} className="text-sm font-semibold leading-snug">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{subtitle}</p>}
          {badges && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{badges}</div>}
        </div>
        <div className="no-print flex shrink-0 items-center gap-1">
          <div role="group" aria-label="View" className="flex rounded-md border border-line p-0.5">
            <button
              type="button"
              aria-pressed={view === "chart"}
              onClick={() => setView("chart")}
              className={clsx("inline-flex h-7 items-center gap-1 rounded px-2 text-xs", view === "chart" ? "bg-surface-3 text-ink" : "text-ink-2 hover:text-ink")}
            >
              <BarChart3 size={13} aria-hidden="true" /> Chart
            </button>
            <button
              type="button"
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
              className={clsx("inline-flex h-7 items-center gap-1 rounded px-2 text-xs", view === "table" ? "bg-surface-3 text-ink" : "text-ink-2 hover:text-ink")}
            >
              <Table2 size={13} aria-hidden="true" /> Table
            </button>
          </div>
          <button
            type="button"
            onClick={exportPng}
            disabled={view !== "chart"}
            title="Download chart as PNG"
            className="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-2 hover:bg-surface-2 hover:text-ink disabled:opacity-40"
          >
            <ImageDown size={14} aria-hidden="true" />
            <span className="sr-only">Download chart as PNG</span>
          </button>
          <CsvButton table={table} filename={filename} provenance={csvProvenance} />
        </div>
      </div>
      {controls && <div className="no-print flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">{controls}</div>}
      <div className="min-w-0 flex-1 p-3">
        <div hidden={view !== "chart"}>{children}</div>
        {view === "table" && (
          <DataTable
            caption={table.caption}
            columns={table.columns}
            rows={table.rows}
            rowKey={table.rowKey}
            initialSort={table.initialSort}
            maxHeight="24rem"
            dense
          />
        )}
      </div>
      {footer && <div className="border-t border-line px-4 py-2.5 text-xs leading-relaxed text-ink-2">{footer}</div>}
    </section>
  );
}

function CsvButton<T>({ table, filename, provenance }: { table: FrameTable<T>; filename: string; provenance?: string[] }) {
  async function go() {
    const { toCsv, downloadText } = await import("@/lib/csv");
    const cols = table.columns.filter((c) => c.csv !== false).map((c) => ({ key: c.key, header: c.header, value: c.value }));
    downloadText(`${filename}.csv`, toCsv(table.rows, cols, provenance));
  }
  return (
    <button
      type="button"
      onClick={go}
      title="Download data as CSV"
      className="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-2 hover:bg-surface-2 hover:text-ink"
    >
      <Download size={14} aria-hidden="true" />
      <span className="sr-only">Download data as CSV</span>
    </button>
  );
}

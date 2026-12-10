"use client";
// Sortable, accessible data table: <button> in each sortable <th>, aria-sort
// on the sorted header only, a single visually hidden status message per sort,
// keyed rows so React moves (not rebuilds) the existing <tr> elements, and a
// keyboard-scrollable region with sticky header and first column.
import { useId, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, Download } from "lucide-react";
import clsx from "clsx";
import { downloadText, toCsv } from "@/lib/csv";

export interface Column<T> {
  key: string;
  header: string;
  /** Raw value used for sorting and CSV. */
  value: (row: T) => string | number | null | undefined;
  /** Rendered cell; defaults to the raw value. */
  render?: (row: T) => ReactNode;
  align?: "start" | "end";
  sortable?: boolean;
  /** Render this column as the row header (<th scope="row">). */
  rowHeader?: boolean;
  title?: string;
  className?: string;
  csv?: boolean;
  /** Exported to CSV but not shown (e.g. long quotes shown elsewhere in the row). */
  hidden?: boolean;
  /** Fuller column name for the CSV, where the on-screen header is abbreviated. */
  csvHeader?: string;
}

export interface DataTableProps<T> {
  caption: string;
  captionHidden?: boolean;
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  initialSort?: { key: string; dir: "ascending" | "descending" };
  csvName?: string;
  csvProvenance?: string[];
  maxHeight?: string;
  rowId?: (row: T) => string | undefined;
  highlight?: (row: T) => boolean;
  onRowClick?: (row: T) => void;
  toolbar?: ReactNode;
  dense?: boolean;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function DataTable<T>({
  caption, captionHidden, rows, columns, rowKey, initialSort, csvName, csvProvenance, maxHeight = "32rem",
  rowId, highlight, onRowClick, toolbar, dense,
}: DataTableProps<T>) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [status, setStatus] = useState("");
  const capId = useId();

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const f = sort.dir === "ascending" ? 1 : -1;
    const keyed = rows.map((r) => ({ r, v: col.value(r) }));
    keyed.sort((a, b) => {
      const av = a.v;
      const bv = b.v;
      const an = av === null || av === undefined || av === "";
      const bn = bv === null || bv === undefined || bv === "";
      if (an || bn) return an && bn ? 0 : an ? 1 : -1; // empty values always last
      if (typeof av === "number" && typeof bv === "number") return f * (av - bv);
      return f * collator.compare(String(av), String(bv));
    });
    return keyed.map((k) => k.r);
  }, [rows, columns, sort]);

  function onSort(col: Column<T>) {
    // First activation sorts ascending; repeating toggles the direction.
    const dir: "ascending" | "descending" =
      sort?.key === col.key && sort.dir === "ascending" ? "descending" : "ascending";
    setSort({ key: col.key, dir });
    setStatus(`Sorted by ${col.header}, ${dir}, ${rows.length} rows`);
  }

  const shown = columns.filter((c) => !c.hidden);

  function exportCsv() {
    const cols = columns.filter((c) => c.csv !== false).map((c) => ({ key: c.key, header: c.csvHeader ?? c.header, value: c.value }));
    downloadText(`${csvName ?? "pmuy-table"}.csv`, toCsv(sorted, cols, csvProvenance));
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {(toolbar || csvName) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
          {csvName && (
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              <Download size={13} aria-hidden="true" /> CSV
            </button>
          )}
        </div>
      )}
      <div
        className="table-wrap rounded-lg border border-line"
        role="region"
        aria-labelledby={capId}
        tabIndex={0}
        style={{ maxBlockSize: maxHeight }}
      >
        <table className={clsx("data-table", dense && "[&_td]:!py-1 [&_th]:!py-1")}>
          <caption id={capId} className={captionHidden ? "sr-only" : "px-3 py-2 text-xs text-ink-2"}>
            {caption}
          </caption>
          <thead>
            <tr>
              {shown.map((c) => {
                const sortable = c.sortable !== false;
                const ariaSort = sort?.key === c.key ? sort.dir : undefined;
                return (
                  <th key={c.key} scope="col" aria-sort={ariaSort} data-align={c.align} title={c.title} className={c.className}>
                    {sortable ? (
                      <button type="button" aria-description="Sortable" onClick={() => onSort(c)}>
                        <span>{c.header}</span>
                        <ArrowDown size={12} aria-hidden="true" className="sort-icon shrink-0" />
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr
                key={rowKey(r)}
                id={rowId?.(r)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={clsx(onRowClick && "cursor-pointer", highlight?.(r) && "[&>*]:!bg-accent-soft")}
              >
                {shown.map((c) => {
                  const content = c.render ? c.render(r) : (c.value(r) ?? "—");
                  return c.rowHeader ? (
                    <th key={c.key} scope="row" className={c.className}>
                      {content}
                    </th>
                  ) : (
                    <td key={c.key} data-align={c.align} className={c.className}>
                      {content}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}

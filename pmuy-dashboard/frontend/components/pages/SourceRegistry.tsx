"use client";
// Source registry and validation results. Every source card has an anchor
// (#src-<id>) that the source chips across the site link to; arriving on one
// clears the filters and opens its details.
import { useEffect, useMemo, useState } from "react";
import { ExternalLink, FileText } from "lucide-react";
import type { Source, ValidationCheck } from "@/lib/types";
import { fmtDate, fmtNum } from "@/lib/format";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { StatusPill } from "@/components/ui/primitives";

function publisherGroup(p: string): string {
  if (p.startsWith("Press Information Bureau")) return "Press Information Bureau";
  if (p.startsWith("Ministry of Finance")) return "Union Budget (Ministry of Finance)";
  if (p.startsWith("Lok Sabha")) return "Lok Sabha";
  if (p.startsWith("Petroleum Planning")) return "PPAC";
  if (p.startsWith("Ministry of Petroleum")) return "MoPNG";
  if (p.includes("Ujjwala") || p.startsWith("PMUY portal")) return "PMUY portal";
  if (p.startsWith("Indian Oil")) return "Indian Oil (IOCL)";
  return p;
}

export function SourceRegistry({ sources }: { sources: Source[] }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("all");

  const groups = useMemo(() => {
    const c = new Map<string, number>();
    for (const s of sources) c.set(publisherGroup(s.publisher), (c.get(publisherGroup(s.publisher)) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [sources]);

  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id.startsWith("src-")) return;
      setQ("");
      setGroup("all");
      requestAnimationFrame(() => {
        const el = document.getElementById(id);
        el?.querySelectorAll("details").forEach((d) => (d.open = true));
        el?.scrollIntoView({ block: "start" });
      });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sources
      .filter((s) => group === "all" || publisherGroup(s.publisher) === group)
      .filter((s) => !needle || `${s.id} ${s.title} ${s.publisher} ${s.methodology}`.toLowerCase().includes(needle))
      .sort((a, b) => publisherGroup(a.publisher).localeCompare(publisherGroup(b.publisher)) || (b.published_on ?? b.as_on ?? "").localeCompare(a.published_on ?? a.as_on ?? "") || a.id.localeCompare(b.id));
  }, [sources, q, group]);

  return (
    <div className="flex flex-col gap-3">
      <div className="no-print flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-ink-2">
          Publisher
          <select value={group} onChange={(e) => setGroup(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink">
            <option value="all">All ({sources.length})</option>
            {groups.map(([g, n]) => (
              <option key={g} value={g}>{g} ({n})</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-2">
          <span className="sr-only">Search sources</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, id or method" className="h-8 w-64 rounded-md border border-line bg-surface px-2 text-sm text-ink placeholder:text-ink-3" />
        </label>
        <p role="status" className="text-xs text-ink-2">{shown.length} of {sources.length} sources</p>
      </div>
      <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {shown.map((s) => (
          <li key={s.id} id={`src-${s.id}`} className="card flex scroll-mt-20 flex-col gap-2 p-4 target:ring-2 target:ring-accent">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="mono text-[0.6875rem] text-ink-3">{s.id}</p>
                <h3 className="text-sm font-semibold leading-snug">{s.title}</h3>
                <p className="text-xs text-ink-2">{s.publisher}</p>
              </div>
              <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[0.6875rem] uppercase text-ink-2">{s.file_format}</span>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs md:grid-cols-4">
              <Field term="Period" value={s.reporting_period} wide />
              <Field term="As on" value={s.as_on ? fmtDate(s.as_on) : "—"} />
              <Field term="Published" value={s.published_on ? fmtDate(s.published_on) : "not dated"} />
              <Field term="Retrieved" value={fmtDate(s.retrieved_on)} />
              <Field term="Coverage" value={s.geographic_coverage} />
              <Field term="Granularity" value={s.granularity} />
              <Field term="Status" value={s.status} />
            </dl>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <a href={s.url} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">
                Original file <ExternalLink size={11} aria-hidden="true" />
              </a>
              {s.landing_page && s.landing_page !== s.url && (
                <a href={s.landing_page} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">
                  Landing page <ExternalLink size={11} aria-hidden="true" />
                </a>
              )}
              {s.local_path && (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-ink-2" title="Archived copy in the repository (data/)">
                  <FileText size={11} aria-hidden="true" className="shrink-0" />
                  <span className="mono min-w-0 [overflow-wrap:anywhere]">data/{s.local_path}</span>
                  {s.bytes ? <span className="text-ink-3">({fmtNum(s.bytes / 1024, 0)} KB)</span> : null}
                </span>
              )}
            </div>
            {s.sha256 && (
              <p className="mono truncate text-[0.6875rem] text-ink-3" title={`SHA-256 of the archived file: ${s.sha256}`}>
                sha256 {s.sha256}
              </p>
            )}
            <details className="text-xs text-ink-2">
              <summary className="cursor-pointer select-none text-ink-3 hover:text-ink-2">Method and limitations</summary>
              <p className="mt-1.5 leading-relaxed">{s.methodology}</p>
              {s.limitations.length > 0 && (
                <ul className="mt-1.5 list-disc space-y-0.5 ps-5 leading-relaxed">
                  {s.limitations.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
              {s.underlying_source && <p className="mt-1.5">Underlying data: {s.underlying_source}</p>}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Field({ term, value, wide }: { term: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-ink-3">{term}</dt>
      <dd className="text-ink">{value}</dd>
    </div>
  );
}

const ORDER = { fail: 0, warn: 1, pass: 2 } as const;

export function ValidationTable({ checks }: { checks: ValidationCheck[] }) {
  const columns: Column<ValidationCheck>[] = [
    { key: "status", header: "Result", value: (c) => ORDER[c.status], render: (c) => <StatusPill status={c.status} /> },
    { key: "id", header: "Check", value: (c) => c.id, render: (c) => <span className="mono block max-w-[19rem] text-xs [overflow-wrap:anywhere]">{c.id}</span>, rowHeader: true },
    { key: "description", header: "What is checked", value: (c) => c.description },
    { key: "details", header: "Result details", value: (c) => c.details, render: (c) => <span className="block min-w-[14rem] max-w-[26rem] text-xs text-ink-2 [overflow-wrap:anywhere]">{c.details}</span> },
  ];
  return (
    <DataTable
      caption="Validation checks run by the pipeline on every build"
      columns={columns}
      rows={checks}
      rowKey={(c) => c.id}
      initialSort={{ key: "status", dir: "ascending" }}
      csvName="pmuy-validation"
      csvProvenance={["Validation checks run by the PMUY pipeline"]}
      maxHeight="28rem"
      dense
    />
  );
}

// Server-renderable building blocks shared by every page.
import Link from "next/link";
import clsx from "clsx";
import {
  AlertTriangle, Calculator, CircleCheck, CircleX, Eye, FileText, Info, Layers, MessageSquareQuote, Ruler,
} from "lucide-react";
import type { ReactNode } from "react";
import type { IndicatorKind } from "@/lib/types";
import type { SourceRef } from "@/lib/sources";
import { fmtDate } from "@/lib/format";

export function PageHeader({
  eyebrow, title, lede, children,
}: { eyebrow: string; title: string; lede?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
      <div className="max-w-3xl">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-[1.75rem]">{title}</h1>
        {lede && <p className="mt-2 text-sm leading-relaxed text-ink-2">{lede}</p>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Card({
  title, subtitle, actions, children, footer, className, id, bodyClassName,
}: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; footer?: ReactNode;
  className?: string; id?: string; bodyClassName?: string;
}) {
  return (
    <section id={id} className={clsx("card flex min-w-0 flex-col", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
          {/* 16rem basis: on narrow cards the actions wrap below the title instead of squeezing it. */}
          <div className="min-w-0 flex-[1_1_16rem]">
            {title && <h2 className="text-sm font-semibold leading-snug">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
        </div>
      )}
      <div className={clsx("min-w-0 flex-1", bodyClassName ?? "p-4")}>{children}</div>
      {footer && <div className="border-t border-line px-4 py-2.5 text-xs text-ink-2">{footer}</div>}
    </section>
  );
}

const KIND_META: Record<IndicatorKind | "interpretation", { label: string; Icon: typeof Eye; title: string }> = {
  observed: { label: "Observed", Icon: Eye, title: "Published by the source; reproduced without modification" },
  "official-estimate": { label: "Official estimate", Icon: Ruler, title: "An estimate published by the official source, not a count" },
  calculated: { label: "Calculated", Icon: Calculator, title: "Derived by this dashboard from published figures; formula shown" },
  composite: { label: "Composite", Icon: Layers, title: "Weighted combination of normalised indicators; weights are user-set" },
  interpretation: { label: "Interpretation", Icon: MessageSquareQuote, title: "Analytical reading of the data; a hypothesis, not a measurement" },
};

export function KindBadge({ kind, className }: { kind: IndicatorKind | "interpretation"; className?: string }) {
  const m = KIND_META[kind];
  return (
    <span
      title={m.title}
      className={clsx(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium leading-none",
        kind === "interpretation" ? "border-dashed border-line-strong text-ink-2" : "border-line text-ink-2",
        className,
      )}
    >
      <m.Icon size={11} aria-hidden="true" />
      {m.label}
    </span>
  );
}

export function SourceChip({ source, asOn }: { source: SourceRef | undefined; asOn?: string | null }) {
  if (!source) return null;
  return (
    <Link
      href={`/sources#src-${source.id}`}
      title={`${source.title} — ${source.publisher}`}
      className="inline-flex max-w-full items-center gap-1 rounded border border-line bg-surface-2 px-1.5 py-0.5 text-[0.6875rem] text-ink-2 hover:border-line-strong hover:text-ink"
    >
      <FileText size={11} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{source.short}</span>
      {asOn && <span className="mono shrink-0 text-ink-3">· {fmtDate(asOn)}</span>}
    </Link>
  );
}

export function Sources({ ids, index, asOn }: { ids: string[]; index: Record<string, SourceRef>; asOn?: string | null }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="sr-only">Source:</span>
      {ids.map((id) => (
        <SourceChip key={id} source={index[id]} asOn={asOn} />
      ))}
    </span>
  );
}

export function Callout({
  tone = "info", title, children, className,
}: { tone?: "info" | "warning" | "critical" | "good"; title?: ReactNode; children: ReactNode; className?: string }) {
  const Icon = tone === "warning" ? AlertTriangle : tone === "critical" ? CircleX : tone === "good" ? CircleCheck : Info;
  const iconColor =
    tone === "warning" ? "text-warning" : tone === "critical" ? "text-critical" : tone === "good" ? "text-good" : "text-accent";
  const bg =
    tone === "warning" ? "bg-tint-warning" : tone === "critical" ? "bg-tint-critical" : tone === "good" ? "bg-tint-good" : "bg-accent-soft";
  return (
    <div className={clsx("flex gap-3 rounded-lg border border-line px-4 py-3 text-sm", bg, className)}>
      <Icon size={17} aria-hidden="true" className={clsx("mt-0.5 shrink-0", iconColor)} />
      <div className="min-w-0 leading-relaxed">
        {title && <p className="font-semibold">{title}</p>}
        <div className="text-ink-2 [&_strong]:text-ink">{children}</div>
      </div>
    </div>
  );
}

export function Quote({ children }: { children: ReactNode }) {
  return (
    <blockquote className="border-l-2 border-line-strong pl-3 text-[0.8125rem] italic leading-relaxed text-ink-2">
      “{children}”
    </blockquote>
  );
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed border-line-strong bg-surface-2 px-4 py-5 text-sm">
      <p className="font-medium text-ink">{title}</p>
      <div className="max-w-2xl leading-relaxed text-ink-2">{children}</div>
    </div>
  );
}

export function StatusPill({ status }: { status: "pass" | "warn" | "fail" }) {
  const meta = {
    pass: { Icon: CircleCheck, label: "Pass", cls: "text-good" },
    warn: { Icon: AlertTriangle, label: "Warning", cls: "text-warning" },
    fail: { Icon: CircleX, label: "Fail", cls: "text-critical" },
  }[status];
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-ink">
      <meta.Icon size={14} aria-hidden="true" className={meta.cls} />
      {meta.label}
    </span>
  );
}

export function Definition({ term, children }: { term: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-semibold text-ink">{term}</dt>
      <dd className="text-xs leading-relaxed text-ink-2">{children}</dd>
    </div>
  );
}

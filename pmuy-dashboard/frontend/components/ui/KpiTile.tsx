import clsx from "clsx";
import type { ReactNode } from "react";
import type { IndicatorKind } from "@/lib/types";
import type { SourceRef } from "@/lib/sources";
import { KindBadge, SourceChip } from "./primitives";

export interface KpiTileProps {
  label: string;
  value: string;
  unit?: string;
  full?: string;
  kind: IndicatorKind;
  period: string;
  source?: SourceRef;
  sourceAsOn?: string | null;
  delta?: { text: string; context: string } | null;
  note?: ReactNode;
  formula?: string | null;
  hero?: boolean;
  className?: string;
  extra?: ReactNode;
}

/**
 * Stat tile: label, value (proportional figures), unit, the period it refers
 * to, its kind (observed / estimate / calculated) and its source. Formula and
 * caveats sit behind a disclosure so the tile stays scannable.
 */
export function KpiTile({
  label, value, unit, full, kind, period, source, sourceAsOn, delta, note, formula, hero, className, extra,
}: KpiTileProps) {
  return (
    <article className={clsx("card flex min-w-0 flex-col gap-2 p-4", className)}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-[0.8125rem] font-medium leading-snug text-ink-2">{label}</h3>
        <KindBadge kind={kind} className="shrink-0" />
      </div>
      <p className="flex flex-wrap items-baseline gap-x-1.5" title={full}>
        <span className={clsx("font-semibold tracking-tight text-ink", hero ? "text-[2.5rem] leading-none md:text-5xl" : "text-[1.7rem] leading-tight")}>
          {value}
        </span>
        {unit && <span className="text-sm text-ink-2">{unit}</span>}
      </p>
      {full && <p className="mono -mt-1 text-[0.6875rem] text-ink-3">{full}</p>}
      {delta && (
        <p className="text-xs text-ink-2">
          <span className="font-medium text-ink">{delta.text}</span> {delta.context}
        </p>
      )}
      <p className="mono text-[0.6875rem] uppercase tracking-wide text-ink-3">{period}</p>
      {extra}
      {(note || formula) && (
        <details className="group text-xs text-ink-2">
          <summary className="cursor-pointer select-none text-ink-3 hover:text-ink-2">
            {formula ? "Formula & notes" : "Notes"}
          </summary>
          <div className="mt-1.5 space-y-1 leading-relaxed">
            {formula && <p className="mono rounded bg-surface-2 px-2 py-1 text-[0.6875rem] text-ink">{formula}</p>}
            {note && <p>{note}</p>}
          </div>
        </details>
      )}
      <div className="mt-auto pt-1">
        <SourceChip source={source} asOn={sourceAsOn} />
      </div>
    </article>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getBundle } from "@/lib/data";
import { sourceIndex } from "@/lib/sources";
import { buildInsights, type Insight, type InsightKind } from "@/lib/insights";
import { PageHeader, KindBadge, Sources, Callout } from "@/components/ui/primitives";
import type { SourceRef } from "@/lib/sources";

export const metadata: Metadata = { title: "Insights" };

const GROUPS: { kind: InsightKind; title: string; blurb: string }[] = [
  { kind: "observed", title: "Observed facts", blurb: "Figures as published by an official source, reproduced without change." },
  { kind: "calculated", title: "Calculated indicators", blurb: "Arithmetic on published figures. The method is printed with each one." },
  { kind: "interpretation", title: "Interpretations", blurb: "Readings of the data that the data alone cannot prove. Treat them as hypotheses." },
];

export default async function InsightsPage() {
  const b = await getBundle();
  const src = sourceIndex(b.sources);
  const insights = buildInsights(b);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Insights"
        title="What the data shows, what is calculated, and what is only a reading"
        lede="Every statement on this page is generated from the processed data when the site is built, so the numbers move with the data. Each card is labelled with its kind, and the three kinds are never mixed in one card."
      />
      <Callout title="How to read this page">
        Observed facts and calculated indicators can be checked against the sources and formulas shown. Interpretations are dashed and
        say what they assume; they are starting points for questions, not findings.
      </Callout>
      {GROUPS.map((g) => {
        const list = insights.filter((i) => i.kind === g.kind);
        if (!list.length) return null;
        return (
          <section key={g.kind} aria-labelledby={`h-${g.kind}`} className="flex flex-col gap-3">
            <div>
              <h2 id={`h-${g.kind}`} className="flex items-center gap-2 text-base font-semibold">
                {g.title} <KindBadge kind={g.kind} />
              </h2>
              <p className="text-xs text-ink-2">{g.blurb}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {list.map((i) => (
                <InsightCard key={i.id} i={i} sources={src} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function InsightCard({ i, sources }: { i: Insight; sources: Record<string, SourceRef> }) {
  return (
    <article
      id={`insight-${i.id}`}
      className={i.kind === "interpretation" ? "flex flex-col rounded-[10px] border border-dashed border-line-strong bg-surface" : "card flex flex-col"}
    >
      <div className="flex flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold leading-snug">{i.title}</h3>
          <KindBadge kind={i.kind} className="shrink-0" />
        </div>
        <p className="text-sm leading-relaxed text-ink-2">{i.body}</p>
        {i.figures.length > 0 && (
          <dl className="mt-1 divide-y divide-line rounded-lg border border-line">
            {i.figures.map((f) => (
              <div key={f.label} className="flex items-baseline justify-between gap-3 px-3 py-1.5 text-sm">
                <dt className="min-w-0 truncate text-ink-2">{f.href ? <Link href={f.href} className="link">{f.label}</Link> : f.label}</dt>
                <dd className="num shrink-0 font-medium">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {i.method && <p className="mono rounded bg-surface-2 px-2 py-1 text-[0.6875rem] text-ink-2">{i.method}</p>}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2">
        <Sources ids={i.sources} index={sources} />
        {i.link && (
          <Link href={i.link.href} className="inline-flex items-center gap-1 text-xs text-ink-2 hover:text-ink">
            {i.link.label} <ArrowRight size={12} aria-hidden="true" />
          </Link>
        )}
      </div>
    </article>
  );
}

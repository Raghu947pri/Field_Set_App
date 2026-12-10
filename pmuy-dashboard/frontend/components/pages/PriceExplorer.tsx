"use client";
// Metro cylinder prices as step lines (a price holds until the next revision)
// with date-range presets. The first point of a shortened range repeats the
// price in force on its start date and says so in the tooltip.
import { useMemo, useState } from "react";
import clsx from "clsx";
import type { PriceRevision } from "@/lib/types";
import type { SourceRef } from "@/lib/sources";
import { METRO_ORDER } from "@/lib/palette";
import { fmtDate } from "@/lib/format";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { KindBadge, Sources } from "@/components/ui/primitives";

const PRESETS = [
  { id: "all", label: "All (Dec 2013 →)", from: "0000-00-00" },
  { id: "pmuy", label: "Since PMUY launch", from: "2016-05-01" },
  { id: "u2", label: "Since Ujjwala 2.0", from: "2021-08-10" },
  { id: "subsidy", label: "Targeted-subsidy era", from: "2022-05-21" },
  { id: "3y", label: "Last 3 years", from: "2023-12-10" },
] as const;

export function PriceExplorer({ revisions, sources, today }: { revisions: PriceRevision[]; sources: Record<string, SourceRef>; today: string }) {
  const [preset, setPreset] = useState<(typeof PRESETS)[number]["id"]>("pmuy");
  const [cities, setCities] = useState<Set<string>>(new Set(METRO_ORDER));
  const from = PRESETS.find((p) => p.id === preset)!.from;

  const series = useMemo(() => {
    return METRO_ORDER.map((city, slot) => {
      const all = revisions.filter((r) => r.city === city).sort((a, b) => a.effective_date.localeCompare(b.effective_date));
      const before = [...all].reverse().find((r) => r.effective_date < from);
      const inRange = all.filter((r) => r.effective_date >= from);
      const points = [
        ...(before && from !== "0000-00-00" ? [{ x: from, y: before.price_rs, label: fmtDate(from), flag: `price in force since ${fmtDate(before.effective_date)}` }] : []),
        ...inRange.map((r) => ({ x: r.effective_date, y: r.price_rs, label: fmtDate(r.effective_date), flag: r.carried_forward ? "unchanged at this revision date (carried forward)" : null })),
      ];
      // Extend the last price to today so the step line reaches the present.
      const last = points[points.length - 1];
      if (last && last.x < today) points.push({ x: today, y: last.y, label: `${fmtDate(today)} (no change since ${fmtDate(last.x)})`, flag: "latest price still in force" });
      return { id: city, name: city, slot, points };
    }).filter((s) => cities.has(s.id));
  }, [revisions, from, cities, today]);

  const toggle = (c: string) =>
    setCities((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next.size ? next : prev;
    });

  return (
    <SeriesChart
      title="Retail price of a 14.2-kg domestic LPG cylinder in the four metros (₹, incl. GST)"
      subtitle="Non-subsidised (market) price at each revision. A PMUY household pays this at purchase and receives the targeted subsidy in its bank account afterwards."
      badges={<><KindBadge kind="observed" /><Sources ids={["iocl_indane_14kg_history", "iocl_prices_current"]} index={sources} /></>}
      filename={`lpg-metro-prices-${preset}`}
      ariaLabel="Retail price of a 14.2-kg LPG cylinder in Delhi, Kolkata, Mumbai and Chennai"
      unitLabel="₹"
      prefix="₹"
      step
      zeroBased={false}
      showSymbols={false}
      height={320}
      series={series}
      controls={
        <>
          <div role="group" aria-label="Date range" className="flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={preset === p.id}
                onClick={() => setPreset(p.id)}
                className={clsx("h-7 rounded-md border px-2 text-xs", preset === p.id ? "border-line-strong bg-surface-3 text-ink" : "border-line text-ink-2 hover:text-ink")}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Cities" className="flex flex-wrap gap-1 md:ms-auto">
            {METRO_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={cities.has(c)}
                onClick={() => toggle(c)}
                className={clsx("h-7 rounded-md border px-2 text-xs", cities.has(c) ? "border-line-strong bg-surface-3 text-ink" : "border-line text-ink-3 hover:text-ink-2")}
              >
                {c}
              </button>
            ))}
          </div>
        </>
      }
      footer="Prices differ across States and districts with freight and local taxes; IOCL publishes the four metros only. Domestic customers in general could also receive a cash subsidy under PAHAL (DBTL), shown in the Budget lines below, so the market price is not what every household paid."
      provenance={["Source: Indian Oil Corporation, Indane 14.2-kg non-subsidised price history and current prices", "Unit: Rs per cylinder incl. GST, at each revision date"]}
    />
  );
}

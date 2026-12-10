import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Flame } from "lucide-react";
import "@fontsource-variable/ibm-plex-sans/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./globals.css";
import { getBundle } from "@/lib/data";
import { NAV } from "@/components/shell/nav";
import { NavLinks } from "@/components/shell/SideNav";
import { MobileNav } from "@/components/shell/MobileNav";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { CommandPalette, type SearchEntry } from "@/components/shell/CommandPalette";
import { fmtDate, fmtDateDots } from "@/lib/format";
import { SCHEME_KEY } from "@/lib/scheme-key";

export const metadata: Metadata = {
  title: {
    default: "PMUY Intelligence — Pradhan Mantri Ujjwala Yojana public tracker",
    template: "%s · PMUY Intelligence",
  },
  description:
    "Independent, source-linked dashboard of Pradhan Mantri Ujjwala Yojana (PMUY) connections, LPG usage, prices and subsidy, built from official releases of PPAC, MoPNG and the oil marketing companies.",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e13" },
  ],
};

// Runs before first paint: applies a stored scheme override (if any).
const themeScript = `(function(){try{var t=localStorage.getItem(${JSON.stringify(SCHEME_KEY)});if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const b = await getBundle();
  const index: SearchEntry[] = [
    ...NAV.map((n) => ({ kind: "Page" as const, label: n.label, hint: n.blurb, href: n.href })),
    ...b.states.states.map((s) => ({
      kind: "State/UT" as const,
      label: s.name,
      hint: `${s.kind} · ${s.region} region · ${s.code}`,
      href: `/states/${s.code}`,
      keywords: s.code,
    })),
    ...b.indicators.map((i) => ({
      kind: "Indicator" as const,
      label: i.label,
      hint: `${i.kind} · ${i.unit}${i.formula ? ` · ${i.formula}` : ""}`,
      href: `/methodology#ind-${i.id}`,
      keywords: `${i.id} ${i.description}`,
    })),
    ...b.districts.districts.map((d) => ({
      kind: "District" as const,
      label: d.district_name,
      hint: `${b.states.states.find((s) => s.code === d.state_code)?.name ?? d.state_code} · safety-check campaign data`,
      href: `/states/${d.state_code}#d-${d.district_id}`,
    })),
    ...b.sources.map((s) => ({
      kind: "Source" as const,
      label: s.title,
      hint: s.publisher,
      href: `/sources#src-${s.id}`,
    })),
  ];
  const v = b.meta.vintage;

  return (
    <html lang="en-IN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="bg-page text-ink antialiased">
        <a href="#main" className="sr-only-focusable fixed left-3 top-3 z-50 rounded-md bg-accent px-3 py-2 text-sm text-accent-ink">
          Skip to content
        </a>
        <div className="grid min-h-dvh lg:grid-cols-[236px_minmax(0,1fr)]">
          <aside className="no-print sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface lg:flex">
            <Link href="/" className="flex items-center gap-2.5 border-b border-line px-4 py-4">
              <span className="flex size-8 items-center justify-center rounded-md bg-accent text-accent-ink">
                <Flame size={17} aria-hidden="true" />
              </span>
              <span className="leading-tight">
                <span className="block text-sm font-semibold tracking-tight">PMUY Intelligence</span>
                <span className="block text-[0.6875rem] text-ink-3">Ujjwala public tracker</span>
              </span>
            </Link>
            <nav aria-label="Primary" className="flex-1 overflow-y-auto p-3">
              <NavLinks />
            </nav>
            <div className="border-t border-line p-4 text-[0.6875rem] leading-relaxed text-ink-3">
              <p className="eyebrow mb-1">Data vintage</p>
              <p>PPAC LPG Profile <span className="mono text-ink-2">{fmtDateDots(v.ppac_lpg_profile)}</span></p>
              <p>PMUY portal <span className="mono text-ink-2">{fmtDateDots(v.pmuy_portal)}</span></p>
              <p>IOCL prices <span className="mono text-ink-2">{fmtDateDots(v.prices)}</span></p>
            </div>
          </aside>

          <div className="flex min-w-0 flex-col">
            <div className="no-print border-b border-line bg-tint-warning px-4 py-1.5 text-[0.75rem] text-ink-2 md:px-6">
              <span className="mono mr-2 rounded border border-line-strong bg-surface px-1.5 py-px text-[0.625rem] font-semibold uppercase tracking-wider text-ink">
                Historical data
              </span>
              Official releases ingested by the pipeline — not a live feed. Latest State figures as on{" "}
              <strong className="font-medium text-ink">{fmtDate(b.meta.latest_as_on)}</strong>.{" "}
              <Link href="/sources" className="link">Vintage &amp; validation</Link>
            </div>
            <header className="no-print sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-page/85 px-4 py-2.5 backdrop-blur md:px-6">
              <MobileNav />
              <Link href="/" className="mr-1 flex items-center gap-2 lg:hidden" aria-label="PMUY Intelligence home">
                <span className="flex size-7 items-center justify-center rounded-md bg-accent text-accent-ink">
                  <Flame size={15} aria-hidden="true" />
                </span>
              </Link>
              <CommandPalette index={index} />
              <div className="ml-auto flex items-center gap-2">
                <span className="mono hidden items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[0.6875rem] text-ink-2 md:inline-flex">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-good" />
                  {b.meta.checks.pass} checks passed · {b.meta.checks.warn} warn · {b.meta.checks.fail} fail
                </span>
                <ThemeToggle />
              </div>
            </header>

            <main id="main" className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 md:px-6">
              {children}
            </main>

            <footer className="border-t border-line px-4 py-5 text-xs leading-relaxed text-ink-3 md:px-6">
              <div className="mx-auto flex max-w-[1480px] flex-col gap-2 md:flex-row md:justify-between">
                <p className="max-w-3xl">
                  Independent public-interest dashboard built from official open data (PPAC, MoPNG/PMUY portal, Indian Oil).
                  It is <strong className="font-medium text-ink-2">not an official Government of India website</strong>.
                  Figures are reproduced as published; anything this dashboard derives is labelled <em>Calculated</em> with its formula.
                  Boundaries © OpenStreetMap contributors (ODbL); not an official or survey-grade map of India.
                </p>
                <p className="mono shrink-0">
                  pipeline v{b.meta.pipeline_version} · run {b.meta.run_id.slice(0, 8)} · built {fmtDate(b.meta.generated_at.slice(0, 10))}
                </p>
              </div>
            </footer>
          </div>
        </div>
      </body>
    </html>
  );
}

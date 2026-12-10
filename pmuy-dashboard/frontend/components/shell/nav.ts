export interface NavItem {
  href: string;
  label: string;
  icon: string;
  blurb: string;
}

export const NAV: NavItem[] = [
  { href: "/", label: "Overview", icon: "LayoutDashboard", blurb: "National indicators, coverage vs usage, regional split" },
  { href: "/map", label: "Geography", icon: "Map", blurb: "Choropleth of States, district drill-down, compare mode" },
  { href: "/states", label: "State performance", icon: "ListOrdered", blurb: "Rankings, composite index with adjustable weights" },
  { href: "/compare", label: "Compare", icon: "Columns3", blurb: "Side-by-side comparison of up to five States/UTs" },
  { href: "/timeline", label: "Timeline", icon: "History", blurb: "Scheme milestones and national series since 2008" },
  { href: "/affordability", label: "Affordability & usage", icon: "IndianRupee", blurb: "Cylinder prices, subsidy, consumption, budget" },
  { href: "/insights", label: "Insights", icon: "Lightbulb", blurb: "Facts, calculated indicators and interpretations" },
  { href: "/sources", label: "Sources & validation", icon: "Database", blurb: "Source registry, checksums, validation results" },
  { href: "/methodology", label: "Methodology", icon: "Sigma", blurb: "Definitions, formulas, ranking method, limitations" },
];

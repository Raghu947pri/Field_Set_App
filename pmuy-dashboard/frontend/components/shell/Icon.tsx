import {
  BookOpen, Columns3, Database, History, IndianRupee, LayoutDashboard, Lightbulb, ListOrdered, Map, Sigma,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, Map, ListOrdered, Columns3, History, IndianRupee, Lightbulb, Database, Sigma, BookOpen,
};

export function NavIcon({ name, size = 16 }: { name: string; size?: number }) {
  const C = ICONS[name] ?? BookOpen;
  return <C size={size} aria-hidden="true" strokeWidth={1.75} />;
}

"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { NAV } from "./nav";
import { NavIcon } from "./Icon";

export function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <ul className="flex flex-col gap-0.5">
      {NAV.map((item) => {
        const active = item.href === "/" ? path === "/" : path === item.href || path.startsWith(`${item.href}/`);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[0.8125rem] transition-colors",
                active ? "bg-accent-soft font-medium text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              <span className={clsx("shrink-0", active ? "text-accent" : "text-ink-3 group-hover:text-ink-2")}>
                <NavIcon name={item.icon} />
              </span>
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

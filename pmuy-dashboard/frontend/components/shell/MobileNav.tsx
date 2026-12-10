"use client";
import { useEffect, useId, useRef } from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { NavLinks } from "./SideNav";

export function MobileNav() {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const path = usePathname();

  useEffect(() => {
    ref.current?.close();
  }, [path]);

  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        className="inline-flex size-9 items-center justify-center rounded-md border border-line text-ink-2 hover:bg-surface-2 lg:hidden"
        aria-label="Open navigation"
      >
        <Menu size={17} aria-hidden="true" />
      </button>
      <dialog
        ref={ref}
        closedby="any"
        aria-labelledby={titleId}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-line bg-surface p-0 text-ink"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h1 id={titleId} className="text-sm font-semibold">Navigation</h1>
          <form method="dialog">
            <button
              type="submit"
              className="inline-flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2"
              aria-label="Close navigation"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </form>
        </div>
        <nav aria-label="Primary" className="p-3">
          <NavLinks onNavigate={() => ref.current?.close()} />
        </nav>
      </dialog>
    </>
  );
}

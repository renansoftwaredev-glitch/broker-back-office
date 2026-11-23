"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useRef } from "react";

// A grant workspace's pages (spec §10). Overview is this task's (Task 9); the others are built by Tasks 10 (Onboarding, Evidence), 11
// (Documents) and 23 (Find grants, Applications), and their tabs lead to those addresses already (ruling T9-f: no placeholder pages).
const TABS = [
  { segment: null, path: "", label: "Overview" },
  { segment: "onboarding", path: "/onboarding/organization", label: "Onboarding" },
  { segment: "evidence", path: "/evidence", label: "Evidence" },
  { segment: "documents", path: "/documents", label: "Documents" },
  { segment: "find", path: "/find", label: "Find grants" },
  { segment: "applications", path: "/applications", label: "Applications" },
] as const;

export function WorkspaceTabs({ base }: { base: string }) {
  const segment = useSelectedLayoutSegment();
  const nav = useRef<HTMLElement>(null);
  // FR-3 (L7): on a phone the row scrolls sideways, so the current page's tab is brought into view, on load and whenever the window narrows
  // (a phone turned, a window resized); the row alone moves, never the page
  useEffect(() => {
    const show = () => {
      const row = nav.current;
      const active = row?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!row || !active) return;
      const left = active.offsetLeft - row.offsetLeft;
      if (left < row.scrollLeft || left + active.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + active.offsetWidth - row.clientWidth;
    };
    show();
    window.addEventListener("resize", show);
    return () => window.removeEventListener("resize", show);
  }, [segment]);
  return (
    <nav ref={nav} aria-label="Workspace pages" className="max-w-full min-w-0 overflow-x-auto">
      <ul className="flex gap-5 border-b">
        {TABS.map((tab) => (
          <li key={tab.label} className="shrink-0">
            <Link href={base + tab.path} aria-current={tab.segment === segment ? "page" : undefined} className="tab-link -mb-px text-sm font-medium whitespace-nowrap">
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

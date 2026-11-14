"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";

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
  return (
    <nav aria-label="Workspace pages" className="max-w-full min-w-0 overflow-x-auto">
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

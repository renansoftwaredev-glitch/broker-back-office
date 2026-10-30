"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useSelectedLayoutSegment } from "next/navigation";
import type { SettingsGroup } from "@/lib/nav";

const slug = (words: string) => words.toLowerCase().replace(/[^a-z0-9]+/g, "-");

// Settings' own menu (Task 96f, direction §3.5), grouped by job (src/lib/nav.ts, already cut to what this member may open on this client).
// On the Settings home the page itself is the grouped list, so this menu is not drawn there. On a settings page it is a left column from
// 1024 px; below that the page shows a link back to the Settings home instead, where the grouped list is.
export function SettingsNav({ clientId, groups }: { clientId: number; groups: SettingsGroup[] }) {
  const pathname = usePathname();
  const base = `/clients/${clientId}/settings`;
  if (pathname === base) return null;
  return (
    <>
      <Link
        href={base}
        className="-ml-1 inline-flex min-h-6 w-fit items-center gap-1 rounded-sm px-1 text-sm text-muted-foreground transition-colors hover:text-foreground lg:hidden"
      >
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
        All settings
      </Link>
      <nav aria-label="Settings pages" className="sticky top-6 hidden w-56 shrink-0 flex-col gap-4 self-start lg:flex">
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <p id={`settings-group-${slug(group.label)}`} className="px-2.5 pb-1 text-xs font-semibold text-muted-foreground">{group.label}</p>
            <ul aria-labelledby={`settings-group-${slug(group.label)}`} className="flex flex-col gap-0.5">
              {group.pages.map((page) => {
                const href = `${base}/${page.slug}`;
                return (
                  <li key={page.slug}>
                    <Link
                      href={href}
                      aria-current={pathname === href ? "page" : undefined}
                      className="flex min-h-8 items-center rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground"
                    >
                      {page.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}

// Staff's line under the Settings header: they read these settings without changing them. Not on My availability, My appointment alerts and
// My calls, which are each person's own and which staff change (Task R5a-2 fix round 1, m6; Task R5c-4).
const OWN_PAGES = new Set(["my-availability", "my-alerts", "my-calendar", "my-calls"]); // Task R5c-3: My calendar
export function StaffSettingsNote() {
  const page = useSelectedLayoutSegment();
  if (page && OWN_PAGES.has(page)) return null;
  return <p className="meta">You can view these settings and start or cancel a GoHighLevel sync. Only owners and admins can change them.</p>;
}

import Link from "next/link";
import { cn } from "cn";
import { formatCount } from "@/lib/format";

// The Prospecting section's tabs (Task R6b-4 fix round 1, EN467 B16; the mocks' "Prospecting pages" bar): the pages that exist today, each
// with its waiting count where it has one. Leads are one run's (from its row), so they are not a tab. Task R6e-1: Replies and Results join.
export function ProspectingTabs({ clientId, current, toReview }: { clientId: number; current: "runs" | "review" | "results"; toReview: number }) {
  const base = `/clients/${clientId}/prospecting`;
  const tabs = [
    { key: "runs", href: base, label: "Runs", count: null },
    { key: "review", href: `${base}/review`, label: "To review", count: toReview },
    { key: "sending", href: `${base}/sending`, label: "Sending today", count: null },
    { key: "replies", href: `${base}/replies`, label: "Replies", count: null },
    { key: "results", href: `${base}/results`, label: "Results", count: null },
  ] as const;
  return (
    <nav aria-label="Prospecting pages" className="flex flex-wrap gap-1 border-b">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined}
          className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", t.key === current ? "border-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}
          {t.count !== null && <span className="ml-1.5 tabular-nums"> {formatCount(t.count)}</span>}
        </Link>
      ))}
    </nav>
  );
}

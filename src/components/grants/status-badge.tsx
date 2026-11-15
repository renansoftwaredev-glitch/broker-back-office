import { Archive, CalendarClock, CircleCheck, CircleX, FlaskConical, Landmark, type LucideIcon, TriangleAlert } from "lucide-react";
import type { GrantStatus } from "@/lib/grants/search";
import { STATUS_WORDS } from "@/lib/grants/status";

// A grant's shown status (spec §6; F4): an icon and STATUS_WORDS' words, never colour alone, with the reason under it in words (visible,
// not a hover tooltip, so keyboard and touch users read it too: ruling T21-c). Test data shows "Test data: not a real funding
// opportunity" and nothing else, so it never reads as Open. The fills are the chip tones, which have contrast pairs in both themes.
const LOOK: Readonly<Record<GrantStatus["shown"], { Icon: LucideIcon; tone: string }>> = {
  open: { Icon: CircleCheck, tone: "bg-success-soft text-success" },
  upcoming: { Icon: CalendarClock, tone: "bg-info-soft text-info" },
  unverified: { Icon: TriangleAlert, tone: "bg-warning-soft text-warning" },
  closed: { Icon: CircleX, tone: "bg-secondary text-muted-foreground" },
  historical: { Icon: Archive, tone: "bg-secondary text-muted-foreground" },
  program_only: { Icon: Landmark, tone: "bg-secondary text-muted-foreground" },
  test_data: { Icon: FlaskConical, tone: "bg-warning-soft text-warning" },
};

/** Why the status reads as it does ("Last verified more than 72 hours ago; last seen Open"), or null. */
export function statusReason(s: GrantStatus): string | null {
  if (s.shown === "test_data" || !s.reason) return null;
  const why = `${s.reason.charAt(0).toUpperCase()}${s.reason.slice(1)}`;
  return s.shown === "unverified" && s.verification === "stale" ? `${why}; last seen ${STATUS_WORDS[s.underlying]}` : why;
}

export function StatusBadge({ status }: { status: GrantStatus }) {
  const { Icon, tone } = LOOK[status.shown];
  const reason = statusReason(status);
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span data-slot="grant-status" className={`inline-flex min-h-6 max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        {STATUS_WORDS[status.shown]}
      </span>
      {reason && <span className="text-xs text-muted-foreground">{reason}</span>}
    </span>
  );
}

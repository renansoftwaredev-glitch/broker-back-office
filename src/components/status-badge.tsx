import { Archive, Check, CircleCheck, CircleDot, CirclePause, CircleX, type LucideIcon, TriangleAlert, X } from "lucide-react";

// Status is always an icon plus a word, never colour alone (direction section 6, Badges). The fills are the success, destructive and
// secondary tokens, which have contrast pairs in tests/unit/design/contrast.test.ts for both themes.
const OPEN = "bg-secondary text-secondary-foreground";
const GOOD = "bg-success-soft text-success";
const BAD = "bg-destructive-soft text-destructive";
const KNOWN = new Map<string, { word: string; Icon: LucideIcon; tone: string }>([
  ["open", { word: "Open", Icon: CircleDot, tone: OPEN }],
  ["won", { word: "Won", Icon: CircleCheck, tone: GOOD }],
  ["lost", { word: "Lost", Icon: CircleX, tone: BAD }],
  ["overdue", { word: "Overdue", Icon: TriangleAlert, tone: BAD }],
  ["granted", { word: "Granted", Icon: Check, tone: GOOD }],
  ["revoked", { word: "Revoked", Icon: X, tone: BAD }],
  ["active", { word: "Active", Icon: CircleCheck, tone: GOOD }], // a client
  ["archived", { word: "Archived", Icon: Archive, tone: OPEN }],
  ["past_due", { word: "Past due", Icon: TriangleAlert, tone: BAD }], // billing statuses; "active" above serves billing too
  ["paused", { word: "Paused", Icon: CirclePause, tone: OPEN }],
  ["canceled", { word: "Canceled", Icon: CircleX, tone: BAD }],
  ["done", { word: "Done", Icon: Check, tone: GOOD }], // a grant milestone
  ["closed", { word: "Closed", Icon: CircleCheck, tone: OPEN }], // a grant milestone the submission closed
]);

/** The word a status shows ("past_due" is "Past due"); a status this does not know is its own text. */
export const statusWord = (status: string) => KNOWN.get(status)?.word ?? status;

/** A 24 px pill. Any status that is not one of the eleven shows its own text on the quiet fill, with no icon. */
export function StatusBadge({ status }: { status: string }) {
  const known = KNOWN.get(status);
  const Icon = known?.Icon;
  return (
    <span
      data-slot="status-badge"
      className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap ${known?.tone ?? OPEN}`}
    >
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      {known?.word ?? status}
    </span>
  );
}

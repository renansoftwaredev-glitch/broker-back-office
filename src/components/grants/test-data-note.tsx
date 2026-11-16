import { FlaskConical } from "lucide-react";
import { STATUS_WORDS } from "@/lib/grants/status";

// F4 (spec §6): every page that shows a test record (simulated or fixture) carries this banner, so none reads it as a live opportunity.
// Nothing for a live record. `source`: the record's source by name (sourceName). Client-safe, for the queues' tag below.
export function TestDataNote({ dataOrigin, source }: { dataOrigin: string; source: string }) {
  if (dataOrigin === "live") return null;
  return (
    <p role="note" className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
      <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        <strong className="font-semibold">{STATUS_WORDS.test_data}.</strong> This record comes from{" "}
        {dataOrigin === "simulated" ? "a test server" : "recorded test files"}, not from {source} itself. It is never checked against the source,
        and no screen shows it as a live opportunity.
      </span>
    </p>
  );
}

// The same words beside a test record's name in a list (the Review page's queues), in the status badge's look (status-badge.tsx).
// `words`: another kind of record's own (a knowledge document is not a funding opportunity, Phase 3 Task 8).
export function TestDataTag({ words = STATUS_WORDS.test_data }: { words?: string }) {
  return (
    <span data-slot="grant-status" className="inline-flex min-h-6 w-fit max-w-full items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">
      <FlaskConical aria-hidden="true" className="size-3.5 shrink-0" />
      {words}
    </span>
  );
}

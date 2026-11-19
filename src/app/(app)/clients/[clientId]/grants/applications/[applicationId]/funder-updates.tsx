"use client";

import { Inbox } from "lucide-react";
import { Collapsible } from "@/components/collapsible";
import { EmptyState } from "@/components/empty-state";
import { Term } from "@/components/grants/term";
import { TestDataTag } from "@/components/grants/test-data-note";
import { recordFunderEvent } from "@/lib/actions/grant-submissions";
import type { FunderEventKind } from "@/lib/grants/ops/contract";
import { EVENT_WORDS } from "@/lib/grants/ops/words";
import { idOf, instant, Noticed, type Option, OpsForm, text } from "./ops-form";

// Funder updates (spec §5.6, §9.10): what the funder says after the submission. A follow-up date becomes a task for the lead; a technical
// rejection sends the application back to ready to submit, so the client can fix it and submit again.

export type UpdateView = { id: number; words: string; summary: string | null; followUp: string | null; testData: boolean };

const CHANNELS: Option[] = [["portal", "The funder's portal"], ["email", "Email"], ["letter", "Letter"], ["phone", "Phone"], ["meeting", "Meeting"]];

export function FunderUpdates(p: {
  canWrite: boolean; submissionId: number | null; updates: UpdateView[]; documents: Option[]; zones: readonly Option[]; zone: string;
}) {
  return (
    <Noticed>
      <p className="meta max-w-[70ch]">
        A <Term term="update">funder update</Term> is recorded against the newest submission.
      </p>
      {p.updates.length === 0 ? (
        <EmptyState icon={Inbox} title="No funder updates yet">
          {p.submissionId === null ? "Updates are recorded once the submission is recorded." : "Record each message or status change the funder sends."}
        </EmptyState>
      ) : (
        <ul aria-label="Funder updates" className="flex flex-col">
          {p.updates.map((u) => (
            <li key={u.id} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{u.words}</p>
                {u.testData && <TestDataTag />}
              </div>
              {u.summary && <p className="text-sm [overflow-wrap:anywhere]">{u.summary}</p>}
              {u.followUp && <p className="meta">{u.followUp}</p>}
            </li>
          ))}
        </ul>
      )}
      {p.canWrite && p.submissionId !== null && (
        <Collapsible title="Record a funder update" flat>
          <OpsForm
            label="Record a funder update"
            fields={[
              { name: "kind", label: "What the funder said", kind: "select", options: Object.entries(EVENT_WORDS) },
              { name: "occurredAt", label: "When", kind: "datetime" },
              { name: "occurredTz", label: "Time zone", kind: "select", options: p.zones, value: p.zone },
              { name: "channel", label: "How", kind: "select", options: CHANNELS },
              { name: "summary", label: "Summary in your words (optional)", kind: "textarea", max: 1000 },
              { name: "documentId", label: "The message saved as a document (optional)", kind: "select", options: p.documents, choose: "No file", optional: true },
              { name: "followUpDueAt", label: "Follow up by (optional)", kind: "datetime", hint: "In the same time zone. It becomes a task for the lead." },
            ]}
            submit="Record the update"
            done="Recorded. A follow-up date, when given, is now a task for the lead."
            run={(v) =>
              recordFunderEvent({
                submissionId: p.submissionId!, kind: text(v.kind) as FunderEventKind, occurredAt: instant(v.occurredAt, v.occurredTz), occurredTz: text(v.occurredTz),
                channel: text(v.channel) as "portal", summary: text(v.summary), documentId: idOf(v.documentId) ?? null,
                followUpDueAt: text(v.followUpDueAt) ? instant(v.followUpDueAt, v.occurredTz) : null,
              })
            }
          />
        </Collapsible>
      )}
    </Noticed>
  );
}

"use client";

import { Send } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { TestDataTag } from "@/components/grants/test-data-note";
import { recordSubmission } from "@/lib/actions/grant-submissions";
import type { OpsStepKey } from "@/lib/grants/ops/contract";
import { SUBMISSION_LINE } from "@/lib/grants/ops/words";
import { Term } from "@/components/grants/term";
import { Disclose, idOf, instant, Noticed, type Option, OpsForm, text } from "./ops-form";

// Submission (spec §5.6, §9.9, D5-4): the client submits in the funder's portal; staff record what the receipt shows. Only a version with the
// client's written approval in force takes one. A corrected submission names the one it replaces (the newest).

export type SubmissionView = { id: number; words: string; timing: string; details: string[]; testData: boolean };

const CHANNELS: Option[] = [["grants_gov", "Grants.gov"], ["funder_portal", "The funder's own portal"], ["email", "Email"], ["mail", "Mail"], ["other", "Other"]];

export function SubmissionSection(p: {
  primary: OpsStepKey | null; canWrite: boolean; canRecord: boolean; correcting: boolean; versionId: number | null; supersedesId: number | null;
  submissions: SubmissionView[]; receipts: Option[]; zones: readonly Option[]; zone: string;
}) {
  const open = p.primary === "record_submission";
  return (
    <Noticed>
      <p className="text-sm">{SUBMISSION_LINE}</p>
      {p.submissions.length === 0 ? (
        <EmptyState icon={Send} title="Not submitted yet">
          The client submits it in the funder&apos;s portal. Record the submission here when they have.
        </EmptyState>
      ) : (
        <ul aria-label="Submissions" className="flex flex-col">
          {p.submissions.map((s) => (
            <li key={s.id} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{s.words}</p>
                {s.testData && <TestDataTag />}
              </div>
              <p className="text-sm">
                <Term term="onTime">{s.timing}</Term>
              </p>
              {s.details.map((d) => (
                <p key={d} className="meta [overflow-wrap:anywhere]">
                  {d}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {p.canWrite && p.canRecord && p.versionId !== null && (
        <Disclose open={open} title={p.correcting ? "Record a corrected submission" : "Record the submission"}>
          <OpsForm
            label="Record the submission"
            primary={open}
            fields={[
              { name: "submittedAt", label: "When the funder accepted it, as the receipt shows", kind: "datetime" },
              { name: "submittedTz", label: "Time zone", kind: "select", options: p.zones, value: p.zone },
              { name: "submittedByName", label: "The client's representative who submitted it", kind: "text", max: 200 },
              { name: "channel", label: "How it was submitted", kind: "select", options: CHANNELS },
              { name: "confirmationNumber", label: "Confirmation number", kind: "text", max: 100, hint: "The funder's tracking number. Enter it, or attach the receipt." },
              { name: "confirmationDocumentId", label: "Receipt (optional)", kind: "select", options: p.receipts, choose: "No file", optional: true },
              { name: "requestedAmount", label: "Amount the application asks for, in dollars (optional)", kind: "text" },
              { name: "note", label: "Note (optional)", kind: "textarea", max: 1000 },
            ]}
            submit="Record the submission"
            done="Recorded. The owners and admins are told. Next, record what the funder says."
            run={(v) =>
              recordSubmission({
                versionId: p.versionId!, submittedAt: instant(v.submittedAt, v.submittedTz), submittedTz: text(v.submittedTz), submittedByName: text(v.submittedByName),
                channel: text(v.channel) as "grants_gov", confirmationNumber: text(v.confirmationNumber), confirmationDocumentId: idOf(v.confirmationDocumentId) ?? null,
                requestedAmount: text(v.requestedAmount), supersedesId: p.supersedesId, note: text(v.note),
              })
            }
          >
            <p className="meta">
              <Term term="confirmation">What a confirmation number is</Term>
            </p>
          </OpsForm>
        </Disclose>
      )}
    </Noticed>
  );
}

"use client";

import { Award } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { EmptyState } from "@/components/empty-state";
import { TestDataTag } from "@/components/grants/test-data-note";
import { recordCloseout, recordOutcome } from "@/lib/actions/grant-submissions";
import type { OpsStepKey } from "@/lib/grants/ops/contract";
import { Term } from "@/components/grants/term";
import { Disclose, type Field, idOf, Noticed, type Option, OpsForm, text, type Values } from "./ops-form";
import { MilestoneForm, MilestoneList, type MilestoneView } from "./team-dates";

// Outcome and closeout (spec §5.7, §9.11, §9.12, D5-8; ruling T10-a): the funder's decision from its notice (owners and admins correct it), an
// award's reporting dates (report_due milestones, tasks with reminders), and the closeout (owners and admins), whose dates become the event
// dates of this application's own keep rules. Rules that cover the whole workspace are not dated by it: their date is set on Retention.

export type OutcomeView = { id: number; words: string; details: string[]; testData: boolean; current: boolean };

const DECISIONS: Option[] = [["awarded", "Awarded"], ["declined", "Declined"], ["withdrawn", "Withdrawn by the client after submitting"]];

function outcomeFields(notices: Option[]): Field[] {
  return [
    { name: "decision", label: "What the funder decided", kind: "select", options: DECISIONS },
    { name: "decidedOn", label: "Date on the notice", kind: "date" },
    { name: "noticeDocumentId", label: "The funder's notice (the award or decline letter or email)", kind: "select", options: notices, choose: "No file", optional: true, hint: "Upload it on the Documents tab first. An award or a decline needs it." },
    { name: "amountAwarded", label: "Amount awarded, in dollars (for an award)", kind: "text" },
    { name: "awardNumber", label: "Award number (optional)", kind: "text", max: 100 },
    { name: "periodStart", label: "Award period starts (optional)", kind: "date" },
    { name: "periodEnd", label: "Award period ends (optional)", kind: "date" },
    { name: "matchRequired", label: "Matching funds the award requires, in dollars (optional)", kind: "text" },
    { name: "feedbackSummary", label: "Reviewer feedback in your words (optional)", kind: "textarea", max: 4000 },
    { name: "feedbackScoreText", label: "Score exactly as the funder wrote it (optional)", kind: "text", max: 100 },
  ];
}
const outcomeInput = (submissionId: number, v: Values) => ({
  submissionId, decision: text(v.decision) as "awarded", decidedOn: text(v.decidedOn), noticeDocumentId: idOf(v.noticeDocumentId) ?? null,
  amountAwarded: text(v.amountAwarded), awardNumber: text(v.awardNumber), periodStart: text(v.periodStart), periodEnd: text(v.periodEnd),
  matchRequired: text(v.matchRequired), feedbackSummary: text(v.feedbackSummary), feedbackScoreText: text(v.feedbackScoreText),
});

export function OutcomeSection(p: {
  applicationId: number; primary: OpsStepKey | null; canWrite: boolean; admin: boolean; canDecide: boolean; submissionId: number | null;
  outcomes: OutcomeView[]; notices: Option[]; awarded: boolean; reporting: MilestoneView[]; people: Option[]; zones: readonly Option[]; zone: string;
  closeout: string[]; closeoutTestData: boolean; canCloseout: boolean; retentionHref: string;
}) {
  const current = p.outcomes.find((o) => o.current) ?? null;
  return (
    <Noticed>
      {p.outcomes.length === 0 ? (
        <EmptyState icon={Award} title="No decision yet">
          Record it when the funder&apos;s notice arrives.
        </EmptyState>
      ) : (
        <ul aria-label="Decisions" className="flex flex-col">
          {p.outcomes.map((o) => (
            <li key={o.id} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{o.words}</p>
                {o.testData && <TestDataTag />}
              </div>
              {o.details.map((d) => (
                <p key={d} className="meta [overflow-wrap:anywhere]">
                  {d}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {p.canWrite && p.canDecide && p.submissionId !== null && (
        <Disclose open={p.primary === "record_decision"} title="Record the decision">
          <OpsForm
            label="Record the decision"
            primary={p.primary === "record_decision"}
            fields={outcomeFields(p.notices)}
            submit="Record the decision"
            done="Recorded. The owners, admins and the lead are told."
            run={(v) => recordOutcome(outcomeInput(p.submissionId!, v))}
          />
        </Disclose>
      )}
      {p.canWrite && p.admin && current && p.submissionId !== null && (
        <Collapsible title="Correct the decision" flat>
          <OpsForm
            label="Correct the decision"
            fields={[...outcomeFields(p.notices), { name: "correctionNote", label: "Why it is corrected (required)", kind: "textarea", max: 1000 }]}
            submit="Record the correction"
            done="Corrected. The earlier record is kept as history."
            run={(v) => recordOutcome({ ...outcomeInput(p.submissionId!, v), supersedesId: current.id, correctionNote: text(v.correctionNote) })}
          />
        </Collapsible>
      )}

      {p.awarded && (
        <>
          <h3 className="font-medium">Reporting dates</h3>
          {p.reporting.length === 0 ? (
            <p className="text-sm text-muted-foreground">No reporting dates yet. Add each report the award notice asks for.</p>
          ) : (
            <MilestoneList items={p.reporting} label="Reporting dates" />
          )}
          {p.canWrite && p.people.length > 0 && (
            <Disclose open={p.primary === "add_reporting_dates"} title="Add a reporting date">
              <MilestoneForm applicationId={p.applicationId} kinds={["report_due"]} people={p.people} zones={p.zones} zone={p.zone} primary={p.primary === "add_reporting_dates"} submit="Add the reporting date" />
            </Disclose>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">
              <Term term="closeout">Closeout</Term>
            </h3>
            {p.closeoutTestData && <TestDataTag />}
          </div>
          {p.closeout.length > 0 ? (
            p.closeout.map((line) => (
              <p key={line} className="text-sm [overflow-wrap:anywhere]">
                {line}
              </p>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">Not closed out yet.</p>
          )}
          <p className="meta max-w-[70ch]">
            A closeout dates only this application&apos;s own keep rules. Rules that cover the whole workspace are not dated by a closeout: set their
            date on the <AppLink href={p.retentionHref}>Retention page</AppLink>.
          </p>
          {p.canWrite && p.canCloseout && (
            <Disclose open={p.primary === "record_closeout"} title="Record closeout">
              <OpsForm
                label="Record closeout"
                primary={p.primary === "record_closeout"}
                fields={[
                  { name: "finalReportOn", label: "Final financial report date", kind: "date" },
                  { name: "closedOutOn", label: "Closeout date", kind: "date" },
                  { name: "closeoutDocumentId", label: "The funder's closeout letter (optional)", kind: "select", options: p.notices, choose: "No file", optional: true },
                  { name: "note", label: "Closeout note (optional)", kind: "textarea", max: 1000 },
                ]}
                submit="Record closeout"
                done="Recorded. The keep periods of this application's documents now count from these dates."
                run={(v) =>
                  recordCloseout({
                    applicationId: p.applicationId, finalReportOn: text(v.finalReportOn), closedOutOn: text(v.closedOutOn),
                    closeoutDocumentId: idOf(v.closeoutDocumentId) ?? null, note: text(v.note),
                  })
                }
              />
            </Disclose>
          )}
        </>
      )}
    </Noticed>
  );
}

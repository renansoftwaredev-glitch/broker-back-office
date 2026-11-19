"use client";

import { CalendarDays } from "lucide-react";
import { Collapsible } from "@/components/collapsible";
import { DoneButton } from "@/components/contact-forms";
import { EmptyState } from "@/components/empty-state";
import { Term } from "@/components/grants/term";
import { TestDataTag } from "@/components/grants/test-data-note";
import { StatusBadge } from "@/components/status-badge";
import { addMilestone, planMilestones, setApplicationLead } from "@/lib/actions/grant-ops";
import type { MilestoneKind, OpsStepKey } from "@/lib/grants/ops/contract";
import { MILESTONE_WORDS } from "@/lib/grants/ops/milestones";
import { milestoneWords } from "@/lib/grants/ops/words";
import { ActionButton, Disclose, type Field, instant, Noticed, type Option, OpsForm, text } from "./ops-form";

// Team and dates (spec §9.1, §9.2; ruling T1-a): the lead, and the milestones with their due times in their zones. Each milestone is a CRM
// task, so it is also on the CRM task list and is marked done there or here. Plan the dates counts back from the funder's deadline.

export type MilestoneView = {
  id: number; taskId: number; title: string; due: string; assignee: string; done: boolean; overdue: boolean; testData: boolean;
  closedBySubmission: boolean; // ruling F-1: done because the application was submitted, not ticked
};

export function MilestoneList({ items, label }: { items: MilestoneView[]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-col">
      {items.map((m) => (
        // stacked as the checklist's rows are: the title keeps the width at 390 px instead of the tags squeezing it
        <li key={m.id} className="flex min-w-0 flex-col gap-1.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium [overflow-wrap:anywhere]">{m.title}</span>
            {m.closedBySubmission ? <StatusBadge status="closed" /> : m.done ? <StatusBadge status="done" /> : m.overdue ? <StatusBadge status="overdue" /> : <StatusBadge status="open" />}
            {m.testData && <TestDataTag />}
          </div>
          <p className="meta [overflow-wrap:anywhere]">
            Due {m.due} · {m.assignee}
          </p>
          {m.closedBySubmission && <p className="meta">Closed when the application was submitted</p>}
          {!m.done && (
            <div>
              <DoneButton taskId={m.taskId} title={m.title} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function MilestoneForm({ applicationId, kinds, people, zones, zone, primary, submit }: {
  applicationId: number; kinds: MilestoneKind[]; people: Option[]; zones: readonly Option[]; zone: string; primary: boolean; submit: string;
}) {
  const fields: Field[] = [
    ...(kinds.length > 1 ? [{ name: "kind", label: "What is due", kind: "select" as const, options: kinds.map((k) => [k, milestoneWords(k)] as const) }] : []),
    { name: "dueAt", label: "Due date and time", kind: "datetime" },
    { name: "dueTz", label: "Time zone", kind: "select", options: zones, value: zone },
    { name: "assigneeId", label: "Who does it", kind: "select", options: people, choose: "Choose a person" },
    { name: "label", label: "Note (optional)", kind: "text", max: 200, hint: "Shown on the grant pages only, never in the CRM task." },
  ];
  return (
    <OpsForm
      label={submit}
      fields={fields}
      submit={submit}
      primary={primary}
      done="Added. It is listed above and in the CRM task list."
      run={(v) =>
        addMilestone({ applicationId, kind: (kinds.length > 1 ? text(v.kind) : kinds[0]) as MilestoneKind, dueAt: instant(v.dueAt, v.dueTz), dueTz: text(v.dueTz), assigneeId: text(v.assigneeId), label: text(v.label) })
      }
    />
  );
}

export function TeamDates(p: {
  applicationId: number;
  primary: OpsStepKey | null;
  canWrite: boolean;
  lead: string | null;
  leadOptions: Option[];
  deadline: string | null; // "Jun 29, 2029, time not stated" or with its zone
  planNote: string | null; // the 09:00 rule when the time is not stated
  canPlan: boolean;
  planAhead: boolean; // the plan would make at least one date that is not already past
  milestones: MilestoneView[];
  people: Option[];
  zones: readonly Option[];
  zone: string;
}) {
  const kinds = (Object.keys(MILESTONE_WORDS) as MilestoneKind[]).filter((k) => k !== "report_due" && k !== "follow_up");
  return (
    <Noticed>
      <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm max-md:grid-cols-[7rem_minmax(0,1fr)]">
        <dt className="text-muted-foreground">
          <Term term="lead">Lead</Term>
        </dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">{p.lead ?? "No lead yet"}</dd>
        <dt className="text-muted-foreground">Funder&apos;s deadline</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">{p.deadline ?? "Not stated: the grant has no fixed deadline."}</dd>
      </dl>
      {p.planNote && <p className="meta max-w-[70ch]">{p.planNote}</p>}

      {p.canWrite && p.leadOptions.length > 0 && (
        <Disclose open={p.primary === "choose_lead"} title={p.lead ? "Change the lead" : "Choose the lead"}>
          <OpsForm
            label="Choose the lead"
            fields={[{ name: "userId", label: p.lead ? "New lead" : "Lead", kind: "select", options: p.leadOptions, choose: "Choose a person" }]}
            submit={p.lead ? "Change the lead" : "Choose lead"}
            primary={p.primary === "choose_lead"}
            done="Saved. The new lead is told."
            run={(v) => setApplicationLead({ applicationId: p.applicationId, userId: text(v.userId) })}
          />
        </Disclose>
      )}

      <h3 className="font-medium">
        <Term term="milestone">Milestones</Term>
      </h3>
      {p.milestones.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No dates planned">
          {!p.canPlan
            ? "This grant has no fixed deadline, so add each date by hand."
            : p.planAhead
              ? "Plan the dates from the funder's deadline."
              : "Every date the plan would set is already past, so add each date by hand."}
        </EmptyState>
      ) : (
        <MilestoneList items={p.milestones} label="Milestones" />
      )}
      {p.canWrite && p.canPlan && p.planAhead && p.milestones.length === 0 && (
        <ActionButton
          label="Plan the dates"
          primary={p.primary === "plan_dates"}
          run={() => planMilestones({ applicationId: p.applicationId })}
          done={(r) =>
            `Planned ${r.made.length === 1 ? "1 date" : `${r.made.length} dates`}.` +
            (r.too_late.length > 0 ? ` Already past, so not planned: ${r.too_late.map((k) => MILESTONE_WORDS[k]).join(", ")}.` : "")
          }
        />
      )}
      {p.canWrite && p.people.length > 0 && (
        <Collapsible title="Add a date by hand" flat>
          <MilestoneForm applicationId={p.applicationId} kinds={kinds} people={p.people} zones={p.zones} zone={p.zone} primary={false} submit="Add the date" />
        </Collapsible>
      )}
    </Noticed>
  );
}

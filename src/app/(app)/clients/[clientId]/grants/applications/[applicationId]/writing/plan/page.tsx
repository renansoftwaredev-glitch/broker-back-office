import { ListChecks, NotebookPen } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotesView } from "@/components/grants/writer/plan-notes";
import { SourceChips } from "@/components/grants/writer/source-chip";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, formatDateTime } from "@/lib/format";
import { plainText } from "@/lib/grants/search";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";
import { getWriting, loadPacket } from "@/lib/grants/writer/data";
import { BACK_STAGES } from "@/lib/grants/writer/guide/steps";
import type { PlanNotes } from "@/lib/grants/writer/plan/notes";
import { buildSkeleton, limitOf } from "@/lib/grants/writer/plan/skeleton";
import { type SourceView, sourceViews } from "@/lib/grants/writer/sources";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { TakeResearch } from "../sections/[sectionId]/editor";
import { SendBack } from "../stage-moves";
import { BuildPlanButton, ConfirmPlanButton, type LimitOption, MoveButtons, NotesForm, type PlanSection, SectionForm, UnplacedForm, WriteNotesButton } from "./plan-form";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing/plan">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Plan: ${title}` : "Application plan" };
}

const UNIT: Readonly<Record<string, string>> = { words: "words", characters: "characters", pages: "pages" };
const HAND_CHECK: Readonly<Record<string, string>> = {
  unknown_unit: "Its unit is not words, characters or pages, so it is not counted here.",
  no_matching_section: "It names no section of this plan.",
  second_limit: "Its section already has a limit. Check both.",
  no_typed_value: "The research does not say what kind of rule it is, so it is not applied here.",
  not_applied: "No section applies it now.",
};
// Task 7 fix round 1 (I2): a section without a limit never says none exists while one of the funder's limits waits under Check by hand
const NOT_APPLIED = "No limit applied. Check the funder's instructions, or apply one of the limits listed under Check by hand.";
const NONE_FOUND = "No word limit found in the funder's documents we read.";
const CHANGED = "The research changed. Take the new research to go on."; // global constraints, fixed words
const NOT_DRAFTING = "The plan can be changed only while the application is at drafting.";
const TIPS = {
  limit: "The most this part may hold, as the funder's documents state it.",
  criteria: "What the funder's reviewers score. Each one should be answered somewhere in the application.",
  budget: "A guide, not a rule: the limit shared out by each criterion's points (equally when the funder gives none).",
  hand: "A rule the plan could not apply by itself. A person checks it before the application is approved.",
};

const nameOf = (refs: Readonly<Record<string, SourceView>>, key: string) => {
  const label = refs[key]?.label ?? "A criterion";
  return label.includes(":") ? label.slice(0, label.indexOf(":")) : label;
};

// The Plan page (grant writer Phase 4 Task 7, spec §9, §18): the sections the funder's own instructions and criteria give, each with its
// sources, limit, criteria and word budget, its notes (asked for after the spend question of spec §7.3, or written by hand), the criteria
// not yet placed, the rules to check by hand, and Confirm plan, the one primary action, which goes back to Writing. GR118's words when the
// funder's documents name no part and no criterion. Gated as the Writing page.
export default async function PlanPage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const { app, proposal, input, sections } = found;
  const ids = { clientId: client.id, applicationId: app.id };
  const writing = `/clients/${client.id}/grants/applications/${app.id}/writing`;
  const header = (actions?: ReactNode) => (
    <PageHeader
      back={{ href: writing, label: "Writing" }}
      title="Application plan"
      intro="Check that each part of the application answers the funder's criteria, then confirm the plan. Each section is written from it."
      actions={actions}
    />
  );
  const note = input && <TestDataNote dataOrigin={input.data_origin} source="the grant research" />;
  const supabase = await createServerSupabase();
  // delta review M1: the research is current as the Writing page reads it (inputCurrent): live research goes stale before newer is taken
  const [packet, fresh] = proposal && input ? await Promise.all([loadPacket(supabase, input.id), inputCurrent(supabase, input)]) : [null, false];
  if (!proposal || !input || !packet) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header()}
        {note}
        <EmptyState icon={NotebookPen} title={proposal && input ? "This research cannot be read" : "Writing has not started"}>
          {proposal && input ? CODE_MESSAGES.GR100 : <>Start the writing for this application first, on the <AppLink href={writing}>Writing page</AppLink>.</>}
        </EmptyState>
      </div>
    );
  }

  const roles = await getMemberRoles();
  const editable = app.stage === "drafting";
  const unplaced = (Array.isArray(proposal.plan_unplaced) ? proposal.plan_unplaced : []) as { refKey: string; note: string | null }[];
  const handChecks = (Array.isArray(proposal.plan_hand_checks) ? proposal.plan_hand_checks : []) as { refKey: string; reason: string }[];
  const notesOf = (s: (typeof sections)[number]) => s.plan_notes as PlanNotes | null;
  const refs = sourceViews(packet, client.timezone, [
    ...sections.flatMap((s) => [...s.source_ref_keys, ...s.criterion_ref_keys, ...(s.limit_ref_key ? [s.limit_ref_key] : []),
                                 ...(notesOf(s) ? [...notesOf(s)!.answers, ...notesOf(s)!.evidence, ...notesOf(s)!.carry] : [])]),
    ...unplaced.map((u) => u.refKey), ...handChecks.map((h) => h.refKey),
  ]);
  const edits: PlanSection[] = sections.map((s) => ({
    id: s.id, position: s.position, title: s.title, criterionRefKeys: s.criterion_ref_keys, limitRefKey: s.limit_ref_key, updatedAt: s.updated_at,
    planNotes: notesOf(s) as PlanSection["planNotes"], // as saved: each gap names exactly one need (private.grant_plan_notes_check)
  }));
  // I2: every limit the funder's submission items state in words, characters or pages, matched to a section by the skeleton or not
  const limits: LimitOption[] = packet.packet.requirements.submission.flatMap((r) => {
    const l = limitOf(r);
    return l ? [{ refKey: l.refKey, words: `${formatCount(l.value)} ${UNIT[l.kind]}${r.value?.name ? ` (${r.value.name})` : ""}` }] : [];
  });
  const capWords = canManageBilling(roles, client.agency_id)
    ? <>This month&apos;s AI limit is reached, so these notes were not written. <AppLink href={`/clients/${client.id}/settings/connections`}>Raise the limit</AppLink></>
    : "This month's AI limit is reached. Ask an owner or admin.";
  const confirmed = proposal.plan_confirmed_at;
  let who = "";
  if (proposal.plan_confirmed_by) who = (await getClientTeam(client.id)).find((m) => m.userId === proposal.plan_confirmed_by)?.email ?? "a former team member";

  if (sections.length === 0) {
    const nothing = buildSkeleton(packet).sections.length === 0;
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header(editable && !nothing ? <BuildPlanButton {...ids} /> : null)}
        {note}
        {nothing ? (
          <EmptyState icon={ListChecks} title="No sections to plan">{CODE_MESSAGES.GR118}</EmptyState>
        ) : (
          <EmptyState icon={ListChecks} title="No plan yet">Build the plan to make its sections from the funder&apos;s own instructions and criteria.</EmptyState>
        )}
      </div>
    );
  }

  const unasked = sections.filter((s) => s.plan_notes === null && s.notes_requested_at === null).map((s) => s.id);
  const placedIn = (key: string) => sections.find((s) => s.criterion_ref_keys.includes(key))?.title;
  const stale = fresh ? null : CHANGED; // why Confirm plan and Write plan notes cannot be used now (both are refused on stale research)
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header(editable && !confirmed ? <ConfirmPlanButton {...ids} writing={writing} blocked={stale} /> : null)}
      {note}
      {stale && (
        <div role="note" className="flex flex-col items-start gap-3 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <p>{CHANGED}</p>
          {editable && <TakeResearch {...ids} />}
        </div>
      )}

      <Section id="plan-state" title="Where the plan stands">
        <p className="text-sm">
          {confirmed ? `Confirmed on ${formatDateTime(confirmed, client.timezone)} by ${who}.` : "Not confirmed yet."}{" "}
          {/* the plan's hash (grant_plan_save) covers the sections' order, titles, sources, criteria and limits and the unplaced notes */}
          {editable ? "Changing a section's title, order, criteria or limit, or where a criterion is answered, means confirming the plan again." : NOT_DRAFTING}
        </p>
        {/* fix wave FW-b: where the text can go back to drafting, the way back is here, with its note */}
        {BACK_STAGES.has(app.stage) && (app as Record<string, unknown>).prep_track !== "outside" && <SendBack {...ids} />}
        {editable && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <p className="max-w-[70ch] text-sm text-muted-foreground">
              Notes say what each section must show, which sources it uses and what is still missing. Write them for every section without
              notes at once, or by hand in each section.
            </p>
            <WriteNotesButton {...ids} sectionIds={unasked} blocked={stale} />
          </div>
        )}
      </Section>

      {sections.map((s, i) => {
        const notes = notesOf(s);
        const budget = Object.entries((s.word_budget ?? {}) as Record<string, number>);
        return (
          <Section key={s.id} id={`plan-section-${s.id}`} title={s.title}
            action={editable ? <MoveButtons {...ids} section={edits[i]!} above={edits[i - 1] ?? null} below={edits[i + 1] ?? null} /> : undefined}>
            <p className="meta">Section {i + 1} of {sections.length} · {s.required ? "Required" : "Optional"}</p>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm">
                <TermTip term="Word limit" tip={TIPS.limit} />:{" "}
                {s.limit_kind && s.limit_value ? `${formatCount(s.limit_value)} ${UNIT[s.limit_kind]}` : handChecks.length > 0 ? NOT_APPLIED : NONE_FOUND}
              </p>
              {s.limit_ref_key && <SourceChips keys={[s.limit_ref_key]} refs={refs} label={`Where the limit of ${s.title} is stated`} />}
              {editable && (
                <Collapsible flat title="Edit the section" label={`Edit the section: ${s.title}`}>
                  <SectionForm {...ids} section={edits[i]!} limits={limits} />
                </Collapsible>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium">From the funder&apos;s instructions</p>
              <SourceChips keys={s.source_ref_keys} refs={refs} label={`Sources of ${s.title}`} />
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium"><TermTip term="Criteria" tip={TIPS.criteria} /> it answers</p>
              {s.criterion_ref_keys.length > 0
                ? <SourceChips keys={s.criterion_ref_keys} refs={refs} label={`Criteria of ${s.title}`} />
                : <p className="meta">None of the funder&apos;s criteria.</p>}
              {budget.length > 0 && (
                <p className="meta">
                  <TermTip term="Word budget" tip={TIPS.budget} />: {budget.map(([k, n]) => `${nameOf(refs, k)}, about ${formatCount(n)} words`).join("; ")}.
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2 border-t pt-3">
              <h3 className="font-medium">Notes</h3>
              {s.notes_requested_at ? <p className="text-sm">Writing these notes. They appear here when they are ready, and you are told.</p>
                : s.notes_error === "cap_reached" ? <p className="text-sm">{capWords}</p>
                : s.notes_error === "too_large" ? <p className="text-sm">The research for this section is too large to send in one piece, so write these notes by hand.</p>
                : s.notes_error ? <p className="text-sm">Could not write these notes. Try again, or write them by hand.</p> : null}
              {notes ? <NotesView notes={notes} refs={refs} title={s.title} /> : !s.notes_requested_at && <p className="meta">No notes yet.</p>}
              {/* no hand notes while the job is asked for: its end would write over them (T7-a) */}
              {editable && !s.notes_requested_at && (
                <Collapsible flat title={notes ? "Edit the notes" : "Write notes by hand"} label={`${notes ? "Edit the notes" : "Write notes by hand"}: ${s.title}`}>
                  <NotesForm {...ids} section={edits[i]!} />
                </Collapsible>
              )}
            </div>
          </Section>
        );
      })}

      {unplaced.length > 0 && (
        <Section id="unplaced" title={`Not yet placed (${unplaced.length})`}>
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            The funder publishes these <TermTip term="criteria" tip={TIPS.criteria} />, but the plan could not match them to one section. Add each
            one to a section, or say how the sections answer it together. The plan can be confirmed once each one is placed.
          </p>
          {editable ? (
            <UnplacedForm {...ids} sections={edits} refs={refs} unplaced={unplaced.map((u) => {
              const place = placedIn(u.refKey);
              return {
                refKey: u.refKey, name: nameOf(refs, u.refKey), note: u.note,
                state: place ? `Placed in ${place}.` : u.note ? `Answered across sections: ${u.note}` : "Not placed yet.",
              };
            })} />
          ) : (
            <ul className="flex flex-col gap-2">
              {unplaced.map((u) => (
                <li key={u.refKey} className="flex flex-col gap-1 text-sm">
                  <SourceChips keys={[u.refKey]} refs={refs} label={`Criterion: ${nameOf(refs, u.refKey)}`} />
                  {placedIn(u.refKey) ? `Placed in ${placedIn(u.refKey)}.` : u.note ? `Answered across sections: ${u.note}` : "Not placed yet."}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {handChecks.length > 0 && (
        <Section id="hand-checks" title={`Check by hand (${handChecks.length})`}>
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            Each of these is a <TermTip term="hand check" tip={TIPS.hand} />: a limit the plan could not apply to a section by itself.
            {editable && " To apply one to a section, choose it under Edit the section."}
          </p>
          <ul className="flex flex-col gap-3">
            {handChecks.map((h) => (
              <li key={h.refKey} className="flex flex-col gap-1">
                <SourceChips keys={[h.refKey]} refs={refs} label="The rule to check" />
                <p className="text-sm">{HAND_CHECK[h.reason] ?? "Check it by hand."}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

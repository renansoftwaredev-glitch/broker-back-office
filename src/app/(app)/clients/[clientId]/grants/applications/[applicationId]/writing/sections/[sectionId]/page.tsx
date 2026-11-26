import { NotebookPen } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotesView } from "@/components/grants/writer/plan-notes";
import { SourceChips } from "@/components/grants/writer/source-chip";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { canManageBilling, getClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, formatMoney } from "@/lib/format";
import { type BudgetCategory, CATEGORY_LABELS } from "@/lib/grants/writer/budget/lines";
import { DOC_KIND_LABELS, GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import { plainText } from "@/lib/grants/search";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import { type SectionBody, SectionBodySchema } from "@/lib/grants/writer/draft/body";
import type { Flag } from "@/lib/grants/writer/draft/check";
import { diffBodies } from "@/lib/grants/writer/draft/diff";
import { getWriting, loadAiScope, loadBudget, loadPacket, loadResearchNote, loadVersionsOf, loadVersionTexts } from "@/lib/grants/writer/data";
import type { PlanNotes } from "@/lib/grants/writer/plan/notes";
import { type SourceView, sourceViews } from "@/lib/grants/writer/sources";
import { BACK_STAGES } from "@/lib/grants/writer/guide/steps";
import { researchChangedWords } from "@/lib/grants/writer/guide/words";
import { aiTextKept } from "@/lib/grants/writer/status";
import { positiveInt } from "@/lib/ids";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { WRITING_STAGES } from "@/lib/grants/guide/steps";
import { ResearchNote } from "../../research-note";
import { SendBack } from "../../stage-moves";
import { type NeedOption, SectionEditor, StartOver, TakeResearch, UnsavedChanges } from "./editor";
import { History } from "./history";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing/sections/[sectionId]">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId, sectionId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.sections.find((s) => s.id === positiveInt(sectionId))?.title ?? "");
  return { title: title ? `Section: ${title}` : "Section" };
}

// Global constraints, fixed words
const REVIEW_ONLY = "Write this section by hand. This funder's rule does not allow AI-written text.";
// Ruling T11-c: why a guided edit was refused, in plain words; the text stays as it was
const REFUSED: Readonly<Record<string, string>> = {
  fact_changed: "This edit changed or added a fact, so it was not saved. Your text is unchanged.",
  fact_added: "This edit changed or added a fact, so it was not saved. Your text is unchanged.",
  criterion_unanswered: "This edit left a criterion unanswered, so it was not saved. Your text is unchanged.",
  cite_lost: "This edit took a source away from a sentence, so it was not saved. Your text is unchanged.",
  gap_lost: "This edit took away a sentence that says information is needed, so it was not saved. Your text is unchanged.",
  sentence_lost: "This edit left out a sentence, so it was not saved. Your text is unchanged.",
};
const WRITE_ERROR: Readonly<Record<string, string>> = {
  scope_refused: "This section was not written: this funder's rule does not allow AI-written text, or it is not recorded yet. Write it by hand.",
  stale: "This section was not written: the research changed while it was being written. Ask again once the new research is taken.",
  changed: "This section changed while it was being written, so the new text was not saved. Ask again.",
  too_large: "This section was not written: the research for it is too large to send in one piece, so write it by hand.", // FW-f-d
};
const COULD_NOT = "Could not write this section. Try again, or write it by hand."; // spec §18
const UNIT: Readonly<Record<string, string>> = { words: "words", characters: "characters", pages: "pages" };
const TIPS = {
  limit: "The most this part may hold, as the funder's documents state it.",
  budget: "A guide, not a rule: the limit shared out by each criterion's points (equally when the funder gives none).",
  criteria: "What the funder's reviewers score. Each one should be answered somewhere in the application.",
};

const bodyOf = (raw: unknown): SectionBody => {
  const parsed = SectionBodySchema.safeParse(raw);
  return parsed.success ? parsed.data : { paragraphs: [] }; // stored bodies were checked on save
};
const flagsOf = (raw: unknown) => (Array.isArray(raw) ? raw : []) as Flag[];
const note = (children: ReactNode, tone: "warning" | "info" = "warning") => (
  <div role="note" className={`flex flex-col items-start gap-3 rounded-lg px-4 py-3 text-sm ${tone === "warning" ? "bg-warning-soft text-warning" : "bg-info-soft text-info"}`}>
    {children}
  </div>
);
const removed = (n: number) =>
  n === 1 ? "1 sentence was removed because it could not be traced to a source." : `${formatCount(n)} sentences were removed because they could not be traced to a source.`;

// The section page (grant writer Phase 4 Task 13, spec §10, §11, §18): one section's text sentence by sentence with its sources and flags,
// its counts against the funder's limit, the model actions where the funder's rule allows AI-written text, the plan notes beside it, and
// its history with compare and restore. Save is the one primary action (Take the new research while the research changed). Under a
// strict AI rule the review-only sentence shows and AI-drafted text is started over by hand (T10-c); text on earlier research is not
// current (T12-d). Gated as the Writing page: a section of an application the viewer does not reach is the house 404.
export default async function SectionPage({ params, searchParams }: Props) {
  const { clientId, applicationId, sectionId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  const index = found?.sections.findIndex((s) => s.id === parseId(sectionId)) ?? -1;
  if (!found?.proposal || !found.input || index < 0) notFound();
  const { app, proposal, input, sections, current } = found;
  const section = sections[index]!;
  const base = `/clients/${client.id}/grants/applications/${app.id}`;
  const writing = `${base}/writing`;
  const supabase = await createServerSupabase();
  const [packet, versions, scope, team, roles, currentBudget, { fresh, note: changed }] = await Promise.all([
    loadPacket(supabase, input.id),
    loadVersionsOf(supabase, app.workspace_id, section.id),
    loadAiScope(supabase, app.id),
    getClientTeam(client.id),
    getMemberRoles(),
    loadBudget(supabase, app.workspace_id, proposal.id),
    loadResearchNote(supabase, found, base),
  ]);
  const header = (
    <PageHeader
      back={{ href: writing, label: "Writing" }}
      title={section.title}
      intro="Write this section sentence by sentence. Each sentence keeps its sources, and one that cannot be traced to them is flagged."
      meta={<span>Section {index + 1} of {sections.length} · {section.required ? "Required" : "Optional"}</span>}
    />
  );
  if (!packet) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header}
        <EmptyState icon={NotebookPen} title="This research cannot be read">{CODE_MESSAGES.GR100}</EmptyState>
      </div>
    );
  }

  const version = section.current_version_id === null ? null : (current.get(section.current_version_id) ?? null);
  const body = bodyOf(version?.body);
  const full = scope.scope === "full_drafting";
  const drafting = app.stage === "drafting";
  const confirmed = proposal.plan_confirmed_at !== null;
  // delta review M1: the research is current as the Writing page reads it (inputCurrent): live research goes stale before newer is taken
  const proposalCurrent = fresh;
  const leftBehind = proposalCurrent && version !== null && version.input_id !== proposal.input_id; // T12-d: the take left this text behind
  const researchCurrent = proposalCurrent && !leftBehind;
  const locked = !full && (version?.ai_derived ?? false); // T10-c: only started over by hand
  const editable = drafting && confirmed && researchCurrent && !locked;
  const kept = aiTextKept(scope.rule); // M9: "for this funder", or "until the funder's AI rule is recorded"
  const planned = Object.values((section.word_budget ?? {}) as Record<string, number>).reduce((n, w) => n + w, 0); // M1

  // ruling T14-a (Task 15): the lines of the proposal's current budget are sources too, as budget:<line id> (the SQL check knows them)
  const lineRefs: Record<string, SourceView> = Object.fromEntries((currentBudget?.lines ?? []).map((l) => [`budget:${l.id}`, {
    key: `budget:${l.id}`, kind: "Budget line", usableFor: "fact" as const, cites: [], confirmed: null, note: "A line of this application's current budget.",
    label: `${CATEGORY_LABELS[l.category as BudgetCategory] ?? "Line"}, period ${l.period}: ${l.description}${l.amount_cents === null ? "" : ` (${formatMoney(l.amount_cents)})`}`,
  }]));
  const refs = { ...sourceViews(packet, client.timezone), ...lineRefs };
  const pickable = [...refsOf(packet).filter((r) => r.usableFor === "fact" || r.usableFor === "plan").map((r) => r.key), ...Object.keys(lineRefs)];
  const needs: NeedOption[] = [
    ...Object.entries(FACT_CATALOGUE).map(([key, f]) => ({ value: `fact:${key}`, label: `${f.label} (a fact to confirm)`, group: "Facts to confirm" })),
    ...GRANT_DOC_KINDS.map((kind) => ({ value: `doc:${kind}`, label: `${DOC_KIND_LABELS[kind]} (a document)`, group: "Documents" })),
    { value: "other", label: "Something else (say what in the question)", group: "Something else" },
  ];
  const limit = section.limit_kind && section.limit_value ? { kind: section.limit_kind, value: section.limit_value } : null;
  const notes = section.plan_notes as PlanNotes | null;
  const budget = Object.entries((section.word_budget ?? {}) as Record<string, number>);

  const sp = await searchParams;
  const pick = (raw: string | string[] | undefined) => versions.find((v) => v.version_no === positiveInt(param(raw))) ?? null;
  const [from, to] = [pick(sp.from), pick(sp.to)];
  const pair = from && to ? await loadVersionTexts(supabase, app.workspace_id, [from.id, to.id]) : null;
  const compared = from && to && pair
    ? { from: from.version_no, to: to.version_no, ops: diffBodies(bodyOf(pair.get(from.id)?.body), bodyOf(pair.get(to.id)?.body)) } : null;

  const capWords = canManageBilling(roles, client.agency_id)
    ? <>This month&apos;s AI limit is reached, so this section was not written. <AppLink href={`/clients/${client.id}/settings/connections`}>Raise the limit</AppLink></>
    : "This month's AI limit is reached. Ask an owner or admin.";
  const writeError = section.write_error === null ? null
    : section.write_error === "edit_refused" ? (REFUSED[section.write_error_reason ?? ""] ?? REFUSED.fact_changed)
    : section.write_error === "cap_reached" ? capWords
    : (WRITE_ERROR[section.write_error] ?? COULD_NOT);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header}
      <TestDataNote dataOrigin={input.data_origin} source="the grant research" />
      {/* fix wave FW-b: where the text can go back to drafting, the way back is here, with its note */}
      {!drafting && note(<>
        <p>The text can be changed only while the application is at drafting.</p>
        {BACK_STAGES.has(app.stage) && (app as Record<string, unknown>).prep_track !== "outside" && <SendBack clientId={client.id} applicationId={app.id} />}
      </>, "info")}
      {drafting && !confirmed && note(<>{CODE_MESSAGES.GR103} <AppLink href={`${writing}/plan`}>Open the plan</AppLink></>)}
      {/* fix round 1 (I1): AI-drafted text the take could not move (GR043, GR046) goes on only by starting over; taking again cannot help */}
      {/* Phase 5 bridge B6 (fix round 1, I6): research that changed says the Writing page's words and way; from the release on only B6-d's note */}
      {changed && <ResearchNote clientId={client.id} applicationId={app.id} note={changed} />}
      {leftBehind && WRITING_STAGES.includes(app.stage) && (locked
        ? note(<p>This section&apos;s AI-drafted text stayed on the earlier research: it cannot move to the new research {kept}. Start it over by hand to go on.</p>)
        : note(<><p>{researchChangedWords(app.stage)}</p>{drafting && <TakeResearch clientId={client.id} applicationId={app.id} />}</>))}
      {!full && note(
        <>
          <p>{scope.rule === "prohibited" || scope.rule === "no_substantial_ai" ? REVIEW_ONLY : CODE_MESSAGES.GR046}</p>
          {locked && <p>This section holds AI-drafted text, which cannot be kept {kept}. Start it over and write it by hand.</p>}
          {locked && drafting && confirmed && proposalCurrent && <StartOver clientId={client.id} sectionId={section.id} kept={kept} />}
        </>,
      )}
      {section.write_requested_at && note("This section is being written. It appears here when it is ready, and you are told.", "info")}
      {!section.write_requested_at && writeError && note(writeError)}
      {version && version.dropped > 0 && note(removed(version.dropped), "info")}

      {/* M8: Restore in the history waits while the editor has unsaved changes */}
      <UnsavedChanges>
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <Section id="text" title="Text">
          <SectionEditor clientId={client.id} sectionId={section.id} title={section.title} versionId={section.current_version_id} body={body}
            flags={flagsOf(version?.flags)} refs={refs} pickable={pickable} limit={limit} planned={planned} needs={needs} editable={editable}
            model={full && drafting && confirmed && researchCurrent ? { writing: section.write_requested_at !== null } : null} />
        </Section>
        <Section id="plan-notes" title="Plan notes">
          <p className="text-sm">
            <TermTip term="Limit" tip={TIPS.limit} />: {limit ? `${formatCount(limit.value)} ${UNIT[limit.kind]}` : "None applied in the plan."}
          </p>
          {budget.length > 0 && (
            <p className="meta">
              <TermTip term="Word budget" tip={TIPS.budget} />:{" "}
              {budget.map(([k, n]) => `${refs[k]?.label.split(":")[0] ?? "A criterion"}, about ${formatCount(n)} words`).join("; ")}.
            </p>
          )}
          {section.criterion_ref_keys.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="meta"><TermTip term="Criteria" tip={TIPS.criteria} /> it answers</p>
              <SourceChips keys={section.criterion_ref_keys} refs={refs} label={`Criteria of ${section.title}`} />
            </div>
          )}
          {notes ? <NotesView notes={notes} refs={refs} title={section.title} /> : <p className="meta">No notes yet. <AppLink href={`${writing}/plan`}>Write them on the plan</AppLink>.</p>}
        </Section>
      </div>

      {/* I2: nothing is restored while newer research waits to be taken (a left-behind section restores onto the new research, T12-a) */}
      <History clientId={client.id} versions={versions} currentId={section.current_version_id} timeZone={client.timezone}
        emails={new Map(team.map((m) => [m.userId, m.email]))} compared={compared} kept={kept}
        restore={drafting && confirmed && proposalCurrent ? (full ? "any" : "hand_written") : "none"} />
      </UnsavedChanges>
    </div>
  );
}

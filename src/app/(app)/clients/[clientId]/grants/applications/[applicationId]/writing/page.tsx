import { cn } from "cn";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Details, Section } from "@/components/contact-sections";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, formatCount, formatDateTime, humanize } from "@/lib/format";
import { getWorkspace } from "@/lib/grants/data";
import { WRITING_STAGES } from "@/lib/grants/guide/steps";
import { CHANGED_AFTER_RELEASE } from "@/lib/grants/guide/words";
import { plainText } from "@/lib/grants/search";
import { getWriting, loadWriterSnapshot, type Release } from "@/lib/grants/writer/data";
import { BACK_STAGES, sectionsLead, writerGuide } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";
import { type SectionStatus, sectionStatus } from "@/lib/grants/writer/status";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { WritingGuide } from "./guide";
import { TakeResearch } from "./sections/[sectionId]/editor";
import { SendBack, SendToReview } from "./stage-moves";
import { StartWriting } from "./start-writing";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Writing: ${title}` : "Writing" };
}

// What the funder's AI rule says and what it allows here (spec §7.1, §18): words only, naming no tool or vendor.
const AI_RULE: Readonly<Record<string, string>> = {
  prohibited: "The funder does not allow AI in the application.",
  no_substantial_ai: "The funder does not allow substantial AI-written text.",
  disclosure_required: "The funder allows AI help if the application says it was used.",
  disclosure_encouraged: "The funder allows AI help and asks applicants to say it was used.",
  allowed: "The funder allows AI help.",
  not_stated: "The funder's documents we read say nothing about AI.",
};
const AI_SCOPE: Readonly<Record<string, string>> = {
  full_drafting: "Here, sections can be drafted and edited with AI help, and staff check every sentence before approval.",
  strategy_outline_review_only: "Here, AI helps only with the plan and the review. The sections are written by hand.",
};
const LIMIT_UNIT: Readonly<Record<string, string>> = { words: "words", characters: "characters", pages: "pages" };
const CHANGED = WRITER_WORDS.researchChanged; // global constraints, fixed words

// Task 13 (spec §11): where each section stands (sectionStatus), as a chip of words and tone
const STATE_TONE: Readonly<Record<SectionStatus, ChipTone>> = { "Not started": "neutral", Draft: "info", Flagged: "warning", "Over limit": "danger", Done: "success" };
const NOT_RECORDED = "No AI rule is recorded for this funder yet."; // fix round 1 (M2): the live rule, not_stated

// Task 24 (spec §16.5): the sign-offs in words; a waiver says "Not reviewed by a grant professional" here and on the checklist
function signoffWords(release: Release | null, released: boolean, timeZone: string) {
  if (!release) return "None yet.";
  const day = (iso: string) => dayIn(iso, timeZone);
  const waiver = release.points.find((p) => p.by?.kind === "professional_waived")?.by;
  const open = release.points.filter((p) => p.by === null).length;
  const ticked = release.handChecks.filter((c) => c.by !== null).length;
  return [
    release.points.length === 0 ? "No point needs a grant professional."
      : waiver ? `${WRITER_WORDS.waived}: ${waiver.person_name} waived the review on ${day(waiver.recorded_at)}.`
      : open === 0 ? "A grant professional reviewed every point."
      : `${formatCount(open)} of ${formatCount(release.points.length)} points still need a grant professional's review or a waiver.`,
    release.handChecks.length === 0 ? "Nothing to check by hand." : `${formatCount(ticked)} of ${formatCount(release.handChecks.length)} items checked by hand.`,
    released && release.released ? `Released to the client on ${day(release.released.recorded_at)} by ${release.released.person_name}.` : null,
  ].filter(Boolean).join(" ");
}

// The Writing page (grant writer Phase 4 Task 7, spec §3, §18): the research the application is written from and its AI rule, the plan
// and its state, the sections (Task 13) with where each stands, the budget, the review and the sign-offs. Task 24 (spec §17): the writing
// guide at the top, steps 12 to 20, whose current step carries the page's one primary action: Start writing, the plan, the section to
// write or fix, the budget, the review, Send to internal review, the sign-offs and the release (on the Release page), or the way past what
// stops it (take the new research; send the text back to drafting). The text can be sent back to drafting from internal review or client
// review. Test data says so (TestDataNote). Checked in the house order: a funding client, the grant desk on its plan, an application the
// viewer reaches (row-level security on its workspace), else the house 404.
export default async function WritingPage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const workspace = await getWorkspace(found.app.workspace_id);
  if (!workspace) notFound();
  const { app, opportunity, proposal, input, sections, current } = found;
  const supabase = await createServerSupabase();
  const base = `/clients/${client.id}/grants/applications/${app.id}`;
  // fix round 1 (M2): the rule as the section page reads it; Task 15: the budget's status; Task 18: the latest round's status
  const { snapshot, ai, budget, review, release } = await loadWriterSnapshot(supabase, found, base, client.timezone);
  const openOf = (severity: string) => review?.open.filter((f) => f.severity === severity).length ?? 0;
  const openWords = [openOf("critical") && `${formatCount(openOf("critical"))} critical`, openOf("major") && `${formatCount(openOf("major"))} major`,
                     openOf("human_judgement") && `${formatCount(openOf("human_judgement"))} for a person to judge`].filter(Boolean).join(", ");
  const writing = `${base}/writing`;
  const planHref = `${writing}/plan`;
  const sectionHref = (id: number) => `${writing}/sections/${id}`;
  const grant = plainText(opportunity?.title ?? "") || "this grant";
  const canStart = proposal === null && snapshot.input !== null && app.stage === "strategy_approval"; // Task 27: a live one's research waits in Phase 3
  const confirmed = proposal?.plan_confirmed_at ?? null;

  let who = "";
  if (proposal?.plan_confirmed_by) {
    const team = await getClientTeam(client.id);
    who = team.find((m) => m.userId === proposal.plan_confirmed_by)?.email ?? "a former team member";
  }
  // Task 13 (the Flow): the next step names the first flagged section (AI-drafted text to start over by hand, text on earlier research, a
  // flag, a gap), then one over its limit, then one not written yet, then a draft to check
  const states = sections.map((s) => ({
    s,
    ...sectionStatus(s.current_version_id === null ? undefined : current.get(s.current_version_id),
      { inputId: proposal?.input_id ?? 0, aiAllowed: ai?.scope === "full_drafting" }, s),
  }));
  const target = states.find((x) => x.status === "Flagged") ?? states.find((x) => x.status === "Over limit")
    ?? states.find((x) => x.status === "Not started") ?? states.find((x) => x.status === "Draft");
  const link = (s: { id: number; title: string }) => <AppLink href={sectionHref(s.id)}>{s.title}</AppLink>;
  const writingNext = !target ? "Every section has text with nothing flagged. The budget comes next."
    : target.locked ? <>Start {link(target.s)} over by hand.</>
    : target.reason === "earlier_research" ? <>Open {link(target.s)} and take the new research.</>
    : target.reason === "flags" ? <>Fix the flagged sentences in {link(target.s)}.</>
    : target.reason === "gap" ? <>Fill in the information needed in {link(target.s)}.</>
    : target.status === "Over limit" ? <>Shorten {link(target.s)} to the funder&apos;s limit.</>
    : target.status === "Draft" ? <>Check the draft of {link(target.s)}, sentence by sentence.</>
    : "Write each section.";
  // Task 24: the guide, and its current step's action as the page's one primary action (a control of this page, or a link)
  const steps = writerGuide(snapshot);
  // fix round 1 (I1): the per-section next step only while the plan and the sections lead the guide, so the two never disagree
  const next = !sectionsLead(steps) ? null
    : canStart ? "Start writing." : !proposal ? null : sections.length === 0 ? "Make the application plan." : confirmed ? writingNext : "Check the plan and confirm it.";
  const action = steps.find((s) => s.state === "current")?.action ?? null;
  const here = action?.href.startsWith(`${writing}#`) ? action.href.slice(writing.length + 1) : null;
  const own = here === "start" ? <StartWriting clientId={client.id} applicationId={app.id} plan={planHref} />
    : here === "take-research" ? <TakeResearch clientId={client.id} applicationId={app.id} />
    : here === "send-to-review" ? <SendToReview clientId={client.id} applicationId={app.id} />
    : here === "send-back" ? <SendBack clientId={client.id} applicationId={app.id} />
    : null;
  // a control of this page carries its fragment as its id, so a link to it from another page (the Release page) lands on it
  const control = !action ? null : own ? <div id={here!} className="scroll-mt-24">{own}</div>
    : <Link href={action.href} className={cn(buttonVariants(), "h-auto min-h-9 max-w-full py-1.5 text-left whitespace-normal")}>{action.label}</Link>; // a section's whole title wraps on a phone
  // otherwise the way back to drafting sits under the steps, closed, wherever the text can go back
  const sendBack = here !== "send-back" && BACK_STAGES.has(app.stage) && proposal !== null && !snapshot.outside;
  const released = steps.find((s) => s.n === 19)?.state === "done";
  // Phase 5 bridge B6: what the research note says: while it is written, what comes first (B6-c); after the release, only that a fact changed (B6-d)
  const changed = !input || snapshot.input?.current ? null
    : WRITING_STAGES.includes(app.stage) ? (snapshot.blocked ? WRITER_WORDS.held[snapshot.blocked.block] : CHANGED)
    : snapshot.changedAfterRelease ? CHANGED_AFTER_RELEASE[app.stage as keyof typeof CHANGED_AFTER_RELEASE] : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Application" }}
        title="Writing"
        intro={`Write ${workspace.company}'s application for ${grant} from the approved research, one section at a time.`}
        meta={<span>Stage: {humanize(app.stage)}</span>}
      />
      {input && <TestDataNote dataOrigin={input.data_origin} source="the grant research" />}
      <WritingGuide steps={steps} control={control}
        after={sendBack && (
          <div id="send-back" className="scroll-mt-24 border-t pt-3">
            <SendBack clientId={client.id} applicationId={app.id} />
          </div>
        )} />

      {(proposal || canStart) && (
        <>
          <Section id="research" title="Research and AI rule">
            {input && (
              <p className="text-sm">
                The research was taken on {dayIn(input.taken_at, client.timezone)}.{" "}
                {snapshot.input?.current ? "It is the latest research for this application." : null}
              </p>
            )}
            {!input && <p className="text-sm">The research is taken from the application when you start writing.</p>}
            {changed && (
              <p role="note" className="rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
                {changed}
                {snapshot.changedAfterRelease && <>{" "}
                  {app.stage === "client_review" ? <AppLink href="#send-back">Send back to drafting</AppLink> : <AppLink href={`${base}#ops-versions`}>Open the versions</AppLink>}
                </>}
              </p>
            )}
            {input && ai && (
              <p className="max-w-[70ch] text-sm">
                <TermTip term="AI rule" tip="What the funder's documents say about using AI to write an application. It decides what may be done here." />:{" "}
                {ai.rule === "not_stated" ? NOT_RECORDED : (AI_RULE[ai.rule] ?? NOT_RECORDED)} {AI_SCOPE[ai.scope] ?? AI_SCOPE.strategy_outline_review_only}
                {ai.rule !== input.ai_rule && <> When the research was taken: {AI_RULE[input.ai_rule] ?? AI_RULE.not_stated}</>}
              </p>
            )}
          </Section>

          <Section id="plan" title="Application plan">
            <p className="text-sm">
              {!proposal ? "Start writing to make the plan from the funder's own instructions and criteria."
                : sections.length === 0 ? "No plan yet."
                : confirmed ? `${formatCount(sections.length)} sections. Confirmed on ${formatDateTime(confirmed, client.timezone)} by ${who}.`
                : `${formatCount(sections.length)} sections. Not confirmed yet.`}
            </p>
            {next && <p className="text-sm font-medium">Next step: {next}</p>}
            {proposal && confirmed && <p className="text-sm"><AppLink href={planHref}>Open the plan</AppLink></p>}
          </Section>

          {sections.length > 0 && (
            <Section id="sections" title="Sections">
              <ul className="flex flex-col">
                {states.map(({ s, status, reason, locked, flags, gap }) => {
                  const words = s.current_version_id === null ? 0 : (current.get(s.current_version_id)?.word_count ?? 0);
                  return (
                    <li key={s.id} className="flex min-w-0 items-start justify-between gap-3 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <AppLink href={sectionHref(s.id)} className="font-medium [overflow-wrap:anywhere]">{s.title}</AppLink>
                        <p className="meta">
                          {[s.required ? null : "Optional",
                            s.limit_kind && s.limit_value ? `Up to ${formatCount(s.limit_value)} ${LIMIT_UNIT[s.limit_kind]}` : null,
                            status === "Not started" ? "Not written yet." : `${formatCount(words)} words`,
                            reason === "earlier_research" ? (locked ? "On the earlier research: start it over by hand" : "On the earlier research: take the new research")
                              : locked ? "AI-drafted text: start it over by hand" : null,
                            flags > 0 ? `${formatCount(flags)} ${flags === 1 ? "flag" : "flags"}` : null,
                            gap ? "Information needed" : null,
                            s.write_requested_at ? "Being written" : null].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <Chip tone={STATE_TONE[status]} dot>{status}</Chip>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {proposal && (
            <Section id="later" title="Budget, review and sign-offs">
              <Details items={[
                ["Budget", <>
                  {!budget ? "Not started. " : budget.budget.status === "confirmed" && budget.budget.confirmed_at
                    ? `Confirmed on ${formatDateTime(budget.budget.confirmed_at, client.timezone)}. `
                    : `Draft, ${formatCount(budget.lines.length)} ${budget.lines.length === 1 ? "line" : "lines"}. `}
                  <AppLink href={`${writing}/budget`}>Open the budget</AppLink>
                </>],
                ["Review", <>
                  {!review ? "Not reviewed yet. "
                    : review.status === "running" ? `Round ${review.roundNo} is running. `
                    : review.status === "failed" ? `Round ${review.roundNo} was not finished. `
                    : openWords ? `Round ${review.roundNo} done. Open: ${openWords}. `
                    : `Round ${review.roundNo} done. No critical, major or person-to-judge finding is open. `}
                  <AppLink href={`${writing}/review`}>Open the review</AppLink>
                </>],
                ["Sign-offs", <>{signoffWords(release, released, client.timezone)}{" "}
                  <AppLink href={`${writing}/approve#points-heading`}>Open the sign-offs</AppLink></>],
                // Task 22: the draft files and, once released, the client package
                ["Files", <>Draft files for your team, and the client package once it is released. <AppLink href={`${writing}/approve`}>Open the files</AppLink></>]]} />
            </Section>
          )}
        </>
      )}
    </div>
  );
}

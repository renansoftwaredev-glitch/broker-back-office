import { ClipboardCheck } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { SourceChips } from "@/components/grants/writer/source-chip";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { AI_OFF_WORDS, JOB_OFF_WORDS } from "@/lib/ai/activity-words";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, formatDateTime } from "@/lib/format";
import { plainText } from "@/lib/grants/search";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";
import { SectionBodySchema } from "@/lib/grants/writer/draft/body";
import { getWriting, loadAiScope, loadPacket, loadReviews, loadVersionTexts } from "@/lib/grants/writer/data";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";
import { NO_GAIN_ADVICE, noGainStreak, REVIEW_NO_GAIN_ROUNDS } from "@/lib/grants/writer/review/loop";
import { SCORE_RULE, scoreLine, scoreSentence } from "@/lib/grants/writer/review/score";
import { sourceViews } from "@/lib/grants/writer/sources";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { TakeResearch } from "../sections/[sectionId]/editor";
import { SendBack } from "../stage-moves";
import { FindingActions, RequestReview } from "./findings";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing/review">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Review: ${title}` : "Review" };
}

// Global constraints and spec §13.3, §18: fixed words
const CHANGED = "The research changed. Take the new research to go on.";
const NOT_NOW = "A review runs only while the application is at drafting or internal review, on the platform.";
// final merge fix round 1 (ruling M-g): a round an AI switch stopped, in the words that name the switch and who turns it back on
const AI_OFF: Readonly<Record<string, string>> = { AI_OFF: AI_OFF_WORDS, ...JOB_OFF_WORDS };
const RUNNING = "A review is running. Its findings appear here when it is done, and you are told.";
const LEVEL: Readonly<Record<string, { words: string; tone: ChipTone }>> = {
  meets: { words: "Meets", tone: "success" },
  partly: { words: "Partly meets", tone: "warning" },
  does_not_meet: { words: "Does not meet", tone: "danger" },
  cannot_judge: { words: "Not judged", tone: "neutral" },
};
const SEVERITIES: readonly { key: string; term: string; tone: ChipTone; tip: string }[] = [
  { key: "critical", term: "Critical", tone: "danger", tip: "Blocks release to the client until it is fixed, or an owner or admin rejects it with a note." },
  { key: "major", term: "Major", tone: "warning", tip: "A weakness a funder's reviewer could mark down. Fix it, or reject it with a note saying why it does not apply." },
  { key: "minor", term: "Minor", tone: "neutral", tip: "A small improvement. It blocks nothing." },
  { key: "human_judgement", term: "For a person to judge", tone: "info", tip: "Only a person can decide this. Read it, then note what you decided; each one needs a note before release." },
];
// fix round 1 (M8): a finding's controls name its severity and kind, so two findings on one sentence are told apart
const SEVERITY_NAME: Readonly<Record<string, string>> = {
  critical: "critical finding", major: "major finding", minor: "minor finding", human_judgement: "finding for a person to judge",
};
const KIND: Readonly<Record<string, string>> = {
  unmet_requirement: "Requirement not met", limit: "Limit", unsupported_claim: "Claim without support", missing_evidence: "Missing evidence",
  weak_evidence: "Weak evidence", alignment: "Fit with the criterion", clarity: "Clarity", consistency: "Consistency", budget: "Budget", compliance: "Compliance",
};
const TIPS = {
  compliance: "Checked by code, not by the reviewer: required sections, limits, attachments, registrations, the deadline and any AI-use disclosure.",
  notJudged: "The reviewer could not judge it from the text. Its points count in neither the points assessed nor the possible points.",
};
const note = (children: ReactNode, tone: "warning" | "info" = "warning") => (
  <div role="note" className={`flex flex-col items-start gap-3 rounded-lg px-4 py-3 text-sm ${tone === "warning" ? "bg-warning-soft text-warning" : "bg-info-soft text-info"}`}>
    {children}
  </div>
);
const sentencesOf = (raw: unknown) => {
  const parsed = SectionBodySchema.safeParse(raw);
  return parsed.success ? parsed.data.paragraphs.flatMap((p) => p.sentences) : []; // stored bodies were checked on save
};

// The Review page (grant writer Phase 4 Task 18, spec §13, §18): the rounds; for the newest finished round the internal practice score in
// its fixed sentence (or the no-rubric sentence), each criterion's result, and the findings grouped by severity, each with Fix (opens the
// section at the sentence), Mark fixed, Reject or Note, and, where the funder's rule allows AI-written text, "Use this wording"; the
// no-gain advice after rounds that brought no gain (spec §13.5). "Ask for a review" is the one primary action. Gated as the Writing page:
// an application the viewer does not reach is the house 404.
export default async function ReviewPage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const { app, proposal, input, sections, current } = found;
  const writing = `/clients/${client.id}/grants/applications/${app.id}/writing`;
  const intro = "A separate reviewer reads the draft the way the funder's reviewers will. People decide what to do with each finding.";
  if (!proposal || !input) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader back={{ href: writing, label: "Writing" }} title="Review" intro={intro} />
        <EmptyState icon={ClipboardCheck} title="Writing has not started">Writing starts after the strategy brief is approved as Proceed.</EmptyState>
      </div>
    );
  }

  const supabase = await createServerSupabase();
  const [packet, reviews, scope, roles, team, fresh] = await Promise.all([
    loadPacket(supabase, proposal.input_id), loadReviews(supabase, app.workspace_id, proposal.id), loadAiScope(supabase, app.id), getMemberRoles(), getClientTeam(client.id),
    inputCurrent(supabase, input),
  ]);
  const { rounds, shown, results, findings } = reviews;
  const latest = rounds[0] ?? null;
  const header = (actions?: ReactNode) => (
    <PageHeader back={{ href: writing, label: "Writing" }} title="Review" intro={intro} actions={actions}
      meta={shown?.done_at && <span>Round {shown.round_no} · Done on {formatDateTime(shown.done_at, client.timezone)}</span>} />
  );
  if (!packet) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header()}
        <EmptyState icon={ClipboardCheck} title="This research cannot be read">{CODE_MESSAGES.GR100}</EmptyState>
      </div>
    );
  }

  // the shown round's text (sentence numbers and words as reviewed) and the versions findings were fixed by; its criteria's labels come
  // from the research it was on
  const [texts, roundPacket] = shown ? await Promise.all([
    loadVersionTexts(supabase, app.workspace_id, [...shown.version_ids, ...findings.flatMap((f) => f.fixed_version_id ?? [])]),
    shown.input_id === proposal.input_id ? packet : loadPacket(supabase, shown.input_id),
  ]) : [new Map<number, never>(), null];
  const refs = sourceViews(roundPacket ?? packet, client.timezone);
  const reviewedOf = new Map(shown ? [...texts.values()].filter((v) => shown.version_ids.includes(v.id)).map((v) => [v.section_id, v]) : []);
  const emails = new Map(team.map((m) => [m.userId, m.email]));

  const canReview = app.stage === "drafting" || app.stage === "internal_review";
  // delta review M1: the research is current as the Writing page reads it (inputCurrent): live research goes stale before newer is taken
  const researchCurrent = fresh;
  const drafting = app.stage === "drafting";
  const running = latest?.status === "running";
  const anyText = sections.some((s) => s.current_version_id !== null && sentencesOf(current.get(s.current_version_id)?.body).length > 0);
  // fix wave FW-e M3: a plan confirmed again since the round (other titles, order or sections) is a change too
  const changed = shown !== null && (sections.some((s) => s.current_version_id !== null && !shown.version_ids.includes(s.current_version_id))
    || shown.plan_hash !== proposal.plan_hash);
  const streak = noGainStreak(rounds.filter((r) => r.status === "done").toReversed()
    .map((r) => ({ openCriticalMajor: r.open_critical_major ?? 0, points: r.points })));
  const advice = streak >= REVIEW_NO_GAIN_ROUNDS ? NO_GAIN_ADVICE : null;
  const rubric = (roundPacket ?? packet).packet.rubric; // fix round 1 (M2): the shown round's own research, else the current one
  const score = scoreLine(rubric, shown && { points: shown.points, possible: shown.points_possible, notJudged: shown.not_judged_points });

  const open = findings.filter((f) => f.status === "open");
  const openOf = (severity: string) => open.filter((f) => f.severity === severity).length;
  // fix wave round 1 (I1): the reviewer's findings are fixed in the text; the compliance pass's critical ones outside it (a document, the
  // funder's word)
  const reviewerOf = (severity: string) => open.filter((f) => f.severity === severity && f.origin !== "code").length;
  // the Flow: the next step, from what blocks first
  const next = !canReview ? "None here until the application is back at drafting or internal review."
    : !researchCurrent ? (drafting ? "Take the new research." : "Send the text back to drafting, then take the new research.")
    : running ? `Wait for round ${latest.round_no} to finish. You are told when it is done.`
    : !anyText ? "Write a section before asking for a review. A section with no words is not reviewed."
    : !shown ? "Ask for a review of the current text."
    : openOf("critical") > 0 && app.stage === "internal_review" && reviewerOf("critical") === 0 ? WRITER_WORDS.codeCriticalWays
    : openOf("critical") > 0 ? "Resolve the critical findings: fix each one, or ask an owner or admin to reject it with a note."
    : openOf("major") > 0 ? "Fix the major findings, or reject each with a note saying why it does not apply."
    : openOf("human_judgement") > 0 ? "Read each finding for a person to judge, and note what you decided."
    : changed ? "Ask for a new review of the changed text."
    : "No critical, major or person-to-judge finding is open, and the text is the one reviewed. The sign-offs come next.";

  const capWords = canManageBilling(roles, client.agency_id)
    ? <>This month&apos;s AI limit is reached, so round {latest?.round_no} was not finished. <AppLink href={`/clients/${client.id}/settings/connections`}>Raise the limit</AppLink></>
    : `This month's AI limit is reached, so round ${latest?.round_no} was not finished. Ask an owner or admin.`;
  const failed = latest?.status !== "failed" ? null
    : latest.error === "cap_reached" ? capWords : latest.error === "stale" ? CHANGED
    : latest.error === "input_too_large" // FW-f-d
      ? `Round ${latest.round_no} was not finished: the research and text for one criterion are too large to send in one piece, so a person should judge that criterion by reading it.`
    : `Round ${latest.round_no} could not be finished. ${AI_OFF[latest.error ?? ""] ?? "Ask for a new review."}`;

  const titleOf = (id: number | null) => sections.find((s) => s.id === id)?.title ?? "A section";
  // where a finding points: its section and the sentence it names, numbered and worded as reviewed
  const where = (f: (typeof findings)[number]) => {
    if (f.section_id === null) return { words: "The whole application", sentence: null, label: "the whole application" };
    const all = sentencesOf(reviewedOf.get(f.section_id)?.body);
    const i = f.sentence_ids.length > 0 ? all.findIndex((s) => s.id === f.sentence_ids[0]) : -1;
    const title = titleOf(f.section_id);
    return i < 0 ? { words: title, sentence: null, label: title }
      : { words: `${title}, sentence ${i + 1}`, sentence: all[i]!.text, label: `sentence ${i + 1} of ${title}` };
  };
  // the section's version saved after the review, which may mark a finding fixed (null when none is newer than the one reviewed)
  const fixVersion = (sectionId: number | null) => {
    const section = sections.find((s) => s.id === sectionId);
    const now = section?.current_version_id == null ? undefined : current.get(section.current_version_id);
    return now && now.version_no > (reviewedOf.get(section!.id)?.version_no ?? 0) ? now.id : null;
  };
  const wordingAllowed = (f: (typeof findings)[number]) => {
    const section = sections.find((s) => s.id === f.section_id);
    return scope.scope === "full_drafting" && shown?.scope === "full_drafting" && app.stage === "drafting" && researchCurrent && f.suggested_text !== null
      && f.sentence_ids.length === 1 && section?.current_version_id != null && shown.version_ids.includes(section.current_version_id);
  };
  const by = (id: string | null, at: string | null) => [id ? `by ${emails.get(id) ?? "a former team member"}` : null, at ? `on ${formatDateTime(at, client.timezone)}` : null].filter(Boolean).join(" ");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* fix round 1 (M5): no money question while no section has words; the next step says why */}
      {header(canReview && researchCurrent && !running && anyText ? <RequestReview clientId={client.id} applicationId={app.id} advice={advice} /> : undefined)}
      <TestDataNote dataOrigin={input.data_origin} source="the grant research" />
      {!canReview && note(NOT_NOW, "info")}
      {/* delta review M1: the way on, as the writing guide gives it: take the new research at drafting, else send the text back first */}
      {canReview && !researchCurrent && note(<>
        <p>{CHANGED}</p>
        {drafting ? <TakeResearch clientId={client.id} applicationId={app.id} /> : <AppLink href={`${writing}#send-back`}>{WRITER_WORDS.actions.sendBack}</AppLink>}
      </>)}
      {running && note(RUNNING, "info")}
      {failed && note(<p>{failed}</p>)}
      {advice && !running && note(advice)}
      {changed && !running && note(`The text changed since round ${shown.round_no}. Its findings stay below; ask for a new review to check the current text.`, "info")}
      {/* fix wave FW-b: at internal review a reviewer's finding is fixed in the text, which changes only at drafting; the way back is here,
          with its note (fix wave round 1, I1: the reviewer's only) */}
      {app.stage === "internal_review" && (app as Record<string, unknown>).prep_track !== "outside" && reviewerOf("critical") + reviewerOf("major") > 0 && note(
        <>
          <p>{WRITER_WORDS.toDrafting}</p>
          <SendBack clientId={client.id} applicationId={app.id} />
        </>, "info")}

      <Section id="status" title="Where it stands">
        <p className="text-sm font-medium">Next step: {next}</p>
        {score && <p className="max-w-[70ch] text-sm">{score}</p>}
        {rubric.published && shown?.points !== null && shown?.points !== undefined && (
          <p className="meta max-w-[70ch]">
            {SCORE_RULE} One <TermTip term="not judged" tip={TIPS.notJudged} /> counts in neither.
          </p>
        )}
      </Section>

      {!shown ? (
        !running && <EmptyState icon={ClipboardCheck} title="Not reviewed yet.">The findings of each review appear here, grouped by how much they matter.</EmptyState>
      ) : (
        <>
          <Section id="criteria" title={rubric.published ? "Criteria" : "Sections judged"}>
            <ul className="flex min-w-0 flex-col">
              {results.map((r) => {
                const level = LEVEL[r.level ?? "cannot_judge"] ?? LEVEL.cannot_judge!; // a finished round has every level
                const label = r.criterion_ref_key === null ? titleOf(r.section_id) : (refs[r.criterion_ref_key]?.label ?? "A criterion of the research");
                return (
                  <li key={r.id} className="flex min-w-0 flex-col gap-1 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
                    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                      <p className="min-w-0 font-medium [overflow-wrap:anywhere] sm:flex-1">{label}</p>
                      <div className="flex shrink-0 items-center gap-2 text-sm tabular-nums">
                        {r.weight_points !== null && (
                          <span>{r.level === "cannot_judge" ? `${formatCount(r.weight_points)} points, not judged` : `${formatCount(r.points ?? 0)} of ${formatCount(r.weight_points)} points`}</span>
                        )}
                        <Chip tone={level.tone}>{level.words}</Chip>
                      </div>
                    </div>
                    {r.reason && <p className="max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{r.reason}</p>}
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section id="findings" title="Findings">
            {findings.length === 0 && <p className="text-sm">This round found nothing to change.</p>}
            {SEVERITIES.map(({ key, term, tip, tone }) => {
              const group = findings.filter((f) => f.severity === key).toSorted((a, b) => Number(a.status !== "open") - Number(b.status !== "open"));
              if (group.length === 0) return null;
              const openHere = group.filter((f) => f.status === "open").length;
              return (
                <div key={key} className="flex min-w-0 flex-col gap-2 border-t pt-4 first-of-type:border-t-0 first-of-type:pt-0">
                  <h3 className="flex items-center gap-2 text-sm">
                    <TermTip term={term} tip={tip} tone={tone} /> <span className="text-muted-foreground">{openHere === 0 ? "None open" : `${formatCount(openHere)} open`}</span>
                  </h3>
                  <ul className="flex min-w-0 flex-col">
                    {group.map((f) => {
                      const at = where(f);
                      const judge = f.severity === "human_judgement";
                      const fixId = judge ? null : fixVersion(f.section_id);
                      const fixedNo = f.fixed_version_id === null ? null : texts.get(f.fixed_version_id)?.version_no;
                      return (
                        <li key={f.id} className="flex min-w-0 flex-col gap-2 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            {!(f.origin === "code" && f.kind === "compliance") && <Chip>{KIND[f.kind] ?? "Finding"}</Chip>}
                            {f.origin === "code" ? <TermTip term="Compliance check" tip={TIPS.compliance} tone="neutral" /> : <Chip>Reviewer</Chip>}
                            {f.status === "fixed" && <Chip tone="success">Fixed</Chip>}
                            {f.status === "rejected" && <Chip>Rejected</Chip>}
                            {f.status === "noted" && <Chip tone="info">Noted</Chip>}
                          </div>
                          <p className="max-w-[70ch] font-medium [overflow-wrap:anywhere]">{f.text}</p>
                          <p className="max-w-[70ch] text-sm [overflow-wrap:anywhere]">What to change: {f.advice}</p>
                          <p className="meta max-w-[70ch] [overflow-wrap:anywhere]">
                            {at.words}{at.sentence && <>: <q>{at.sentence}</q></>}
                          </p>
                          {f.evidence_ref_keys.length > 0 && <SourceChips keys={f.evidence_ref_keys} refs={refs} label={`Sources of the finding on ${at.label}`} />}
                          {f.status === "open" && wordingAllowed(f) && (
                            <blockquote className="max-w-[70ch] border-l border-foreground/20 pl-3 text-sm [overflow-wrap:anywhere]">
                              <span className="meta">Suggested wording: </span>“{f.suggested_text}”
                            </blockquote>
                          )}
                          {f.status !== "open" ? (
                            <p className="max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">
                              {f.status === "fixed" ? `Fixed${fixedNo ? ` by version ${fixedNo}` : ""}` : f.status === "rejected" ? "Rejected" : "Noted"} {by(f.status_by, f.status_at)}.
                              {f.status_note && <> {f.status_note}</>}
                            </p>
                          ) : canReview && (
                            <FindingActions clientId={client.id} findingId={f.id} fixVersionId={fixId} judge={judge} wording={wordingAllowed(f)}
                              label={`${at.label}: ${SEVERITY_NAME[f.severity] ?? "finding"}, ${(KIND[f.kind] ?? "finding").toLowerCase()}`}
                              fixHref={f.section_id === null ? null : `${writing}/sections/${f.section_id}${f.sentence_ids.length > 0 ? `#sentence-${f.sentence_ids[0]}` : ""}`}
                              hint={[f.section_id === null && !judge ? "The next review checks this again." : null,
                                     f.section_id !== null && !judge && fixId === null ? "Fix it in the section, then mark it fixed here." : null,
                                     f.severity === "critical" ? "Only an owner or admin can reject a critical finding." : null].filter(Boolean).join(" ") || null} />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </Section>
        </>
      )}

      {rounds.length > 0 && (
        <Section id="rounds" title="Rounds">
          <ul className="flex min-w-0 flex-col">
            {rounds.map((r) => (
              <li key={r.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <p className="font-medium">Round {r.round_no}{r.id === shown?.id && <span className="meta font-normal"> · shown above</span>}</p>
                <p className="meta tabular-nums">
                  {r.status === "running" ? `Running, asked on ${formatDateTime(r.created_at, client.timezone)}`
                    : r.status === "failed" ? `Not finished, asked on ${formatDateTime(r.created_at, client.timezone)}`
                    : [r.done_at && `Done on ${formatDateTime(r.done_at, client.timezone)}`,
                       `${formatCount(r.open_critical_major ?? 0)} critical and major findings open when done`].filter(Boolean).join(" · ")}
                </p>
                {/* fix round 1 (M1): a round's score only ever in its fixed sentence */}
                {r.points !== null && r.points_possible !== null && r.not_judged_points !== null && (
                  <p className="basis-full max-w-[70ch] text-sm">{scoreSentence({ points: r.points, possible: r.points_possible, notJudged: r.not_judged_points })}</p>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

import { cn } from "cn";
import { FileText, FlaskConical } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, formatCount, formatDateTime, humanize } from "@/lib/format";
import { plainText } from "@/lib/grants/search";
import { getWorkspace } from "@/lib/grants/data";
import { releasedPackageOf } from "@/lib/grants/ops/snapshot";
import { releasedVersionWords } from "@/lib/grants/ops/words";
import { getWriting, loadWriterSnapshot, type Release } from "@/lib/grants/writer/data";
import { checklistBlocks, OPENING } from "@/lib/grants/writer/export/checklist";
import { failureWords, integrityReport } from "@/lib/grants/writer/export/integrity";
import { TEST_MARK } from "@/lib/grants/writer/export/package";
import { writerGuide } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { CopyList, ReleaseForm, SignoffForm } from "./approvals";
import { DownloadFile, MakeDraft } from "./files";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing/approve">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Release and files: ${title}` : "Release and files" };
}

// ruling T22-d: from drafting onward, at any later stage (spec §15.1), as grant_export_create allows
const DRAFT_STAGES = new Set(["drafting", "internal_review", "client_review", "ready_to_submit", "submitted", "awarded", "declined", "withdrawn"]);
const SIGNOFF_STAGES = new Set(["drafting", "internal_review"]); // grant_writer_signoff_add's
const NOT_NOW = "A draft file can be made once writing has started, on the platform.";
const TIPS = {
  draft: "For your team only. Every page says \"Draft, not for submission\", each sentence shows its sources, and text still to fill in is highlighted.",
  package: "The files the client reviews, signs and submits: the narrative and budget in DOCX and PDF, a checklist and the evidence index. Made once and kept as it is.",
  professional: "A person who has prepared or reviewed grant applications before, such as a grant writer or a grant consultant. They need not work for your agency.",
  point: "Something about this application that the platform says a grant professional should read, set from the funder's rules and this application, never by hand.",
  handCheck: "A rule of the funder's that the platform cannot check itself, such as a page count in the funder's own form. A person checks it and ticks it here.",
};
const PURPOSE: Readonly<Record<string, string>> = { internal_draft: "Draft", client_package: "Client package" };
// GR100's words around the page they name (Phase 3's Strategy page, /applications/[applicationId]/strategy, its Task 37), kept word for word
const STRATEGY = "Open the Strategy page";
const gr100 = CODE_MESSAGES.GR100!.split(STRATEGY) as [string, string];
const BOUND = "A sign-off counts for the text, the budget and the plan as they are now. If any of them changes, record it again."; // FW-e M3: the plan too
const NOT_RELEASED = "Package made here, not released"; // fix wave FW-e M7: stored by a release whose move was then refused
// fix wave FW-c: staff see who records the review and the waiver
const STAFF_POINTS = "An owner or admin records the grant professional's review, or waives it.";

const note = (children: ReactNode, tone: "info" | "warning" = "info") => (
  <p role="note" className={`max-w-[70ch] rounded-lg px-4 py-3 text-sm ${tone === "info" ? "bg-info-soft text-info" : "bg-warning-soft text-warning"}`}>{children}</p>
);
// who signed and when, in words
type By = NonNullable<Release["points"][number]["by"]>;
const signed = (by: By, timeZone: string) =>
  `${by.kind === "professional_waived" ? "Waived" : by.kind === "hand_checks_done" ? "Checked" : "Reviewed"} by ${by.person_name}, ${by.person_role}, on ${dayIn(by.recorded_at, timeZone)}`;
const asItem = ({ key, words }: { key: string; words: string }) => ({ key, words }); // a checkbox to tick, nothing signed shown
const toneOf = (by: By) => (by.kind === "professional_waived" ? "warning" as const : "success" as const); // a waiver is not a review

// The Release and files page (grant writer Phase 4 Tasks 22 and 24, spec §15, §16, §17 steps 17 to 19, §18): the professional points with a
// grant professional's review or an owner's or admin's waiver, the "Check by hand" items, the "What to check before you approve" list to
// copy for the client, the checks a client package of the current text would fail now (integrityReport, in plain words, each character the
// PDF cannot show with its code point), "Release to the client" (owners and admins, at internal review, live data only: test data shows
// GR102's words), then the files section: make an internal draft and download every file made so far. The form of the writing guide's
// current step is the page's one primary action; with none here, Make a draft file is. Gated as the Writing page: an application the
// viewer does not reach is the house 404.
export default async function ApprovePage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const roles = await getMemberRoles();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(roles, client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const { app, proposal, input } = found;
  const base = `/clients/${client.id}/grants/applications/${app.id}`;
  const writing = `${base}/writing`;
  const header = (
    <PageHeader back={{ href: writing, label: "Writing" }} title="Release and files" meta={<span>Stage: {humanize(app.stage)}</span>}
      intro="Record the grant professional's review and the checks by hand, release the client package to the client, and download every file made so far." />
  );
  if (!proposal || !input) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header}
        <EmptyState icon={FileText} title="Writing has not started">Writing starts after the strategy brief is approved as Proceed.</EmptyState>
      </div>
    );
  }

  const supabase = await createServerSupabase();
  const [{ snapshot, release }, exports, team, workspace] = await Promise.all([
    loadWriterSnapshot(supabase, found, base, client.timezone),
    supabase.from("grant_exports").select("id, purpose, format, data_origin, grant_document_id, consumed_at, created_by, created_at")
      .eq("proposal_id", proposal.id).eq("workspace_id", app.workspace_id).order("created_at", { ascending: false }).order("id", { ascending: false }),
    getClientTeam(client.id),
    getWorkspace(app.workspace_id),
  ]);
  const files = rows(exports, "load the files");
  // Phase 5 bridge B4: the version the released package became (the newest release's)
  const releasedFile = files.filter((f) => f.consumed_at !== null).sort((a, b) => b.consumed_at!.localeCompare(a.consumed_at!))[0] ?? null;
  const versions = releasedFile ? rows(await supabase.from("grant_application_versions").select("version_no, status, export_ref, created_at").eq("workspace_id", app.workspace_id)
    .eq("application_id", app.id).order("version_no", { ascending: false }), "load the versions") : [];
  const version = releasedFile && (versions.find((v) => v.export_ref === releasedFile.id) ?? null);
  // fix round 1 (M6): the button on the application page that uses it, while it is there (fix round 2, M-f: never once a file uploaded since is the newest)
  const usable = releasedFile !== null && releasedPackageOf(releasedFile, versions, versions.find((v) => v.status !== "superseded" && v.status !== "withdrawn") ?? null) !== null;
  const use = app.stage !== "client_review" || snapshot.outside || snapshot.ineligible || !usable ? "none" : workspace?.archived ? "archived" : "button";
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const admin = canManageBilling(roles, client.agency_id);
  const steps = writerGuide(snapshot);
  const at = steps.find((s) => s.state === "current");
  const released = steps.find((s) => s.n === 19)?.state === "done";
  const canSign = SIGNOFF_STAGES.has(app.stage) && !snapshot.outside && !released;
  // fix round 1 (M3): a step that something stops never makes its form the primary action; the guide's way past it is (`stopped`), else
  // the current step's form, else Make a draft file (null). Task 25: step 20 is the normal wait after the release, said in the release
  // section, never a stop
  const stopped = at?.blockedBy && at.action && at.n !== 20 ? at : null;
  // fix wave FW-c: a grant professional's review is recorded by an owner or admin, as the waiver and the release are
  const primary = at?.blockedBy !== null ? null : at.n === 18 || ((at.n === 17 || at.n === 19) && admin) ? at.n : null;

  // the checks a client package of the current text would fail now (page counts are measured when it is made)
  const report = release ? integrityReport(release.m, release.rows) : null;
  const titles = new Map((release?.rows.sections ?? []).map((s) => [s.id, s.title]));
  const failures = (report?.failures ?? []).filter((f) => f.rule !== "test_data");
  const unprintable = [...new Set(failures.filter((f) => f.rule === "unprintable").map((f) => failureWords(titles, f)))];
  const otherFailures = [...new Set(failures.filter((f) => f.rule !== "unprintable").map((f) => failureWords(titles, f)))];
  // "What to check before you approve": the checklist's own opening, the same words the client package prints (spec §16.4)
  const blocks = release ? checklistBlocks(release.rows.input, release.rows) : [];
  const end = blocks.findIndex((b, i) => i > 0 && b.kind === "heading" && b.level === 1);
  const opening = blocks.slice(1, end < 0 ? blocks.length : end).flatMap((b) => (b.kind === "table" ? [] : [{ heading: b.kind === "heading", text: b.text }]));
  // fix round 1 (M5): test data's list says so first, so a copy never passes as a live application's (spec §6.3, C-8)
  const copyText = [...(snapshot.testData ? [TEST_MARK] : []), OPENING,
    ...opening.map((b, i) => (b.heading && i > 0 ? `\n${b.text}` : b.heading ? b.text : `- ${b.text}`))].join("\n");

  const points = release?.points ?? [];
  const checks = release?.handChecks ?? [];
  const openPoints = points.filter((p) => p.by === null);
  const openChecks = checks.filter((c) => c.by === null);
  // the current step's form is the list itself (covered items show who signed, open ones a checkbox), so nothing is listed twice
  const reviewInline = canSign && openPoints.length > 0 && primary === 17; // primary 17 is an owner's or admin's only (FW-c)
  const checksInline = canSign && openChecks.length > 0 && primary === 18;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header}
      <TestDataNote dataOrigin={input.data_origin} source="the grant research" />
      {/* fix round 1 (M8): GR100's own words, the Strategy page they name as the link */}
      {!release && note(<>{gr100[0]}<AppLink href={`${base}/strategy`}>{STRATEGY}</AppLink>{gr100[1]}</>, "warning")}
      {/* fix round 1 (M3): what stops the guide's current step, and its way past it as the page's primary action */}
      {release && stopped && (
        <div className="flex max-w-[70ch] flex-col items-start gap-3 rounded-lg bg-warning-soft px-4 py-3">
          <p role="note" className="text-sm text-warning">{stopped.title}: {stopped.blockedBy}</p>
          <Link href={stopped.action!.href} className={cn(buttonVariants(), "h-auto min-h-9 max-w-full py-1.5 text-left whitespace-normal")}>{stopped.action!.label}</Link>
        </div>
      )}

      {release && (
        <>
          <Section id="points" title="Grant professional review">
            <p className="max-w-[70ch] text-sm">
              Each <TermTip term="point" tip={TIPS.point} /> below needs a <TermTip term="grant professional" tip={TIPS.professional} />&apos;s review, or an owner&apos;s or
              admin&apos;s waiver, before the release. {BOUND}
            </p>
            {points.length === 0 ? <p className="text-sm text-muted-foreground">No point needs a grant professional for this application.</p> : reviewInline ? (
              <SignoffForm clientId={client.id} applicationId={app.id} kind="professional_reviewed" primary
                items={points.map((p) => ({ key: p.key, words: p.words, by: p.by && { words: signed(p.by, client.timezone), tone: toneOf(p.by) } }))} />
            ) : (
              <ul aria-label="Points for a grant professional" className="flex min-w-0 flex-col">
                {points.map((p) => (
                  <li key={p.key} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <p className="max-w-[65ch] text-sm [overflow-wrap:anywhere]">{p.words}</p>
                    {p.by ? <Chip tone={toneOf(p.by)}>{signed(p.by, client.timezone)}</Chip> : <Chip tone="neutral">Not covered yet</Chip>}
                  </li>
                ))}
              </ul>
            )}
            {points.some((p) => p.by?.kind === "professional_waived") && note(`${WRITER_WORDS.waived}. The checklist in the client package says so too.`, "warning")}
            {canSign && openPoints.length > 0 && !reviewInline && admin && (
              <Collapsible flat title="Record a grant professional's review">
                <SignoffForm clientId={client.id} applicationId={app.id} kind="professional_reviewed" items={openPoints.map(asItem)} primary={false} />
              </Collapsible>
            )}
            {canSign && points.length > 0 && openPoints.length > 0 && (admin ? (
              <Collapsible flat title="Waive the review">
                <p className="mb-3 max-w-[70ch] text-sm">
                  A waiver acknowledges every point at once, and the checklist and the Writing page say &ldquo;{WRITER_WORDS.waived}&rdquo;.
                </p>
                <SignoffForm clientId={client.id} applicationId={app.id} kind="professional_waived" items={points.map(asItem)} primary={false} />
              </Collapsible>
            ) : <p className="meta">{STAFF_POINTS}</p>)}
          </Section>

          <Section id="hand-checks" title="Checks by hand">
            <p className="max-w-[70ch] text-sm">
              Each <TermTip term="check by hand" tip={TIPS.handCheck} /> is ticked by the person who checked it. {BOUND}
            </p>
            {checks.length === 0 ? <p className="text-sm text-muted-foreground">Nothing needs checking by hand for this application.</p> : checksInline ? (
              <SignoffForm clientId={client.id} applicationId={app.id} kind="hand_checks_done" primary
                items={checks.map((c) => ({ key: c.key, words: c.words, by: c.by && { words: signed(c.by, client.timezone), tone: "success" as const } }))} />
            ) : (
              <ul aria-label="Items to check by hand" className="flex min-w-0 flex-col">
                {checks.map((c) => (
                  <li key={c.key} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <p className="max-w-[65ch] text-sm [overflow-wrap:anywhere]">{c.words}</p>
                    {c.by ? <Chip tone="success">{signed(c.by, client.timezone)}</Chip> : <Chip tone="neutral">Not checked yet</Chip>}
                  </li>
                ))}
              </ul>
            )}
            {canSign && openChecks.length > 0 && !checksInline && (
              <Collapsible flat title="Record the checks">
                <SignoffForm clientId={client.id} applicationId={app.id} kind="hand_checks_done" items={openChecks.map(asItem)} primary={false} />
              </Collapsible>
            )}
          </Section>

          <Section id="client-checks" title={OPENING}>
            <p className="max-w-[70ch] text-sm">
              The client checks these before approving the package. Copy the list into your email to the client; nothing is sent from here. The
              package&apos;s checklist opens with the same list.
            </p>
            <div className="flex max-w-[70ch] flex-col gap-1 rounded-lg border px-4 py-3 text-sm">
              {opening.map((b, i) => (b.heading
                ? <h3 key={i} className="mt-2 font-medium first:mt-0">{b.text}</h3>
                : <p key={i} className="[overflow-wrap:anywhere]">{b.text}</p>))}
            </div>
            <CopyList text={copyText} />
          </Section>

          <Section id="release" title="Release to the client">
            {released && release.released ? (
              <>
                <p className="max-w-[70ch] text-sm">
                  Released to the client on {formatDateTime(release.released.recorded_at, client.timezone)} by {release.released.person_name}. The client
                  package is under Files. What was checked: {release.released.note}
                </p>
                {/* fix round 1 (M1, M8): what comes next, in the guide's words, while the client reviews it */}
                {at?.n === 20 && at.blockedBy && <p className="max-w-[70ch] text-sm">{at.blockedBy}</p>}
                <p className="max-w-[70ch] text-sm">
                  {releasedVersionWords(version, use)}{" "}
                  <AppLink href={`${base}#ops-versions`}>{WRITER_WORDS.actions.approval}</AppLink>
                </p>
              </>
            ) : (
              <>
                <p className="max-w-[70ch] text-sm">{WRITER_WORDS.steps[19].why} {WRITER_WORDS.submissionLine}</p>
                {snapshot.testData && (
                  <p className="flex max-w-[70ch] items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm font-medium text-warning">
                    <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    {CODE_MESSAGES.GR102}
                  </p>
                )}
                <h3 className="text-sm font-medium">Checks on the client package</h3>
                {failures.length === 0 ? (
                  <p className="max-w-[70ch] text-sm">Every check passes on the current text. Page counts are measured when the package is made.</p>
                ) : (
                  <>
                    <p className="max-w-[70ch] text-sm">
                      A client package of the current text would fail {formatCount(otherFailures.length + unprintable.length)} {otherFailures.length + unprintable.length === 1 ? "check" : "checks"}. Fix each before the release:
                    </p>
                    {otherFailures.length > 0 && (
                      <ul aria-label="Checks that fail" className="flex max-w-[70ch] list-disc flex-col gap-1 pl-5 text-sm [overflow-wrap:anywhere]">
                        {otherFailures.map((words) => <li key={words}>{words}</li>)}
                      </ul>
                    )}
                    {unprintable.length > 0 && (
                      <div className="flex max-w-[70ch] flex-col gap-1 text-sm">
                        <p>{CODE_MESSAGES.GR116} Each character with its code point:</p>
                        <ul aria-label="Characters the PDF cannot show" className="flex list-disc flex-col gap-1 pl-5 [overflow-wrap:anywhere]">
                          {unprintable.map((words) => <li key={words}>{words}</li>)}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                {snapshot.testData ? null
                  : app.stage !== "internal_review" ? (
                    <p className="max-w-[70ch] text-sm">
                      The release comes after the internal review: once the review passed on the current text, send it to internal review from the{" "}
                      <AppLink href={writing}>Writing page</AppLink>.
                    </p>
                  )
                  : !admin ? <p className="max-w-[70ch] text-sm">An owner or admin releases it to the client. They were told it is ready.</p>
                  : <ReleaseForm clientId={client.id} applicationId={app.id} primary={primary === 19} />}
              </>
            )}
          </Section>
        </>
      )}

      <Section id="files" title="Files">
        <p className="max-w-[70ch] text-sm">
          An <TermTip term="internal draft" tip={TIPS.draft} /> holds the current text and is made again from it each time it is downloaded. If that text
          changes, make a new one. The <TermTip term="client package" tip={TIPS.package} /> is made when an owner or admin releases the application to the client.
        </p>
        {DRAFT_STAGES.has(app.stage) ? <MakeDraft clientId={client.id} proposalId={proposal.id} primary={primary === null && !stopped} />
          : note(NOT_NOW)}

        <h3 className="mt-2 border-t pt-4 text-sm font-medium">Made so far</h3>
        {files.length === 0 ? (
          <p className="text-sm text-muted-foreground">No files yet. Each draft you make, and the client package once it is made, is listed here to download.</p>
        ) : (
          <ul aria-label="Files made so far" className="flex min-w-0 flex-col">
            {files.map((f) => {
              const kind = `${PURPOSE[f.purpose] ?? "File"}, ${f.format.toUpperCase()}`;
              const when = formatDateTime(f.created_at, client.timezone);
              const who = f.created_by ? (emails.get(f.created_by) ?? "a former team member") : "the platform";
              return (
                <li key={f.id} className="flex min-w-0 flex-col gap-2 border-b py-3 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {kind}
                      {/* fix wave FW-e M7: a package whose release then failed is kept, and never reads as released */}
                      {f.purpose === "client_package" && f.grant_document_id !== null && (f.consumed_at !== null
                        ? <Chip tone="success">Stored for the client</Chip> : <Chip tone="warning">{NOT_RELEASED}</Chip>)}
                    </p>
                    <p className="meta [overflow-wrap:anywhere]">Made on {when} by {who}</p>
                    {f.data_origin !== "live" && <p className="meta">Test data: every page is marked not for submission.</p>}
                  </div>
                  <DownloadFile exportId={f.id} label={`the ${kind.toLowerCase().replace(", ", " ")} made on ${when}`} />
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}

import { CircleAlert, CircleCheck, CircleSlash, Clock, FileText, LoaderCircle, type LucideIcon, UserRound } from "lucide-react";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { AuditRefresh, DeleteAudit, DismissFinding, ReopenFinding } from "@/components/business-audit/audit-controls";
import { AuditReport } from "@/components/business-audit/audit-report";
import { FreezeForm } from "@/components/business-audit/freeze-form";
import { ViewScreenshot } from "@/components/business-audit/evidence-upload";
import { LiveGooglePanel } from "@/components/business-audit/live-google-panel";
import { OwnerInterview } from "@/components/business-audit/owner-interview";
import { PersonChecks } from "@/components/business-audit/person-checks";
import { PageHeader } from "@/components/page-header";
import { Chip } from "@/components/ui/chip";
import { auditClient } from "@/lib/business-audit/gate";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { type AuditEvidence, type AuditFinding, getAudit } from "@/lib/business-audit/load";
import { buildAuditReport } from "@/lib/business-audit/report";
import { assumptionGains, reportInput } from "@/lib/business-audit/review";
import { CHECK_STATUS, type CheckStatus, FINDING_KIND } from "@/lib/business-audit/words";
import { getClientPowers, param, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Audit" };

const STATUS_ICONS: Record<CheckStatus, LucideIcon> = { queued: Clock, running: LoaderCircle, done: CircleCheck, skipped: CircleSlash, failed: CircleAlert, person: UserRound };

// An address as people read it: the host and its path, with no scheme and no lone "/".
const shortUrl = (url: string) => (URL.canParse(url) ? `${new URL(url).host}${new URL(url).pathname === "/" ? "" : new URL(url).pathname}` : url);

function Evidence({ item, zone, clientId }: { item: AuditEvidence; zone: string; clientId: number }) {
  const at = formatDateTime(item.capturedAt, zone);
  if (item.kind === "pages_read") {
    return item.pages.length === 0 ? <p>No page was read in full ({at}).</p> : (
      <div>
        <p>{`Pages read ${at}:`}</p>
        <ul className="list-disc pl-5">{item.pages.map((p) => <li key={p} className="[overflow-wrap:anywhere]">{shortUrl(p)}</li>)}</ul>
      </div>
    );
  }
  if (item.kind === "page") return <p className="[overflow-wrap:anywhere]">{`The page ${item.url ? shortUrl(item.url) : ""}, read ${at}`}{item.quote ? `: “${item.quote}”` : ""}</p>;
  if (item.kind === "api") return <p>{`${item.note ?? "A service"}, run ${at}`}</p>;
  // the assistant-answer sample (Task 11): internal only, with the pages the answer cited (Anthropic's web search terms ask for them)
  if (item.kind === "quote") {
    return (
      <div className="flex flex-col gap-0.5">
        <p className="font-medium text-foreground">Answer details (internal), {at}</p>
        <p className="[overflow-wrap:anywhere]">Asked: {item.note}</p>
        {item.quote && <p className="[overflow-wrap:anywhere]">{`The answer began: “${item.quote}”`}</p>}
        {item.pages.length > 0 && (
          <ul className="list-disc pl-5" aria-label="Pages the answer cited">
            {item.pages.map((p) => <li key={p} className="[overflow-wrap:anywhere]"><a href={p} target="_blank" rel="noreferrer" className="underline underline-offset-2">{shortUrl(p)}</a></li>)}
          </ul>
        )}
      </div>
    );
  }
  if (item.kind === "screenshot") return <p>{`A mobile screenshot from ${item.note ?? "the speed test"}, taken ${at}`} <ViewScreenshot clientId={clientId} evidenceId={item.id} /></p>;
  return (
    <p className="[overflow-wrap:anywhere]">
      {`${item.note ?? "Noted by a person"} (${at})`}{item.file && <> <ViewScreenshot clientId={clientId} evidenceId={item.id} /></>}
    </p>
  );
}

function Finding({ finding, clientId, zone, frozen }: { finding: AuditFinding; clientId: number; zone: string; frozen: boolean }) {
  return (
    <article className="flex flex-col gap-2 rounded-md border bg-card px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[0.9375rem] leading-[1.375rem] [overflow-wrap:anywhere]">{finding.sentence}</p>
        <Chip tone={finding.kind === "lack" ? "warning" : "neutral"}>{FINDING_KIND[finding.kind] ?? finding.kind}</Chip>
      </div>
      {finding.evidence.length > 0 && (
        <details className="text-[0.8125rem] text-muted-foreground">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm text-foreground"><FileText aria-hidden="true" className="size-3.5" />Proof</summary>
          <div className="mt-1 flex flex-col gap-1">{finding.evidence.map((e) => <Evidence key={e.id} item={e} zone={zone} clientId={clientId} />)}</div>
        </details>
      )}
      {!frozen && <DismissFinding clientId={clientId} findingId={finding.id} sentence={finding.sentence} />}
    </article>
  );
}

// One audit of Trifecta's own account (Audit Task 8; spec §4.2-4.5): its 14 checks with their state in words, the open findings by check
// with their proof, Dismiss with a reason, the dismissed ones, and Delete for owners and admins. While a check waits or runs the page reads
// again every 10 seconds (only the audit's own rows: nothing billable, refresh §T8; Google's live data only on a click, C187). Task 13: once
// nothing automated is left, Review and freeze with the report's preview (?show=<gain keys>&evidence=1 are the reviewer's choices); once
// frozen, the report and its printed page. Task AR-2: the Owner interview card under Person checks, until the report is frozen. Task AR-4b:
// the preview and the frozen report show page 2 after page 1 (?hours=1 is the reviewer's switch for its hours and money).
export default async function AuditPage({ params, searchParams }: PageProps<"/clients/[clientId]/business-audits/[auditId]">) {
  const raw = await params;
  const query = await searchParams;
  const clientId = parseId(raw.clientId);
  const auditId = parseId(raw.auditId);
  const client = await auditClient(clientId);
  const supabase = await createServerSupabase();
  const [audit, powers, team] = await Promise.all([getAudit(supabase, clientId, auditId), getClientPowers(clientId), getClientTeam(clientId)]);
  if (!audit) notFound();
  const zone = client.timezone;
  const pack = audit.packKey
    ? (await supabase.from("packs").select("name").eq("key", audit.packKey).order("version", { ascending: false }).limit(1).maybeSingle()).data?.name ?? null
    : null;
  const starter = team.find((m) => m.userId === audit.requestedBy)?.email ?? null;
  const waiting = audit.checks.some((c) => c.status === "queued" || c.status === "running");
  const frozen = audit.status === "done";
  const people = audit.checks.filter((c) => c.status === "person").length;
  // the review's preview, built on the server exactly as Freeze report builds it
  const reviewing = audit.status === "review" && !waiting;
  const show = (param(query.show) ?? "").split(",").filter((k) => /^[a-z0-9_]{1,60}$/.test(k));
  const evidencePage = param(query.evidence) === "1";
  // Task AR-4b (PG5b): page 2's hours and money only when the reviewer turned them on (?hours=1)
  const hours = param(query.hours) === "1";
  const input = reviewing ? await reportInput(supabase, clientId, audit, { show: Object.fromEntries(show.map((k) => [k, true])), evidencePage, readinessFigures: hours }) : null;
  const preview = input ? buildAuditReport(input) : null;

  return (
    <div className="flex flex-col gap-6">
      <AuditRefresh running={waiting} />
      <PageHeader
        title={audit.company || shortUrl(audit.url)}
        intro="What the site, the speed test and people found, each with its proof. Dismiss what is wrong; the rest goes on the report."
        back={{ href: `/clients/${clientId}/business-audits`, label: "Audits" }}
        meta={
          <>
            {[shortUrl(audit.url), ...(audit.city ? [audit.city] : []), pack ?? "General checks only", `Started ${formatDateTime(audit.startedAt, zone)}${starter ? ` by ${starter}` : ""}`].join(" · ")}
            {audit.deal && <> · Deal: <AppLink href={`/clients/${clientId}/opportunities/${audit.deal.id}`}>{audit.deal.name}</AppLink></>}
          </>
        }
        menu={powers.admin ? <DeleteAudit clientId={clientId} auditId={audit.id} company={audit.company} /> : undefined}
      />
      <p role="status" className="flex items-start gap-2 rounded-md bg-info-soft px-4 py-3 text-sm text-info empty:hidden">
        {waiting
          ? `Checks are still running: ${audit.automated.done} of ${audit.automated.total} done. This page reads them again every 10 seconds.`
          : frozen
            ? `Reviewed ${audit.reviewedAt ? formatDateTime(audit.reviewedAt, zone) : ""}. The report is frozen.`
            : people > 0
              ? `Every automated check has finished. ${people === 1 ? "One check waits" : `${people} checks wait`} on a person.`
              : "Every check has finished."}
      </p>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
        <section aria-labelledby="found-title" className="card flex min-w-0 flex-col gap-4 p-5">
          <h2 id="found-title" className="section-title">What we found</h2>
          {audit.parts.length === 0 && <p className="meta">{waiting ? "Nothing yet. Findings show here as the checks finish." : "No open finding."}</p>}
          {audit.parts.map((part) => (
            <section key={part.key} aria-label={part.label} className="flex flex-col gap-3">
              <h3 className="text-[0.8125rem] font-semibold text-muted-foreground">{part.label}</h3>
              {part.findings.map((f) => <Finding key={f.id} finding={f} clientId={clientId} zone={zone} frozen={frozen} />)}
            </section>
          ))}
          {audit.dismissed.length > 0 && (
            <details className="flex flex-col gap-3">
              <summary className="cursor-pointer rounded-sm text-sm font-medium">Dismissed ({audit.dismissed.length})</summary>
              <div className="mt-3 flex flex-col gap-3">
                {audit.dismissed.map((f) => (
                  <article key={f.id} className="flex flex-col gap-1 rounded-md border bg-card px-4 py-3">
                    <p className="text-muted-foreground [overflow-wrap:anywhere]">{f.sentence}</p>
                    <p className="meta [overflow-wrap:anywhere]">Why: {f.reason}</p>
                    {!frozen && <ReopenFinding clientId={clientId} findingId={f.id} sentence={f.sentence} />}
                  </article>
                ))}
              </div>
            </details>
          )}
        </section>
        {!frozen && <PersonChecks audit={audit} clientId={clientId} zone={zone} question={INDUSTRY_AUDITS[audit.packKey ?? ""]?.test_question ?? null} />}
        {!frozen && <OwnerInterview client={client} audit={audit} zone={zone} />}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
        <section aria-labelledby="checks-title" className="card flex min-w-0 flex-col gap-3 p-5">
          <h2 id="checks-title" className="section-title">Checks</h2>
          <ul className="flex flex-col">
            {audit.checks.map((c) => {
              const state = CHECK_STATUS[c.status];
              const Icon = STATUS_ICONS[c.status];
              return (
                <li key={c.key} className="flex items-start justify-between gap-3 border-t py-2 first:border-t-0">
                  <span>{c.label}</span>
                  <span className="flex flex-col items-end gap-0.5 text-right">
                    <Chip tone={state.tone}><Icon aria-hidden="true" />{state.words}</Chip>
                    {c.reason && <span className="max-w-56 text-xs text-muted-foreground">{c.reason}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <LiveGooglePanel clientId={clientId} auditId={audit.id} zone={zone} chosen={audit.placeId !== null} />
        </div>
      </div>

      {input && preview && (
        <section aria-labelledby="review-title" className="card flex min-w-0 flex-col gap-4 p-5">
          <h2 id="review-title" className="section-title">Review and freeze the report</h2>
          <p className="text-sm text-muted-foreground">Dismiss what is wrong above, choose what the report shows, then freeze it. A frozen report never changes.</p>
          {preview.blockers.length > 0 && (
            <div role="alert" className="rounded-md bg-destructive-soft px-4 py-3 text-sm text-destructive">
              <p className="font-medium">Fix these before freezing:</p>
              <ul className="list-disc pl-5">{preview.blockers.map((b) => <li key={b} className="[overflow-wrap:anywhere]">{b}</li>)}</ul>
            </div>
          )}
          {preview.warnings.length > 0 && <ul className="list-disc pl-5 text-sm text-muted-foreground">{preview.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <FreezeForm clientId={clientId} auditId={audit.id} gains={assumptionGains(input)} show={show} evidencePage={evidencePage}
            readiness={input.interview?.status === "done"} hours={hours} blocked={preview.report === null} />
          {preview.report && (
            <div className="flex min-w-0 flex-col gap-2">
              <h3 className="text-sm font-semibold">Preview</h3>
              <AuditReport report={preview.report} headingLevel={3} />
            </div>
          )}
        </section>
      )}
      {frozen && audit.report && (
        <section aria-labelledby="report-title" className="card flex min-w-0 flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="report-title" className="section-title">The report</h2>
            <AppLink href={`/clients/${clientId}/business-audits/${audit.id}/report`} className="text-sm">Open the printed report</AppLink>
          </div>
          <AuditReport report={audit.report} headingLevel={3} />
        </section>
      )}
    </div>
  );
}

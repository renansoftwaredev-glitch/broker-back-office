import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { StatusBadge } from "@/components/grants/status-badge";
import { ProgramRetire, ProgramVerifyForm } from "@/components/grants/program-verify-form";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn } from "@/lib/format";
import { evidencePages, loadProgram, programValues } from "@/lib/grants/data";
import { CHECK_PURPOSE, CHECK_WORDS, flagWords } from "@/lib/grants/program-words";
import { plainText } from "@/lib/grants/search";
import { grantStatus, type StatusInput } from "@/lib/grants/status";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Check a program" };

// A program's verification screen (grant spec §4.6, §12.2 step 2, §12.3, §12.4; task-44-carries.md carries 1, 2, 11): a staff grant of the
// agency, however it was entered (from a lead, or by hand on Add a grant manually, whose form now ends here). Its status as the Finder shows it,
// its review, its latest check and any flag on its page, then the seven steps and Save, which records a new check, sends it back for review and
// lands in the queue. Retire is a secondary action for a program whose page says it ended. Carry 1, decided from spec §12.3: a program that has a
// grant is that grant's state (Open, Upcoming, Closed, Retired, Unverifiable), so its screen is keyed by the grant, here, whether or not a lead
// came first; a lead's own address opens this screen once it is verified. Any member of the agency; another agency's grant, a record from a
// source, or none is the house 404.
export default async function ProgramCheckPage({ params }: PageProps<"/clients/[clientId]/grants/programs/grant/[opportunityId]">) {
  const p = await params;
  const client = await getClient(parseId(p.clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const [program, team] = await Promise.all([loadProgram(await createServerSupabase(), client.id, parseId(p.opportunityId)), getClientTeam(client.id)]);
  if (!program) notFound();
  const { grant: g, details: d, check, lead } = program;
  const base = `/clients/${client.id}/grants`;
  const title = plainText(g.title);
  const day = (iso: string) => dayIn(iso, client.timezone);
  const status = grantStatus(g as unknown as StatusInput, new Date()); // the table's checks hold these unions
  const who = (id: string) => team.find((m) => m.userId === id)?.email ?? "a former team member";
  const pages = check ? evidencePages(check.evidence) : [];

  return (
    <div className="flex max-w-3xl min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `${base}/programs`, label: "Programs to verify" }}
        title={title}
        intro={CHECK_PURPOSE}
        meta={[g.funder_name && plainText(g.funder_name), lead ? `from a lead added ${day(lead.created_at)}` : "entered by hand"].filter(Boolean).join(" · ")}
      />
      <Section id="program" title="The program now">
        {/* FR-3 (L23): a flagged program leads with the one thing to do, before its badge and its earlier review */}
        {d?.flagged_at && <p className="text-sm font-medium text-warning [overflow-wrap:anywhere]">Needs a new check: its page was flagged as changed on {day(d.flagged_at)}: {flagWords(d.flags)}. Check it again below and save.</p>}
        <StatusBadge status={status} lastVerifiedAt={g.last_verified_at} timeZone={client.timezone} />
        {/* fix round 1 (M-11): Save sends an approved program back to Review; said before, not after */}
        {g.review_state === "approved" && status.shown !== "unverified" && !d?.flagged_at && (
          <p className="text-sm font-medium">Saving a new check sends it back to Review: until an owner or admin approves it again, the Grant Finder shows it as Unverified.</p>
        )}
        <p className="text-sm [overflow-wrap:anywhere]">
          {g.review_state === "approved"
            ? `Approved by an owner or admin${g.reviewed_at ? ` on ${day(g.reviewed_at)}` : ""}.${g.recheck_due ? ` Its re-check is due ${day(g.recheck_due)}.` : ""}`
            : g.review_state === "rejected"
              ? `Rejected in review${g.reviewed_at ? ` on ${day(g.reviewed_at)}` : ""}${g.review_note ? `: ${g.review_note.replace(/[.!?]?$/, (end) => end || ".")}` : "."} Check its official page again and save.`
              // FR-3 (L24): with no check recorded, the next step is staff's, below; only a checked one waits for approval
              : check ? "Waiting for an owner or admin to approve it on Review." : "Next: check its official page below and save."}
        </p>
        {d?.retired_at && <p className="text-sm [overflow-wrap:anywhere]">Retired on {day(d.retired_at)}: {d.retired_reason}. Saving a new check brings it back for review.</p>}
        {check ? (
          <div className="flex min-w-0 flex-col gap-1 border-t pt-3 text-sm">
            <p>Last check: {CHECK_WORDS[check.status_set as keyof typeof CHECK_WORDS] ?? "Recorded"}, on {day(check.verified_at)} by {who(check.verified_by)}.</p>
            {pages.map((e) => (
              <p key={e.url} className="text-muted-foreground [overflow-wrap:anywhere]">
                {e.quote ? <>&ldquo;{e.quote}&rdquo; </> : null}
                <a href={e.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  {e.seenAt ? `Seen ${day(e.seenAt)}` : "The page"}<span className="sr-only"> on its page (opens in a new tab)</span>
                </a>
              </p>
            ))}
            {check.for_profit_quote && <p className="text-muted-foreground [overflow-wrap:anywhere]">Who may apply: &ldquo;{check.for_profit_quote}&rdquo;</p>}
            {check.contact_note && <p className="text-muted-foreground [overflow-wrap:anywhere]">Program office: {check.contact_note}</p>}
          </div>
        ) : (
          <p className="border-t pt-3 text-sm text-muted-foreground">No check of its official page is recorded yet.</p>
        )}
        <AppLink href={`${base}/${g.id}`} className="w-fit text-sm">Open its Grant Finder page</AppLink>
      </Section>
      <ProgramVerifyForm clientId={client.id} target={{ opportunity_id: g.id }} title={title} values={programValues(g, d, lead)}
        today={localDate(new Date(), client.timezone)} queueHref={`${base}/programs`} requirementsHref={`${base}/${g.id}/requirements`} />
      {!d?.retired_at && (
        <Collapsible title="Retire this program">
          <ProgramRetire clientId={client.id} opportunityId={g.id} title={title} />
        </Collapsible>
      )}
    </div>
  );
}

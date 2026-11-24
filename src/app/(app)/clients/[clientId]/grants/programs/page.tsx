import { SearchCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { ProgramLeadForm } from "@/components/grants/program-lead-form";
import { Termed } from "@/components/grants/term-tip";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { dayIn, plural } from "@/lib/format";
import { loadProgramQueue } from "@/lib/grants/data";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { COVERAGE_WORDS, flagWords, LEAD_SOURCE_WORDS } from "@/lib/grants/program-words";
import { httpsUrl, plainText } from "@/lib/grants/search";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Programs to verify" };

const words = (map: Readonly<Record<string, string>>, key: string | null) => (key ? (map[key] ?? null) : null);
const sentence = (parts: (string | null | false)[]) => { const s = parts.filter(Boolean).join(" · "); return s.charAt(0).toUpperCase() + s.slice(1); };

// Programs to verify (grant spec §12.2, §15.7, §16.1, §16.3; task-44-carries.md carries 1, 4; rulings T44-a, T44-b): what waits for any staff
// member, as the menu's count counts it (grant_program_queue_count): the agency's program leads new or in review, each opening its verification
// screen, and its approved programs whose official page was flagged as changed, each with its flags in words (Task 50, spec §15.8: what the page
// now says, "funds exhausted", when a watched page found a new status word). Below them, the leads tried without
// an answer (not counted: each waits for its next try), and the form that adds a lead (the Finder's "Add a program lead" opens it here). A lead
// is never a grant and never shows in the Finder. Every member of the agency; a client off the funding pack is a 404, one without the grant desk
// the locked page.
export default async function ProgramsPage({ params }: PageProps<"/clients/[clientId]/grants/programs">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const q = await loadProgramQueue(await createServerSupabase(), client.id);
  const base = `/clients/${client.id}/grants`;
  const day = (iso: string) => dayIn(iso, client.timezone);
  const waiting = q.leads.length + q.flagged.length;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Programs to verify"
        intro="Check each program lead and each program whose page changed against the program's official page, so the Grant Finder shows only what that page says."
        meta={waiting > 0 ? `${plural(waiting, "item")} waiting` : "Nothing waiting"}
      />

      {waiting === 0 ? (
        <EmptyState icon={SearchCheck} title="No program leads waiting.">
          When you find a state, city or foundation program, add it below and check it against its official page.
        </EmptyState>
      ) : (
        <>
          <Section id="leads" title={`Program leads to check (${q.leads.length})`}>
            <p className="text-sm text-muted-foreground">Any staff member opens a lead, checks it against the program&apos;s own official page and saves what it says. <ApprovedOn admin={admin} review={`${base}/review`} /></p>
            {q.leads.length === 0 ? (
              <p className="text-sm text-muted-foreground">No program lead waits to be checked.</p>
            ) : (
              <ul className="flex flex-col" aria-label="Program leads to check">
                {q.leads.map((l) => {
                  const found = httpsUrl(l.lead_url);
                  return (
                    <li key={l.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                      <AppLink href={`${base}/programs/${l.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{plainText(l.title)}</AppLink>
                      <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        {sentence([l.funder_name && plainText(l.funder_name), l.jurisdiction, words(COVERAGE_WORDS, l.coverage), `found through ${(words(LEAD_SOURCE_WORDS, l.lead_source) ?? "another source").toLowerCase()}`,
                          `added ${day(l.created_at)}`, l.status === "in_review" && "being checked"])}
                      </span>
                      {found && (
                        <a href={found} target="_blank" rel="noopener noreferrer" className="w-fit text-sm underline underline-offset-2">
                          Where it was found<span className="sr-only"> for {plainText(l.title)} (opens in a new tab)</span>
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {/* spec §15.8: a program whose official page changed shows Unverified in the Finder until staff check it again and it is approved */}
          <Section id="flagged" title={`Programs whose page changed (${q.flagged.length})`}>
            <p className="text-sm text-muted-foreground">An Open or Upcoming one shows as Unverified in the Grant Finder until it is checked again and approved. Open it, check its official page again and save. <ApprovedOn admin={admin} review={`${base}/review`} /></p>
            {q.flagged.length === 0 ? (
              <p className="text-sm text-muted-foreground">No program&apos;s page has changed.</p>
            ) : (
              <ul className="flex flex-col" aria-label="Programs whose page changed">
                {q.flagged.map((f) => (
                  <li key={f.opportunity_id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                    <AppLink href={`${base}/programs/grant/${f.opportunity_id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{plainText(f.grant.title) || "A program"}</AppLink>
                    {f.grant.data_origin !== "live" && <TestDataTag />}
                    <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Flagged {day(f.flagged_at!)}: {flagWords(f.flags, f.page_status_words)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      {q.tried.length > 0 && (
        // spec §12.3 Unverifiable: tried and not confirmed, tried again within 30 days; the third try dismisses it
        <Section id="tried" title={`Leads tried without an answer (${q.tried.length})`}>
          <p className="text-sm text-muted-foreground">Nobody could confirm these yet. Try each again within 30 days of its last try; a lead is dismissed after its third try.</p>
          <ul className="flex flex-col" aria-label="Leads tried without an answer">
            {q.tried.map((l) => (
              <li key={l.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <AppLink href={`${base}/programs/${l.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{plainText(l.title)}</AppLink>
                <span className="text-sm text-muted-foreground">Tried {l.tries} of 3 times{l.last_tried_at ? `, last on ${day(l.last_tried_at)}` : ""}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section id="add-lead" title="Add a program lead">
        {/* fix round 1 (M-9): the term's first use on this page carries its meaning */}
        <p className="text-sm text-muted-foreground">
          <Termed text="A program someone found on a news article, a listing site, an SBDC page or from a client. It waits here until staff check it against the program's official page." terms={TERM_TOOLTIPS} />
        </p>
        <ProgramLeadForm clientId={client.id} />
      </Section>
    </div>
  );
}

// FR-3 (L25): who approves a checked program, and where: Review is a link for owners and admins, the only ones who can open it
function ApprovedOn({ admin, review }: { admin: boolean; review: string }) {
  return admin ? <>An owner or admin then approves it on <AppLink href={review}>Review</AppLink>.</> : <>An owner or admin then approves it.</>;
}

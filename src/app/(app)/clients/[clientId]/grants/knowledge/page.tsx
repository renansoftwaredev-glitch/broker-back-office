import { SearchX } from "lucide-react";
import Form from "next/form";
import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { KnowledgeItemForm } from "@/components/grants/knowledge-item-form";
import { LicenceReviewForm, RecheckButton } from "@/components/grants/licence-review-form";
import { SourceLink } from "@/components/grants/source-line";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { SelectField, TextField } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { dayIn, plural } from "@/lib/format";
import { KNOWLEDGE_LIST_MAX, type KnowledgeItemView, loadKnowledgeView } from "@/lib/grants/data";
import { LICENCE_USES, mayFetchAgain, neverFetched } from "@/lib/grants/knowledge/licence";
import { type KnowledgeHit, knowledgeQuery, searchKnowledge } from "@/lib/grants/knowledge/search";
import {
  checkWords, DOC_TYPE_WORDS, EXPIRED_WORDS, fetchedLead, headlineParts, LICENCE_WORDS, REPLACED_WORDS, replacedLine, REVOKED_WORDS, SECTION_KIND_WORDS, TERM_TIPS,
  WAITING_WORDS,
} from "@/lib/grants/knowledge/words";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Knowledge" };

const host = (url: string) => new URL(url).hostname;
const TEST_DOCUMENT = "Test data: not a real document"; // F4: a fixture or simulated document, never read as an official one
const OWN_LICENCES = new Set(["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "agency_owned"]);

// A licence state as a chip with its meaning (spec §7.2)
function LicenceChip({ status }: { status: string }) {
  const words = LICENCE_WORDS[status];
  if (!words) return null;
  return <TermTip term={words.label} tip={words.tip} tone={OWN_LICENCES.has(status) ? "success" : "neutral"} />;
}

function ItemState({ item }: { item: KnowledgeItemView }) {
  if (item.licenceStatus === "excluded") return <LicenceChip status="excluded" />;
  // Task 28b: a replaced document never wears the chip of one in force
  if (item.supersededBy) return <TermTip term={REPLACED_WORDS.label} tip={REPLACED_WORDS.tip} tone="warning" />;
  if (!item.reviewed) return <TermTip term={WAITING_WORDS.label} tip={WAITING_WORDS.tip} tone="warning" />;
  if (item.revoked) return <TermTip term={REVOKED_WORDS.label} tip={REVOKED_WORDS.tip} tone="danger" />;
  if (item.expired) return <TermTip term={EXPIRED_WORDS.label} tip={EXPIRED_WORDS.tip} tone="warning" />;
  return <LicenceChip status={item.licenceStatus} />;
}

function Headline({ text }: { text: string }) {
  return (
    <p className="text-sm [overflow-wrap:anywhere]">
      {headlineParts(text).map((part, i) => (part.match ? <strong key={i} className="font-semibold">{part.text}</strong> : <span key={i}>{part.text}</span>))}
    </p>
  );
}

function Hit({ hit, day }: { hit: KnowledgeHit; day: (iso: string) => string }) {
  return (
    <li className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <p className="font-medium [overflow-wrap:anywhere]">
        {hit.title}
        {hit.versionLabel && <span className="font-normal text-muted-foreground"> · {hit.versionLabel}</span>}
      </p>
      {hit.heading && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Section: {hit.heading}</p>}
      {hit.headline ? (
        <>
          <Headline text={hit.headline} />
          {/* spec §7.2: an open licence's quote is shown with its attribution (fix round 1, I-2) */}
          {hit.attribution && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Attribution: {hit.attribution}</p>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No text from this section is shown here. Open the official page to read it.</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
        {hit.licenceStatus && <LicenceChip status={hit.licenceStatus} />}
        {hit.dataOrigin !== "live" && <TestDataTag words={TEST_DOCUMENT} />}
        {hit.retrievedAt && <span>Retrieved {day(hit.retrievedAt)}</span>}
        {hit.sourceUrl && <SourceLink href={hit.sourceUrl}>Official page</SourceLink>}
      </div>
      {hit.supersededBy && <p className="text-sm font-medium text-warning">{replacedLine(hit.supersededBy)}</p>}
    </li>
  );
}

// The Knowledge page (spec §7.4, §15.6, §16.1, §16.3; F4): the official documents and playbooks, searched by their words. One primary action,
// Search: its words and filters live in the address (public documents, never personal data). A result shows its text only as far as its
// licence allows (the database's headline, with an open licence's attribution), with its licence, retrieval date and official page; a
// superseded one only when asked, with what replaced it; a status line tells a screen reader how many were found. The documents list shows
// each one's licence state and freshness ("Could not re-check on <date>" for a failed fetch once a version exists, "Could not fetch on
// <date>" before, ruling T7-h), its official page as the source and a mirror only as an unofficial one; a link-only or excluded document only
// its title, link and our note (it is never fetched or searched, ruling T8-a). Owners and admins add a source, which waits for its licence
// review (its owners and admins are told), record the licence check (a shared document: the platform owner only) and check again a document
// whose licence is in force. The page keeps to the client's agency: its own documents and the shared ones (fix round 1, M-7). Every member of
// the client reads it; funding clients only (404 otherwise), the locked page without the grant desk.
export default async function KnowledgePage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/knowledge">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const { q, values, filters, filtered } = knowledgeQuery(await searchParams);
  const supabase = await createServerSupabase();
  const [view, hits] = await Promise.all([
    loadKnowledgeView(supabase, client.agency_id),
    q ? searchKnowledge(supabase, q, { ...filters, agencyId: client.agency_id }) : null,
  ]);
  const base = `/clients/${client.id}/grants/knowledge`;
  const day = (iso: string) => dayIn(iso, client.timezone);
  // an agency's document: its owners and admins; a shared one: the platform owner (GR030)
  const mayChange = (i: KnowledgeItemView) => (i.ownerAgencyId === null ? view.operator : admin && i.ownerAgencyId === client.agency_id);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Knowledge"
        intro="Search the official grant documents and our playbooks by their words, and see what each one's licence lets us store and show."
        meta={view.total > 0 ? plural(view.total, "document") : undefined}
      />

      <Form action={base} role="search" aria-label="Search the documents" replace scroll={false} className="card flex flex-col gap-3 p-4 max-md:p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
            <label htmlFor="knowledge-q" className="text-sm font-medium">Words to find</label>
            <input
              id="knowledge-q"
              name="q"
              type="search"
              autoComplete="off"
              maxLength={200}
              defaultValue={values.q}
              placeholder="The funder's own words, such as cost sharing"
              className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground"
            />
          </div>
          <button type="submit" className={buttonVariants()}>Search</button>
        </div>
        <details open={filtered} className="group">
          <summary className="w-fit cursor-pointer text-sm font-medium underline-offset-2 hover:underline">Filters</summary>
          <div className="grid min-w-0 gap-3 pt-3 sm:grid-cols-2 lg:grid-cols-3">
            <SelectField label="Section" id="knowledge-kind" name="kind" defaultValue={values.kind}>
              <option value="">Any section</option>
              {Object.entries(SECTION_KIND_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </SelectField>
            <SelectField label="Kind of document" id="knowledge-doc" name="doc" defaultValue={values.doc}>
              <option value="">Any kind</option>
              {Object.entries(DOC_TYPE_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </SelectField>
            <SelectField label="Licence" id="knowledge-licence" name="licence" defaultValue={values.licence}>
              <option value="">Any licence</option>
              {/* link-only and excluded documents are never searched (ruling T8-a); a licence alone (no document type), as it allows every use */}
              {Object.entries(LICENCE_WORDS).filter(([value]) => !neverFetched(value, null, LICENCE_USES)).map(([value, words]) => <option key={value} value={value}>{words.label}</option>)}
            </SelectField>
            <SelectField label="Funder" id="knowledge-funder" name="funder" defaultValue={values.funder} hint="Its documents and those of the bodies above it.">
              <option value="">Any funder</option>
              {view.funders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </SelectField>
            <TextField label="Assistance Listing number" id="knowledge-aln" name="aln" autoComplete="off" maxLength={6} defaultValue={values.aln} placeholder="10.080" hint={TERM_TIPS.assistanceListing} />
            <label className="flex min-h-6 items-start gap-2 self-center text-sm">
              <input type="checkbox" name="old" value="1" defaultChecked={values.old} className="mt-0.5 size-4 shrink-0 accent-primary" />
              <span>
                Include superseded documents
                <span className="block text-muted-foreground">{TERM_TIPS.superseded}</span>
              </span>
            </label>
          </div>
        </details>
      </Form>
      {/* fix round 1 (M-8): what the search found, said to a screen reader; the line stays on the page, so each new result is announced */}
      <p role="status" aria-live="polite" className="sr-only">
        {hits ? (hits.length === 0 ? `Nothing found for “${q}”.` : `${plural(hits.length, "section")} found for “${q}”.`) : ""}
      </p>

      {hits && hits.length === 0 && (
        <EmptyState icon={SearchX} title="Nothing found.">
          Search uses exact words; try the funder&apos;s own term.
        </EmptyState>
      )}
      {hits && hits.length > 0 && (
        <Section id="results" title={`Results for “${q}”`} action={<span className="meta">{plural(hits.length, "section")}</span>}>
          <ol className="flex flex-col" aria-label={`Results for ${q}`}>
            {hits.map((hit) => <Hit key={hit.id} hit={hit} day={day} />)}
          </ol>
        </Section>
      )}

      <Section id="documents" title="Documents">
        <p className="text-sm text-muted-foreground">
          Each document&apos;s licence decides what we store and show. Documents waiting for their licence review come first and are not searched yet.
        </p>
        {admin && (
          <Collapsible title="Add a source" flat>
            <KnowledgeItemForm clientId={client.id} funders={view.funders} operator={view.operator} />
          </Collapsible>
        )}
        {view.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents yet.{admin ? " Add a source to start." : " An owner or admin adds them."}</p>
        ) : (
          // under Add a source, a rule keeps the form apart from the first document
          <ul className={`flex flex-col${admin ? " border-t" : ""}`} aria-label="Documents">
            {view.items.map((i) => {
              const check = i.lastCheckedAt ? checkWords(i.lastCheckCode, day(i.lastCheckedAt), i.retrievedAt !== null) : null;
              const lead = fetchedLead(i.retrievedAt && day(i.retrievedAt), check);
              const waiting = !i.reviewed && i.licenceStatus !== "excluded";
              return (
                <li key={i.id} id={`knowledge-item-${i.id}`} tabIndex={-1} aria-label={i.title}
                  className="flex min-w-0 scroll-mt-24 flex-col gap-1.5 border-t py-3 first:border-t-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 font-medium [overflow-wrap:anywhere]">
                      {i.title}
                      {i.versionLabel && <span className="font-normal text-muted-foreground"> · {i.versionLabel}</span>}
                    </p>
                    <span className="flex flex-wrap items-center gap-2">
                      {i.dataOrigin !== "live" && <TestDataTag words={TEST_DOCUMENT} />}
                      <ItemState item={i} />
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {i.docType === "nofo" ? <TermTip term={DOC_TYPE_WORDS.nofo!} tip={TERM_TIPS.nofo} /> : (DOC_TYPE_WORDS[i.docType] ?? "Document")}
                    {` · ${i.scope === "funder" && i.funder ? `${i.funder}'s grants` : i.scope === "program" ? "One grant" : "Every grant"}`}
                    {i.publisher && ` · ${i.publisher}`}
                    {i.ownerAgencyId === null && " · Shared with every agency"}
                  </p>
                  {i.summaryNote && <p className="text-sm [overflow-wrap:anywhere]">Our note: {i.summaryNote}</p>}
                  <p className="text-sm [overflow-wrap:anywhere]">
                    {i.sourceUrl ? <>Source: <SourceLink href={i.sourceUrl}>{host(i.sourceUrl)}</SourceLink></> : "Written by your agency"}
                  </p>
                  {i.mirrorUrl && (
                    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      Read on an unofficial mirror: <SourceLink href={i.mirrorUrl}>{host(i.mirrorUrl)}</SourceLink>
                    </p>
                  )}
                  {/* a reviewed link-only or excluded document is never fetched, so it has no freshness (ruling T8-a); one waiting for its check may be */}
                  {i.sourceUrl && (waiting || !neverFetched(i.licenceStatus, i.docType, i.licenceScope)) && (
                    <p className="text-sm text-muted-foreground">
                      {lead}
                      {check && <span className={/^Could not/.test(check) ? "font-medium text-warning" : undefined}>{`${lead ? " · " : ""}${check}`}</span>}
                    </p>
                  )}
                  {/* FR-3 (L22): a reviewed link-only or excluded one has no fetch state, so it says why nothing is stored */}
                  {i.sourceUrl && !waiting && neverFetched(i.licenceStatus, i.docType, i.licenceScope) && (
                    <p className="text-sm text-muted-foreground">{i.licenceStatus === "excluded" ? "Not stored: it is excluded." : "Not stored: its licence lets us link to it only."}</p>
                  )}
                  {i.supersededBy && <p className="text-sm font-medium text-warning">{replacedLine(i.supersededBy)}</p>}
                  {waiting && mayChange(i) && (
                    <Collapsible title="Record the licence check" label={`Record the licence check: ${i.title}`} flat>
                      <LicenceReviewForm
                        clientId={client.id}
                        item={{ id: i.id, title: i.title, host: i.sourceUrl ? host(i.sourceUrl) : null, docType: i.docType, mirror: i.mirrorUrl !== null, shared: i.ownerAgencyId === null }}
                      />
                    </Collapsible>
                  )}
                  {/* FR-3 (L20, L21): whoever cannot record the check is told who does, and where, so nobody waits on it as their own */}
                  {waiting && !mayChange(i) && (
                    <p className="text-sm text-muted-foreground">
                      {i.ownerAgencyId === null
                        ? `${admin ? "Nothing to do for your agency: the" : "The"} platform owner records the licence check of a shared document, on this page.`
                        : "An owner or admin of your agency records its licence check, on this page."}
                    </p>
                  )}
                  {admin && mayFetchAgain({ hasUrl: i.sourceUrl !== null, reviewed: i.reviewed, licenceStatus: i.licenceStatus, licenceScope: i.licenceScope, docType: i.docType, revoked: i.revoked, expired: i.expired }) && (
                    <RecheckButton clientId={client.id} itemId={i.id} title={i.title} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {view.total > view.items.length && (
          <p className="meta">Showing the first {KNOWLEDGE_LIST_MAX} documents: those waiting for a licence check first, then those whose licence was checked most recently, excluded ones last.</p>
        )}
      </Section>
    </div>
  );
}

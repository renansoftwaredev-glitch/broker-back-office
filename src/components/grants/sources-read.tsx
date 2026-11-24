import { dayIn } from "@/lib/format";
import type { ResearchSource } from "@/lib/grants/data";
import { NOT_READ_YET } from "@/lib/grants/jobs/infer-profile";
import { neverFetched } from "@/lib/grants/knowledge/licence";
import { AGENCY_OWN_DOCUMENT, checkWords, DOC_TYPE_WORDS, fetchedLead, LICENCE_WORDS, REPLACED_WORDS, replacedLine, WAITING_WORDS } from "@/lib/grants/knowledge/words";
import { SourceLink } from "./source-line";
import { TermTip } from "./term-tip";
import { TestDataTag } from "./test-data-note";

const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname : url);
const OWN = new Set(["public_domain_us_gov", "open_licence", "licensed", "permission_on_file"]);

function Source({ s, day, unread }: { s: ResearchSource; day: (iso: string) => string; unread: boolean }) {
  const licence = LICENCE_WORDS[s.licenceStatus];
  const check = s.lastCheckedAt ? checkWords(s.lastCheckCode, day(s.lastCheckedAt), s.retrievedAt !== null) : null;
  const lead = fetchedLead(s.retrievedAt && day(s.retrievedAt), check);
  return (
    <li aria-label={s.title} className="flex min-w-0 flex-col gap-1 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {s.title}
          {s.versionLabel && <span className="font-normal text-muted-foreground"> · {s.versionLabel}</span>}
        </p>
        <span className="flex flex-wrap items-center gap-2">
          {s.dataOrigin !== "live" && <TestDataTag words="Test data: not a real document" />}
          {/* as the Knowledge page: a replaced document, or one whose licence nobody checked yet, shows that, not the licence it was registered with */}
          {s.replacedBy
            ? <TermTip term={REPLACED_WORDS.label} tip={REPLACED_WORDS.tip} tone="warning" />
            : !s.reviewed && s.licenceStatus !== "excluded"
              ? <TermTip term={WAITING_WORDS.label} tip={WAITING_WORDS.tip} tone="warning" />
              : licence && <TermTip term={licence.label} tip={licence.tip} tone={OWN.has(s.licenceStatus) ? "success" : "neutral"} />}
        </span>
      </div>
      {s.replacedBy && <p className="text-sm font-medium text-warning [overflow-wrap:anywhere]">{replacedLine(s.replacedBy)}</p>}
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {DOC_TYPE_WORDS[s.docType] ?? "Document"} · Source: <SourceLink href={s.sourceUrl}>{host(s.sourceUrl)}</SourceLink>
      </p>
      {/* a reviewed link-only or excluded document is never fetched (ruling T8-a): it has no freshness line. FR-3 (L31): one still waiting
          for its licence check shows what was fetched, as the Knowledge page does, never the licence it was registered with */}
      {(!s.reviewed && s.licenceStatus !== "excluded") || !neverFetched(s.licenceStatus, s.docType, s.licenceScope) ? (
        <p className="text-sm text-muted-foreground">
          {lead}
          {check && <span className={/^Could not/.test(check) ? "font-medium text-warning" : undefined}>{`${lead ? " · " : ""}${check}`}</span>}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Not stored: its license lets us link to it only.</p>
      )}
      {/* fix round 1 (ruling T28b-a I-3): research stops reading a replaced document once its successor is read, so it says only that */}
      {s.replacedBy ? null : s.agencyOwn
        ? <p className="text-sm font-medium">{AGENCY_OWN_DOCUMENT}</p>
        : s.currentVersionId !== null && s.cannotRead
          ? <p className="text-sm font-medium">{`Cannot be read: ${s.cannotRead}`}</p>
          : unread && <p className="text-sm font-medium">{NOT_READ_YET}</p>}
    </li>
  );
}

// "Sources read" on the Funder research page (spec §16.1; F4): the grant's own official documents first, then its funders', each with its
// licence, whether and when it was retrieved (or why the last fetch failed) and its official page. Its text is never shown here. Task 26
// (T24-d; fix round 1): once research is built (`readVersionIds`, the versions it read), a document whose current version it has not read says
// so, the grant's own as well as the funder's. Task 28a (T26 N-4): one whose current version can never be read says "Cannot be read: <reason>"
// instead, research built or not; fix round 1 (T28a-a I-B): the agency's own document on a grant that is not its own says AGENCY_OWN_DOCUMENT.
// Task 28b: a document a newer one replaced says "Replaced by <newer title>" and never wears its licence chip as one in force.
export function SourcesRead({ sources, timeZone, readVersionIds = null }: { sources: readonly ResearchSource[]; timeZone: string; readVersionIds?: readonly number[] | null }) {
  const day = (iso: string) => dayIn(iso, timeZone);
  // a document with a version the research has not read; one never fetched has none, and says Not fetched yet instead
  const unread = (s: ResearchSource) => readVersionIds !== null && s.currentVersionId !== null && !readVersionIds.includes(s.currentVersionId);
  const own = sources.filter((s) => !s.funderLevel);
  const funders = sources.filter((s) => s.funderLevel);
  return (
    <>
      <p className="text-sm text-muted-foreground">The official documents this research reads. Each one&apos;s license decides what we store and quote from it.</p>
      {sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">No official document is recorded for this grant yet. Choose Research this funder to fetch them.</p>
      ) : (
        <>
          <Sources title="This grant's documents" list={own} day={day} unread={unread} />
          <Sources title="The funder's documents for all its grants" list={funders} day={day} unread={unread} />
        </>
      )}
    </>
  );
}

function Sources({ title, list, day, unread }: { title: string; list: readonly ResearchSource[]; day: (iso: string) => string; unread: (s: ResearchSource) => boolean }) {
  if (list.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul aria-label={title} className="flex flex-col">
        {list.map((s) => <Source key={s.id} s={s} day={day} unread={unread(s)} />)}
      </ul>
    </div>
  );
}

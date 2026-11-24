// Grant intelligence Task 21 (spec §6, §10; F2, F4, R3; rulings T13-j, T15 Minor 7, T21-a, T21-b): the Grant Finder's query, and the
// words the Finder and a grant's page show.
//  * finderQuerySchema reads the Finder's address: q trimmed and capped, each filter checked, other funding types off by default.
//  * searchOpportunities runs it through row-level security: public records and the agency's own, full-text search on `search`
//    (websearch_to_tsquery), FINDER_PAGE a page. A status filter filters on the shown status (grantStatus, the one authority), so test
//    data never counts as Open (F4): the database narrows the rows to those that can have it, then each is decided here (T21-b).
//  * Funding known not to be a grant is hidden unless asked for; an opportunity whose type is not stated yet stays shown (T21-a).
//  * Fix wave B (F-B1, I-5): a Grants.gov record not read in full yet is labelled so (detailRead). A filter on a field only the full record
//    has (applicant type, funding type, amount, cost sharing) leaves such records out; `unread` (the Finder's "Show them") keeps them.
//  * Text from a source is shown as plain text: entities read, tags and scripts dropped, paragraphs kept (parse5, already installed);
//    never as HTML. Only https addresses become links.
// Source names are this file's own words: staff cannot read grant_sources (T13-j).
import { type DefaultTreeAdapterTypes as T, parseFragment } from "parse5";
import { z } from "zod";
import type { Supabase } from "@/lib/actions/common";
import { allRows } from "@/lib/data/load";
import { dayIn, formatDateTime } from "@/lib/format";
import { formatMoneyShort, MAX_VALUE_CENTS } from "@/lib/money";
import { addDays, localDate } from "@/lib/time";
import { APPLICANT_CODES } from "./codes";
import { deadlineWords, grantStatus, type StatusInput, STATUS_WORDS } from "./status";

export const FINDER_PAGE = 50;
export const DETAIL_MAX_AGE_HOURS = 24;
const Q_MAX = 200;

export const SOURCE_NAMES: Readonly<Record<string, string>> = {
  grants_gov: "Grants.gov",
  sam_listings: "SAM.gov Assistance Listings",
  ca_grants_portal: "California Grants Portal",
  staff: "Entered by staff",
};
export const sourceName = (key: string): string => SOURCE_NAMES[key] ?? "Another source";

export const INSTRUMENTS = ["grant", "cooperative_agreement", "procurement_contract", "loan", "direct_payment", "insurance", "other"] as const;
export type Instrument = (typeof INSTRUMENTS)[number];
export const INSTRUMENT_WORDS: Readonly<Record<Instrument, string>> = {
  grant: "Grant", cooperative_agreement: "Cooperative agreement", procurement_contract: "Contract", loan: "Loan", direct_payment: "Direct payment",
  insurance: "Insurance", other: "Other funding",
};

// The statuses a person can filter on, in the order the Finder lists them
export const FINDER_STATUSES = ["open", "upcoming", "unverified", "closed", "historical", "program_only", "test_data"] as const;
export type FinderStatus = (typeof FINDER_STATUSES)[number];

// ---------------------------------------------------------------- the query

const blank = (v: unknown) => (v === "" ? undefined : v);
const list = (v: unknown) => [...new Set((v === undefined ? [] : Array.isArray(v) ? v : [v]).filter((x) => x !== ""))];
const text = (max: number) => z.string().optional().transform((s) => (s ?? "").trim().slice(0, max));
const dollars = (what: string) =>
  z.preprocess(blank, z.coerce.number({ error: `Enter the ${what} amount in whole dollars` }).int(`Enter the ${what} amount in whole dollars`).min(0, `Enter the ${what} amount in whole dollars`)
    .max(MAX_VALUE_CENTS / 100, `Enter a ${what} amount up to $1,000,000,000`).optional());

const whole = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 0 && n <= MAX_VALUE_CENTS / 100;

export const finderQuerySchema = z
  .object({
    q: text(Q_MAX),
    status: z.preprocess(list, z.array(z.enum(FINDER_STATUSES))),
    applicant: z.preprocess(list, z.array(z.enum(Object.keys(APPLICANT_CODES) as [string, ...string[]]))),
    instrument: z.preprocess(blank, z.enum(INSTRUMENTS).optional()),
    funder: text(Q_MAX),
    closes_within_days: z.preprocess(blank, z.coerce.number().int().min(1).max(365).optional()),
    amount_min: dollars("lowest"),
    amount_max: dollars("highest"),
    cost_sharing: z.preprocess(blank, z.enum(["required", "none"]).optional()),
    aln: z.preprocess(blank, z.string().trim().regex(/^\d{2}\.[0-9A-Za-z]{3}$/).optional()),
    source: z.preprocess(blank, z.enum(["grants_gov", "sam_listings", "staff"]).optional()),
    other_types: z.preprocess((v) => v === "on" || v === "true" || v === "1" || v === true, z.boolean()),
    unread: z.preprocess((v) => v === "on" || v === "true" || v === "1" || v === true, z.boolean()),
    page: z.preprocess(blank, z.coerce.number().int().min(1).max(10_000).default(1)),
  })
  .superRefine((d, ctx) => {
    // only two amounts that are both valid are compared: a bad one already has its own message (fix round 1, Minor 9)
    if (whole(d.amount_min) && whole(d.amount_max) && d.amount_min > d.amount_max) {
      ctx.addIssue({ code: "custom", path: ["amount_max"], message: "The highest amount is less than the lowest" });
    }
  });
export type FinderQuery = z.output<typeof finderQuerySchema>;

/** A filter on a field only a full record has is on: applicant type, funding type, amount or cost sharing (F-B1). */
export const detailFiltered = (q: FinderQuery): boolean =>
  q.applicant.length > 0 || Boolean(q.instrument) || q.amount_min !== undefined || q.amount_max !== undefined || Boolean(q.cost_sharing);

const LISTS = new Set(["status", "applicant"]);
const TYPED = new Set(["amount_min", "amount_max"]); // what a person types: a problem with it is said; any other bad value is dropped quietly

/** The Finder's address as its query. A field that does not parse is left out of the search; for the amounts a person typed, it says so. */
export function parseFinderQuery(params: Record<string, string | string[] | undefined>): { query: FinderQuery; problems: string[] } {
  const input: Record<string, unknown> = {};
  for (const key of Object.keys(finderQuerySchema.shape)) {
    const value = params[key];
    input[key] = LISTS.has(key) || !Array.isArray(value) ? value : value[0];
  }
  const problems: string[] = [];
  for (;;) {
    const parsed = finderQuerySchema.safeParse(input);
    if (parsed.success) return { query: parsed.data, problems };
    const bad = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))].filter((key) => input[key] !== undefined);
    if (bad.length === 0) return { query: finderQuerySchema.parse({}), problems };
    for (const issue of parsed.error.issues) if (TYPED.has(String(issue.path[0]))) problems.push(`${issue.message}. It is left out of the search.`);
    for (const key of bad) delete input[key];
  }
}

// ---------------------------------------------------------------- the search

const LIST_COLUMNS =
  "id, source_key, record_type, data_origin, title, funder_name, instruments, is_grant, source_status, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, award_floor_cents, award_ceiling_cents, last_verified_at, retrieved_at, detail_retrieved_at, review_state, recheck_due, content_hash";

export type GrantStatus = ReturnType<typeof grantStatus>;
export type FinderRow = {
  id: number;
  title: string;
  funder: string | null;
  status: GrantStatus;
  deadline: string;
  award: string;
  funding: string | null; // "Not a grant: loan"; null for a grant
  sourceKey: string;
  dataOrigin: string;
  retrievedAt: string;
  lastVerifiedAt: string | null;
  detailRead: boolean; // false: a Grants.gov record not read in full yet ("Details not read yet")
};

const UNREAD = "and(source_key.eq.grants_gov,detail_retrieved_at.is.null)"; // a Grants.gov record not read in full yet

// A superset in SQL of the records each shown status can come from (grantStatus decides each one exactly afterwards).
const LIVE_OPPORTUNITY = "data_origin.eq.live,record_type.eq.opportunity";
const SUPERSET: Readonly<Record<FinderStatus, string>> = {
  test_data: "data_origin.neq.live",
  program_only: "and(data_origin.eq.live,record_type.eq.program)",
  historical: `and(${LIVE_OPPORTUNITY},or(source_status.eq.archived,archive_date.not.is.null))`,
  upcoming: `and(${LIVE_OPPORTUNITY},source_status.in.(forecasted,upcoming))`,
  // active: the California Grants Portal's posted (readsAsPosted); SAM.gov's active listings are programs, left out by record_type
  open: `and(${LIVE_OPPORTUNITY},source_status.in.(posted,open,active))`,
  closed: `and(${LIVE_OPPORTUNITY},source_status.in.(closed,posted,open,active))`,
  unverified: `and(${LIVE_OPPORTUNITY},source_status.not.in.(closed,archived))`,
};
const superset = (statuses: readonly FinderStatus[]) => (Object.keys(SUPERSET) as FinderStatus[]).filter((s) => statuses.includes(s)).map((s) => SUPERSET[s]).join(",");

type ListRecord = { id: number; content_hash: string } & Record<string, unknown>;
type Reviewed = Map<string, { at: string; tz: string }>;

// The funder's stated deadlines from the agency's approved requirement reviews, by record and version (spec §4.4: a new version voids one):
// of the records `ids` names (a page's), or of every record (a status filter decides on all of its candidates).
export async function reviewedDeadlines(supabase: Supabase, agencyId: number, ids?: number[]): Promise<Reviewed> {
  const found = await allRows(
    (from, to) => {
      const query = supabase.from("grant_requirement_reviews").select("id, opportunity_id, content_hash, deadline_at, deadline_tz").eq("owner_agency_id", agencyId)
        .not("approved_at", "is", null).not("deadline_at", "is", null);
      return (ids ? query.in("opportunity_id", ids) : query).order("id").range(from, to);
    },
    "load the reviewed deadlines",
  );
  return new Map(found.flatMap((r) => (r.deadline_at && r.deadline_tz ? [[`${r.opportunity_id}:${r.content_hash}`, { at: r.deadline_at, tz: r.deadline_tz }] as const] : [])));
}

/** The record as grantStatus and deadlineWords read it, with the reviewed deadline of its current version when there is one. */
export const statusInput = (r: ListRecord, reviewed: Reviewed): StatusInput =>
  ({ ...r, reviewed_deadline: reviewed.get(`${r.id}:${r.content_hash}`) ?? null }) as unknown as StatusInput; // the table's checks hold these unions

/** Searches the grants (see the top of this file). `now` decides each status; the deadline window counts from today in New York. `only`: just
 *  these records, ranked as without it (Task 47: the programs that may cover our services; shortcut: the ids go in the address, fine for a few
 *  hundred programs; past that, filter through an embed of grant_program_details instead). */
export async function searchOpportunities(supabase: Supabase, q: FinderQuery, { agencyId, now = new Date(), only }: { agencyId: number; now?: Date; only?: readonly number[] }): Promise<{ rows: FinderRow[]; total: number }> {
  if (only?.length === 0) return { rows: [], total: 0 };
  const today = localDate(now, "America/New_York");
  const filtered = (count: boolean) => {
    let query = supabase.from("grant_opportunities").select(LIST_COLUMNS, { count: count ? "exact" : undefined })
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`); // a member of two agencies sees only this client's agency's own records
    if (!q.other_types && !q.instrument) query = query.or("is_grant.eq.true,and(instruments.eq.{},record_type.eq.opportunity)");
    if (q.q) query = query.textSearch("search", q.q, { type: "websearch", config: "english" });
    // a filter on a field only the full record has; with `unread`, the records not read in full yet stay beside it (F-B1)
    const detail = (filter: string) => (query = query.or(q.unread ? `${filter},${UNREAD}` : filter));
    if (q.applicant.length > 0) detail(`applicant_codes.ov.{${q.applicant.join(",")}}`);
    if (q.instrument) detail(`instruments.cs.{${q.instrument}}`);
    if (q.funder) query = query.ilike("funder_name", `%${q.funder}%`);
    if (q.closes_within_days) query = query.gte("close_date", today).lte("close_date", addDays(today, q.closes_within_days));
    if (q.cost_sharing) detail(`cost_sharing.eq.${q.cost_sharing === "required"}`);
    if (q.aln) query = query.contains("assistance_listings", [q.aln]);
    if (q.source) query = query.eq("source_key", q.source);
    if (q.amount_min !== undefined) {
      const c = q.amount_min * 100;
      detail(`award_ceiling_cents.gte.${c},and(award_ceiling_cents.is.null,award_floor_cents.gte.${c})`);
    }
    if (q.amount_max !== undefined) {
      const c = q.amount_max * 100;
      detail(`award_floor_cents.lte.${c},and(award_floor_cents.is.null,award_ceiling_cents.lte.${c})`);
    }
    if (q.status.length > 0) query = query.or(superset(q.status));
    if (only) query = query.in("id", [...only]);
    return query.order("open_date", { ascending: false, nullsFirst: false }).order("id", { ascending: false });
  };
  const from = (q.page - 1) * FINDER_PAGE;

  if (q.status.length === 0) {
    const { data, count, error } = await filtered(true).range(from, from + FINDER_PAGE - 1);
    if (error?.code === "PGRST103") {
      // a page past the last one (a bookmark, or records that left): none on it, and the real total, so the page offers the last one
      const head = await filtered(true).range(0, 0);
      if (head.error) throw new Error(`Could not count the grants (database error ${head.error.code ?? "unknown"})`);
      return { rows: [], total: head.count ?? 0 };
    }
    if (error) throw new Error(`Could not search the grants (database error ${error.code ?? "unknown"})`);
    const found = (data ?? []) as unknown as ListRecord[];
    const reviewed = found.length > 0 ? await reviewedDeadlines(supabase, agencyId, found.map((r) => r.id)) : new Map();
    return { rows: found.map((r) => finderRow(r, reviewed, now)), total: count ?? 0 };
  }
  // shortcut: every row the database narrows to is read and decided here, then paged; past a few thousand records, move grantStatus into SQL
  const found = (await allRows((a, b) => filtered(false).range(a, b), "search the grants")) as unknown as ListRecord[];
  const reviewed = found.length > 0 ? await reviewedDeadlines(supabase, agencyId) : new Map();
  const matching = found.map((r) => finderRow(r, reviewed, now)).filter((r) => (q.status as readonly string[]).includes(r.status.shown));
  return { rows: matching.slice(from, from + FINDER_PAGE), total: matching.length };
}

function finderRow(r: ListRecord, reviewed: Reviewed, now: Date): FinderRow {
  const input = statusInput(r, reviewed);
  const s = r as unknown as {
    source_key: string; data_origin: string; record_type: string; title: string; funder_name: string | null; instruments: string[]; is_grant: boolean;
    award_floor_cents: number | null; award_ceiling_cents: number | null; retrieved_at: string; last_verified_at: string | null; detail_retrieved_at: string | null;
  };
  return {
    id: r.id,
    title: plainText(s.title),
    funder: s.funder_name ? plainText(s.funder_name) || null : null,
    status: grantStatus(input, now),
    deadline: s.record_type === "program" ? "A program: no deadline of its own" : deadlineSourceWords(input, s),
    award: awardWords(s.award_floor_cents, s.award_ceiling_cents),
    funding: fundingLabel(s.instruments, s.is_grant, s.record_type),
    sourceKey: s.source_key,
    dataOrigin: s.data_origin,
    retrievedAt: s.retrieved_at,
    lastVerifiedAt: s.last_verified_at,
    detailRead: !(s.source_key === "grants_gov" && s.detail_retrieved_at === null),
  };
}

// ---------------------------------------------------------------- words

const NOT_GRANT: Readonly<Record<string, string>> = {
  procurement_contract: "contract", loan: "loan", direct_payment: "direct payment", insurance: "insurance", other: "other funding",
};

/** "Not a grant: loan" for funding known not to be a grant; "Funding type not stated" for an opportunity that states none; null for a grant. */
export function fundingLabel(instruments: readonly string[], isGrant: boolean, recordType: string): string | null {
  if (isGrant) return null;
  const other = instruments.find((i) => Object.hasOwn(NOT_GRANT, i));
  if (other) return `Not a grant: ${NOT_GRANT[other]}`;
  return recordType === "opportunity" ? "Funding type not stated" : "Not a grant: no funding type stated";
}

export function awardWords(floor: number | null, ceiling: number | null): string {
  if (floor !== null && ceiling !== null) return floor === ceiling ? formatMoneyShort(floor) : `${formatMoneyShort(floor)} to ${formatMoneyShort(ceiling)}`;
  if (ceiling !== null) return `Up to ${formatMoneyShort(ceiling)}`;
  if (floor !== null) return `From ${formatMoneyShort(floor)}`;
  return "Not stated";
}

/** Why the status reads as it does ("Last verified more than 72 hours ago; last seen Open, Nov 10, 2026"), or null (spec §6). */
export function statusReason(s: GrantStatus, lastVerifiedAt: string | null, timeZone: string): string | null {
  if (s.shown === "test_data" || !s.reason) return null;
  const why = `${s.reason.charAt(0).toUpperCase()}${s.reason.slice(1)}`;
  if (s.shown !== "unverified" || s.verification !== "stale") return why;
  return `${why}; last seen ${STATUS_WORDS[s.underlying]}${lastVerifiedAt ? `, ${dayIn(lastVerifiedAt, timeZone)}` : ""}`;
}

type Provenance = { source_key: string; data_origin: string };

/** deadlineWords naming the source only for live data: test data never names a real source or a funder (F4; Task 21 re-review 1; P1, P2). */
export function deadlineSourceWords(r: Parameters<typeof deadlineWords>[0], p: Provenance): string {
  return deadlineWords(r, p.data_origin !== "live" ? null : p.source_key === "staff" ? "staff" : sourceName(p.source_key));
}

/**
 * Where a record comes from, in words (spec §6 provenance; F4; fix round 1, Minors 2 and 3). Test data never names a real source: it says
 * "Test data", as its banner does. A staff-entered record was entered by staff. `short`: the day only, for a list row.
 */
export function sourceLineWords(r: Provenance & { retrieved_at: string; last_verified_at: string | null }, timeZone: string, short = false): string {
  const when = short ? dayIn(r.retrieved_at, timeZone) : formatDateTime(r.retrieved_at, timeZone);
  if (r.data_origin !== "live") return `Test data, loaded ${when}`; // never verified (the table's check)
  const from = r.source_key === "staff" ? `Entered by staff on ${when}` : `From ${sourceName(r.source_key)}, retrieved ${when}`;
  return r.last_verified_at ? `${from}, last verified ${dayIn(r.last_verified_at, timeZone)}` : from;
}

/** The words a grant's page uses for its record's origin: who changed it, its official link, no change yet, and its source-field rules. */
export function originWords(r: Provenance): { subject: string; link: string; unchanged: string; fields: string } {
  if (r.data_origin !== "live") {
    return { subject: "The test data", link: "The address in the test record", unchanged: "No change recorded since the test data was loaded.", fields: "From the test record's own fields" };
  }
  if (r.source_key === "staff") return { subject: "Staff", link: "The official page", unchanged: "No change recorded since it was entered.", fields: "From the record's own fields" };
  const source = sourceName(r.source_key);
  return { subject: source, link: `The record on ${source}`, unchanged: `No change recorded since ${source} first gave this record.`, fields: `From the ${source} record's own fields` };
}

/** Where a requirement comes from and its review state. A rule approved for an older version of the record counts as waiting (T13-l). */
export function requirementState(q: { origin: string; review_state: string; approved_hash: string | null }, contentHash: string, fields: string): string {
  if (q.origin === "source_field") return fields;
  const who = q.origin === "document_extract" ? "Drafted from an official document" : "Entered by staff";
  if (q.review_state !== "approved") return `${who}, waiting for review`;
  return q.approved_hash === contentHash ? `${who}, approved` : `${who}, approved for an earlier version: waiting for review again`;
}

/** A Grants.gov record read in full more than DETAIL_MAX_AGE_HOURS ago (or never) is read again; test data and other sources never are (F4). */
export function detailDue(r: { source_key: string; data_origin: string; detail_retrieved_at: string | null }, now: Date): boolean {
  if (r.source_key !== "grants_gov" || r.data_origin !== "live") return false;
  return r.detail_retrieved_at === null || !(now.getTime() - new Date(r.detail_retrieved_at).getTime() < DETAIL_MAX_AGE_HOURS * 3_600_000);
}

/** The address when it is https (the only kind a source's link is shown as), else null. */
export function httpsUrl(value: unknown): string | null {
  return typeof value === "string" && /^https:\/\/[^\s]+$/.test(value) && URL.canParse(value) ? value : null;
}

// ---------------------------------------------------------------- source text

const MAX_HTML = 200_000; // RAW_MAX_BYTES: no stored field is longer
const SKIP = new Set(["script", "style", "template", "noscript", "head", "iframe", "object", "svg", "math"]);
// private.grant_text_key (SQL) breaks the text at exactly these tags and drops SKIP's like this walk: change both together (I-N2)
const BLOCK = new Set(["address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "li", "ol", "p", "pre",
  "section", "table", "td", "th", "tr", "ul"]);
const squash = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();

/**
 * A source's text (Grants.gov sends titles with entities and descriptions as HTML) as plain paragraphs: entities read, tags dropped,
 * scripts and styles dropped with their content, a paragraph per block element, <br> and blank line. Walked with a stack, so deep nesting
 * cannot exhaust the call stack. `limit`: the most of the markup read (Phase 3 Task 7: an official page passes OFFICIAL_LIMITS.maxChars and
 * refuses a longer page itself, so its text is never cut short).
 */
export function sourceText(html: string | null | undefined, limit = MAX_HTML): string[] {
  if (!html) return [];
  const lines: string[] = [];
  let line = "";
  const flush = () => {
    const t = squash(line);
    if (t) lines.push(t);
    line = "";
  };
  const stack: (T.ChildNode | "end")[] = [...parseFragment(html.slice(0, limit)).childNodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === "end") flush();
    else if (node.nodeName === "#text") {
      const parts = (node as T.TextNode).value.split(/\n[^\S\n]*\n/); // a blank line in plain text is a paragraph break
      parts.forEach((part, i) => {
        if (i > 0) flush();
        line += part;
      });
    } else if ("tagName" in node && !SKIP.has(node.tagName)) {
      if (BLOCK.has(node.tagName)) {
        flush();
        stack.push("end");
      }
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
    }
  }
  flush();
  return lines;
}

/** A source's short text (a title, a funder) on one line, entities read and tags dropped. */
export const plainText = (html: string | null | undefined): string => sourceText(html).join(" ");


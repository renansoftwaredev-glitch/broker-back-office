// Grants.gov's keyless legacy API (spec §5.1, Task 15): search2 for a page of forecasted and posted opportunities, fetchOpportunity for one
// record's detail. The field names are the live API's, recorded 2026-11-14 (tests/fixtures/grants/grants-gov), which differ from its docs
// in places (agency, cfdaList, cfdas[].cfdaNumber, ost). Every response is parsed with zod: a search hit that fails is skipped and counted,
// a detail that fails throws. Requests carry no customer data, and a generic client name as the only identifying header (spec §5.3).
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import {
  capRaw, closeFields, parseSourceDate, type CloseDefault, type GrantsGovBackend, type Instrument, type NormalizedOpportunity, type SearchOpportunity,
} from "./normalized";

const ORIGIN = "https://api.grants.gov";
// shortcut: 25 is the only page size checked live (search2 documents no maximum); raise it once the smoke run proves a larger one
const SEARCH_ROWS = 25;
const TIMEOUT_MS = 15_000;
const RETRIES = 3;
const MAX_WAIT_MS = 10_000; // a longer Retry-After is left to the job queue (the error carries it)
const HEADERS = { "Content-Type": "application/json", "User-Agent": "TrifectaCRM-grants/1.0" };
const STATUSES = ["forecasted", "posted", "closed", "archived"] as const;
// Grants.gov's funding instrument codes (search2's fundingInstruments facet, 2026-11-14); any other code is "other"
const INSTRUMENTS: Readonly<Record<string, Instrument>> = { G: "grant", CA: "cooperative_agreement", PC: "procurement_contract", O: "other" };
// The record page (spec §5.1) and its attachment link, as grants.gov's own page script builds it (GRANTS_WS_ENV + /grantsws/rest/opportunity/att/download/<id>)
const officialUrl = (id: string | number) => `https://grants.gov/search-results-detail/${id}`;
const attachmentUrl = (id: number) => `https://apply07.grants.gov/grantsws/rest/opportunity/att/download/${id}`;

// The bounds the table checks, so a record that would be refused is skipped instead of sticking the sync
const title = z.string().max(1000).refine((s) => s.trim() !== "");
const Hit = z.object({
  id: z.string().regex(/^\d{1,12}$/),
  number: z.string().max(200).optional(),
  title,
  agencyCode: z.string().max(100).optional(),
  agency: z.string().max(500).optional(),
  openDate: z.string().optional(),
  closeDate: z.string().optional(),
  oppStatus: z.enum(STATUSES),
  cfdaList: z.array(z.string()).optional(),
});
const Code = z.object({ id: z.string(), description: z.string().optional() });
const Block = z.object({ // a synopsis or a forecast
  postingDate: z.string().optional(),
  responseDate: z.string().optional(),
  responseDateDesc: z.string().optional(),
  estApplicationResponseDateDesc: z.string().optional(),
  archiveDate: z.string().optional(),
  lastUpdatedDate: z.string().optional(),
  synopsisDesc: z.string().optional(),
  forecastDesc: z.string().optional(),
  fundingDescLinkUrl: z.string().optional(),
  fundingDescLinkDesc: z.string().optional(),
  costSharing: z.boolean().optional(),
  awardFloor: z.string().optional(),
  awardCeiling: z.string().optional(),
  estimatedFunding: z.string().optional(),
  numberOfAwards: z.string().optional(),
  applicantEligibilityDesc: z.string().optional(),
  applicantTypes: z.array(Code).optional(),
  fundingInstruments: z.array(Code).optional(),
  fundingActivityCategories: z.array(Code).optional(),
});
const Detail = z.object({
  id: z.number().int().positive(),
  opportunityNumber: z.string().max(200).optional(),
  opportunityTitle: title,
  owningAgencyCode: z.string().max(100).optional(),
  agencyDetails: z.object({ agencyName: z.string().max(500).optional() }).optional(),
  docType: z.string().optional(),
  ost: z.string().refine((s) => (STATUSES as readonly string[]).includes(s.toLowerCase())),
  synopsis: Block.optional(),
  forecast: Block.optional(),
  synopsisAttachmentFolders: z.array(z.unknown()).optional(), // each folder and attachment is parsed alone (attachmentsOf)
  cfdas: z.array(z.object({ cfdaNumber: z.string().optional() })).optional(),
});
const Folder = z.object({ synopsisAttachments: z.array(z.unknown()) });
const Attachment = z.object({ id: z.number().int().positive(), fileName: z.string().min(1), mimeType: z.string().optional(), fileLobSize: z.number().int().nonnegative().optional() });
const Envelope = z.object({ errorcode: z.number(), data: z.unknown().optional() });
const SearchData = z.object({ hitCount: z.number().int().nonnegative(), oppHits: z.array(z.unknown()) });
const NotFound = z.object({ id: z.never().optional(), errorMessages: z.array(z.string()).refine((m) => m.some((s) => /no record found/i.test(s))) });

const given = (s: string | undefined): s is string => s !== undefined && s.trim() !== "";
const text = (s: string | undefined): string | null => (given(s) ? s : null);
const set = (xs: (string | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => !!x?.trim()))].sort();
const cents = (s: string | undefined): number | null => {
  const v = s?.replace(/,/g, "").trim() ?? "";
  const c = /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : NaN; // "none" and the like are not stated
  return Number.isSafeInteger(c) ? c : null;
};
const https = (...urls: (string | undefined)[]): string | null =>
  urls.map((u) => u?.trim() ?? "").find((u) => /^https:\/\/\S+$/.test(u) && u.length <= 2000) ?? null;
const ZONES: Readonly<Record<string, string>> = { EST: "-05:00", EDT: "-04:00" };
// "Mar 31, 2025 09:10:59 AM EDT" as an instant; null for any other form
function instant(s: string | undefined): string | null {
  const m = /^([A-Z][a-z]{2} \d{1,2}, \d{4}) (\d{2}):([0-5]\d):([0-5]\d) (AM|PM) (EST|EDT)$/.exec(s?.trim() ?? "");
  const date = m && parseSourceDate(m[1]);
  if (!m || !date || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const hour = (Number(m[2]) % 12) + (m[5] === "PM" ? 12 : 0);
  return new Date(`${date}T${String(hour).padStart(2, "0")}:${m[3]}:${m[4]}${ZONES[m[6]!]}`).toISOString();
}

// The attachments of every folder; a folder or attachment that does not parse is dropped, so one odd file never blocks the whole detail.
function attachmentsOf(folders: unknown[]): NormalizedOpportunity["attachments"] {
  return folders.flatMap((f) => Folder.safeParse(f).data?.synopsisAttachments ?? []).flatMap((item) => {
    const a = Attachment.safeParse(item).data;
    return a ? [{ name: a.fileName, url: attachmentUrl(a.id), mime: text(a.mimeType), size: a.fileLobSize ?? null }] : [];
  });
}

/**
 * One search2 hit as a search record, or null when it does not parse. It holds only the keys the hit carries with a value: a field
 * search2 sends as "" (or an empty list) is left out, never sent as null, so a search never clears what a detail fetch wrote; without
 * closeDate, the other three close fields are left out too (ruling T15-h).
 */
export function mapSearchHit(hit: unknown, closeDefault: CloseDefault): SearchOpportunity | null {
  const parsed = Hit.safeParse(hit);
  if (!parsed.success) return null;
  const h = parsed.data;
  const r: SearchOpportunity = {
    source_key: "grants_gov", source_id: h.id, record_type: "opportunity", backend: "legacy", official_url: officialUrl(h.id),
    source_status: h.oppStatus, title: h.title,
  };
  if (given(h.number)) r.opportunity_number = h.number;
  if (given(h.agency)) r.funder_name = h.agency;
  if (given(h.agencyCode)) r.funder_code = h.agencyCode;
  // a date that does not parse is left out like "", so only the detail fetch decides it
  const open = given(h.openDate) ? parseSourceDate(h.openDate) : null;
  if (open) r.open_date = open;
  const close = given(h.closeDate) ? parseSourceDate(h.closeDate) : null;
  if (close) Object.assign(r, closeFields(close, closeDefault));
  const listings = set(h.cfdaList ?? []);
  if (listings.length > 0) r.assistance_listings = listings;
  return r;
}

/** One fetchOpportunity record (its `data`) as the full normalized record, or null when it does not parse. */
export function mapDetail(data: unknown, closeDefault: CloseDefault): NormalizedOpportunity | null {
  const parsed = Detail.safeParse(data);
  if (!parsed.success) return null;
  const d = parsed.data;
  const forecast = d.docType === "forecast";
  const b = forecast ? d.forecast : d.synopsis;
  if (!b) return null; // a shape change must not blank the stored detail
  return {
    source_key: "grants_gov", source_id: String(d.id), record_type: "opportunity", backend: "legacy", simpler_id: null,
    opportunity_number: text(d.opportunityNumber), title: d.opportunityTitle, funder_name: text(d.agencyDetails?.agencyName),
    funder_code: text(d.owningAgencyCode), official_url: officialUrl(d.id),
    // the link is often http with its https form in the description beside it; an http-only link is not kept (the column is https only)
    additional_info_url: https(b.fundingDescLinkUrl, b.fundingDescLinkDesc),
    instruments: set((b.fundingInstruments ?? []).map((i) => INSTRUMENTS[i.id] ?? "other")) as Instrument[],
    source_status: d.ost.toLowerCase(),
    open_date: parseSourceDate(b.postingDate),
    // a forecast's response date is an estimate, and search2 gives a forecast no close date: it stays null in both, so they agree
    ...closeFields(forecast ? null : parseSourceDate(b.responseDate), closeDefault),
    close_date_text: text(forecast ? b.estApplicationResponseDateDesc : b.responseDateDesc),
    rolling: false, // Grants.gov has no rolling-deadline field
    archive_date: parseSourceDate(b.archiveDate),
    award_floor_cents: cents(b.awardFloor), award_ceiling_cents: cents(b.awardCeiling), total_funding_cents: cents(b.estimatedFunding),
    expected_awards: /^\d{1,9}$/.test(b.numberOfAwards?.trim() ?? "") ? Number(b.numberOfAwards) : null,
    cost_sharing: b.costSharing ?? null,
    applicant_codes: set((b.applicantTypes ?? []).map((a) => a.id)),
    eligibility_text: text(b.applicantEligibilityDesc),
    locations: null, // not stated by Grants.gov
    assistance_listings: set((d.cfdas ?? []).map((c) => c.cfdaNumber)),
    description: text(forecast ? b.forecastDesc : b.synopsisDesc),
    activities: text((b.fundingActivityCategories ?? []).map((c) => c.description ?? "").filter(Boolean).join("; ")),
    submission_text: null, // not stated by Grants.gov
    attachments: attachmentsOf(d.synopsisAttachmentFolders ?? []),
    source_updated_at: instant(b.lastUpdatedDate),
    raw: capRaw(d), // the parsed record: the fields read, without the revision history
  };
}

// How long to wait before retrying a failed call, or null to give up: 429, 5xx and network failures, at most RETRIES times, within the
// deadline; Retry-After first, else 1, 2 and 4 s ± 20%.
export function retryWait(error: unknown, attempt: number, deadline: number | undefined): number | null {
  if (!(error instanceof ProviderError) || attempt >= RETRIES) return null;
  if (error.status !== null && error.status !== 429 && error.status < 500) return null;
  const wait = error.retryAfterMs ?? 1_000 * 2 ** attempt * (0.8 + 0.4 * Math.random());
  return wait > MAX_WAIT_MS || (deadline !== undefined && Date.now() + wait >= deadline) ? null : wait;
}

/** The legacy backend. `closeDefault` is grant_sources.default_close_* for grants_gov (null when Grants.gov states none). */
export function legacyBackend(opts: { fetchImpl?: typeof fetch; closeDefault?: CloseDefault } = {}): GrantsGovBackend {
  const closeDefault = opts.closeDefault ?? null;

  // The response's `data`, after its own error code says it worked.
  async function call(path: string, body: object, deadline: number | undefined): Promise<unknown> {
    const url = `${testBase("GRANTS_GOV_BASE_URL") ?? ORIGIN}/v1/api/${path}`; // refused in production when set (Task 89)
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      let received: string;
      try {
        // redirect "error" (fix wave C, L2): a request never follows a redirect to another origin or to http
        response = await providerFetch("grants.gov", url, { method: "POST", headers: HEADERS, body: JSON.stringify(body), cache: "no-store", redirect: "error" }, { timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl });
        // a body that stops part-way (a timeout or a reset connection) is a network failure like any other, never a shape change
        received = await response.text().catch((error: unknown) => {
          const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
          throw new ProviderError(timedOut ? "GRANTS_GOV_TIMEOUT" : "GRANTS_GOV_NETWORK", null, true, null);
        });
      } catch (error) {
        const wait = retryWait(error, attempt, deadline);
        if (wait === null) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(received);
      } catch {
        parsed = undefined; // read in full but not JSON: a shape change
      }
      const envelope = Envelope.safeParse(parsed);
      if (!envelope.success) throw new ProviderError("GRANTS_GOV_SHAPE", response.status, true, null);
      if (envelope.data.errorcode !== 0) throw new ProviderError("GRANTS_GOV_API_ERROR", response.status, true, null);
      return envelope.data.data;
    }
  }

  return {
    name: "legacy",
    async search(page, deadline) {
      if (!Number.isSafeInteger(page) || page < 1) throw new RangeError("Pages start at 1.");
      const start = (page - 1) * SEARCH_ROWS;
      const data = SearchData.safeParse(await call("search2", { oppStatuses: "forecasted|posted", rows: SEARCH_ROWS, startRecordNum: start }, deadline));
      if (!data.success) throw new ProviderError("GRANTS_GOV_SHAPE", 200, true, null);
      const records = data.data.oppHits.map((hit) => mapSearchHit(hit, closeDefault)).filter((r) => r !== null);
      const hits = data.data.oppHits.length;
      return { records, total: data.data.hitCount, skipped: hits - records.length, hasMore: hits > 0 && start + hits < data.data.hitCount };
    },
    async fetch(sourceId, deadline) {
      if (!/^\d{1,12}$/.test(sourceId)) throw new RangeError("A Grants.gov id is a number.");
      const data = await call("fetchOpportunity", { opportunityId: Number(sourceId) }, deadline);
      // An unknown id is errorcode 0 with a data block that has no id and says so (recorded live: fetch-1.json); any other empty answer throws
      if (NotFound.safeParse(data).success) return null;
      const record = mapDetail(data, closeDefault);
      if (!record || record.source_id !== sourceId) throw new ProviderError("GRANTS_GOV_SHAPE", 200, true, null);
      return record;
    },
  };
}

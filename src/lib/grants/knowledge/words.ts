// Phase 3 Task 8 (spec §7.2, §7.3, §15.6, §16.2): the Knowledge page's words. Pure and client-safe: the page, its forms and searchKnowledge
// read the same tables. The one table of a document check's code to words is CHECK_WORDS (ruling T7-h), read by checkWords: a fetch that
// failed (the codes fetchOfficial in fetch.ts returns with status failed or too_large) reads "Could not re-check on <date>" once a version
// exists and "Could not fetch on <date>" before one does (fix round 1, M-5); blocked_terms, blocked_robots (FR-2), save_failed and the parse
// codes of fetch-official-document.ts have their own words.
import { type LicenceFields, licenceAllows, neverFetched } from "./licence";

export const LICENCE_WORDS: Readonly<Record<string, { label: string; tip: string }>> = {
  public_domain_us_gov: {
    label: "Public domain",
    tip: "A work of the US federal government (17 U.S.C. 105). We may store, quote and summarize it, always with its citation.",
  },
  open_licence: {
    label: "Open license",
    tip: "Published under an open license. We store and quote it only when the license allows commercial use and changes, with its attribution.",
  },
  licensed: { label: "Licensed", tip: "We hold an agreement for it. We use it only as far as the agreement allows, and only until it ends." },
  permission_on_file: {
    label: "Permission on file",
    tip: "Its owner gave us signed permission. We use it only as far as the permission allows, and only until it ends.",
  },
  agency_owned: { label: "Our own writing", tip: "Written by your agency, such as a playbook, and approved by an owner or admin." },
  link_only: { label: "Link only", tip: "We keep its title, its link and our own note. No text from it is stored or shown." },
  excluded: { label: "Excluded", tip: "Never used. The reason is kept so nobody adds it again." },
};

export const WAITING_WORDS = {
  label: "Waiting for license review",
  tip: "Nobody has recorded what its license allows yet. Until an owner or admin records the license check, it is not searched and no text from it is used.",
} as const;

// Task 9 fix round 1 (ruling T9-e): why the licence check of a sample application offers only Link only and Exclude
export const SAMPLE_WORDS =
  "A sample application belongs to the applicant who wrote it. We keep its title, its link and our own note, and never store or show its text.";

export const REVOKED_WORDS = {
  label: "License withdrawn",
  tip: "The license or permission was withdrawn. Its stored text was deleted, and it is no longer searched or used.",
} as const;
export const EXPIRED_WORDS = { label: "License ended", tip: "Its license or permission has ended, so it is no longer searched or used." } as const;
// Task 28b: a document superseded by a newer one is never shown as the current one
export const REPLACED_WORDS = {
  label: "Replaced",
  tip: "A newer document replaced this one. It is kept for history: it is searched only when you ask for older documents, and it cannot be cited for a new statement or AI rule.",
} as const;
export const replacedLine = (title: string) => `Replaced by ${title}`;

export const DOC_TYPE_WORDS: Readonly<Record<string, string>> = {
  nofo: "Funding notice (NOFO)",
  application_guide: "Application guide",
  rubric: "Scoring rubric",
  faq: "Questions and answers",
  notice: "Notice",
  policy_guide: "Policy guide",
  regulation: "Regulation",
  form_instructions: "Form instructions",
  reviewer_guidance: "Reviewer guidance",
  guidance_page: "Guidance page",
  program_page: "Program page",
  sample_application: "Sample application",
  award_list: "Award list",
  playbook: "Playbook",
  other: "Other",
};

export const SECTION_KIND_WORDS: Readonly<Record<string, string>> = {
  eligibility: "Eligibility",
  review_criteria: "Review criteria",
  budget: "Budget",
  application_contents: "What the application contains",
  submission: "Submission",
  program_description: "Program description",
  award_information: "Award information",
  reporting: "Reporting",
  reviewer_guidance: "Reviewer guidance",
  other: "Other",
};

export const THIRD_PARTY_WORDS: Readonly<Record<string, string>> = {
  logo: "A logo",
  image_credit: "A credited image",
  contractor_text: "Text written by a contractor",
  quoted_material: "Material quoted from elsewhere",
};

export const SCOPE_USE_WORDS: Readonly<Record<string, string>> = {
  store: "Store its text",
  quote: "Quote it",
  summarize: "Summarize it",
  model_processing: "Have it read by AI",
};

export const TERM_TIPS = {
  nofo: "Notice of Funding Opportunity: the funder's official announcement of a grant, with its rules and deadline.",
  assistanceListing: "The federal program's number (formerly CFDA), such as 10.080. Every federal grant names one.",
  superseded: "Replaced by a newer document. Older documents are searched only when you ask for them.",
} as const;

// code → [a failed fetch, the words]. A failed fetch's words are its reason; any other code's are the whole line. Codes not named here:
// any other http_NNN is a failed fetch; the parse codes pdf_*, docx_*, parse_crashed and parse_timeout read as an unreadable file.
export const CHECK_WORDS: Readonly<Record<string, readonly [fetchFailed: boolean, words: string]>> = {
  not_https: [true, "its address is not https"],
  bad_url: [true, "its address is not a plain https address"],
  port_not_allowed: [true, "its address names a port"],
  host_not_allowed: [true, "its site is not a government site or an approved source"],
  redirect_not_allowed: [true, "the page sent us to another site. Check it by hand"], // Gate 3A M-7: another site, or an address we do not fetch
  too_many_redirects: [true, "the page redirected too many times"],
  private_address: [true, "its site points to a private network"],
  unreachable: [true, "the site could not be reached"],
  network: [true, "the site could not be reached"],
  timeout: [true, "the site did not answer in time"],
  tls_error: [true, "the site's security certificate was refused"],
  too_large: [true, "the file is larger than 25 MB"],
  http_401: [true, "the site refused the request"],
  http_403: [true, "the site refused the request"],
  http_404: [true, "the page was not found"],
  http_410: [true, "the page was removed"],
  http_429: [true, "the site asked us to slow down"],
  blocked_terms: [false, "Not fetched: this site's terms allow manual use only"],
  // FR-2 L-2: a scheduled fetch of a path the site's robots file refuses (or a Crawl-delay past what a worker run can wait)
  blocked_robots: [false, "Not fetched: this site's robots file does not allow automated reads. Check it by hand"],
  source_not_approved: [false, "Not fetched: the official documents source is not approved yet. The platform owner approves it on the Sources page"],
  save_failed: [false, "Fetched, but it could not be saved. It is tried again shortly"],
  no_text: [false, "Fetched, but no readable text"],
  pdf_locked: [false, "Fetched, but the PDF is locked with a password"],
  too_many_pages: [false, "Fetched, but it is longer than 400 pages, so it was not read"],
  too_many_chars: [false, "Fetched, but its text is longer than 1,500,000 characters, so it was not read"],
  unsupported_type: [false, "Fetched, but it is not a PDF, a Word file or a web page"],
};
const UNREADABLE = /^(pdf_[a-z_]+|docx_[a-z_]+|parse_crashed|parse_timeout)$/;

/** Whether the code is a fetch that failed (the old version, if any, stays in place: spec §7.3). */
export const isFetchFailure = (code: string): boolean => (Object.hasOwn(CHECK_WORDS, code) ? CHECK_WORDS[code]![0] : /^http_\d{3}$/.test(code));

/**
 * The line a document's last check shows, or null when it needs none (ok, not_modified, never checked). `day`: the check's date as the
 * page shows it; `fetched`: a version exists. A fetch that failed: "Could not re-check on <day> (<reason>)", or "Could not fetch on <day>
 * (<reason>)" when it never was.
 */
export function checkWords(code: string | null, day: string, fetched: boolean): string | null {
  if (code === null || code === "ok" || code === "not_modified") return null;
  const named = Object.hasOwn(CHECK_WORDS, code) ? CHECK_WORDS[code]! : null;
  if (isFetchFailure(code)) return `${fetched ? "Could not re-check" : "Could not fetch"} on ${day} (${fetchReason(code)})`;
  if (named) return `${named[1]} (${day})`;
  if (UNREADABLE.test(code)) return `Fetched, but the file could not be read (${day})`;
  return `Last checked on ${day} (${code})`;
}

/**
 * Why a document was not read, for "Could not read <title> (<reason>)" (Task 26, spec §16.2): a failed fetch's reason as checkWords gives it,
 * any other check's words in lower case ("Not fetched: " dropped), an unreadable file as one. Never called for ok or not_modified.
 */
export function fetchReason(code: string): string {
  const named = Object.hasOwn(CHECK_WORDS, code) ? CHECK_WORDS[code]! : null;
  if (isFetchFailure(code)) return named?.[1] ?? (/^http_5\d\d$/.test(code) ? "the site had a server error" : `the site answered ${code.slice(5)}`);
  if (named) return named[1].replace(/^Not fetched: /, "").replace(/^./, (c) => c.toLowerCase());
  return UNREADABLE.test(code) ? "the file could not be read" : code;
}

/**
 * Task 28a fix round 1 (ruling T28a-a I-B): the line of a document an agency added itself on a grant that is not its own (a public grant, or
 * a funder's document): shared research never reads one agency's document, so it is read by no one and counts in nothing.
 */
export const AGENCY_OWN_DOCUMENT = "Your agency's own document. Shared research does not read it. Add what it says as a statement by hand.";

/**
 * Task 28a (T26 N-4): why a document's current version can never be read for research, for "Cannot be read: <reason>" on the Funder research
 * page, or null when it can be (or is still being fetched). The same tests as the worker's versionContext: a licence that allows linking only,
 * one that allows storing but not reading for research, one ended or withdrawn; then the version's own text status.
 */
export function cannotReadReason(
  item: LicenceFields & { doc_type: string | null },
  version: { text_status: string; text_stored: boolean },
  today: string,
): string | null {
  if (item.licence_status === "excluded") return "it is excluded from research";
  if (neverFetched(item.licence_status, item.doc_type, item.licence_scope)) return "its license lets us link to it only";
  if (!licenceAllows(item, "model_processing", today)) {
    return licenceAllows(item, "store", today) ? "its license lets us store it but not read it for research" : "its license or permission has ended";
  }
  if (version.text_status === "no_text") return "no readable text was found in it";
  if (version.text_status === "too_large") return "it is longer than 400 pages or 1,500,000 characters";
  if (version.text_status === "failed") return "the file could not be read";
  return null;
}

/**
 * What a document's freshness line opens with: its retrieval day once a version exists; before one, "Not fetched yet", unless its last check's
 * words (checkWords) already open with "Not fetched" and say why, which then stand alone (Task 26 carry 9: never "Not fetched yet · Not fetched: …").
 */
export const fetchedLead = (retrievedDay: string | null, check: string | null): string | null =>
  retrievedDay ? `Retrieved ${retrievedDay}` : check?.startsWith("Not fetched") ? null : "Not fetched yet";

// The headline's markers around each matched word (grant_knowledge_search's StartSel and StopSel)
export const HEADLINE_START = "\u0002";
export const HEADLINE_STOP = "\u0003";

/** The headline as runs of text, each matched word marked; markers out of pairs are dropped. */
export function headlineParts(headline: string): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = [];
  for (const [i, piece] of headline.split(HEADLINE_START).entries()) {
    const stop = piece.indexOf(HEADLINE_STOP);
    if (i > 0 && stop >= 0) {
      parts.push({ text: piece.slice(0, stop), match: true });
      parts.push({ text: piece.slice(stop + 1).replaceAll(HEADLINE_STOP, ""), match: false });
    } else parts.push({ text: piece.replaceAll(HEADLINE_STOP, ""), match: false });
  }
  return parts.filter((p) => p.text !== "");
}

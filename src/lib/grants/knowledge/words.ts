// Phase 3 Task 8 (spec §7.2, §7.3, §15.6, §16.2): the Knowledge page's words. Pure and client-safe: the page, its forms and searchKnowledge
// read the same tables. The one table of a document check's code to words is CHECK_WORDS (ruling T7-h): "Could not re-check on <date>" is for
// a fetch that failed (the codes fetchOfficial in fetch.ts returns with status failed or too_large); blocked_terms, save_failed and the
// parse codes of fetch-official-document.ts have their own words.

export const LICENCE_WORDS: Readonly<Record<string, { label: string; tip: string }>> = {
  public_domain_us_gov: {
    label: "Public domain",
    tip: "A work of the US federal government (17 U.S.C. 105). We may store, quote and summarize it, always with its citation.",
  },
  open_licence: {
    label: "Open licence",
    tip: "Published under an open licence. We store and quote it only when the licence allows commercial use and changes, with its attribution.",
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
  label: "Waiting for licence review",
  tip: "Nobody has recorded what its licence allows yet. Until an owner or admin records the licence check, it is not searched and no text from it is used.",
} as const;

export const REVOKED_WORDS = {
  label: "Licence withdrawn",
  tip: "The licence or permission was withdrawn. Its stored text was deleted, and it is no longer searched or used.",
} as const;
export const EXPIRED_WORDS = { label: "Licence ended", tip: "Its licence or permission has ended, so it is no longer searched or used." } as const;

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

// fetchOfficial's codes for a request that did not bring the document back (status failed or too_large), with the reason in words
const FETCH_FAILURES: Readonly<Record<string, string>> = {
  not_https: "its address is not https",
  bad_url: "its address is not a plain https address",
  port_not_allowed: "its address names a port",
  host_not_allowed: "its site is not a government site or an approved source",
  redirect_not_allowed: "the page sent us to an address we do not fetch",
  too_many_redirects: "the page redirected too many times",
  private_address: "its site points to a private network",
  unreachable: "the site could not be reached",
  network: "the site could not be reached",
  timeout: "the site did not answer in time",
  tls_error: "the site's security certificate was refused",
  too_large: "the file is larger than 25 MB",
};

const HTTP_WORDS: Readonly<Record<string, string>> = {
  http_401: "the site refused the request",
  http_403: "the site refused the request",
  http_404: "the page was not found",
  http_410: "the page was removed",
  http_429: "the site asked us to slow down",
};

// Every other code a check records (fetch-official-document.ts): what happened, said once
const OTHER_WORDS: Readonly<Record<string, string>> = {
  blocked_terms: "Not fetched: this site's terms allow manual use only",
  source_not_approved: "Not fetched: the official documents source is not approved yet. The platform owner approves it on the Sources page",
  save_failed: "Fetched, but it could not be saved. It is tried again shortly",
  no_text: "Fetched, but no readable text",
  pdf_locked: "Fetched, but the PDF is locked with a password",
  too_many_pages: "Fetched, but it is longer than 400 pages, so it was not read",
  too_many_chars: "Fetched, but its text is longer than 1,500,000 characters, so it was not read",
  unsupported_type: "Fetched, but it is not a PDF, a Word file or a web page",
};
const UNREADABLE = /^(pdf_[a-z_]+|docx_[a-z_]+|parse_crashed|parse_timeout)$/;

/** Whether the code is a fetch that failed (the old version, if any, stays in place: spec §7.3). */
export const isFetchFailure = (code: string): boolean => Object.hasOwn(FETCH_FAILURES, code) || /^http_\d{3}$/.test(code);

/**
 * The line a document's last check shows, or null when it needs none (ok, not_modified, never checked). `day`: the check's date as the
 * page shows it. A fetch that failed: "Could not re-check on <day> (<reason>)".
 */
export function checkWords(code: string | null, day: string): string | null {
  if (code === null || code === "ok" || code === "not_modified") return null;
  if (isFetchFailure(code)) {
    const reason = FETCH_FAILURES[code] ?? HTTP_WORDS[code] ?? (/^http_5\d\d$/.test(code) ? "the site had a server error" : `the site answered ${code.slice(5)}`);
    return `Could not re-check on ${day} (${reason})`;
  }
  if (Object.hasOwn(OTHER_WORDS, code)) return `${OTHER_WORDS[code]} (${day})`;
  if (UNREADABLE.test(code)) return `Fetched, but the file could not be read (${day})`;
  return `Last checked on ${day} (${code})`;
}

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

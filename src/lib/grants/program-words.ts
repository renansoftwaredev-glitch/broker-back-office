// Phase 3 Task 44 (spec §4.6, §12.4): the words for a program's lead, its details and its page's flags, one list each, read by the queue, the
// verification screen, its action and the Review page. Each list's keys are the database's own values (20261115004300_grants_programs.sql);
// the first key of a list with "not_stated" is what a blank field means. Browser-safe; no imports.

export const LEAD_SOURCE_WORDS = {
  staff: "Our own search", sbdc: "An SBDC (small business development center)", news: "A news article", client: "A client",
  aggregator_seat: "A paid grant listing site", monitor_alert: "An alert about a page", other: "Somewhere else",
} as const;

export const COVERAGE_WORDS = {
  state: "State program", local: "City or county program", economic_development: "Economic development", workforce_training: "Workforce training",
  research_innovation: "Research and innovation", foundation: "Foundation", corporate: "Company program", industry: "Industry group", federal: "Federal",
  other: "Other",
} as const;

export const EXPENSE_WORDS = {
  software: "Software", crm: "CRM software", website: "A website", ecommerce: "Online selling", marketing: "Marketing", advertising: "Advertising",
  training: "Training", equipment: "Equipment", consulting: "Consulting", other: "Other",
} as const;

// spec §12.6: reimbursement in plain words (short, as a select shows them)
export const PAYMENT_WORDS = {
  not_stated: "Not stated", reimbursement: "Paid back after the business spends", advance: "Paid before the business spends",
  direct_to_vendor: "Paid straight to the vendor", mixed: "Partly before, partly after",
} as const;

export const WINDOW_WORDS = {
  not_stated: "Not stated", fixed: "Between fixed dates", rolling: "Rolling: any time until it closes", first_come: "First come, first served",
  recurring_annual: "Opens every year",
} as const;

export const DEADLINE_KIND_WORDS = {
  not_stated: "Not stated", full_application: "The full application", loi: "A letter of intent first", eligibility_form: "An eligibility form first",
} as const;

export const PROVIDER_WORDS = { not_stated: "Not stated", yes: "Yes: only from its list", no: "No" } as const;

// what a check found changed on a program's official page (grant_program_details.flags, grant_program_flag's list)
export const FLAG_WORDS: Readonly<Record<string, string>> = {
  status_word: "its status words changed", date_changed: "its dates changed", amount_changed: "its amounts changed", redirect: "it now leads to another page",
  not_found: "it could not be found", dns_failure: "its site could not be reached", robots_disallow: "its site no longer allows automatic checks",
};

// a check's status_set
export const CHECK_WORDS = { open: "Open", upcoming: "Upcoming", closed: "Closed", retired: "Retired", unverifiable: "Could not be confirmed" } as const;

// the verification screen's one sentence on what it is for (spec §13.1), on a lead's screen and a program's
export const CHECK_PURPOSE = "Check this program against its official page, step by step, so an owner or admin can approve what the page says for the Grant Finder.";

// what Review's refusal of an Open or Upcoming grant without staff's check adds to GR039's and GR056's words (Task 44 carry 9); the link to the
// verification screen shows under that refusal only (fix round 1, M-4)
export const CHECK_WHERE = "Staff record that check on its verification screen.";
/** FR-3 (L26): an Open or Upcoming grant entered by hand with no check is refused approval (GR039, GR056), so Review turns Approve off with why. */
export const approveOff = (sourceStatus: string | null): string | null =>
  sourceStatus === "open" || sourceStatus === "upcoming" ? "Approve opens once staff record a check of its official page." : null;

export const keysOf = <T extends Record<string, string>>(words: T) => Object.keys(words) as [keyof T & string, ...(keyof T & string)[]];
// `pageSays`: the status words its page newly said (grant_program_details.page_status_words, Task 50), named in place of status_word's words
export const flagWords = (flags: readonly string[], pageSays: readonly string[] | null = null) =>
  flags.map((k) => (k === "status_word" && pageSays?.length ? `the page now says ${pageSays.map((w) => `"${w}"`).join(" and ")}` : (FLAG_WORDS[k] ?? "its page changed"))).join(", ");

// Phase 3 Task 50 (spec §16.2; task-50-carries.md carry 7): a watched page whose checks are not automatic (the monitor's identity unset, its
// robots file or its source's terms forbid them)
export const WATCH_OFF = "Automatic checks are off for this page. Check it by hand every 7 days.";
// why a check read nothing, by its code (grant_source_checks.error_code, from the watch_page job)
const NOT_READ: Readonly<Record<string, string>> = {
  robots_disallow: "its site's robots file does not allow automatic checks", crawl_delay_too_long: "its site asks for more than 2 minutes between requests",
  blocked_terms: "its site's terms do not allow automatic checks", // M-3: as a robots disallow
  robots_unreachable: "its site's robots file did not answer, so nothing more is asked of the site for a day", unreachable: "its site could not be reached",
  not_html: "it is not a web page", too_large: "it is too large to read",
};
/** A watched page's last check in words (Sources): what it read and found, or why it read nothing. */
export function watchCheckWords(c: { read: boolean; flags: readonly string[]; errorCode: string | null; httpStatus: number | null } | null): string {
  if (!c) return "Not checked yet";
  if (c.read) return c.flags.length > 0 ? `Read: ${flagWords(c.flags)}` : "Read: nothing changed";
  const why = (c.errorCode ? NOT_READ[c.errorCode] : undefined) ?? (c.flags.length > 0 ? flagWords(c.flags) : c.httpStatus ? `the page answered ${c.httpStatus}` : `error ${c.errorCode ?? "unknown"}`);
  return `Not read: ${why}`;
}

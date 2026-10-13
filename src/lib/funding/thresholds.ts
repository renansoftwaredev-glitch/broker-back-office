// Every TypeScript threshold of the funding and credit-repair pack, each beside its basis (spec §17 Decision 14). [A] marks a value the
// CRM chose where no source gives one (spec §11: the more careful default); the others cite their source. Values the database enforces
// live in their migrations, with a comment naming them the same way: VAULT_MFA_SECONDS = 300, VAULT_BURST_PER_HOUR = 20 and
// LENDER_AGREEMENT_RETAIN_YEARS = 5.

// Stuck files on Funding HQ: more than 7 days in one open stage [A] (spec §9.3, §17 item 14).
export const STUCK_STAGE_DAYS = 7;
// No lender decision after the lender's stated turn time or, when it states none, 3 business days [A] (spec §9.3, §17 item 14).
export const NO_REPLY_BUSINESS_DAYS = 3;
// A payout more than 5 business days past its due date is late [A] (spec §9.2, §17 item 14).
export const PAYOUT_LATE_BUSINESS_DAYS = 5;
// A client document link expires 14 days after it is made [A] (spec §7, §17 item 14).
export const LINK_EXPIRY_DAYS = 14;
// Before the engine, making a link adds a "Documents still missing" task due in 2 days [A] (spec §7 "Reminders").
export const DOCS_REMINDER_DAYS = 2;
// Documents still incomplete 7 days after the link make the file stuck: Dave's measure "complete documents within 7 days" (FB §7).
export const DOCS_COMPLETE_DAYS = 7;
// A readiness input older than 30 days shows "needs refresh" [A] (spec §8, §17 item 14).
export const READINESS_REFRESH_DAYS = 30;
// Readiness: total and per-card utilization are ready at or below 30% (Experian, BC §3.1, V; spec §8).
export const READINESS_MAX_UTILIZATION = 0.3;
// An offer expiring within 2 days makes the file stuck [A] (spec §9.3).
export const OFFER_EXPIRING_DAYS = 2;
// Lender upkeep: last contact more than 30 days ago [A] (spec §9.3).
export const UPKEEP_CONTACT_DAYS = 30;
// Lender upkeep: a review date or insurance expiry within 30 days [A] (spec §9.3).
export const UPKEEP_DUE_DAYS = 30;
// 25 MB a file and 50 files a link [A] (spec §7 "Uploads"); vault_documents.size_bytes and document_links.uploads check the same numbers.
export const LINK_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const LINK_MAX_FILES = 50;
// A link asks for at most 50 items (documents, stips, authorizations) [A]; document_requests.position checks the same number.
export const LINK_MAX_ITEMS = 50;
// A document link route takes a JSON body of at most 4096 bytes [A]: its largest, a request id, a file type and a size, is under 100.
export const LINK_MAX_BODY_BYTES = 4096;
// A vault download's signed URL lives 60 seconds [A] (spec §6 "Encryption").
export const VAULT_URL_SECONDS = 60;
// A new tradeline is expected on the business credit file 90 days after approval, shown as a "vendor-reported estimate"
// (Nav: 1 to 3 billing cycles, BC §2.3, third party).
export const TRADELINE_EXPECTED_DAYS = 90;
// The Tier 2 checklist appears once 2 tradelines are verified on file (Nav: start with 2 to 3, BC §2.1 row 8; the setting is [A], spec §4.3).
export const TIER2_MIN_VERIFIED = 2;
// Until a dispute letter's delivery date is entered, a task asks for it 7 days after mailing [A] (spec §10.3).
export const DELIVERY_UNKNOWN_TASK_DAYS = 7;
// A negative item shows "ages off on <date>" within 365 days of that date [A] (the dates follow FCRA 1681c, CR §1.4).
export const AGES_OFF_NOTICE_DAYS = 365;
// The client fee: 10% of the amount disbursed and accepted, editable per deal; rates are basis points (FB §8, spec §9.1).
export const DEFAULT_FEE_BP = 1000;
// The payment providers a credit-repair (and a funding, EN3) client may use: Stripe prohibits credit repair, F spec §10; F decision 8.
// Made by the engine's payment seam (Task 24, EF3); F's credit repair Task 31 reads it when credit repair resumes.
export const CREDIT_REPAIR_PROVIDERS = ["authorize_net", "nmi"] as const;

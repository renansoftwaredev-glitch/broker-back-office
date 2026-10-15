import { createHash } from "node:crypto";
import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";
import { findSensitive } from "@/lib/funding/sensitive";

// The partner portal's referral form (Task 94b; spec ledger design/partner-portal-spec.md §9): its fields, the two ticks in our own words,
// and their checks. Pure, so it is unit-tested; the form's page and the server share it. Business owners only, funding only (EN182): no
// consumer or credit-repair choice, and never a texting choice.

export const CONSENT_VERSION = "v2"; // the old portal's was v1

/** What the funds are for (stored as these words on the referral and the deal's "Use of funds"). */
export const PURPOSES = [
  "Working capital",
  "Equipment",
  "Expansion or a new location",
  "Inventory",
  "Payroll",
  "Vehicles",
  "Paying off business debt",
  "Something else",
  "Not sure yet",
] as const;

export type ReferralSource = "form" | "link";

/** The two ticks, in the words shown. The partner speaks for the owner on the form; the owner speaks for themselves on the link. */
export function consentTicks(program: string, source: ReferralSource): { owner: string; consent: string } {
  return source === "form"
    ? {
        owner: "This is a business, and the person I am referring owns or runs it.",
        consent: `The owner asked me to refer them and agreed that ${program} may contact them by email and phone about funding for their business.`,
      }
    : {
        owner: "I own or run this business, and I am asking about funding for the business.",
        consent: `I agree that ${program} may contact me by email and phone about funding for my business. I can ask them to stop at any time.`,
      };
}

/** The owner's words behind the button in the confirmation email. */
export const confirmWords = (program: string, business: string) =>
  `Yes, ${program} may contact me by email and phone about funding for ${business}.`;

/** The SHA-256 (hex) of exactly the text that was shown and ticked. */
export const consentSha = (...texts: string[]) => createHash("sha256").update(texts.join("\n"), "utf8").digest("hex");

const name = (what: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `Enter ${what}`)
    .max(max, `Use ${max} characters or fewer`)
    .refine((t) => !/[\u0000-\u001f\u007f<>]/.test(t), "Use letters, numbers and punctuation only")
    // Task 92 C37: a name becomes a contact, company and deal name, so it never carries an SSN or a card number (the database refuses it too)
    .refine((t) => !findSensitive(t), "Take out the Social Security, card or account number.");

const ticked = (message: string) => z.literal("on", { error: message });

export const referralSchema = z.object({
  first_name: name("the owner's first name", 50),
  last_name: name("the owner's last name", 50),
  business_name: name("the business name", 200),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((t) => t.length <= 254 && z.email().safeParse(t).success, "Enter a valid email address"),
  phone: z
    .string()
    .trim()
    .transform((t, ctx) => {
      const e164 = normalizePhone(t);
      if (!e164?.startsWith("+1") || e164.length !== 12) {
        ctx.addIssue({ code: "custom", message: "Enter a 10-digit US phone number" });
        return z.NEVER;
      }
      return e164;
    }),
  purpose: z.enum(PURPOSES, { error: "Choose what the funds are for" }),
  notes: z
    .string()
    .trim()
    .max(1000, "Use 1,000 characters or fewer")
    .refine((t) => !findSensitive(t), "Take out the Social Security, card or account number. Never put one in the notes."),
  owner_tick: ticked("Tick this box to say the business is theirs"),
  consent_tick: ticked("Tick this box to say they agreed to hear from us"),
});

export type ReferralFields = z.output<typeof referralSchema>;
export const FIELD_NAMES = ["first_name", "last_name", "business_name", "email", "phone", "purpose", "notes", "owner_tick", "consent_tick"] as const;

/** What the form shows after a post that did not go: the reason by each field, a message for the whole form, and the entries to keep. */
export type ReferralState = { error?: string; fields?: Partial<Record<(typeof FIELD_NAMES)[number], string>>; values?: Record<string, string> };

/** The form's entries as text (ticks as "on"), each cut to a safe length; nothing else from the post is kept. */
export function formValues(form: FormData): Record<string, string> {
  return Object.fromEntries(FIELD_NAMES.map((key) => [key, String(form.get(key) ?? "").slice(0, key === "notes" ? 2000 : 300)]));
}

/** The checked fields, or the state that shows the reasons with the entries kept. */
export function parseReferral(form: FormData, source: ReferralSource): { ok: true; data: ReferralFields } | { ok: false; state: ReferralState } {
  const values = formValues(form);
  const parsed = referralSchema.safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data };
  const fields: ReferralState["fields"] = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as (typeof FIELD_NAMES)[number];
    fields[key] ??= source === "link" ? ownerWords(issue.message) : issue.message;
  }
  return { ok: false, state: { error: "Some details need a fix. Look at the fields marked below.", fields, values } };
}

// On the owner's own page the ticks' messages speak to them
const ownerWords = (message: string) =>
  message === "Tick this box to say the business is theirs"
    ? "Tick this box to say the business is yours"
    : message === "Tick this box to say they agreed to hear from us"
      ? "Tick this box to agree that we may contact you"
      : message.replace("the owner's ", "your ");

/** The status words a partner sees (spec §9.4), in the order a referral moves. */
export const PARTNER_WORDS = ["Received", "In review", "Approved", "Funded", "Not a fit"] as const;
export type PartnerWord = (typeof PARTNER_WORDS)[number];

// ---------------------------------------------------------------- what staff read on the partner's page (Task 92-7)

const OLD_CREDIT = "Credit repair (old portal)"; // scripts/import-partner-portal.ts's purpose for a credit-repair-only referral (EN222)

/** Where a referral stands for staff: the deal's stage (staff may see it), or the claim's state. An old portal's credit-repair-only
 *  referral is said as what it was, never as a staff decision (C59). */
export function staffReferralStage(r: { outcome: string; funded_at: string | null; purpose: string; consent_version: string; stage: string | null }): string {
  if (r.consent_version === "v1" && r.purpose === OLD_CREDIT) return `${OLD_CREDIT}: no funding deal`;
  if (r.outcome === "existing_contact") return "Already a contact: check it on Partners";
  if (r.outcome === "claim_declined") return "Already a contact: no credit";
  if (r.funded_at) return "Funded";
  return r.stage ? `Stage: ${r.stage}` : "No deal";
}

const SENDING_MS = 10 * 60_000; // the confirmation goes after the answer; "not sent" only once it plainly did not go

/** Whether the owner agreed to be contacted (double opt-in, EN210). A known contact is never emailed by a referral; the old portal asked no
 *  confirmation; a referral of the last minutes is still being emailed (C41). */
export function staffConsentWords(
  r: { outcome: string; owner_consent_at: string | null; confirm_sent_at: string | null; consent_version: string; created_at: string },
  now: number,
): string {
  if (r.owner_consent_at) return "Owner agreed to be contacted";
  if (r.consent_version === "v1") return "From the old portal: no confirmation asked";
  if (r.outcome !== "created") return "Already a contact: no confirmation asked";
  if (r.confirm_sent_at) return "Waiting for the owner to confirm";
  return now - Date.parse(r.created_at) < SENDING_MS ? "Sending the confirmation email" : "Confirmation email not sent";
}

// Broker P1 Task 5 (spec 6.2): the agent's "Send a file" form. The owner's fields and the two ticks are the referral form's (the same consent
// words and version); the amount is new. The database checks every field again (partner_file_submit).
import { z } from "zod";
import { dayIn, formatMoney, plural } from "@/lib/format";
import { CLASS_LABELS, type VaultClass } from "@/lib/vault/files";
import { referralSchema } from "./referral-form";

const amount = z
  .string()
  .trim()
  .transform((t, ctx) => {
    const digits = t.replace(/^\$/, "").replace(/,/g, "");
    const dollars = /^\d{1,9}(\.\d{1,2})?$/.test(digits) ? Number(digits) : Number.NaN;
    if (!(dollars >= 1_000 && dollars <= 10_000_000)) {
      ctx.addIssue({ code: "custom", message: "Enter an amount from $1,000 to $10,000,000" });
      return z.NEVER;
    }
    return Math.round(dollars * 100);
  });

const sendFileSchema = referralSchema
  .pick({ business_name: true, first_name: true, last_name: true, email: true, phone: true, purpose: true, owner_tick: true, consent_tick: true })
  .extend({ amount });

export type SendFileFields = { business_name: string; first_name: string; last_name: string; email: string; phone: string; amount_cents: number; purpose: string };
export const SEND_FIELDS = ["business_name", "first_name", "last_name", "email", "phone", "amount", "purpose", "owner_tick", "consent_tick"] as const;

/** The form's fields with the amount in cents, or the first problem's words. */
export function parseSendFile(form: FormData): { ok: true; data: SendFileFields } | { ok: false; message: string } {
  const parsed = sendFileSchema.safeParse(Object.fromEntries(SEND_FIELDS.map((k) => [k, String(form.get(k) ?? "")])));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields and try again." };
  const { business_name, first_name, last_name, email, phone, purpose, amount } = parsed.data;
  return { ok: true, data: { business_name, first_name, last_name, email, phone, amount_cents: amount, purpose } };
}

export const SEND_ERRORS: Record<string, string> = {
  fields: "Check each field: the business, the owner's name, a valid email, a 10-digit US phone number, an amount from $1,000 to $10,000,000, what the money is for, and both boxes.",
  agreement: "Sign your partner agreement first. It is on your Documents page.",
  w9: "Sign your partner agreement and W-9 first, and add your taxpayer ID. They are on your Documents page.",
  busy: "You sent 20 files in the last hour. Wait a little and try again.",
  retry: "Something went wrong. Please try again.",
};

// Broker P1 Task 6 (spec 6.2 step 5): the agent's file page, from partner_file_read. Only the fields named here are copied, so nothing else
// a later change adds to the raw row (a lender, say) can reach the page.
export type AgentFileState = "received_check" | "declined" | "open" | "funded" | "lost" | "stopped";
export type AgentFileRaw = {
  business: string;
  opened_at: string;
  stage: string | null;
  state: AgentFileState;
  waiting_on: { request_id: number; title: string | null; class: string | null; status: string }[];
  offers: { amount_cents: number | null; term_months: number | null; payment_cents: number | null; payment_frequency: string | null; total_repayment_cents: number | null }[];
  funded: { amount_cents: number | null; on: string | null } | null;
  commission: { expected_cents: number | null; paid_cents: number; earns: boolean };
  uploads: { name: string; at: string }[];
};
export type AgentFileView = {
  business: string;
  opened: string;
  headline: string;
  waiting: { requestId: number; label: string }[];
  offers: { amount: string; term: string; payment: string; total: string }[];
  funded: string | null;
  commission: { expected: string; paid: string } | null;
  uploads: { name: string; at: string }[];
};

const HEADLINES: Record<Exclude<AgentFileState, "open">, string> = {
  received_check: "Received. The broker is checking this business.",
  declined: "The broker did not credit this file to you.",
  funded: "Funded",
  lost: "Not a fit",
  stopped: "Stopped by the business owner",
};
const money = (cents: number | null) => (cents == null ? "Not set" : formatMoney(cents));
const day = (iso: string, timeZone: string) => dayIn(iso, timeZone);

export function agentFileView(raw: AgentFileRaw, timeZone: string): AgentFileView {
  return {
    business: raw.business,
    opened: day(raw.opened_at, timeZone),
    headline: raw.state === "open" ? `In progress: ${raw.stage ?? "In review"}` : HEADLINES[raw.state],
    waiting: raw.waiting_on.map((w) => ({
      requestId: w.request_id,
      label: `Waiting on: ${w.title ?? (w.class && Object.hasOwn(CLASS_LABELS, w.class) ? CLASS_LABELS[w.class as VaultClass] : "A document")}`,
    })),
    offers: raw.offers.map((o) => ({
      amount: money(o.amount_cents),
      term: o.term_months == null ? "Not set" : plural(o.term_months, "month"),
      payment: o.payment_cents == null ? "Not set" : `${formatMoney(o.payment_cents)}${o.payment_frequency ? ` ${o.payment_frequency}` : ""}`,
      total: money(o.total_repayment_cents),
    })),
    // funded_on is a calendar day: read at noon UTC so no time zone moves it
    funded: raw.funded ? `${money(raw.funded.amount_cents)}${raw.funded.on ? ` on ${day(`${raw.funded.on}T12:00:00Z`, "UTC")}` : ""}` : null,
    commission: raw.commission.earns
      ? { expected: raw.commission.expected_cents == null ? "Set when the file funds" : formatMoney(raw.commission.expected_cents), paid: formatMoney(raw.commission.paid_cents) }
      : null,
    uploads: raw.uploads.map((u) => ({ name: u.name, at: day(u.at, timeZone) })),
  };
}

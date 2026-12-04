// Broker P1 Task 5 (spec 6.2): the agent's "Send a file" form. The owner's fields and the two ticks are the referral form's (the same consent
// words and version); the amount is new. The database checks every field again (partner_file_submit).
import { z } from "zod";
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

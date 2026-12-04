// Broker P1 Task 2 (spec 6.1): the "Become a partner" form. Pure: the routes and the tests import it. The database checks every field again
// (partner_applications' checks).
import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";

const words = (min: number, max: number) =>
  z.string().trim().min(min).max(max).refine((t) => !/[\u0000-\u001f\u007f<>{}]/.test(t));

const signupSchema = z.object({
  name: words(2, 120),
  company: words(2, 160),
  email: z.string().trim().toLowerCase().refine((t) => t.length <= 254 && z.email().safeParse(t).success),
  phone: z.string().trim().transform((t, ctx) => {
    const e164 = normalizePhone(t);
    if (!e164?.startsWith("+1") || e164.length !== 12) {
      ctx.addIssue({ code: "custom", message: "phone" });
      return z.NEVER;
    }
    return e164;
  }),
});

export type SignupFields = z.output<typeof signupSchema>;

/** The form's four fields, or a refusal. trap: the hidden `website` field was filled (a bot): the route answers as if it went. */
export function parseSignup(form: FormData): { ok: true; data: SignupFields } | { ok: false; trap: boolean } {
  if (String(form.get("website") ?? "") !== "") return { ok: false, trap: true };
  const parsed = signupSchema.safeParse(Object.fromEntries(["name", "company", "email", "phone"].map((k) => [k, String(form.get(k) ?? "")])));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, trap: false };
}

export const JOIN_ERRORS: Record<string, string> = {
  fields: "Check each field: your name, your company, a valid email and a 10-digit US phone number.",
  expired: "That link has expired or was already used. Fill in the form again.",
  retry: "Something went wrong. Please try again.",
};

// The shape of a contact's stored readiness inputs (Funding Task 15, spec §8). Its own file because zod builds these schemas when the
// module loads: readiness.ts, which the browser's readiness card imports for its words, holds only the type, so zod stays off those pages.
// Server code (the save action, the loader) and the tests import the schema from here.
import { z } from "zod";

const day = z.iso.date({ error: "Use a date" });
// null clears a saved input (save_readiness_inputs drops it)
const dated = <T extends z.ZodType>(value: T) => z.strictObject({ value, as_of: day }).nullable().optional();
const count = z.int({ error: "Enter a whole number, 0 or more" }).min(0, "Enter a whole number, 0 or more").max(10_000, "Enter 10,000 or less");
// a share, 0 to 1; staff enter it as a percentage
const share = z.number({ error: "Enter a number from 0 to 100" }).min(0, "Enter a number from 0 to 100").max(1, "Enter a number from 0 to 100");
const yes = z.boolean({ error: "Choose yes or no" });
const label = (what: string) => z.string({ error: `Enter the ${what}` }).trim().min(1, `Enter the ${what}`).max(40, "Use 40 characters or fewer");

export const readinessInputsSchema = z.strictObject({
  personal: z
    .strictObject({
      total_utilization: dated(share),
      max_card_utilization: dated(share),
      open_negative_items: dated(count),
      report_reviewed_on: dated(day),
      open_errors: dated(count),
      hard_inquiries_12m: dated(count),
      recent_accounts: dated(count),
      score: dated(z.strictObject({ score: z.int({ error: "Enter the score as a whole number" }).min(0).max(999, "Enter the score as a whole number"), bureau: label("bureau"), model: label("model") })),
    })
    .optional(),
  business: z
    .strictObject({
      entity: dated(yes),
      ein: dated(yes),
      bank_account: dated(yes),
      address_phone_consistent: dated(yes),
      duns_issued: dated(yes),
      payments_past_terms: dated(count),
      years_in_business: dated(z.number({ error: "Enter a number of years" }).min(0, "Enter a number of years").max(200, "Enter a number of years")),
    })
    .optional(),
});
export type ReadinessInputs = z.infer<typeof readinessInputsSchema>;

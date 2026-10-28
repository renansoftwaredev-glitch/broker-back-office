import { z } from "zod";

const conditionSchema = z
  .strictObject({
    field: z.string().regex(/^(email|phone|source|tags|created_at|score|last_visit_at|last_won_at|last_lost_at|last_inbound_at|next_visit_at|last_open_deal_at|open_deal_age_days|days_since_heard|won_after_lost|custom\.[a-z0-9_]+)$/),
    op: z.enum(["eq", "neq", "contains", "gte", "lte", "older_than_days", "newer_than_days", "is_empty", "not_empty"]),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .check((ctx) => {
    const { field, op, value } = ctx.value;
    const reject = (message: string, path: string[]) => void ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    // Task 71: the score is a number compared by is, at least or at most (contacts_in_segment refuses anything else)
    if (field === "score" && !((op === "eq" || op === "gte" || op === "lte") && typeof value === "number")) return reject("The score takes a number with is, at least or at most", ["value"]);
    // Task R6a-8 (fix round 1, EN455 M1: exactly what contacts_in_segment takes): the open deal's age and the days since we heard from them are
    // whole numbers of days, never day counts; the days since we heard and when the newest open deal was made are never empty
    if ((field === "days_since_heard" || field === "last_open_deal_at") && (op === "is_empty" || op === "not_empty")) return reject("This field always has a value", ["op"]);
    if ((field === "open_deal_age_days" || field === "days_since_heard") && (op === "older_than_days" || op === "newer_than_days" || (op !== "is_empty" && op !== "not_empty" && !Number.isInteger(value)))) {
      return reject("This field takes a whole number of days", ["value"]);
    }
    // Task R6b-4 (C230): whether a deal was won after the newest lost one, is or is not true or false (never missing)
    if (field === "won_after_lost" && !((op === "eq" || op === "neq") && (typeof value === "boolean" || value === "true" || value === "false"))) {
      return reject("This field is true or false", ["value"]);
    }
    if (op === "is_empty" || op === "not_empty") return;
    if (value === undefined) return reject(`op "${op}" needs a value`, ["value"]);
    if ((op === "older_than_days" || op === "newer_than_days") && !(typeof value === "number" && Number.isInteger(value) && value > 0)) {
      reject(`op "${op}" needs a positive whole number of days`, ["value"]);
    }
    if (op === "contains" && field !== "tags") reject(`op "contains" is only valid for the tags field`, ["op"]);
  });

export const segmentFilterSchema = z.strictObject({ all: z.array(conditionSchema) });

export type SegmentFilter = z.infer<typeof segmentFilterSchema>;

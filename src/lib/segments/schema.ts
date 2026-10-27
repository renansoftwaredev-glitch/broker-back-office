import { z } from "zod";

const conditionSchema = z
  .strictObject({
    field: z.string().regex(/^(email|phone|source|tags|created_at|score|last_visit_at|last_won_at|last_inbound_at|open_deal_age_days|custom\.[a-z0-9_]+)$/),
    op: z.enum(["eq", "neq", "contains", "gte", "lte", "older_than_days", "newer_than_days", "is_empty", "not_empty"]),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .check((ctx) => {
    const { field, op, value } = ctx.value;
    const reject = (message: string, path: string[]) => void ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    // Task 71: the score is a number compared by is, at least or at most (contacts_in_segment refuses anything else)
    if (field === "score" && !((op === "eq" || op === "gte" || op === "lte") && typeof value === "number")) return reject("The score takes a number with is, at least or at most", ["value"]);
    // Task R6a-8: the open deal's age is a whole number of days (contacts_in_segment refuses day counts on a number); empty when no deal is open
    if (field === "open_deal_age_days" && (op === "older_than_days" || op === "newer_than_days" || (op !== "is_empty" && op !== "not_empty" && !Number.isInteger(value)))) {
      return reject("The open deal's age takes a whole number of days", ["value"]);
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

import { z } from "zod";

export const segmentFilterSchema = z.strictObject({
  all: z.array(
    z.strictObject({
      field: z.string().regex(/^(email|phone|source|tags|created_at|custom\.[a-z0-9_]+)$/),
      op: z.enum(["eq", "neq", "contains", "gte", "lte", "older_than_days", "newer_than_days", "is_empty", "not_empty"]),
      value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    }),
  ),
});

export type SegmentFilter = z.infer<typeof segmentFilterSchema>;

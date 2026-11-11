import "server-only";
import { z } from "zod";
import { CODE, DIGEST, type ErrorReport, NAME, plain, scrubRoute, scrubStack } from "./scrub";

// What POST /api/errors keeps from a browser's report (engine Task 89, EN178). Server-only (Task QF-4, QA-2 P7): zod stays out of the browser,
// where scrub.ts loads on every page.
const browserSchema = z.object({
  route: z.string().max(2000),
  name: z.string().max(200).optional(),
  code: z.string().max(200).optional(),
  digest: z.string().max(200).optional(),
  stack: z.string().max(8000).optional(),
});

/** What POST /api/errors records from a browser's report (anything else it sent is dropped); null when it is not a report. */
export function browserReport(body: unknown): ErrorReport | null {
  const parsed = browserSchema.safeParse(body);
  if (!parsed.success) return null;
  const { route, name, code, digest, stack } = parsed.data;
  return {
    source: "browser",
    kind: "browser",
    route: scrubRoute(route),
    name: plain(name, NAME) ?? "Error",
    code: plain(code, CODE),
    digest: plain(digest, DIGEST),
    stack: scrubStack(stack),
  };
}

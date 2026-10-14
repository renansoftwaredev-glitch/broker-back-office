// Server start and server errors (engine Task 89, EN178; Next's instrumentation convention, node_modules/next/dist/docs/01-app/
// 03-api-reference/03-file-conventions/instrumentation.md).
//  * register: a test-only base-URL override set in production is named in the log at start (each connector also refuses it per call).
//  * onRequestError: every server error (render, route handler, server action, proxy) goes to public.app_errors with the route pattern,
//    the error's class name, its code, Next's digest and scrubbed stack frames; never the request (path, headers, body) or the message.
import type { Instrumentation } from "next";

// Node.js only: Next also builds this file for the Edge runtime, which this app does not use (the proxy runs on Node.js), and the
// service-role writer needs Node.js modules.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { overrideProblems } = await import("@/lib/connectors/test-override");
  for (const problem of overrideProblems()) console.error(problem);
}

export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { serverReport } = await import("@/lib/monitoring/scrub");
  const { recordAppError } = await import("@/lib/monitoring/record");
  await recordAppError(serverReport(error, context));
};

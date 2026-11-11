// Browser errors to the app's own error list (engine Task 89, EN178; Next's instrumentation-client convention). Scrubbed and capped in
// reportBrowserError.
import { reportBrowserError } from "@/lib/monitoring/browser";

// Task QF-4 (QA-2 SC10): some pages' forms bring zod. Its first object schema checks whether eval works (a caught `new Function("")`), which
// the page's policy refuses and Firefox logs on every such page; jitless skips the check and the eval. zod keeps its settings on this
// global, made when it loads; this script runs first, so zod finds it jitless (tests/unit/monitoring/zod-jitless.test.ts pins the name).
// Not z.config(): that import would bring zod back to every page (QA-2 P7).
const zodSettings = globalThis as { __zod_globalConfig?: Record<string, unknown> };
Object.assign((zodSettings.__zod_globalConfig ??= {}), { jitless: true });

window.addEventListener("error", (event) => reportBrowserError(event.error));
window.addEventListener("unhandledrejection", (event) => reportBrowserError(event.reason));

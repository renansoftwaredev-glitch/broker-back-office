// Browser errors to the app's own error list (engine Task 89, EN178; Next's instrumentation-client convention). Scrubbed and capped in
// reportBrowserError.
import { reportBrowserError } from "@/lib/monitoring/browser";

window.addEventListener("error", (event) => reportBrowserError(event.error));
window.addEventListener("unhandledrejection", (event) => reportBrowserError(event.reason));

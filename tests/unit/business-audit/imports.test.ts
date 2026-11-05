import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Audit Task 10 (spec §5.5 "No automated, recorded or AI call or text"; plan refresh §T10): no audit file imports the app's texting, calling or
// conversations code, a provider's SDK or the engine's senders. The test calls and texts are placed by a person from an ordinary phone.
const REFUSED = [
  /^@\/lib\/connectors(\/|$)/,
  /^@\/lib\/calls(\/|$)/,
  /^@\/lib\/conversations(\/|$)/,
  /^@\/lib\/automation\/providers$/,
  /^@\/lib\/actions\/(messages|calls|conversations)$/,
  /^@twilio\/voice-sdk/,
  /^twilio$/,
  /^telnyx$/,
  /^resend$/,
];
// The two connectors files the audit may read, neither of which texts or calls: the test-override helper (the mocks' base URLs) and the
// plain HTTP helper Google's speed test is fetched through (timeouts and retries only).
const ALLOWED = new Set(["@/lib/connectors/test-override", "@/lib/connectors/http"]);

const imports = (text: string) => [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)].map((m) => m[1]!);

test("no business-audit file imports a texting or calling provider", () => {
  const files = globSync("src/{lib/business-audit,components/business-audit}/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/"));
  expect(files.length).toBeGreaterThan(15);
  const bad = files.flatMap((file) => imports(readFileSync(file, "utf8")).filter((spec) => !ALLOWED.has(spec) && REFUSED.some((r) => r.test(spec))).map((spec) => `${file}: ${spec}`));
  expect(bad).toEqual([]);
});

// Carry C369 (AR-5): the audit code takes the proposal's shared words from their own leaf module, never from the proposal builder, so the
// builder may import audit code (for-proposal.ts imports report.ts, which imports readiness.ts) without an import loop.
const valueImportOf = (spec: string) => new RegExp(`import\\s+(?!type\\s)[^;]*?from\\s+["']${spec.replaceAll("/", "\\/")}["']`);
test("no business-audit file imports the proposal builder except for its types", () => {
  const files = globSync("src/{lib/business-audit,components/business-audit}/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/"));
  expect(files.filter((file) => valueImportOf("@/lib/proposals/build").test(readFileSync(file, "utf8")))).toEqual([]);
  expect(valueImportOf("@/lib/proposals/build").test('import {\n  TEXTING_WAIT,\n} from "@/lib/proposals/build";')).toBe(true);
  expect(valueImportOf("@/lib/proposals/build").test('import type { BuildInput } from "@/lib/proposals/build";')).toBe(false);
});

test("the scan catches each refused import", () => {
  for (const spec of ["@/lib/connectors/twilio/sms", "@/lib/calls/dial", "@/lib/conversations/send", "@/lib/automation/providers", "@/lib/actions/messages", "@/lib/actions/calls",
    "@/lib/actions/conversations", "@twilio/voice-sdk", "twilio", "telnyx"]) {
    const found = imports(`import x from "${spec}";\nconst y = await import("${spec}");`);
    expect(found.filter((s) => REFUSED.some((r) => r.test(s))), spec).toHaveLength(2);
  }
  expect(imports('import "server-only";')).toEqual(["server-only"]);
});

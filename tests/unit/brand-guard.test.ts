import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Broker P0 Task 10: the broker back office is sold under each broker's own brand, so no screen, email, PDF or vendor console may name
// Trifecta (or its old invoicing tool). A source line that is not a comment and matches BANNED fails here, unless it holds an ALLOWED entry.
const BANNED = /trifecta|fastapppros|credit solutions/i;
// An entry joins only if it is a code identifier, storage key or header name that nothing a person sees shows; the reason sits beside it.
const ALLOWED = [
  "is_trifecta_account", // a column name: plans read it, no screen prints it
  "trifecta_client_ids", // a database function's name
  "getTrifectaClientIds", // a function name
  "trifecta.applying_pack", // a Postgres setting key, set and read inside one transaction
  "trifecta.workflow.step", // a Postgres setting key the automation engine sets
  "trifecta_addon", // a plan add-on key stored in the database
  "x-trifecta-key", // the old webhook header, still accepted from senders set up before; the UI shows x-webhook-key
  "trifecta:open-palette", // a DOM event name between the top bar and the command palette
  "client?.trifecta", // the shell's own-account flag, a field name
  "trifecta?: boolean", // the same field's type
  "application/x-trifecta-", // drag-and-drop data types inside the workflows page
  "trifecta:draft:", // the browser storage key of a message draft
  "trifecta-message-", // the email provider's idempotency key: deduplicates sends, shown nowhere
  "trifecta-step-", // the same, for a workflow step's email
  "private?.trifecta", // a private Google Calendar event property: only the API reads it, the calendar never shows it
  "private: { trifecta", // the same property, written
  "trifecta_appointment_id", // the same kind of private property
  "afterTrifecta", // a function name
];

// Trifecta's own fee agreement, word for word: Task 12 replaces it with a template each broker publishes, and drops this line.
const UNTIL_TASK_12 = "src/lib/funding/fee-agreement.ts";
// Trifecta's own prospecting engine: its prompts, review sources and sending name. It cannot run in the broker product (prospecting runs
// only in the platform's own account, which no broker copy names, and Task 5 removed its screens); its sending name may hold no "fund*"
// word, so the brand cannot stand in. Removing the engine is a follow-up; until then these files are skipped.
const DORMANT_OUTREACH = [
  "src/lib/outreach/fact-check.ts",
  "src/lib/outreach/review.ts",
  "src/lib/outreach/rules-check.ts",
  "src/lib/outreach/company-facts.ts",
  "src/lib/automation/outreach-draft.ts",
];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(ts|tsx|css|json)$/.test(entry.name) ? [path] : [];
  });
}

// The line without its comment: a whole-line comment is nothing; a trailing " // ..." or "{/* ... */}" is cut (an address's "https://" has
// no space before its slashes, so it stays).
function code(line: string): string {
  const trimmed = line.trim();
  if (/^(\/\/|\/\*|\*|\{\/\*)/.test(trimmed)) return "";
  return line.replace(/\{\/\*.*?\*\/\}/g, "").replace(/\s\/\/\s.*$/, "");
}

function offendingLines(): string[] {
  const skipped = new Set([UNTIL_TASK_12, ...DORMANT_OUTREACH]);
  return files("src").filter((path) => !skipped.has(path.replaceAll("\\", "/"))).flatMap((path) =>
    readFileSync(path, "utf8")
      .split(/\r?\n/) // some files keep Windows line ends: a stray \r would hide a trailing comment from code()
      .flatMap((line, i) => {
        const text = code(line);
        return BANNED.test(text) && !ALLOWED.some((allowed) => text.includes(allowed)) ? [`${path.replaceAll("\\", "/")}:${i + 1}: ${line.trim()}`] : [];
      }),
  );
}

it("no source line shows Trifecta to a user", () => {
  expect(offendingLines()).toEqual([]);
});

it("the guard finds a banned word in code and skips it in a comment", () => {
  expect(code('  label: "Trifecta Funding",')).toMatch(BANNED);
  expect(code("  // Trifecta built this")).toBe("");
  expect(code('  href: "https://example.com", // Trifecta')).not.toMatch(BANNED);
  expect(code('  <p>{/* Trifecta */}Hello</p>')).not.toMatch(BANNED);
});

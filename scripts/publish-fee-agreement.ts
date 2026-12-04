// Usage: npm run publish:fee-agreement -- --company "Acme Funding LLC" --fee-percent 10 --due-days 2 --late-dollars 25 --late-max-days 100
//          --non-circumvention-days 120
// Broker P0 Task 12: fills the fee agreement template with the broker's company and numbers and publishes it (public.fee_agreement_publish,
// the service role's only). Prints the version and the SHA-256 of the published text. The database refuses a republish while a client
// still has an unsigned agreement request, and checks every number again.
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from the environment or .env.local).
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type FeeAgreementInput, renderFeeAgreement } from "@/lib/funding/fee-agreement";
import { serviceClient } from "./shared";

const WATCH_DAYS = 120;

const NUMBERS = {
  "fee-percent": { key: "feePercent", min: 0.01, max: 50 },
  "due-days": { key: "dueBusinessDays", min: 1, max: 30, whole: true },
  "late-dollars": { key: "lateDollarsPerBusinessDay", min: 0.01, max: 1000 },
  "late-max-days": { key: "lateMaxBusinessDays", min: 1, max: 365, whole: true },
  "non-circumvention-days": { key: "nonCircumventionDays", min: 1, max: 3650, whole: true }, // 120 only for now: see WATCH_DAYS
} as const;

/** The broker's input from the command line; throws in words on a missing or out-of-range value. */
export function parsePublishArgs(argv: string[]): FeeAgreementInput {
  const { values } = parseArgs({
    args: argv,
    options: { company: { type: "string" }, ...Object.fromEntries(Object.keys(NUMBERS).map((flag) => [flag, { type: "string" as const }])) },
    strict: true,
  });
  const company = (values.company ?? "").trim();
  if (company.length < 2 || company.length > 120 || /[\p{Cc}{}]/u.test(company)) throw new Error("--company needs the company's legal name, 2 to 120 characters");
  const input: Record<string, unknown> = { company };
  for (const [flag, rule] of Object.entries(NUMBERS)) {
    const raw = values[flag as keyof typeof values];
    const value = Number(raw);
    if (raw === undefined || raw === "" || !Number.isFinite(value) || value < rule.min || value > rule.max || ("whole" in rule && !Number.isInteger(value))) {
      throw new Error(`--${flag} needs ${"whole" in rule ? "a whole number" : "a number"} from ${rule.min} to ${rule.max}`);
    }
    input[rule.key] = value;
  }
  // the non-circumvention watch runs 120 days (funding_watches checks ends_on = starts_on + 120), so the agreement must say the same
  if (input.nonCircumventionDays !== WATCH_DAYS) {
    throw new Error(`--non-circumvention-days is ${WATCH_DAYS} in this version: the watch that guards it runs ${WATCH_DAYS} days`);
  }
  return input as FeeAgreementInput;
}

async function main() {
  const input = parsePublishArgs(process.argv.slice(2));
  const db = serviceClient();
  const current = await db.rpc("fee_agreement_current");
  if (current.error) throw new Error(`could not read the current agreement (${current.error.code})`);
  const version = ((current.data as { terms?: { agreement_version?: number } } | null)?.terms?.agreement_version ?? 0) + 1;
  const { clauses, terms } = renderFeeAgreement(input, version);
  const published = await db.rpc("fee_agreement_publish", { p_clauses: clauses, p_terms: terms });
  if (published.error) throw new Error(`not published: ${published.error.message}`);
  console.log(`Published fee agreement version ${version} for ${input.company}. SHA-256: ${published.data}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

// What the readiness checklist (Funding Task 15, spec §8) reads from the database for one contact, through row-level security. Not a
// "use server" file: these take the caller's Supabase client, and an export there would be callable from the browser.
import type { Supabase } from "@/lib/actions/common";
import { inForce, pullCoversLender } from "@/lib/funding/authorizations";
import { BUREAU_SCORE_FIELDS, type ReadinessFacts, type ReadinessInputs, readiness } from "@/lib/funding/readiness";
import { readinessInputsSchema } from "@/lib/funding/readiness-schema";
import { BUSINESS_CREDIT, verifiedCount } from "@/lib/funding/tradelines";
import { isRecord } from "@/lib/record";
import { localDate } from "@/lib/time";
import { one, row, rows } from "./load";

const PERSONAL_FUNDING = "personal_funding";
const fields = (custom: unknown): Record<string, unknown> => (isRecord(custom) ? custom : {});
const cents = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : null);

// The facts the inputs do not hold: the verified tradelines on the contact's business credit deals (a tradeline with a tradeline_reports
// row), a business bureau score on one of them, an in-force soft-pull authorization (FR25), and the stated income and monthly debts of the
// contact's newest personal funding deal. `lender` and `documents` are the chosen lender's (the deal's open submission, Task 24):
// `documents.ready` is null until a chosen lender lists its documents. Once a lender is chosen, only a soft pull that names it, or names
// no lender, counts (Task 25 carry 11, the package check's rule).
export type ChosenDocuments = { ready: boolean | null; missing: string[] };
export async function loadReadinessFacts(
  supabase: Supabase,
  clientId: number,
  contactId: number,
  lender: (NonNullable<ReadinessFacts["lender"]> & { id?: number }) | null,
  documents: ChosenDocuments = { ready: null, missing: [] },
): Promise<ReadinessFacts> {
  const [dealResult, grantResult] = await Promise.all([
    // each deal's tradelines and their reports ride along (one round trip, not a second read after this one); row-level security applies
    // to the embed as it does to a read of its own
    supabase.from("opportunities").select("id, created_at, custom, pipelines(key), tradelines(tradeline_reports(id))").match({ client_id: clientId, contact_id: contactId }),
    supabase
      .from("authorizations")
      .select("id, contact_id, kind, status, revokes_id, captured_at, scope")
      .match({ client_id: clientId, contact_id: contactId, kind: "credit_pull" }),
  ]);
  const deals = rows(dealResult, "load the contact's deals");
  const grants = rows(grantResult, "load the authorizations");
  const credit = deals.filter((d) => one(d.pipelines)?.key === BUSINESS_CREDIT);
  const tradelines = credit.flatMap((d) => d.tradelines);
  const personal = fields(
    deals
      .filter((d) => one(d.pipelines)?.key === PERSONAL_FUNDING)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0]?.custom,
  );
  return {
    verifiedTradelines: verifiedCount(tradelines),
    bureauScorePresent: credit.some((d) => BUREAU_SCORE_FIELDS.some((key) => typeof fields(d.custom)[key] === "number")),
    softPullAuthorized: grants.some(
      (g) => fields(g.scope).pull_type === "soft" && pullCoversLender(fields(g.scope), lender?.id === undefined ? null : { id: lender.id, name: lender.name }) && inForce(g, grants),
    ),
    documentsReady: documents.ready,
    ...(documents.missing.length > 0 ? { missingDocuments: documents.missing } : {}),
    lender,
    annualIncomeCents: cents(personal.annual_income_stated),
    monthlyDebtCents: cents(personal.monthly_debt_stated),
  };
}

// The contact's stored inputs; none yet is {}.
export async function loadReadinessInputs(supabase: Supabase, clientId: number, contactId: number): Promise<ReadinessInputs> {
  const stored = row(await supabase.from("readiness_inputs").select("inputs").match({ client_id: clientId, contact_id: contactId }).maybeSingle(), "load the readiness inputs");
  const parsed = readinessInputsSchema.safeParse(stored?.inputs ?? {});
  return parsed.success ? parsed.data : {};
}

// The card's data for the contact and deal pages: the stored inputs and the checklist on the client's today. Debt-to-income, minimum
// income and documents wait for a chosen lender: a funding deal's open submission passes its lender (Task 24); the contact page has none.
// `pipelineKey`: the deal page's pipeline (EN951: a business funding deal's card shows the business credit steps without a pass or fail).
// `credit`, on a business funding deal only: the business lane's blockers as business credit judges them (the contact page's checklist),
// which the growth card's business credit line reads (F2-G); the deal's own card keeps its ruled result.
export async function loadReadiness(
  supabase: Supabase,
  clientId: number,
  contactId: number,
  timeZone: string,
  chosen: { lender: NonNullable<ReadinessFacts["lender"]> & { id: number }; documents: ChosenDocuments } | null = null,
  pipelineKey: string | null = null,
) {
  const [inputs, facts] = await Promise.all([
    loadReadinessInputs(supabase, clientId, contactId),
    loadReadinessFacts(supabase, clientId, contactId, chosen?.lender ?? null, chosen?.documents),
  ]);
  const today = localDate(new Date(), timeZone);
  const result = readiness(inputs, facts, today, undefined, pipelineKey);
  return { today, inputs, result, ...(pipelineKey === "business_funding" && { credit: readiness(inputs, facts, today).business.blockedBy }) };
}

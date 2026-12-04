// The scope of a document link's permission in words (ruling FR27) and the exact text step 5 shows, as the sign route keeps it with the
// signature (C441). Pure, with no server-only import (Task F1-2j, C479): src/lib/vault/link.ts gives them on, and the demo seed
// (scripts/seed-demo.ts) can call them, so the signed text it keeps is the real one.
import type { AuthKind } from "@/lib/funding/authorizations";
import { AGREEMENT_KEYS, isAgreementShaped } from "@/lib/funding/fee-agreement";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { formatMoney } from "@/lib/format";
import { isRecord } from "@/lib/record";

// ---------------------------------------------------------------- an authorization's scope in words (ruling FR27)

export type ScopeLine = { label: string; value: string };
export type ScopeView = { details: ScopeLine[]; figures: ScopeLine[] };

const words = (value: unknown) =>
  Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v.trim() !== "") ? value.join(", ") : null;
const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);

// Each scope key the page can say, in the order it says them. A key that is not here cannot be said, so its box cannot be ticked.
// target_client_id is said by target_name, the receiving business's name as it was when the link was made (ruling FR28: the database
// checks it equals that client's name), and lender_ids by lender_names, one name per id (the database checks each is that lender's name,
// Task 18), so the page reads no other client and no lender. lender_names comes first, under its kind's own heading (LENDER_NAMES).
const DETAILS: [key: string, label: string, say: (value: unknown) => string | null][] = [
  ["data_classes", LINK_COPY.scopeDataClasses, words],
  ["lender_classes", LINK_COPY.scopeLenderClasses, words],
  ["pull_type", LINK_COPY.scopePull, (v) => (v === "soft" ? LINK_COPY.pullSoft : v === "hard" ? LINK_COPY.pullHard : null)],
  ["product", LINK_COPY.scopeProduct, text],
  ["issuer", LINK_COPY.scopeIssuer, text],
  ["target_name", LINK_COPY.scopeTarget, text],
  ["reports", LINK_COPY.scopeReports, (v) => (v === true ? LINK_COPY.yes : v === false ? LINK_COPY.no : null)],
];
// The attested figures (document_requests_attested_check), in whole cents.
const FIGURES: [key: string, label: string][] = [
  ["monthly_revenue_stated", LINK_COPY.figureMonthlyRevenue],
  ["annual_income_stated", LINK_COPY.figureAnnualIncome],
  ["monthly_debt_stated", LINK_COPY.figureMonthlyDebt],
];
const dollars = (cents: unknown) => (Number.isSafeInteger(cents) && (cents as number) >= 0 ? formatMoney(cents as number) : null);

// The heading the lenders a box names are said under, per kind: what the client agrees each lender may do (the kinds that take
// lender_names, authorization_scope_keys).
const LENDER_NAMES: Partial<Record<AuthKind, string>> = {
  data_sharing: LINK_COPY.scopeLenderNames,
  credit_pull: LINK_COPY.scopeLenderNamesPull,
  application: LINK_COPY.scopeLenderNamesApplication,
};

// FX-0 (C397): the fee consent's fee in one line, as authorization_scope_valid allows it: an amount in whole cents, or a percent in whole
// basis points (0 to 50%) of what it applies to; null when it is not one of the two in full.
const FEE_KEYS = ["fee_cents", "fee_bp", "fee_basis"];
function feeWords(scope: Record<string, unknown>): string | null {
  const after = LINK_COPY.feeAfterFunding;
  const { fee_cents: amount, fee_bp: bp, fee_basis: basis } = scope;
  if (amount !== undefined) return bp === undefined && basis === undefined && dollars(amount) !== null ? `${dollars(amount)}, ${after}` : null;
  const of = basis === "funded_amount" ? LINK_COPY.feeOfFunded : basis === "net_disbursed" ? LINK_COPY.feeOfNet : null;
  return of !== null && Number.isSafeInteger(bp) && (bp as number) >= 0 && (bp as number) <= 5000 ? `${(bp as number) / 100}% ${of}, ${after}` : null;
}

// Every key of a request's scope in plain words, the attested figures as dollars; null (fail closed) when any key or value cannot be
// said in full, never a blank line. `kind` is the request's authorization kind: lender names are said under its heading, and only for
// a kind that has one.
export function describeScope(scope: unknown, kind: string | null = null): ScopeView | null {
  if (!isRecord(scope)) return null;
  const namesLabel = kind !== null && Object.hasOwn(LENDER_NAMES, kind) ? LENDER_NAMES[kind as AuthKind]! : null;
  const ids = scope.lender_ids;
  const namedIds = Array.isArray(ids) && ids.length > 0 && ids.every((id) => Number.isSafeInteger(id) && id > 0) && Array.isArray(scope.lender_names) && scope.lender_names.length === ids.length;
  const said = (key: string) =>
    key === "attested" ||
    DETAILS.some(([known]) => known === key) ||
    (key === "target_client_id" && Object.hasOwn(scope, "target_name")) ||
    (key === "lender_ids" && namedIds) ||
    (key === "lender_names" && namesLabel !== null) ||
    FEE_KEYS.includes(key) ||
    ((AGREEMENT_KEYS as readonly string[]).includes(key) && isAgreementShaped(scope)); // F2-B: only an agreement's terms (Task 13: any version)
  if (!Object.keys(scope).every(said)) return null;
  const details: ScopeLine[] = [];
  if (Object.hasOwn(scope, "lender_names")) {
    const names = words(scope.lender_names);
    if (names === null) return null;
    details.push({ label: namesLabel!, value: names });
  }
  for (const [key, label, say] of DETAILS) {
    if (!Object.hasOwn(scope, key)) continue;
    const value = say(scope[key]);
    if (value === null) return null;
    details.push({ label, value });
  }
  if (FEE_KEYS.some((key) => Object.hasOwn(scope, key))) {
    const fee = feeWords(scope);
    if (fee === null) return null;
    details.push({ label: LINK_COPY.scopeFee, value: fee });
  }
  // F2-B (G2): the fee agreement's due day and late fee, with its cap
  if (isAgreementShaped(scope)) {
    const days = scope.due_business_days as number;
    const [perDay, max] = [scope.late_cents_per_business_day as number, scope.late_max_business_days as number];
    details.push({ label: LINK_COPY.scopeDue, value: LINK_COPY.feeDue.replace("{n}", String(days)) });
    details.push({ label: LINK_COPY.scopeLate, value: LINK_COPY.feeLate.replace("{fee}", dollars(perDay)!).replace("{n}", String(max)).replace("{most}", dollars(perDay * max)!) });
  }
  const figures: ScopeLine[] = [];
  if (Object.hasOwn(scope, "attested")) {
    const attested = scope.attested;
    if (!isRecord(attested) || Object.keys(attested).length === 0) return null;
    if (Object.keys(attested).some((key) => !FIGURES.some(([known]) => known === key))) return null;
    for (const [key, label] of FIGURES) {
      if (!Object.hasOwn(attested, key)) continue;
      const value = dollars(attested[key]);
      if (value === null) return null;
      figures.push({ label, value });
    }
  }
  return { details, figures };
}

/**
 * C441 (Task F1-2f, funding spec §12, §13.2, §13.4): the exact text step 5 shows, line by line, as the sign route keeps it with the
 * signature (link_application_text): the application's own words as its PDF prints them (`document`: identity numbers only as their last 4),
 * then each sign box step 5 shows (agreed now or on an earlier try, fix round 1 M1) in its published words and its scope in words when it
 * has one, then the e-records box, What this means and the disclosure consentStep hashes, then the small print. Fix round 1 (C1): every
 * line is split on its line breaks, as the PDF does (an answer typed on two lines), any other control character becomes a space, and blank
 * lines go, so no answer's own characters ever stop the signature.
 */
export function signedApplicationText(document: string[], boxes: { title: string; body: string; scope: ScopeView | null }[], disclosure: string[]): string[] {
  const lines = [
    ...document,
    ...boxes.flatMap((box) => [box.title, box.body, ...[...(box.scope?.details ?? []), ...(box.scope?.figures ?? [])].map((line) => `${line.label}: ${line.value}`)]),
    LINK_COPY.eRecords,
    LINK_COPY.eRecordsMore,
    ...disclosure,
    LINK_COPY.smallPrint,
  ];
  return lines.flatMap((text) => text.split(/\r\n|\r|\n/)).map((line) => line.replace(/\p{Cc}/gu, " ")).filter((line) => line.trim() !== "");
}

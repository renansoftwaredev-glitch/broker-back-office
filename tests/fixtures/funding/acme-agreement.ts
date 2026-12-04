import { createHash } from "node:crypto";
import { type FeeAgreement, renderFeeAgreement } from "@/lib/funding/fee-agreement";

// Broker P0 Task 13: the published agreement the unit tests read (getFeeAgreement mocked to it): the template filled for Acme, version 1,
// on the terms of fee-agreement-terms.json.
export const ACME_INPUT = { company: "Acme Funding LLC", feePercent: 10, dueBusinessDays: 2, lateDollarsPerBusinessDay: 25, lateMaxBusinessDays: 100, nonCircumventionDays: 120 };
const { clauses, terms } = renderFeeAgreement(ACME_INPUT, 1);
const body = clauses.join("\n\n");
const sha256 = createHash("sha256").update(body, "utf8").digest("hex");
export const ACME_AGREEMENT: FeeAgreement = { clauses, body, sha256, terms, history: [sha256] };

// The lender program directory and the fit ranking (Funding Task 19). The directory is the machine copy of the direct-lender research
// (DL §2.2 to §3.2), read 2026-10-08; every number keeps the page it came from, and what a page does not state is null. Pure: pages and
// actions import it, and it touches no database. The hub (Task 22) shows each gap in words and never a score.
import { plural } from "@/lib/format";
import { usd } from "@/lib/proposals/figure";
import { DAY_MS, localDate } from "@/lib/time";
import type { LENDER_CLASS_LABELS } from "./authorizations";
import directory from "./program-directory.json" with { type: "json" }; // the attribute lets Node and Playwright load it too

export type GateKind = "months_in_business" | "monthly_funded_volume_cents" | "monthly_submissions" | "insurance" | "secure_site";
// What a program's page asks of a broker (DL §2.3): a count or an amount (a number; money in cents) or a yes (true).
export type Gate = { kind: GateKind; value: number | true; source: string; url: string; verified_on: string };

// A lender_criteria row for one product, as the research states it (DL §3.2, FR41): `product`, the stated columns (a column the page does
// not state is left out, so it stays null) and `sources`, the table's own jsonb, { "<column>": { source, verified_on } }, with the page's
// `url` beside them. Every key but `sources` is a lender_criteria column (a test reads the generated types).
export type CriteriaItem = {
  product: string;
  min_score?: number;
  score_model?: string;
  min_months?: number;
  min_monthly_revenue_cents?: number;
  min_avg_deposits_cents?: number;
  min_annual_revenue_cents?: number;
  bankruptcy_rule?: "no_open" | "allowed";
  sources: Record<string, { source: string; url: string; verified_on: string }>;
};

// What a program asks a joining broker, and where the answer lives: "vault:dob", "vault:ssn" and "vault:ein" are vault values, "vault:broker_kit"
// is a vault document of that class, the rest are broker-profile fields or the computed figures of brokerFigures.
export type Question = { key: string; label: string; profile_field: string };

// One row per program a broker can join. `lender` and `lender_class` become the lenders row, the rest the lender_programs row
// (key, name, type, url, verified_on, gates, products, reply_*, method, questions). `criteria` are lender_criteria rows, one per
// (lender, product); a lender with two programs states them on one.
export type DirectoryProgram = {
  key: string;
  lender: string;
  lender_class: keyof typeof LENDER_CLASS_LABELS;
  name: string;
  type: "iso" | "referral" | "marketplace" | "bank_referral";
  url: string;
  verified_on: string;
  gates: Gate[];
  products: string[];
  reply_hours: number | null;
  reply_text: string | null;
  reply_source: string | null;
  method: string | null;
  questions: Question[];
  criteria: CriteriaItem[];
};

export const DIRECTORY = directory as DirectoryProgram[];

// The broker's own figures, always computed from records and never typed (DL §2.3 derived note).
export type BrokerFigures = {
  monthsInBusiness: number | null;
  funded30dCents: number;
  funded90dCents: number;
  submissions30d: number;
  lenderRelationships: number;
  insured: boolean;
  secureSite: boolean;
};

type Ymd = [number, number, number];

// "2026-10-09" as [2026, 10, 9]; null for anything else, including a day that does not exist ("2026-02-31").
function ymd(iso: string): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? [y, mo, d] : null;
}
const dayNo = ([y, mo, d]: Ymd) => Date.UTC(y, mo - 1, d) / DAY_MS;
const https = (url: string | null) => url !== null && /^https:\/\/\S+$/i.test(url.trim());

// `today` is the client's date and `timeZone` its zone: a submission counts on the client's own day (C469: on UTC's, one sent after 6 pm in
// Chicago fell on tomorrow and was skipped until midnight). The zone defaults to UTC for callers that pass none.
export function brokerFigures(
  input: {
    formed_on: string | null;
    insurance_expires_on: string | null;
    website: string | null;
    privacy_policy_url: string | null;
    funded: { funded_on: string; cents: number }[];
    submissions: { submitted_at: string }[];
    activeLenders: number;
  },
  today: string,
  timeZone = "UTC",
): BrokerFigures {
  const now = ymd(today);
  if (!now) throw new RangeError("brokerFigures needs today as YYYY-MM-DD");
  const todayNo = dayNo(now);
  // Whole months since the formation date: the day of the month must have come, and a date still ahead is 0 months, not a negative.
  const formed = input.formed_on === null ? null : ymd(input.formed_on);
  const monthsInBusiness = formed ? Math.max(0, (now[0] - formed[0]) * 12 + (now[1] - formed[1]) - (now[2] < formed[2] ? 1 : 0)) : null;
  // The trailing windows hold today and the 29 (or 89) days before it, so exactly 30 (or 90) days.
  let funded30dCents = 0;
  let funded90dCents = 0;
  for (const { funded_on, cents } of input.funded) {
    const day = ymd(funded_on);
    if (!day) continue;
    const back = todayNo - dayNo(day);
    if (back >= 0 && back < 90) funded90dCents += cents;
    if (back >= 0 && back < 30) funded30dCents += cents;
  }
  const submissions30d = input.submissions.filter(({ submitted_at }) => {
    const sent = new Date(submitted_at);
    if (Number.isNaN(sent.getTime())) return false;
    const day = ymd(localDate(sent, timeZone));
    const back = day ? todayNo - dayNo(day) : -1;
    return back >= 0 && back < 30;
  }).length;
  // In date only before its expiry day: a policy can end at 12:01 am on the date it names (M8).
  const expires = input.insurance_expires_on === null ? null : ymd(input.insurance_expires_on);
  return {
    monthsInBusiness,
    funded30dCents,
    funded90dCents,
    submissions30d,
    lenderRelationships: input.activeLenders,
    insured: expires !== null && dayNo(expires) > todayNo,
    secureSite: https(input.website) && https(input.privacy_policy_url),
  };
}


// null when the gate is met; otherwise what is missing, in words.
export function gateGap(gate: Gate, f: BrokerFigures): string | null {
  switch (gate.kind) {
    case "insurance":
      return f.insured ? null : "needs business insurance on file";
    case "secure_site":
      return f.secureSite ? null : "needs a secure website with a privacy policy";
  }
  const need = gate.value;
  // A count or an amount that is not a number is never met and never guessed at.
  if (typeof need !== "number") return "has a requirement that is not a number";
  switch (gate.kind) {
    case "months_in_business":
      if (f.monthsInBusiness !== null && f.monthsInBusiness >= need) return null;
      return `needs ${plural(need, "month")} in business; ${f.monthsInBusiness === null ? "the formation date is not on file" : `you have ${f.monthsInBusiness}`}`;
    case "monthly_funded_volume_cents":
      return f.funded30dCents >= need ? null : `needs ${usd(need)} a month; you funded ${usd(f.funded30dCents)} in the last 30 days`;
    case "monthly_submissions":
      return f.submissions30d >= need ? null : `needs ${plural(need, "submission")} a month; you sent ${f.submissions30d} in the last 30 days`;
  }
}

// Every program, whatever Trifecta's relationship with its lender is (FR37). No gates: the page publishes none (DL §2.3). Every gate
// met: Open. Otherwise Not yet, with each unmet gate in words. Inside a group, programs covering more of the products Trifecta offers come
// first, then by name; there is no weighted score.
export function rankPrograms<P extends { name: string; gates: Gate[]; products: string[] }>(
  programs: P[],
  f: BrokerFigures,
  offered: string[],
): { open: P[]; notPublished: P[]; notYet: (P & { gaps: string[] })[] } {
  const wanted = new Set(offered);
  const covered = (p: P) => new Set(p.products.filter((product) => wanted.has(product))).size;
  const order = (a: P, b: P) => covered(b) - covered(a) || a.name.localeCompare(b.name, "en");
  const open: P[] = [];
  const notPublished: P[] = [];
  const notYet: (P & { gaps: string[] })[] = [];
  for (const p of programs) {
    if (p.gates.length === 0) {
      notPublished.push(p);
      continue;
    }
    const gaps = p.gates.map((g) => gateGap(g, f)).filter((gap): gap is string => gap !== null);
    if (gaps.length === 0) open.push(p);
    else notYet.push({ ...p, gaps });
  }
  return { open: open.sort(order), notPublished: notPublished.sort(order), notYet: notYet.sort(order) };
}

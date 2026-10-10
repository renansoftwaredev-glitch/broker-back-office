// The incident register's notice clocks (Funding Task 17; research CD §6.2, §8.2, §11.2 V9). Pure: no database, no clock.
import { addDays } from "@/lib/time";
import { isState } from "./rules";

// Each notice is due 30 days after the incident was discovered (16 CFR 314.4(j); Fla. Stat. 501.171; the California, New York and Texas
// rules as the research gives them). The CRM counts from the day of discovery, the earliest reading of "discovery" or "determining".
export const NOTICE_DAYS = 30;
// The FTC is notified for a notification event involving at least 500 consumers (16 CFR 314.4(j), CD §6.2, V).
export const FTC_MIN_CONSUMERS = 500;
// A Texas sales-based financing registrant reports a breach of 250 or more Texas residents to the OCCC (CD §3.2, §8.2, V).
export const TX_OCCC_MIN_RESIDENTS = 250;

export type Incident = { discovered_on: string; consumers_by_state: Record<string, number>; texas_registrant: boolean };
export type NoticeDue = { recipient: string; due_on: string; basis: string };

// Each state notice is owed when that state has any affected resident; the basis is the research's, with its tag in words.
const STATE_NOTICES: { state: string; recipient: string; basis: string }[] = [
  {
    state: "FL",
    recipient: "Florida",
    basis:
      "Fla. Stat. 501.171: notice to individuals within 30 days of determining a breach; notice to the Department of Legal Affairs within 30 days when 500 or more Floridians are affected (CD §8.2; the statute was read).",
  },
  {
    state: "CA",
    recipient: "California",
    basis:
      "California SB 446 (effective 2026-01-01): notify residents within 30 calendar days of discovery; a sample copy to the attorney general within 15 days after notifying residents when more than 500 are affected (CD §8.2; a search excerpt only, unverified).",
  },
  {
    state: "NY",
    recipient: "New York",
    basis:
      "New York, December 2024 amendment: notice within 30 days, and DFS added to the regulators notified (CD §8.2; a search excerpt only, unverified).",
  },
];

// The notices an incident owes and their due dates, in this order: the FTC, Florida, California, New York, the Texas OCCC.
export function noticeDeadlines(i: Incident): NoticeDue[] {
  const due_on = addDays(i.discovered_on, NOTICE_DAYS);
  const count = (state: string) => i.consumers_by_state[state] ?? 0;
  const total = Object.values(i.consumers_by_state).reduce((sum, n) => sum + n, 0);
  const notices: NoticeDue[] = [];
  if (total >= FTC_MIN_CONSUMERS)
    notices.push({
      recipient: "FTC",
      due_on,
      basis: "16 CFR 314.4(j): notify the FTC no later than 30 days after discovery of a notification event involving the information of at least 500 consumers (CD §6.2; the regulation was read).",
    });
  for (const notice of STATE_NOTICES) if (count(notice.state) > 0) notices.push({ recipient: notice.recipient, due_on, basis: notice.basis });
  if (i.texas_registrant && count("TX") >= TX_OCCC_MIN_RESIDENTS)
    notices.push({
      recipient: "Texas OCCC",
      due_on,
      basis: "Texas sales-based financing rules (7 TAC ch. 86): a registrant reports a breach affecting 250 or more Texas residents to the OCCC within 30 days of knowing (CD §3.2, §8.2; the adopted rules were read).",
    });
  return notices;
}

// "FL 2, TX 300": stored counts as the form takes them, by state code.
export const consumersText = (counts: Record<string, number>) =>
  Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([state, n]) => `${state} ${n}`)
    .join(", ");

// "TX 300, FL 12" (commas or new lines; "TX: 300" and "TX=300" too) as {"TX": 300, "FL": 12}. Each state once, as its two-letter code, with a
// whole number from 0 to 1,000,000,000 (security_incidents checks the same shape).
export function parseConsumers(text: string): { ok: true; value: Record<string, number> } | { ok: false; error: string } {
  const value: Record<string, number> = {};
  for (const part of text.split(/[,\n]/).map((p) => p.trim()).filter(Boolean)) {
    const [, code = "", digits = ""] = /^([A-Za-z]{2})\s*[:=]?\s*(\d{1,10})$/.exec(part) ?? [];
    const state = code.toUpperCase();
    const n = Number(digits);
    if (!digits || !isState(state) || n > 1_000_000_000) return { ok: false, error: "Write each state as its two-letter code and a number, like TX 300" };
    if (Object.hasOwn(value, state)) return { ok: false, error: `${state} is listed twice` };
    value[state] = n;
  }
  return { ok: true, value };
}

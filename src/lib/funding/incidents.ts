// The incident register's notice clocks (Funding Task 17; research CD §6.2, §8.2, §11.2 V9). Pure: no database, no clock.
import { addDays } from "@/lib/time";
import { isState } from "./rules";

// A notice with a clock is due 30 days after the incident was discovered (16 CFR 314.4(j); Fla. Stat. 501.171; the California, New York and
// Texas rules as the research gives them). The CRM counts from the day of discovery, the earliest reading of "discovery", "determining" or
// "knowing". A notice the research gives no 30-day clock for says what it does give instead.
export const NOTICE_DAYS = 30;
// The FTC is notified for a notification event involving at least 500 consumers (16 CFR 314.4(j), CD §6.2, V).
export const FTC_MIN_CONSUMERS = 500;
// Florida's Department of Legal Affairs is notified for a breach affecting 500 or more Floridians (Fla. Stat. 501.171, CD §8.2, V).
export const FL_DEPARTMENT_MIN_RESIDENTS = 500;
// California's attorney general gets a sample copy when more than 500 residents are affected (SB 446, CD §8.2, S).
export const CA_ATTORNEY_GENERAL_ABOVE = 500;
// A Texas sales-based financing registrant reports a breach of 250 or more Texas residents to the OCCC (CD §3.2, §8.2, V).
export const TX_OCCC_MIN_RESIDENTS = 250;

// Every recipient a notice can name, in the register's order; security_incidents.notices accepts these keys only.
export const NOTICE_RECIPIENTS = [
  "FTC",
  "Florida",
  "Florida Department of Legal Affairs",
  "California",
  "California attorney general",
  "New York",
  "New York DFS",
  "Texas OCCC",
] as const;
export type NoticeRecipient = (typeof NOTICE_RECIPIENTS)[number];

export type Incident = { discovered_on: string; consumers_by_state: Record<string, number>; texas_registrant: boolean };
// due_on: 30 days after discovery; null when the research gives no such clock, and due_note says what it gives instead.
export type NoticeDue = { recipient: NoticeRecipient; due_on: string | null; due_note?: string; basis: string };

type Counts = { state: (code: string) => number; total: number; registrant: boolean };

// When each notice is owed, and its basis: the research's words, with the section and its tag said in words.
const NOTICES: { recipient: NoticeRecipient; owed: (c: Counts) => boolean; note?: string; basis: string }[] = [
  {
    recipient: "FTC",
    owed: (c) => c.total >= FTC_MIN_CONSUMERS,
    basis:
      "16 CFR 314.4(j): notify the FTC as soon as possible and no later than 30 days after discovery of a notification event involving the information of at least 500 consumers (CD §6.2; the regulation was read).",
  },
  {
    recipient: "Florida",
    owed: (c) => c.state("FL") > 0,
    basis: "Fla. Stat. 501.171: notice to individuals within 30 days of determining a breach (CD §8.2; the statute was read).",
  },
  {
    recipient: "Florida Department of Legal Affairs",
    owed: (c) => c.state("FL") >= FL_DEPARTMENT_MIN_RESIDENTS,
    basis:
      "Fla. Stat. 501.171: notice to the Department of Legal Affairs for breaches affecting 500 or more Floridians within 30 days (extension of 15 days for good cause) (CD §8.2; the statute was read).",
  },
  {
    recipient: "California",
    owed: (c) => c.state("CA") > 0,
    basis: "California SB 446 (effective 2026-01-01): notify residents within 30 calendar days of discovery (CD §8.2; a search excerpt only, unverified).",
  },
  {
    recipient: "California attorney general",
    owed: (c) => c.state("CA") > CA_ATTORNEY_GENERAL_ABOVE,
    note: "15 days after the resident notice",
    basis:
      "California SB 446: attorney general sample copy within 15 days after notifying residents when more than 500 are affected (CD §8.2; a search excerpt only, unverified).",
  },
  {
    recipient: "New York",
    owed: (c) => c.state("NY") > 0,
    basis: "New York, December 2024 amendment: notice within 30 days (CD §8.2; a search excerpt only, unverified).",
  },
  {
    recipient: "New York DFS",
    owed: (c) => c.state("NY") > 0,
    note: "Not stated in the research",
    basis:
      "New York, December 2024 amendment: added DFS to the regulators notified (CD §8.2; a search excerpt only, unverified). The research gives no clock or threshold for this notice; it is listed whenever New York residents are affected, the more careful default.",
  },
  {
    recipient: "Texas OCCC",
    owed: (c) => c.registrant && c.state("TX") >= TX_OCCC_MIN_RESIDENTS,
    basis:
      "Texas sales-based financing rules (7 TAC ch. 86): a registrant reports a breach affecting 250 or more Texas residents to the OCCC within 30 days of knowing (CD §3.2, §8.2; the adopted rules were read).",
  },
];

// The notices an incident owes and when each is due, in the order of NOTICE_RECIPIENTS.
export function noticeDeadlines(i: Incident): NoticeDue[] {
  const due_on = addDays(i.discovered_on, NOTICE_DAYS);
  const counts: Counts = {
    state: (code) => i.consumers_by_state[code] ?? 0,
    total: Object.values(i.consumers_by_state).reduce((sum, n) => sum + n, 0),
    registrant: i.texas_registrant,
  };
  return NOTICES.filter((n) => n.owed(counts)).map(({ recipient, note, basis }) =>
    note ? { recipient, due_on: null, due_note: note, basis } : { recipient, due_on, basis },
  );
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

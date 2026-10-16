import { dayWords, formatMoneyShort, plural } from "@/lib/format";
import { type FundingFile, stuckReasons } from "@/lib/funding/hq";
import type { FlagKey } from "@/lib/hq/flags";
import type { HqListClient } from "@/lib/hq/summary";
import { daysBetween } from "@/lib/time";

// Agency HQ's "Needs you" list (Task 98-1c, audit S9): every flag of every client, each state deadline due and each stuck funding file, as
// one line each with one place to fix it, the most urgent first. Pure: the page reads the rows, this says them in words. Only what the
// rows hold is said: no guess at a cause.

export type AttentionKind = FlagKey | "deadline" | "upkeep" | "vault_alert"; // the last two: Funding HQ only (Task 98-3a)
export type AttentionTone = "danger" | "warning" | "info";
export type AttentionItem = {
  key: string;
  kind: AttentionKind;
  tone: AttentionTone;
  who: string | null; // the client's name
  title: string;
  sentence: string;
  action: { label: string; href: string };
};

/** A stuck funding file: the client, the deal and the first reason it is stuck ("8 days in Docs Needed"). */
export type StuckFile = { clientId: number; dealId: number; name: string; why: string };

/** A state deadline line, as the funding deadlines code builds it (deadlineLine). */
export type DeadlineNeed = { clientId: number; clientName: string | null; text: string; pastDue: boolean; appliesTo: string | null };

// The order the list is read in: money and broken work first, then dates the law sets, then work waiting, then what is only coming up.
export const ATTENTION_ORDER: readonly AttentionKind[] = [
  "payment_problem", "workflow_failing", "sync_failed", "deadline", "funding_stuck", "overdue_work", "onboarding_slow", "no_leads", "renewal_due",
];

/** Each open file with a stuck reason, with its first reason. A file whose dates cannot be read is left out (as Agency HQ counts them). */
export function stuckFiles(files: FundingFile[], now: Date): StuckFile[] {
  const out: StuckFile[] = [];
  for (const file of files) {
    let reasons: { text: string }[];
    try {
      reasons = stuckReasons(file, now);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      continue; // withFundingStuck logs it
    }
    if (reasons.length) out.push({ clientId: file.client_id, dealId: file.opportunity_id, name: file.name, why: reasons[0]!.text });
  }
  return out;
}

function flagItem(client: HqListClient, flag: FlagKey, stuck: StuckFile[]): AttentionItem {
  const id = client.client_id;
  const base = { key: `${flag}-${id}`, kind: flag, who: client.name };
  const home = { label: "Open client", href: `/clients/${id}` };
  const billing = { label: "Open billing", href: `/clients/${id}/settings/billing` };
  const fee = client.monthly_fee_cents === null ? null : formatMoneyShort(client.monthly_fee_cents);
  switch (flag) {
    case "payment_problem":
      return { ...base, tone: "danger", title: "Payment past due", sentence: fee ? `Their ${fee} monthly fee is past due.` : "Their monthly fee is past due.", action: billing };
    case "workflow_failing":
      return {
        ...base,
        tone: "danger",
        title: "A workflow is failing",
        sentence: `${plural(client.workflow_problems, "problem")} in its workflows. The workflow list says what and where to fix it.`,
        action: { label: "Open workflows", href: `/clients/${id}/workflows` },
      };
    case "sync_failed":
      return { ...base, tone: "danger", title: "The last sync failed", sentence: "Its last GoHighLevel sync did not finish.", action: { label: "Open sync", href: `/clients/${id}/settings/sync` } };
    case "funding_stuck": {
      const files = stuck.filter((file) => file.clientId === id);
      const count = Math.max(client.funding_stuck, files.length);
      const first = files[0];
      return {
        ...base,
        tone: "warning",
        title: `${plural(count, "funding file")} stuck`,
        sentence: first ? `${first.name}: ${first.why}.${count > 1 ? ` And ${count - 1} more.` : ""}` : "Funding HQ lists them.",
        action: count === 1 && first ? { label: "Open the file", href: `/clients/${id}/opportunities/${first.dealId}` } : { label: "Open Funding HQ", href: `/clients/${id}/funding` },
      };
    }
    case "overdue_work":
      return {
        ...base,
        tone: "warning",
        title: plural(client.overdue_tasks, "overdue task"),
        sentence: client.oldest_overdue_on ? `The oldest was due ${dayWords(client.oldest_overdue_on)}.` : "Tasks are past their due date.",
        action: home,
      };
    case "onboarding_slow":
      return {
        ...base,
        tone: "warning",
        title: "Onboarding is slow",
        sentence: client.started_on ? `Started ${dayWords(client.started_on)} and not live yet.` : "Not live yet.",
        action: home,
      };
    case "no_leads":
      return {
        ...base,
        tone: "warning",
        title: "No new leads",
        sentence: client.last_lead_on ? `The last new lead came in ${dayWords(client.last_lead_on)}.` : "No new lead in the last 60 days.",
        action: home,
      };
    case "renewal_due": {
      const left = client.term_ends_on ? daysBetween(client.today, client.term_ends_on) : null;
      const ends = left === null ? "" : left === 0 ? "The term ends today." : `The term ends in ${plural(left, "day")}.`;
      return {
        ...base,
        tone: "info",
        title: client.term_ends_on ? `Renewal due ${dayWords(client.term_ends_on)}` : "Renewal due",
        sentence: [fee && `${fee} a month.`, ends].filter(Boolean).join(" ") || "The billing term is ending.",
        action: billing,
      };
    }
  }
}

/** The "Needs you" lines, most urgent first; within a kind, in the clients' order (most flagged first). */
export function needsYou(clients: HqListClient[], deadlines: DeadlineNeed[], stuck: StuckFile[]): AttentionItem[] {
  const items: AttentionItem[] = clients.flatMap((client) => client.flags.map((flag) => flagItem(client, flag, stuck)));
  // One line per client: its first deadline (a past-due one first) named in full, the others after it. They are all fixed in one place.
  for (const clientId of new Set(deadlines.map((line) => line.clientId))) {
    const lines = deadlines.filter((line) => line.clientId === clientId).sort((a, b) => Number(b.pastDue) - Number(a.pastDue));
    const [line, ...rest] = lines as [DeadlineNeed, ...DeadlineNeed[]];
    items.push({
      key: `deadline-${clientId}`,
      kind: "deadline",
      tone: line.pastDue ? "danger" : "warning",
      who: line.clientName,
      title: line.pastDue ? `Past due. ${line.text}` : line.text,
      sentence: rest.length
        ? `Also due: ${rest.map((other) => (other.pastDue ? `${other.text} (past due)` : other.text)).join("; ")}.`
        : (line.appliesTo ?? "Funding HQ has the official source and marks it done."),
      action: { label: "Open deadlines", href: `/clients/${clientId}/funding#needs` },
    });
  }
  const rank = (item: AttentionItem) => ATTENTION_ORDER.indexOf(item.kind) * 2 + (item.kind === "deadline" && item.tone === "warning" ? 1 : 0);
  return items.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i).map(({ item }) => item);
}

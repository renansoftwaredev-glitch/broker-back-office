// Broker P1 Task 8 (spec 6.3): the words of the agent's emails (pure: the tests and the sender import it). Only the fields named here are
// read from a notice's detail, so a lender's name can never reach an email.
import { appUrl } from "@/lib/app-url";
import { formatMoney, plural } from "@/lib/format";
import { partnerPath } from "./auth";

export type NoticeKind = "received" | "waiting_on" | "offer" | "funded" | "commission_paid";
export type NoticeFile = { business: string; person: string; program: string; code: string; referralId: number };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function noticeWords(kind: NoticeKind, detail: Record<string, unknown>, file: NoticeFile): { subject: string; body: string } {
  const page = appUrl(partnerPath(file.code, `/files/${file.referralId}`));
  const amount = num(detail.amount_cents);
  let subject: string;
  let lines: string[];
  switch (kind) {
    case "received":
      subject = `We received your file: ${file.business}`;
      // final review, Important 5: never says the owner was emailed (a known business, or the send gate, sends nothing)
      lines = [`We received your file for ${file.business}. ${detail.known === true ? "The broker is checking this business." : "You can follow it and add documents on its page."}`];
      break;
    case "waiting_on": {
      const what = text(detail.title) ?? "a document";
      subject = `Waiting on: ${what} for ${file.business}`;
      lines = [`${file.business}'s file is waiting on: ${what}. We asked the owner for it; you can upload it on the file's page too.`];
      break;
    }
    case "offer": {
      const term = num(detail.term_months);
      const payment = num(detail.payment_cents);
      const every = text(detail.payment_frequency);
      const terms = [amount == null ? null : formatMoney(amount), term == null ? null : `over ${plural(term, "month")}`].filter(Boolean).join(" ");
      const paying = payment == null ? "" : `, ${formatMoney(payment)}${every ? ` ${every}` : ""}`;
      subject = `Offer in for ${file.business}`;
      lines = [`An offer came in for ${file.business}${terms ? `: ${terms}${paying}` : ""}.`];
      break;
    }
    case "funded":
      subject = `Funded: ${file.business}`;
      lines = [`${file.business} funded${amount == null ? "" : `: ${formatMoney(amount)}`}.`];
      break;
    case "commission_paid":
      subject = `Commission paid: ${amount == null ? file.business : formatMoney(amount)}`;
      lines = [`We paid your commission${amount == null ? "" : ` of ${formatMoney(amount)}`} on ${file.business}.`];
      break;
  }
  const body = [`Hello ${file.person.trim() || "there"},`, "", ...lines, "", `See the file: ${page}`, "", file.program].join("\n");
  return { subject, body };
}

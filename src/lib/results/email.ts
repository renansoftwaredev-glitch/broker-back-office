// The monthly results email (engine Task 91, EN224), one claimed row: an owner of the client's agency, the client, the month. run.ts claims
// the rows across clients and hands each one here with the client's own scoped client (`db`) and the agency's sender (the email account of
// the client the agency chose for its alerts, the existing transactional path; Task 21). Checked against the transactional email rules
// (results_email_gate) just before it goes, then the page's numbers for the month and the one before (results_month, read as the service
// role: every line; only owners are sent it, and they hold the money power) as plain text, with a link to the page. Logs and stored codes
// carry no address and no number.
import { appUrl } from "@/lib/app-url";
import { DbError } from "@/lib/automation/errors";
import type { EmailSender } from "@/lib/connectors/email";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { addMonths, parseResults, resultsEmail } from "./month";

export type ResultsOutcome = { outcome: "sent" | "skipped"; code?: string };

/** A stored outcome code: capitals, digits and underscores, starting with a letter, at most 40 (results_email_done's check). */
export const outcomeCode = (code: string) => {
  const clean = code.toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 40);
  return /^[A-Z]/.test(clean) ? clean : `E_${clean}`.slice(0, 40);
};

export async function sendResultsEmail({
  db,
  sender,
  senderClientId,
  to,
  userId,
  month,
  client,
}: {
  db: ScopedDb;
  sender: EmailSender | null;
  senderClientId: number | null;
  to: string | null;
  userId: string;
  month: string; // the claimed row's month, "YYYY-MM-01"
  client: { id: number; name: string; packKey: string | null; agencyName: string; own?: boolean }; // own: Ruling EN970, the money lines on funding
}): Promise<ResultsOutcome> {
  if (!sender || senderClientId === null) return { outcome: "skipped", code: "NO_SENDER" };
  if (!to) return { outcome: "skipped", code: "NO_ADDRESS" };
  const gate = await db.rpc("results_email_gate", { p_user_id: userId, p_sender_client_id: senderClientId, p_email: to });
  if (gate.error) throw new DbError("check the email rules", gate.error.code);
  if (gate.data) return { outcome: "skipped", code: gate.data };

  const m = month.slice(0, 7);
  const [now, before] = await Promise.all([
    db.rpc("results_month", { p_month: `${m}-01` }),
    db.rpc("results_month", { p_month: `${addMonths(m, -1)}-01` }),
  ]);
  if (now.error || before.error) throw new DbError("read the results", (now.error ?? before.error)!.code);
  const { subject, body } = resultsEmail({
    clientName: client.name,
    agencyName: client.agencyName,
    packKey: client.packKey,
    own: client.own,
    month: m,
    results: parseResults(now.data),
    previous: parseResults(before.data),
    link: appUrl(`/clients/${client.id}/results?month=${m}`),
  });
  // one key per owner, client and month: a sender that takes one (Resend) sends it once whatever the retries
  // fromName (M-3): the agency's name beside the sending client's own address
  await sender.send({ clientId: senderClientId, to, subject, body, fromName: client.agencyName || undefined, idempotencyKey: `results:${client.id}:${userId}:${m}` });
  return { outcome: "sent" };
}

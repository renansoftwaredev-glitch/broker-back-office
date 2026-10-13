import { AppLink } from "@/components/app-link";
import { SendAgainButton } from "@/components/signing-buttons";
import { StatusBadge } from "@/components/status-badge";
import { reasonText } from "@/lib/automation/describe";
import { formatDateTime } from "@/lib/format";
import { isRecord } from "@/lib/record";

// Documents & Contracts for staff (engine Task 84b), the read-only parts: a request's status in words, its list, and its events (server
// components; row-level security decides what the member reads).

export type SigningEvent = { kind: string; at: string; ip: string | null; user_agent: string | null; detail: unknown };
export type SigningRow = {
  id: number;
  title: string;
  status: string;
  sent_at: string;
  signed_at: string | null;
  contact_id: number | null;
  contact: string;
  events: Pick<SigningEvent, "kind" | "detail">[]; // the signer's email events and sent events, oldest first
};

const STATUS_WORDS: Record<string, string> = { sent: "Sent", viewed: "Opened", signed: "Signed", paper_requested: "Asked for paper", expired: "Expired" };

/**
 * The request's status in words, and whether its latest link still waits for its email (a hold, a block or an unknown outcome since the
 * latest send, M2 and the Task 84a re-review N2): then Send again is offered.
 */
export function signingState(row: Pick<SigningRow, "status" | "events">): { words: string; waiting: boolean } {
  if (row.status !== "sent" && row.status !== "viewed") return { words: STATUS_WORDS[row.status] ?? row.status, waiting: false };
  const latest = row.events.findLastIndex((e) => e.kind === "sent");
  const since = row.events.slice(latest + 1).filter((e) => e.kind.startsWith("email_"));
  const last = since.at(-1);
  if (since.some((e) => e.kind === "email_sent")) return { words: STATUS_WORDS[row.status]!, waiting: false };
  if (last?.kind === "email_unknown") return { words: "Not known whether the email went", waiting: true };
  const code = last && isRecord(last.detail) && typeof last.detail.code === "string" ? last.detail.code : null;
  return { words: code ? `Not sent yet: ${reasonText(code)}` : "Not sent yet", waiting: true };
}

export const SIGNING_FILTERS = [
  ["", "All"],
  ["waiting", "Waiting for a signature"],
  ["signed", "Signed"],
  ["paper_requested", "Asked for paper"],
  ["expired", "Expired"],
] as const;
/** The request statuses a filter value reads (an unknown value reads all). */
export const filterStatuses = (filter: string): string[] | null =>
  filter === "waiting" ? ["sent", "viewed"] : ["signed", "paper_requested", "expired"].includes(filter) ? [filter] : null;

/** The requests as a table: title (to its page), contact, status in words (with Send again while its email waits), sent, signed. */
export function SigningTable({ clientId, rows, timeZone, caption }: { clientId: number; rows: SigningRow[]; timeZone: string; caption: string }) {
  return (
    <div className="-mx-2 overflow-x-auto [&_.data-table_:is(th,td)]:px-2">
      <table className="data-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {["Document", "Contact", "Status", "Sent", "Signed"].map((heading) => (
              <th key={heading} scope="col">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const state = signingState(row);
            return (
              <tr key={row.id}>
                <th scope="row" className="min-w-40 [overflow-wrap:anywhere]">
                  <AppLink href={`/clients/${clientId}/documents/${row.id}`}>{row.title}</AppLink>
                </th>
                <td className="min-w-32 [overflow-wrap:anywhere]">
                  {row.contact_id ? <AppLink href={`/clients/${clientId}/contacts/${row.contact_id}`}>{row.contact}</AppLink> : "Contact deleted"}
                </td>
                <td className="min-w-40">
                  <span className="flex flex-col items-start gap-1">
                    <StatusBadge status={state.words} />
                    {state.waiting && <SendAgainButton clientId={clientId} requestId={row.id} title={row.title} />}
                  </span>
                </td>
                <td className="whitespace-nowrap tabular-nums">{formatDateTime(row.sent_at, timeZone)}</td>
                <td className="whitespace-nowrap tabular-nums">{row.signed_at ? formatDateTime(row.signed_at, timeZone) : "Not yet"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// What each event says, as the certificate words it (src/lib/signing/pdf.ts), for staff.
const EVENT_WORDS: Record<string, string> = {
  sent: "Link made",
  email_sent: "Email sent",
  email_blocked: "Email not sent",
  email_unknown: "Not known whether the email went",
  viewed: "Signing page opened",
  opened: "Document opened",
  consented: "Agreed to electronic records",
  signed: "Signed",
  reminded: "Reminder sent",
  paper_requested: "Asked for paper",
  expired: "Link expired",
  downloaded: "Signed copy downloaded",
  tamper_detected: "File check failed",
};

/** The device in a few words: the browser's own text, cut to 80 characters (it is what the signer's browser sent). */
const device = (agent: string | null) => (agent ? (agent.length > 80 ? `${agent.slice(0, 79)}…` : agent) : "Not recorded");

export function SigningEvents({ events, timeZone }: { events: SigningEvent[]; timeZone: string }) {
  if (events.length === 0) return <p className="meta">Nothing has happened yet.</p>;
  return (
    <ol className="flex flex-col gap-3">
      {events.map((e, i) => {
        const code = isRecord(e.detail) && typeof e.detail.code === "string" ? e.detail.code : null;
        return (
          <li key={i} className="min-w-0 rounded-md border p-3">
            <p className="font-medium">
              {EVENT_WORDS[e.kind] ?? e.kind}
              {code && <span className="font-normal">: {reasonText(code)}</span>}
            </p>
            <p className="meta">
              <time dateTime={e.at}>{formatDateTime(e.at, timeZone)}</time>
            </p>
            {(e.ip || e.user_agent) && (
              <dl className="meta mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 [overflow-wrap:anywhere]">
                <dt>IP</dt>
                <dd>{e.ip ?? "Not recorded"}</dd>
                <dt>Device</dt>
                <dd>{device(e.user_agent)}</dd>
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
}

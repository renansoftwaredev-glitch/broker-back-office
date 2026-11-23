import { AppLink } from "@/components/app-link";
import { SendAgainButton } from "@/components/signing-buttons";
import { StatusBadge } from "@/components/status-badge";
import { finalText } from "@/lib/automation/describe";
import { formatDateTime } from "@/lib/format";
import { isRecord } from "@/lib/record";
import { handoffWords, type SigningRow, signingState } from "@/lib/signing/state";

// Documents & Contracts for staff (engine Task 84b), the read-only parts: the requests' list and a request's events (server components;
// row-level security decides what the member reads). The status words are src/lib/signing/state.ts.

// `who`: the signer, when a request has several (Task 85a)
export type SigningEvent = { kind: string; at: string; ip: string | null; user_agent: string | null; detail: unknown; who?: string };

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
            const state = signingState(row.status, row.email, row.signers);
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
                    <SendAgainButton clientId={clientId} requestId={row.id} title={row.title} waiting={state.waiting} />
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

// What each event says, as the certificate words it (src/lib/signing/pdf.ts), for staff (Task ES-2b: the Documents cards' last activity too).
export const EVENT_WORDS: Record<string, string> = {
  sent: "Link made",
  link_sent: "Link made when their turn came",
  email_sent: "Email sent",
  email_blocked: "Email not sent",
  email_unknown: "Not known whether the email went",
  viewed: "Signing page opened",
  opened: "Document opened",
  consented: "Agreed to electronic records",
  signed: "Signed",
  reminded: "Reminder sent",
  paper_requested: "Asked for paper",
  declined: "Declined to sign",
  voided: "Voided",
  in_person_started: "In-person signing started",
  fields_filled: "Fields filled in",
  expired: "Link expired",
  downloaded: "Signed copy downloaded",
  tamper_detected: "File check failed",
  handed_off: "Handed to someone else", // Task 87
  // an application signed inside the client's funding file (funding spec §12, C423); ES-2a fix round 1: or one staff emailed, signed there
  portal: "Signed through the applicant's own portal",
  // Task ES-2a (item 10)
  copy_added: "Added to get a copy",
  copy_sent: "Signed copy emailed",
  copy_not_sent: "Signed copy not emailed",
  deadline_changed: "Deadline changed",
  // Task ES-2a (item 8): the identity check
  code_sent: "Code emailed",
  code_not_sent: "Code not emailed",
  identity_passed: "Identity check passed",
  identity_failed: "Wrong code typed",
  identity_locked: "Link locked after 5 wrong codes",
};

/** The device in a few words: the browser's own text, cut to 80 characters (it is what the signer's browser sent). */
const device = (agent: string | null) => (agent ? (agent.length > 80 ? `${agent.slice(0, 79)}…` : agent) : "Not recorded");

/** The events in order; each says who, when a request has several signers, and the member who hosted a signing in person (`hosts`: emails). */
export function SigningEvents({ events, timeZone, hosts = new Map() }: { events: SigningEvent[]; timeZone: string; hosts?: ReadonlyMap<string, string> }) {
  if (events.length === 0) return <p className="meta">Nothing has happened yet.</p>;
  return (
    <ol className="flex flex-col gap-3">
      {events.map((e, i) => {
        const code = isRecord(e.detail) && typeof e.detail.code === "string" ? e.detail.code : null;
        const host = isRecord(e.detail) && e.detail.in_person === true && typeof e.detail.host === "string" ? (hosts.get(e.detail.host) ?? "a former team member") : null;
        return (
          <li key={i} className="min-w-0 rounded-md border p-3">
            <p className="font-medium">
              {EVENT_WORDS[e.kind] ?? e.kind}
              {code && <span className="font-normal">: {finalText(code)}</span>}
            </p>
            {e.kind === "handed_off" && <p className="text-sm [overflow-wrap:anywhere]">{handoffWords(e.detail)}</p>}
            {e.kind === "deadline_changed" && isRecord(e.detail) && typeof e.detail.to === "string" && (
              <p className="text-sm">{`The link works until ${formatDateTime(e.detail.to, timeZone)}${e.detail.revived === true ? ", again after it had expired" : ""}.`}</p>
            )}
            {e.kind === "identity_passed" && isRecord(e.detail) && (
              <p className="text-sm">{e.detail.check === "access_code" ? "With the access code the sender gave them" : e.detail.demo === true ? "With a demo code shown on screen" : "With a code emailed to them"}</p>
            )}
            {e.who && <p className="text-sm">{e.who}</p>}
            {host && e.kind === "signed" && <p className="text-sm">{`Signed in person, hosted by ${host}`}</p>}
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

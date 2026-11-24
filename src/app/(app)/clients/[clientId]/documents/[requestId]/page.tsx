import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { PageHeader } from "@/components/page-header";
import { Details, Section } from "@/components/contact-sections";
import { DeadlineButton, InPersonButton, ReplaceSignerButton, SaveAsTemplateButton, SendAgainButton, SendCopiesAgainButton, SignedCopyButton, VoidButton } from "@/components/signing-buttons";
import { EXCLUDED_KINDS } from "@/lib/signing/disclosure";
import { SigningEvents } from "@/components/signing-events";
import { StatusBadge } from "@/components/status-badge";
import { contactName } from "@/lib/contacts/phone";
import { getClient, getClientPowers, getUserId, one, parseId, row, rows, signingEmailStates, signingReminderCount } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
import { fieldName, fieldsForSigner } from "@/lib/signing/fields";
import { remindersWords, SIGNER_WORDS, signingState } from "@/lib/signing/state";
import { keptByName, orderWords } from "@/lib/signing/signers";
import { createServerSupabase } from "@/lib/supabase/server";
import { DAY_MS, localDate } from "@/lib/time";

export const metadata = { title: "Document" };

const hex = (bytea: string | null) => (bytea ? bytea.replace(/^\\x/, "") : null);
const METHOD = { typed: "typed name", drawn: "drawn signature" } as const;
const HISTORY_LIMIT = 200; // [A] the latest events shown (fix round 1, I2)
const OPEN = ["sent", "viewed", "consented"];

// One document sent for signature (engine Task 84b): where it stands, its signers in order (Task 85a) with their status in words, its
// history with time, IP and device, and the SHA-256 of the file sent and of the signed copy (M11). Send again while it can still be signed;
// Void for the sender, owners and admins; Sign in person on the signer whose turn it is (never a team member signer, who signs from their
// own link). The signed copy opens for owners, admins and staff with the vault grant (Ruling EN149), with a fresh code; other staff are
// told to ask an owner. Task 85b: the template it came from, and each signer's fields, filled or not. Task 87: Replace signer on each signer
// who has not signed (the sender, owners and admins), and hand-offs in the history. Row-level security decides what the member reads.
export default async function SigningRequestPage({ params }: PageProps<"/clients/[clientId]/documents/[requestId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const id = parseId(route.requestId);
  const supabase = await createServerSupabase();
  const [client, powers, userId, requestResult] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getUserId(),
    supabase
      .from("signing_requests")
      .select(
        "id, title, status, purpose, page_count, original_sha256, signed_sha256, signed_document_id, sent_at, signed_at, remind_every_days, voided_reason, sent_by, contact_id, opportunity_id, contacts(first_name, last_name, email, phone), opportunities(name), signing_signers(id, position, signing_group, role, name, email, status, expires_at, signed_name, method, signed_at, user_id, contact_id, declined_reason), signing_templates(name), signing_fields(id, signer_position, kind, page, x, y, label, value, filled_at), signing_copies(id, position, email, name, sent_at)",
      )
      .match({ client_id: clientId, id })
      .maybeSingle(),
  ]);
  const request = row(requestResult, "load the document") ?? notFound();
  const signers = [...request.signing_signers].sort((a, b) => a.position - b.position);
  // the signer whose turn it is (or whose link expired); Task ES-2b: every signer of the group signing at the same time
  const turn = Math.min(...signers.filter((s) => s.status !== "signed").map((s) => s.signing_group));
  const currents = signers.filter((s) => s.signing_group === turn && [...OPEN, "expired"].includes(s.status));
  const current = currents[0];
  const isCurrent = (s: { id: number; status: string }) => currents.some((c) => c.id === s.id) && OPEN.includes(s.status);
  const order = orderWords(signers.map((s) => s.signing_group));
  // the latest events of every signer, newest last; the status and the reminders that went are read in SQL, whatever the number of events
  const [latest, states, reminded, team] = await Promise.all([
    signers.length > 0
      ? supabase
          .from("signing_events")
          .select("signer_id, kind, at, ip, user_agent, email, detail")
          .eq("client_id", clientId)
          .in("signer_id", signers.map((s) => s.id))
          .order("at", { ascending: false })
          .order("id", { ascending: false })
          .limit(HISTORY_LIMIT)
      : null,
    signingEmailStates(supabase, clientId, [request.id]),
    current ? signingReminderCount(supabase, clientId, current.id) : 0,
    getClientTeam(clientId),
  ]);
  const events = latest ? rows(latest, "load the document's history").reverse() : [];
  const when = (iso: string) => formatDateTime(iso, client.timezone);
  const signed = signers.filter((s) => s.status === "signed").length;
  const state = signingState(request.status, states.get(request.id) ?? null, { signed, total: signers.length });
  const contact = one(request.contacts);
  const deal = one(request.opportunities);
  const template = one(request.signing_templates);
  const open = ["sent", "viewed", "partly_signed", "expired"].includes(request.status);
  const signedSha = hex(request.signed_sha256);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const who = new Map(signers.map((s) => [s.id, `${s.signed_name ?? s.name ?? s.email ?? "Signer"} (signer ${s.position})`]));
  // Task 87: after a hand-off, a place's earlier events are the earlier person's (each event keeps the address it was for)
  const handed = events.some((e) => e.kind === "handed_off");
  const signerOf = new Map(signers.map((s) => [s.id, s]));
  const whoDid = (e: { signer_id: number; kind: string; email: string | null }) => {
    if (e.kind.startsWith("copy_")) return `${e.email ?? "Someone"} (gets a copy, does not sign)`; // Task ES-2a (item 10)
    const s = signerOf.get(e.signer_id);
    if (!s || !e.email || e.email.toLowerCase() === (s.email ?? "").toLowerCase()) return who.get(e.signer_id);
    return `${e.email} (signer ${s.position}, before it was handed on)`;
  };
  // Task 87: the sender, owners and admins replace a signer who has not signed while the request is open
  // C429 (F1-6b): an application's signer is never replaced: the database refuses it (SG020), so the button is not offered
  // Task ES-2a (item 10): who gets the signed copy without signing; a new deadline, tomorrow to 60 days from now in the client's time zone
  const copies = [...request.signing_copies].sort((a, b) => a.position - b.position);
  const now = new Date().getTime(); // read when the page is rendered, which is on every request
  const firstDay = localDate(new Date(now + DAY_MS), client.timezone);
  const lastDay = localDate(new Date(now + 60 * DAY_MS), client.timezone);
  const deadlineDay = current?.expires_at ? localDate(new Date(current.expires_at), client.timezone) : firstDay;
  const canReplace = ["sent", "viewed", "partly_signed"].includes(request.status) && (powers.admin || request.sent_by === userId) && request.purpose !== "funding_application";

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader back={{ href: `/clients/${clientId}/documents`, label: "Documents" }} title={request.title} />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Section id="status" title="Status">
            <Details
              items={[
                ["Status", <StatusBadge key="status" status={state.words} />],
                ["Contact", contact && request.contact_id ? <AppLink href={`/clients/${clientId}/contacts/${request.contact_id}`}>{contactName(contact)}</AppLink> : "Contact deleted"],
                ["Deal", deal && request.opportunity_id ? <AppLink href={`/clients/${clientId}/opportunities/${request.opportunity_id}`}>{deal.name}</AppLink> : "None"],
                ["Sent", when(request.sent_at)],
                ...(request.signed_at
                  ? [["Signed by everyone", when(request.signed_at)] as [string, string]]
                  : current?.expires_at && open
                    ? [["Link works until", when(current.expires_at)] as [string, string]]
                    : []),
                ["Reminders", remindersWords(request.remind_every_days, reminded)],
                ["Pages", String(request.page_count)],
                ...(template ? [["From the template", template.name] as [string, string]] : []),
                ...(request.voided_reason ? [["Why it was voided", request.voided_reason] as [string, string]] : []),
              ]}
            />
            {open && current && (
              <div className="flex flex-col gap-1">
                <p className="meta">
                  {currents.length > 1
                    ? "Send again emails a new link to each signer whose turn it is. Their earlier links stop working."
                    : "Send again emails a new link to the signer whose turn it is. The earlier link stops working."}
                </p>
                <SendAgainButton clientId={clientId} requestId={request.id} title={request.title} />
              </div>
            )}
            {open && current && (
              <DeadlineButton
                clientId={clientId}
                requestId={request.id}
                min={firstDay}
                max={lastDay}
                current={deadlineDay < firstDay ? firstDay : deadlineDay > lastDay ? lastDay : deadlineDay}
                group={currents.length > 1}
              />
            )}
            {open && (powers.admin || request.sent_by === userId) && <VoidButton clientId={clientId} requestId={request.id} />}
            {/* Task ES-2b (item 5): owners and admins save a sent document with its fields as a template (never a funding document) */}
            {powers.admin && !request.purpose && request.signing_fields.length > 0 && (
              <SaveAsTemplateButton
                clientId={clientId}
                requestId={request.id}
                title={request.title}
                excluded={EXCLUDED_KINDS}
                fixed={signers.filter((s) => keptByName(s, request.contact_id)).map((s) => ({ name: s.name?.trim() || "", email: s.email ?? "" }))}
              />
            )}
          </Section>

          <Section id="signers" title="Signers">
            {order && <p className="text-sm">{order}</p>}
            <ol className="flex flex-col gap-3">
              {signers.map((s) => (
                <li key={s.id} className="min-w-0 rounded-md border p-3 [overflow-wrap:anywhere]">
                  <p className="font-medium">{`${s.position}. ${s.role ?? "Signer"}: ${s.name ?? s.email ?? "No name"}`}</p>
                  <p className="meta">{s.email ?? "No address"}{s.user_id ? ", team member" : ""}</p>
                  <p className="mt-1 text-sm">
                    <StatusBadge status={SIGNER_WORDS[s.status] ?? s.status} />
                  </p>
                  {s.signed_at && <p className="meta mt-1">{`Signed ${when(s.signed_at)} by ${s.signed_name ?? ""}, ${METHOD[s.method as keyof typeof METHOD] ?? "signature"}`}</p>}
                  {s.declined_reason && <p className="mt-1 text-sm">{`Why: ${s.declined_reason}`}</p>}
                  {/* Task 85b: their fields in page order, filled or not */}
                  {fieldsForSigner(request.signing_fields, s.position).length > 0 && (
                    <ul className="mt-2 flex flex-col gap-1 text-sm">
                      {fieldsForSigner(request.signing_fields, s.position).map((f) => (
                        <li key={f.id}>
                          {`${fieldName(f)}: ${f.value === null ? "not filled yet" : f.kind === "checkbox" ? "ticked" : f.value}${f.filled_at ? `, ${when(f.filled_at)}` : ""}`}
                        </li>
                      ))}
                    </ul>
                  )}
                  {(isCurrent(s) && !s.user_id) || (canReplace && [...OPEN, "waiting"].includes(s.status)) ? (
                    <div className="mt-2 flex flex-wrap items-start gap-2">
                      {canReplace && [...OPEN, "waiting"].includes(s.status) && (
                        <ReplaceSignerButton
                          clientId={clientId}
                          signerId={s.id}
                          position={s.position}
                          role={s.role ?? "Signer"}
                          name={s.name ?? s.email ?? `signer ${s.position}`}
                          email={s.email ?? ""}
                          current={isCurrent(s)}
                        />
                      )}
                      {isCurrent(s) && !s.user_id && (
                        <InPersonButton clientId={clientId} signerId={s.id} name={s.name ?? s.email ?? `signer ${s.position}`} />
                      )}
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
          </Section>

          {copies.length > 0 && (
            <Section id="copies" title="Gets a copy">
              <p className="meta">These people do not sign. Each gets the signed copy by email when everyone has signed.</p>
              <ul className="flex flex-col gap-2">
                {copies.map((c) => (
                  <li key={c.id} className="min-w-0 text-sm [overflow-wrap:anywhere]">
                    {`${c.name ? `${c.name} (${c.email})` : c.email}: ${c.sent_at ? `emailed ${when(c.sent_at)}` : request.status === "signed" ? "not emailed, see the history" : "waiting for everyone to sign"}`}
                  </li>
                ))}
              </ul>
              {/* ES-2a fix round 1 (item 7): a copy that did not go can go again */}
              {request.status === "signed" && copies.some((c) => !c.sent_at) && <SendCopiesAgainButton clientId={clientId} requestId={request.id} />}
            </Section>
          )}

          <Section id="files" title="Files">
            <p className="text-sm">SHA-256 fingerprint of the file sent:</p>
            <p className="font-mono text-sm break-all">{hex(request.original_sha256)}</p>
            {signedSha ? (
              <>
                <p className="text-sm">SHA-256 fingerprint of the signed copy (any change to the file changes it):</p>
                <p className="font-mono text-sm break-all">{signedSha}</p>
                {powers.vault && request.signed_document_id ? (
                  <SignedCopyButton clientId={clientId} requestId={request.id} documentId={request.signed_document_id} />
                ) : (
                  <p className="text-sm">Ask an owner for the signed copy.</p>
                )}
              </>
            ) : (
              <p className="meta">The signed copy appears here once everyone has signed.</p>
            )}
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Section id="history" title="History">
            {events.length === HISTORY_LIMIT && <p className="meta">Showing the latest {HISTORY_LIMIT} events.</p>}
            <SigningEvents
              events={events.map((e) => ({ ...e, who: signers.length > 1 || handed || e.kind.startsWith("copy_") ? whoDid(e) : undefined }))}
              timeZone={client.timezone}
              hosts={emails}
            />
          </Section>
        </div>
      </div>
    </div>
  );
}

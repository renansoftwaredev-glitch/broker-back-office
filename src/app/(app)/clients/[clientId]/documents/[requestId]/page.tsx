import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Details, Section } from "@/components/contact-sections";
import { SendAgainButton, SignedCopyButton } from "@/components/signing-buttons";
import { SigningEvents } from "@/components/signing-events";
import { StatusBadge } from "@/components/status-badge";
import { contactName } from "@/lib/contacts/phone";
import { getClient, getClientPowers, one, parseId, row, rows, signingEmailStates, signingReminderCount } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { remindersWords, signingState } from "@/lib/signing/state";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Document" };

const hex = (bytea: string | null) => (bytea ? bytea.replace(/^\\x/, "") : null);
const METHOD = { typed: "typed name", drawn: "drawn signature" } as const;
const HISTORY_LIMIT = 200; // [A] the latest events shown (fix round 1, I2)

// One document sent for signature (engine Task 84b): where it stands, its history with time, IP and device, and the SHA-256 of the file
// sent and of the signed copy (M11). Send again while it can still be signed; the signed copy opens for owners, admins and staff with the
// vault grant (Ruling EN149), with a fresh code; other staff are told to ask an owner. Row-level security decides what the member reads.
export default async function SigningRequestPage({ params }: PageProps<"/clients/[clientId]/documents/[requestId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const id = parseId(route.requestId);
  const supabase = await createServerSupabase();
  const [client, powers, requestResult] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase
      .from("signing_requests")
      .select(
        "id, title, status, page_count, original_sha256, signed_sha256, sent_at, signed_at, remind_every_days, contact_id, opportunity_id, contacts(first_name, last_name, email, phone), opportunities(name), signing_signers(id, email, expires_at, signed_name, method)",
      )
      .match({ client_id: clientId, id })
      .maybeSingle(),
  ]);
  const request = row(requestResult, "load the document") ?? notFound();
  const signer = request.signing_signers[0];
  // the latest events, newest last; the status and the reminders that went are read in SQL, whatever the number of events (fix round 1)
  const [latest, states, reminded] = await Promise.all([
    signer
      ? supabase
          .from("signing_events")
          .select("kind, at, ip, user_agent, detail")
          .match({ client_id: clientId, signer_id: signer.id })
          .order("at", { ascending: false })
          .order("id", { ascending: false })
          .limit(HISTORY_LIMIT)
      : null,
    signingEmailStates(supabase, clientId, [request.id]),
    signer ? signingReminderCount(supabase, clientId, signer.id) : 0,
  ]);
  const events = latest ? rows(latest, "load the document's history").reverse() : [];
  const when = (iso: string) => formatDateTime(iso, client.timezone);
  const state = signingState(request.status, states.get(request.id) ?? null);
  const contact = one(request.contacts);
  const deal = one(request.opportunities);
  const open = ["sent", "viewed", "expired"].includes(request.status);
  const signedSha = hex(request.signed_sha256);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <AppLink href={`/clients/${clientId}/documents`} className="w-fit text-sm">Back to documents</AppLink>
        <h1 className="page-title min-w-0 break-words">{request.title}</h1>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Section id="status" title="Status">
            <Details
              items={[
                ["Status", <StatusBadge key="status" status={state.words} />],
                ["Contact", contact && request.contact_id ? <AppLink href={`/clients/${clientId}/contacts/${request.contact_id}`}>{contactName(contact)}</AppLink> : "Contact deleted"],
                ["Deal", deal && request.opportunity_id ? <AppLink href={`/clients/${clientId}/opportunities/${request.opportunity_id}`}>{deal.name}</AppLink> : "None"],
                ["Sent to", signer?.email ?? "No address"],
                ["Sent", when(request.sent_at)],
                ...(request.signed_at
                  ? [["Signed", `${when(request.signed_at)}${signer?.signed_name ? ` by ${signer.signed_name}, ${METHOD[signer.method as keyof typeof METHOD] ?? "signature"}` : ""}`] as [string, string]]
                  : signer && open
                    ? [["Link works until", when(signer.expires_at)] as [string, string]]
                    : []),
                ["Reminders", remindersWords(request.remind_every_days, reminded)],
                ["Pages", String(request.page_count)],
              ]}
            />
            {open && signer && (
              <div className="flex flex-col gap-1">
                <p className="meta">Send again emails a new link to the contact&apos;s current address. The earlier link stops working.</p>
                <SendAgainButton clientId={clientId} requestId={request.id} title={request.title} />
              </div>
            )}
          </Section>

          <Section id="files" title="Files">
            <p className="text-sm">SHA-256 fingerprint of the file sent:</p>
            <p className="font-mono text-sm break-all">{hex(request.original_sha256)}</p>
            {signedSha ? (
              <>
                <p className="text-sm">SHA-256 fingerprint of the signed copy (any change to the file changes it):</p>
                <p className="font-mono text-sm break-all">{signedSha}</p>
                {powers.vault ? <SignedCopyButton clientId={clientId} requestId={request.id} /> : <p className="text-sm">Ask an owner for the signed copy.</p>}
              </>
            ) : (
              <p className="meta">The signed copy appears here once it is signed.</p>
            )}
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Section id="history" title="History">
            {events.length === HISTORY_LIMIT && <p className="meta">Showing the latest {HISTORY_LIMIT} events.</p>}
            <SigningEvents events={events} timeZone={client.timezone} />
          </Section>
        </div>
      </div>
    </div>
  );
}

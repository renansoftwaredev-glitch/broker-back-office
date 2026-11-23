import { createHash, timingSafeEqual } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { isStatusOnly } from "@/lib/automation/content";
import { later, receiveTranscript, summarizeCall, transcriptHookUrl } from "@/lib/calls/transcripts";
import { twilioCredentials } from "@/lib/connectors/twilio/client";
import { twilioSignatureMatches } from "@/lib/connectors/twilio/signature";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// Task R4b-3: a call's transcript is ready. POST /api/hooks/twilio/transcript, from the Intelligence Service in a client's own Twilio account
// (src/lib/calls/transcripts.ts made it with this address as its WebhookUrl). The body names transcript_sid and account_sid (form fields, or
// JSON: Twilio then adds ?bodySHA256=<hex of the body> to the address and signs that, https://www.twilio.com/docs/usage/webhooks/webhooks-security,
// read 2026-10-18; both shapes are taken, as the Intelligence pages do not say which one is sent). Like the voice route (Task 92, EN236): one
// cross-client lookup, of the transcript Twilio was asked for (its GT id), with its client's account; an unknown id, a client in Deleted, no
// account or token, or another account's request all get the same empty 200 after that one lookup; only the client's own account with a
// signature that is not its Auth Token's is refused 403. Then the text is read from Twilio and stored once (a repeated callback changes nothing),
// and the summary is written after the answer. Outside the proxy's session check (src/proxy.ts): the signature guards it. Logs hold codes
// and ids only, never the text.
export const maxDuration = 60; // the summary, after the answer, waits up to 20 s for the AI

const MAX_BODY = 65_536; // [A] a callback is a few hundred bytes
const TRANSCRIPT = /^GT[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const empty = () => new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });

type Found = {
  call_id: number;
  client_id: number;
  status: string;
  transcript_sid: string;
  calls: { direction: string; clients: { pack_key: string | null; deleted_at: string | null; messaging_settings: { twilio_account_sid: string | null } | null } | null } | null;
};

async function receive(request: Request) {
  let clientId: number | undefined;
  try {
    const raw = await readCapped(request);
    if (raw === null) return refused();
    const query = new URL(request.url).searchParams;
    const json = (request.headers.get("content-type") ?? "").includes("application/json");
    let fields: Record<string, string> = {};
    if (json) {
      // a JSON body is signed through its hash in the address: the hash must be this body's
      const sha = query.get("bodySHA256") ?? "";
      const mine = createHash("sha256").update(raw).digest("hex");
      if (!SHA256.test(sha) || !timingSafeEqual(Buffer.from(sha), Buffer.from(mine))) return refused();
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return refused();
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return refused();
      fields = Object.fromEntries(Object.entries(parsed).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
    } else fields = Object.fromEntries(new URLSearchParams(raw));
    const sid = fields.transcript_sid ?? "";
    if (!TRANSCRIPT.test(sid)) return refused();

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the transcript by its Twilio id, its call's direction and the client's account
    const { data: found, error } = await admin
      .from("call_transcripts")
      .select("call_id, client_id, status, transcript_sid, calls(direction, clients(pack_key, deleted_at, messaging_settings(twilio_account_sid)))")
      .eq("transcript_sid", sid)
      .maybeSingle();
    if (error) throw new DbError("find the transcript", error.code);
    const row = found as Found | null;
    const client = row?.calls?.clients;
    const account = client?.messaging_settings?.twilio_account_sid;
    if (!row || !client || client.deleted_at !== null || !account || account !== fields.account_sid) return empty();
    clientId = row.client_id;
    const db = scopedDb(admin, row.client_id);

    const connection = await db.select("connections", "vault_secret_name").eq("provider", "twilio").maybeSingle();
    if (connection.error) throw new DbError("read the Twilio account", connection.error.code);
    if (!(connection.data as { vault_secret_name: string | null } | null)?.vault_secret_name) return empty();
    let token: string;
    try {
      token = (await twilioCredentials(db, { connected: false })).auth.authToken;
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "TWILIO_NOT_CONNECTED") return empty();
      throw failure;
    }
    const signature = request.headers.get("x-twilio-signature");
    const signed = `${transcriptHookUrl()}${new URL(request.url).search}`;
    if (!twilioSignatureMatches(token, signed, json ? {} : fields, signature)) {
      if (signature) noteWebhook("twilio", String(row.client_id), true);
      return refused();
    }
    noteWebhook("twilio", String(row.client_id), false);
    if (fields.event_type !== "voice_intelligence_transcript_available" || row.status !== "requested") return empty();

    const auth = { accountSid: account, authToken: token };
    const stored = await receiveTranscript(db, auth, { call_id: row.call_id, transcript_sid: sid, direction: row.calls?.direction === "out" ? "out" : "in" });
    if (stored) await later(() => summarizeCall(db, row.call_id, { statusOnly: isStatusOnly(client.pack_key), funding: client.pack_key === "funding" }));
    noteWebhook("twilio", "app", false);
    return empty();
  } catch (failure) {
    const code = failureCode(failure);
    console.error("twilio transcript failed", { code, clientId });
    return failedInside(code, (status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } }), { provider: "twilio", clientId });
  }
}

// A delivery that fails inside the app counts toward the health check's "webhooks failing" problem (Task 89); refusals are reported above.
export const POST = watched("twilio", receive, false);

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}

// The raw body, cut off past MAX_BODY bytes; null when it is longer.
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

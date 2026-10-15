import { DbError, ProviderError } from "@/lib/automation/errors";
import { twilioCredentials } from "@/lib/connectors/twilio/client";
import { voicemailAudio } from "@/lib/connectors/twilio/voice";
import { fromAnotherSite } from "@/lib/fetch-site";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// A voicemail's audio (engine Task 83): GET /clients/<client>/calls/<call>/voicemail, behind the proxy's session and MFA check. The call is
// read with the member's own session, so row-level security decides (a member with access to the client, aal2); anything else is 404 and
// Twilio is not asked. Then the client's own Auth Token (read through the service role for this one request, EF13) fetches the recording
// from the client's Twilio account and the audio is passed through as it arrives, at most 10 MB [A] within 20 seconds [A], with no-store.
// Nothing is stored in Trifecta, and the browser never sees a Twilio address or a credential (carry 4; no public access exists, verify
// row 58). Logs hold codes and ids only.
// Task 93: `?part=recording` plays the call's recording (a number that records calls) the same way, with the same checks and limits.
const ID = /^[1-9][0-9]{0,17}$/;
const words = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request, { params }: RouteContext<"/clients/[clientId]/calls/[callId]/voicemail">) {
  const refused = fromAnotherSite(request);
  if (refused) return refused;
  const { clientId: client, callId: call } = await params;
  if (!ID.test(client) || !ID.test(call)) return notFound();
  const clientId = Number(client);
  const part = new URL(request.url).searchParams.get("part") === "recording" ? "recording" : "voicemail";
  try {
    const supabase = await createServerSupabase();
    const { data: row, error } = await supabase.from("calls").select("provider, voicemail_ref, recording_ref").eq("id", Number(call)).eq("client_id", clientId).maybeSingle();
    if (error) throw new DbError("read the call", error.code);
    const ref = part === "recording" ? row?.recording_ref : row?.voicemail_ref;
    if (!ref || row?.provider !== "twilio") return notFound();

    let audio: Awaited<ReturnType<typeof voicemailAudio>>;
    try {
      const { auth } = await twilioCredentials(scopedDb(createAdminSupabase(), clientId), { connected: false });
      audio = await voicemailAudio(auth, ref);
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "TWILIO_NOT_CONNECTED") return words(409, `Connect Twilio again to play this ${part}.`);
      if (failure instanceof ProviderError && failure.code === "TWILIO_VOICEMAIL_TOO_LARGE") return words(502, `This ${part} is too large to play here. Play it in your Twilio Console.`);
      throw failure;
    }
    if (audio === "processing") return words(503, `The ${part} is still being processed. Try again in a minute.`);
    return new Response(audio, {
      status: 200,
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "Content-Disposition": `inline; filename="${part}.mp3"`, "X-Content-Type-Options": "nosniff" },
    });
  } catch (failure) {
    console.error("voicemail not played", { code: failure instanceof ProviderError ? failure.code : failureCode(failure), clientId });
    return words(502, `The ${part} could not be played. Try again in a minute.`);
  }
}

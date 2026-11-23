import { contactName } from "@/lib/contacts/phone";
import { EXPORT_CAP, type ExportEntry, exportRows } from "@/lib/conversations/export";
import { withTexts } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { positiveInt } from "@/lib/ids";
import { csvText } from "@/lib/payments/invoice-list";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

// "Export conversation (CSV)" from the thread's menu (Task R4a-3; GHL-PARITY E17). A POST from the thread's own form, the same origin only:
// the conversation is in the body, never in the address, and the file's name holds neither an id nor a name. Every read is the member's own
// session (row-level security), so a conversation of a client they do not reach reads as none: the same 404 as an unknown one. The newest
// EXPORT_CAP entries [A] (texts, emails, calls and internal notes), oldest first, the bodies as stored (masked), written with the invoice
// export's csvText (a cell that would start a formula gets a leading '). conversation.exported is recorded first, with the id and the row
// count only; when it cannot be, nothing is sent. Never cached.
const PAGE = 1_000; // the API answers at most 1,000 rows a request
const reply = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const FAILED = "Could not export the conversation. Please try again.";

type Page<T> = { data: T[] | null; error: { code?: string } | null };
// the newest `limit` rows of one source, a page at a time
async function newest<T>(read: (from: number, to: number) => PromiseLike<Page<T>>, limit: number): Promise<T[]> {
  const found: T[] = [];
  while (found.length < limit) {
    const { data, error } = await read(found.length, Math.min(found.length + PAGE, limit) - 1);
    if (error) throw Object.assign(new Error("read"), { code: error.code });
    found.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }
  return found;
}

export async function POST(request: Request, { params }: RouteContext<"/clients/[clientId]/conversations/export">) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== new URL(request.url).host) return reply(403, "Not allowed.");
  const clientId = positiveInt((await params).clientId);
  let id: number | null = null;
  try {
    id = positiveInt(String((await request.formData()).get("c") ?? ""));
  } catch {
    // not a form
  }
  if (!clientId || !id) return reply(404, "Not found.");
  const supabase = await createServerSupabase();
  const [{ data: conversation, error }, { data: client, error: clientError }] = await Promise.all([
    supabase.from("conversations").select("id, contact_id, contacts(first_name, last_name, phone, email)").eq("client_id", clientId).eq("id", id).maybeSingle(),
    supabase.from("clients").select("name, timezone").eq("id", clientId).maybeSingle(),
  ]);
  if (error || clientError) return reply(500, FAILED);
  if (!conversation || !client) return reply(404, "Not found.");
  const contact = Array.isArray(conversation.contacts) ? conversation.contacts[0] : conversation.contacts;
  const mine = { client_id: clientId, contact_id: conversation.contact_id };
  const limit = EXPORT_CAP + 1; // one more than the cap: it only says the cap was hit
  let entries: ExportEntry[];
  try {
    const [team, messages, calls, notes] = await Promise.all([
      getClientTeam(clientId),
      newest(
        (from, to) =>
          supabase
            .from("messages")
            .select("id, channel, direction, status, error_code, created_at, sent_by, client_number")
            .match(mine)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        limit,
      ),
      newest(
        (from, to) =>
          supabase
            .from("calls")
            .select("direction, answered, duration_seconds, voicemail_seconds, voicemail_ref, created_at")
            .match(mine)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        limit,
      ),
      newest(
        (from, to) =>
          supabase
            .from("conversation_notes")
            .select("author_user_id, body, created_at, edited_at, deleted_at")
            .eq("client_id", clientId)
            .eq("conversation_id", id)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        limit,
      ),
    ]);
    const emails = new Map(team.map((m) => [m.userId, m.email]));
    const who = (user: string) => emails.get(user) ?? "someone no longer on this client";
    // C600: the subject and body through message_texts ("[amount]" for a member without the money grant on our own funding client)
    const worded = await withTexts(supabase, clientId, messages);
    entries = [
      ...worded.map((m): ExportEntry => ({
        kind: "message",
        at: m.created_at,
        channel: m.channel === "email" ? "email" : "sms",
        direction: m.direction === "in" ? "in" : "out",
        status: m.status,
        error_code: m.error_code,
        subject: m.subject,
        body: m.body,
        sentBy: m.sent_by ? who(m.sent_by) : null,
        clientNumber: m.client_number,
      })),
      ...calls.map((c): ExportEntry => ({
        kind: "call",
        at: c.created_at,
        direction: c.direction === "out" ? "out" : "in",
        answered: c.answered,
        duration_seconds: c.duration_seconds,
        voicemail_seconds: c.voicemail_seconds,
        voicemail: c.voicemail_ref !== null,
      })),
      ...notes.map((n): ExportEntry => ({ kind: "note", at: n.created_at, author: who(n.author_user_id), body: n.body, deleted: n.deleted_at !== null, edited: n.edited_at !== null })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  } catch (failure) {
    console.error("could not export the conversation", { code: (failure as { code?: string }).code });
    return reply(500, FAILED);
  }
  const capped = entries.length > EXPORT_CAP;
  const kept = entries.slice(0, EXPORT_CAP).reverse(); // the newest, oldest first
  const { error: auditError } = await supabase.rpc("conversation_export_audit", { p_id: id, p_rows: kept.length });
  if (auditError) {
    console.error("could not record the export", { code: auditError.code });
    return reply(auditError.code === "CV001" ? 404 : 500, auditError.code === "CV001" ? "Not found." : FAILED);
  }
  const rows = exportRows(kept, { timeZone: client.timezone, business: client.name, contact: { name: contact ? contactName(contact) : "", phone: contact?.phone ?? null, email: contact?.email ?? null }, capped });
  return new Response(csvText(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="conversation-${localDate(new Date(), client.timezone)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

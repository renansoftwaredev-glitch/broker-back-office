import { readLinkToken } from "@/lib/automation/links";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

// /u/<token> (engine Task 21): the unsubscribe link of a marketing email, and its List-Unsubscribe address (RFC 8058). Outside the proxy
// (Task 10): no sign-in, no cookies; the signed token (links.ts: the client and the contact, ids only) is the only check. The address
// holds nothing but the token, and the page names nothing but the business.
//   GET   one sentence and one button, as plain HTML that works without JavaScript. A GET never unsubscribes: mail scanners fetch the
//         header's address on their own (RFC 8058 section 1).
//   POST  the button, and the mailbox provider's one-click POST (body List-Unsubscribe=One-Click, form-urlencoded or multipart; the token
//         alone decides, so either body works): a revoked email marketing consent for that client (source 'unsubscribe_link'), the
//         contact's own act (carry 4: a member cannot undo it), and the contact's email Do not disturb (Task 28b). Repeating it adds
//         nothing. 200 with the words, never a redirect.
// Any token that does not read (wrong, for another kind of link, its contact gone, LINK_TOKEN_SECRET missing) gets the same 404 words.
// A client in Deleted is no exception: its contacts can still unsubscribe (EN109).
// Every answer is no-store and noindex; logs carry a code only.

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (status: number, title: string, main: string) =>
  new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1c1917; background: #fafaf9; }
  main { max-width: 32rem; margin: 15vh auto 0; padding: 0 1.5rem; }
  h1 { font-size: 1.375rem; line-height: 1.3; margin: 0 0 1.25rem; }
  button { font: inherit; font-weight: 600; min-height: 44px; padding: 0.5rem 1.25rem; border: 0; border-radius: 0.5rem; color: #fff; background: #1c1917; cursor: pointer; }
  button:focus-visible { outline: 3px solid #2563eb; outline-offset: 3px; }
</style>
</head>
<body><main>${main}</main></body>
</html>
`,
    { status, headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } },
  );

const gone = () => new Response("This link is no longer active.", { status: 404, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
const failed = (code: string | undefined) => {
  console.error("unsubscribe link failed", { code: code ?? "UNEXPECTED" });
  return new Response("Something went wrong. Please try again.", { status: 500, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
};

// The first `max` bytes of the body as text, then the rest is cancelled unread; "" when there is none or it fails.
async function head(request: Request, max: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch {
    return "";
  } finally {
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes.subarray(0, max));
}

class LookupError extends Error {
  constructor(readonly code: string | undefined) {
    super("lookup");
  }
}

// The client's name and its contact for this token, or null when the token or its contact is no more.
async function recipient(token: string) {
  const ids = readLinkToken(token, "u");
  if (!ids) return null;
  const admin = createAdminSupabase();
  // a client in Deleted too (EN109): an opt-out is always honoured, so the page and the consent work as for any client
  const client = await admin.from("clients").select("name").eq("id", ids.c).maybeSingle();
  if (client.error) throw new LookupError(client.error.code);
  if (!client.data) return null;
  const db = scopedDb(admin, ids.c);
  const contact = await db.select("contacts", "id").eq("id", ids.k).maybeSingle();
  if (contact.error) throw new LookupError(contact.error.code);
  return contact.data ? { db, contactId: ids.k, business: client.data.name } : null;
}

export async function GET(_request: Request, { params }: RouteContext<"/u/[token]">) {
  try {
    const found = await recipient((await params).token);
    if (!found) return gone();
    return page(
      200,
      "Unsubscribe",
      `<h1>Stop marketing email from ${escape(found.business)}?</h1>
<form method="post"><button type="submit">Unsubscribe</button></form>`,
    );
  } catch (error) {
    return failed(error instanceof LookupError ? error.code : undefined);
  }
}

export async function POST(request: Request, { params }: RouteContext<"/u/[token]">) {
  try {
    const found = await recipient((await params).token);
    if (!found) return gone();
    const { db, contactId } = found;
    // the body only says how it came (RFC 8058's one-click, or the page's button); at most 4096 bytes are read, whatever
    // Content-Length says or omits (a chunked body may be endless)
    const sent = await head(request, 4096);
    const latest = await db
      .select("consents", "status, source")
      .eq("contact_id", contactId)
      .eq("channel", "email")
      .eq("purpose", "marketing")
      .order("captured_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest.error) return failed(latest.error.code);
    const now = latest.data as { status: string; source: string | null } | null;
    if (!(now?.status === "revoked" && now.source === "unsubscribe_link")) {
      const { error } = await db.insert("consents", {
        contact_id: contactId,
        channel: "email",
        purpose: "marketing",
        status: "revoked",
        source: "unsubscribe_link",
        evidence: /List-Unsubscribe/.test(sent) ? "One-click unsubscribe from the email's header" : "Unsubscribe page in the email's link",
      });
      if (error) return failed(error.code);
    }
    // and the contact's email Do not disturb, as theirs (Task 28b; a repeat changes nothing)
    const dnd = await db.rpc("contact_dnd_auto", { p_contact_id: contactId, p_channels: ["email"], p_on: true, p_source: "unsubscribe_link" });
    if (dnd.error) return failed(dnd.error.code);
    return page(200, "Unsubscribed", "<h1>You are unsubscribed.</h1>");
  } catch (error) {
    return failed(error instanceof LookupError ? error.code : undefined);
  }
}

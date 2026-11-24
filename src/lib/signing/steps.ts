import "server-only";
import type { createAdminSupabase } from "@/lib/supabase/admin";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { newLinkToken } from "@/lib/proposals/token";
import { emailsById } from "@/lib/team/users";
import { loadFundingContact } from "@/lib/funding/footer";
import { DISCLOSURE_VERSION, disclosureSha256, disclosureText, PORTAL_DISCLOSURE_VERSION, portalDisclosureText } from "./disclosure";
import { CHOICE_KINDS, dateSignedText, FILLED_KINDS, type FieldKind, initialsOf, isNumberValue, SIGNED_KINDS } from "./fields";
import { type SigningLink, signerCode } from "./link";
import { appUrl } from "@/lib/app-url";
import { readCjkFont } from "./cjk-font";
import { measureFaces, unprintable } from "./fonts";
import { businessEmail, emailTurn, sendSigningDone, sendSigningTurn, tellCopies } from "./mail";
import { type CertificateEvent, type FitEntry, fits, pageSizes, type StampSigner, stampSigned } from "./pdf";
import { sealSigned } from "./seal";
import { bytea, readSealed, removeSigned, sha256Hex, storeSignature, storeSigned } from "./store";

// Signing's consent and sign steps (moved here once from /s/[token]/consent and /s/[token]/sign, Task F1-2d, funding spec §12, I12), so the
// signer link's routes and the portal's sign route (/d/[token]/sign) run the same steps through a signer token. Each answers a refusal as
// the code the signer page words (SIGNER_ERRORS) and throws a failure (the database or Storage unreachable) for the route's catch.

type Admin = ReturnType<typeof createAdminSupabase>;
export type Caller = { ip: string | null; userAgent: string | null };
export type StepRefusal = { error: string; status: number };

const MAX_EVENTS = 2000; // ponytail: the certificate lists at most this many events of a request (the API answers 1,000); a signer has a few dozen

type EventRow = {
  signer_id: number;
  chain_seq: number | null; // Task ES-2a (item 7): the request's hash chain
  sha256: string | null;
  kind: string;
  at: string;
  ip: string | null;
  user_agent: string | null;
  email: string | null;
  detail: {
    disclosure_version?: number;
    disclosure_sha256?: string;
    dest?: string;
    host?: string;
    check?: "access_code" | "email_code"; // Task ES-2a (item 8): identity_passed
    portal?: boolean; // ES-2a fix round 1 (item 1): passed in the portal, at passed_at (recorded when the press made or reused the request)
    passed_at?: string;
    demo?: boolean; // fix round 2 (I1): the code was shown on screen (a typed demo client), not emailed
    // a hand-off (Task 87)
    from_name?: string | null;
    from_email?: string | null;
    to_name?: string;
    to_email?: string;
    by_name?: string;
    reason?: string;
  };
};
type SignerRow = {
  id: number;
  position: number;
  signing_group: number; // Task ES-2b
  status: string;
  role: string | null;
  name: string | null;
  email: string | null;
  signed_name: string | null;
  method: string | null;
  signed_at: string | null;
  signature_document_id: number | null;
  expires_at: string | null;
};

// Task 85b: the request's fields (numeric columns come back as numbers or strings)
const FIELD_COLUMNS = "id, signer_position, kind, page, x, y, w, h, required, label, prefill, options, value, filled_at";
type FieldRow = {
  id: number;
  signer_position: number;
  kind: FieldKind;
  page: number;
  x: number | string;
  y: number | string;
  w: number | string;
  h: number | string;
  required: boolean;
  label: string | null;
  prefill: string | null;
  options: string[] | null; // Task ES-2a (item 10): a dropdown's or a radio group's
  value: string | null;
  filled_at: string | null;
};

// The audit trail's fingerprint (Task ES-2a, item 7): the chain head (the request's newest event) and how many events it covers, from
// every event of the request, read in the database (ES-2a fix round 1, item 12: never from the capped list stampLast reads).
async function auditHead(db: ScopedDb, requestId: number): Promise<{ sha256: string; events: number } | undefined> {
  const { data, error } = await db.rpc("signing_audit_head", { p_request_id: requestId });
  if (error) throw failure("read the audit trail's head", error.code);
  const head = data as { sha256: string; events: number } | null;
  return head ? { sha256: head.sha256, events: Number(head.events) } : undefined;
}

// Whether the signer saw the document before signing (I14, review I3): opened it themselves (or fetched it some way not named), else saw it in
// the signing page's frame, else neither.
// Task ES-2a (item 8): the identity check the signer passed last before signing (a pass after it, opening the signed copy, is not counted).
function passed(rows: EventRow[]): StampSigner["identity"] {
  const before = rows.slice(0, rows.findIndex((e) => e.kind === "signed") + 1 || rows.length);
  const pass = before.findLast((e) => e.kind === "identity_passed" && e.detail?.check);
  // fix round 2: the address the code went to (N2) and whether it was a demo code shown on screen (I1)
  return pass ? { check: pass.detail.check!, at: new Date(pass.detail.passed_at ?? pass.at), portal: !!pass.detail.portal, email: pass.email, demo: !!pass.detail.demo } : null;
}

function seen(rows: EventRow[]): "opened" | "shown" | null {
  const opened = rows.filter((e) => e.kind === "opened");
  if (opened.some((e) => e.detail?.dest !== "iframe")) return "opened";
  return opened.length > 0 ? "shown" : null;
}

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });
// Task ES-2a (item 9): storing a file refuses (SG005) once a void, a decline or Send again won the race; the signer gets those words, not Try again
const refusal = (caught: unknown): StepRefusal => {
  const code = signerCode(caught as { code?: string });
  if (!code) throw caught;
  return { error: code, status: 409 };
};

// fix round 1 (M1): the initials the signed copy shows, by code points (EN155 N2)
const initialsFor = (name: string) => initialsOf(name) || Array.from(name).slice(0, 1).join("");

type Boxed = { id: number; signer_position: number; kind: FieldKind; page: number; w: number | string; h: number | string; prefill: string | null };
type OwnEntry = { id: number; page: number; entry: FitEntry };

/**
 * What this signer would print and could shorten (Task ES-2a, item 4): their own text, number, dropdown and radio fields' values (by field
 * id; item 10). Fix round 2 (I2): their name (in name, initials and typed signature boxes) is never checked: it prints smaller, then cut.
 */
export function ownEntries(fields: Boxed[], position: number, values: Record<string, string | boolean>): OwnEntry[] {
  const out: OwnEntry[] = [];
  for (const f of fields) {
    if (f.signer_position !== position || f.prefill) continue;
    const typed = values[String(f.id)];
    if (["text", "number", "dropdown", "radio"].includes(f.kind) && typeof typed === "string" && typed.trim()) {
      out.push({ id: f.id, page: f.page, entry: { kind: f.kind, w: Number(f.w), h: Number(f.h), value: typed } });
    }
  }
  return out;
}

/** The entries that would print below MIN_FIT_SIZE on pages of these displayed sizes (a field past the last page is left to FIELD_PAGE). */
export async function unfitEntries(sizes: { across: number; down: number }[], entries: OwnEntry[]): Promise<OwnEntry[]> {
  if (entries.length === 0) return [];
  const faces = await measureFaces(entries.map((e) => e.entry.value).join(""));
  return entries.filter((e) => sizes[e.page - 1] && !fits(faces, sizes[e.page - 1]!, e.entry));
}

// FIT when a typed field value is too long for its box; null when everything fits.
async function unfit(original: Uint8Array, fields: Boxed[], position: number, values: Record<string, string | boolean>) {
  const entries = ownEntries(fields, position, values);
  if (entries.length === 0) return null;
  return (await unfitEntries(await pageSizes(original), entries)).length === 0 ? null : "FIT";
}

/**
 * The consent box (consent=on): agreement to electronic records for this document, with the disclosure's version and the SHA-256 of its
 * lines as shown (signing_consent): the signer link's own (DISCLOSURE_VERSION), or the one the caller showed (the portal's, C448). The
 * refusal's code (SG005, or RETRY for one the page has no words for), else null.
 */
export async function consentStep(db: ScopedDb, link: SigningLink, who: Caller, shown?: { version: number; lines: string[] }): Promise<string | null> {
  const disclosure = shown ?? { version: DISCLOSURE_VERSION, lines: disclosureText({ name: link.business, replyTo: (await businessEmail(db)).replyTo }) };
  const { error } = await db.rpc("signing_consent", {
    p_signer_id: link.signerId,
    p_token_hash: link.hash,
    p_disclosure_version: disclosure.version,
    p_disclosure_sha256: bytea(disclosureSha256(disclosure.lines)),
    p_ip: who.ip as string,
    p_user_agent: who.userAgent as string,
  });
  return error ? (signerCode(error) ?? "RETRY") : null;
}

/**
 * The e-records disclosure the portal's step 5 shows, its consent records and the signed text keeps (C425, C441): the portal's own (C448:
 * Task F1-2f, PORTAL_DISCLOSURE_VERSION), naming the business's email (the reply-to address signing's emails use, else the broker
 * profile's own) and its phone (the broker profile's, else the first location's, as the funding footer shows it).
 */
export async function portalDisclosure(db: ScopedDb, business: string): Promise<{ version: number; lines: string[] }> {
  const location = await db.select("locations", "phone").order("id").limit(1).maybeSingle();
  if (location.error) throw failure("read the business's phone", location.error.code);
  const [{ replyTo }, { phone, email }] = await Promise.all([
    businessEmail(db),
    loadFundingContact(db, { name: business, locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null }),
  ]);
  // fix round 1 (M2): with no connected email account, the broker profile's own email (the one the portal's specialist card shows)
  return { version: PORTAL_DISCLOSURE_VERSION, lines: portalDisclosureText({ name: business, email: replyTo || email || "", phone: phone ?? "" }) };
}

export type SignInput = {
  name: string; // checked by the caller: 1 to 200 characters, no control character
  method: "typed" | "drawn";
  png?: Uint8Array; // a drawn signature, checked by the caller (checkPng)
  field: (name: string) => FormDataEntryValue | null; // the signer's own text and checkbox fields, as posted (field-<id>)
};
// portal: the signer signed through a token the server made and never sent (the portal's sign route): their signed-copy email carries a
// fresh link to it, as a signer in person gets, without "This link replaces the one we sent before" (they were sent none).
// before: ES-2a fix round 1 (item 14, review m8): run once what the signer typed is accepted (numbers, options, printable, fits) and before
// anything of the signing is recorded (the sign route's consent); its refusal code ends the post with 409.
export type SignOptions = { portal?: boolean; before?: () => Promise<string | null> };

/**
 * The signature, after the consent: the signer's own fields (filled first; a required one left empty is SG008), the original read again and
 * checked against its hash (SG004), the drawing checked and kept (Task 85a, C3), then signing_complete (it locks the signer, so a second post
 * gets SG005, M9). A signer who is not last passes the next signer's link (made here, EN148), and the next signer gets their turn email; the
 * last stamps the signed copy with every signer, stores it, and everyone gets it by email. A refusal, else { done: true }.
 */
export async function signStep(
  db: ScopedDb,
  admin: Admin,
  link: SigningLink,
  token: string,
  { name, method, png, field }: SignInput,
  { ip, userAgent }: Caller,
  { portal = false, before }: SignOptions = {},
): Promise<{ done: true } | StepRefusal> {
  const who = { p_ip: ip as string, p_user_agent: userAgent as string };

  // Task 85b: the signer's own text and checkbox fields come with the same post (field-<id>; an unticked box is absent), filled first;
  // a required one left empty refuses the signing (SG008)
  const { data: fieldData, error: fieldsError } = await db.select("signing_fields", FIELD_COLUMNS).eq("request_id", link.requestId).order("id");
  if (fieldsError) throw failure("read the fields", fieldsError.code);
  const fields = (fieldData ?? []) as unknown as FieldRow[];
  const typed = fields.filter((f) => f.signer_position === link.position && FILLED_KINDS.includes(f.kind) && !f.prefill);
  const values = Object.fromEntries(typed.map((f) => [String(f.id), f.kind === "checkbox" ? field(`field-${f.id}`) !== null : String(field(`field-${f.id}`) ?? "").slice(0, 500)]));
  // Task ES-2a (item 10): a number field takes a number, a dropdown or a radio group one of its options (signing_field_fill checks again)
  for (const f of typed) {
    const value = String(values[String(f.id)]).trim();
    if (!value || f.kind === "checkbox" || f.kind === "text") continue;
    if (f.kind === "number" && !isNumberValue(value)) return { error: "NUMBER", status: 400 };
    if (CHOICE_KINDS.includes(f.kind) && !(f.options ?? []).includes(value)) return { error: "CHOICE", status: 400 };
  }

  // ES-2a fix round 1 (item 11, review m5): the name and every value print in the copy's fonts (no emoji, Hebrew or Arabic), never as a
  // stand-in; else nothing is recorded and the page says so
  if ((await unprintable([name, ...typed.map((f) => String(values[String(f.id)]))].join(" "))).length > 0) return { error: "GLYPH", status: 400 };

  const original = await readSealed(db, admin, link.originalDocumentId, null);
  if (sha256Hex(original) !== link.originalSha256) return { error: "SG004", status: 409 };
  // Task ES-2a (item 4): every value this signer types prints in its box at 6 pt or more; else nothing is recorded and the page says so
  const tooLong = await unfit(original, fields, link.position, values);
  if (tooLong) return { error: tooLong, status: 400 };
  const refused = await before?.();
  if (refused) return { error: refused, status: 409 };

  if (typed.length > 0) {
    const { error } = await db.rpc("signing_field_fill", { p_signer_id: link.signerId, p_token_hash: link.hash, p_values: values });
    if (error) return { error: signerCode(error) ?? "RETRY", status: error.code === "SG008" ? 400 : 409 };
  }

  const readSigners = async () => {
    const { data: signerData, error: signersError } = await db
      .select("signing_signers", "id, position, signing_group, status, role, name, email, signed_name, method, signed_at, signature_document_id, expires_at")
      .eq("request_id", link.requestId)
      .order("position");
    if (signersError) throw failure("read the signers", signersError.code);
    return (signerData ?? []) as unknown as SignerRow[];
  };
  let signers = await readSigners();
  // one time for the signed copy and the record (review M4)
  const signedAt = new Date();
  // fix round 1 (M1): the initials and the date the signed copy shows, made once here and stored as they are
  const initials = initialsFor(name);
  const dateSigned = dateSignedText(signedAt, link.timeZone);
  let drawing: number | undefined;
  try {
    drawing = png ? await storeSignature(db, admin, link, png) : undefined;
  } catch (caught) {
    return refusal(caught);
  }
  const complete = (extra: { p_signed_document_id?: number; p_signed_sha256?: string; p_next_token_hash?: string }) =>
    db.rpc("signing_complete", {
      p_signer_id: link.signerId,
      p_token_hash: link.hash,
      p_method: method,
      p_signed_name: name,
      p_signed_document_id: (extra.p_signed_document_id ?? null) as number,
      p_signed_sha256: (extra.p_signed_sha256 ?? null) as string,
      ...who,
      p_signed_at: signedAt.toISOString(),
      p_initials: initials,
      p_date_signed: dateSigned,
      ...(drawing !== undefined && { p_signature_document_id: drawing }),
      ...(extra.p_next_token_hash && { p_next_token_hash: extra.p_next_token_hash }),
    });

  // Task ES-2b (item 3): signers of one group sign at the same time. While others of this signer's group still have to, the signer signs
  // alone (no link, no copy). The group's last opens the next group (the first of it gets the link made here; the others theirs from
  // emailTurn) or, last of all, makes the signed copy. Two of a group signing at once are taken one after the other by the database: the
  // one who found the other still signing is told so (SG021) and signs again here with the next link or the copy.
  for (let attempt = 0; ; attempt += 1) {
    const mine = signers.find((s) => s.id === link.signerId)?.signing_group ?? link.group;
    const others = signers.some((s) => s.id !== link.signerId && s.signing_group === mine && s.status !== "signed");
    if (!others) break;
    const { error } = await complete({});
    if (!error) return { done: true };
    if (error.code !== "SG021" || attempt >= 2) {
      await removeSigned(db, admin, drawing);
      return { error: signerCode(error) ?? "RETRY", status: 409 };
    }
    signers = await readSigners();
  }
  const group = signers.find((s) => s.id === link.signerId)?.signing_group ?? link.group;
  const next = signers.filter((s) => s.signing_group > group).sort((a, b) => a.signing_group - b.signing_group || a.position - b.position)[0];
  if (next) {
    // not the last group: the next group's first signer's link, made here and seen only in their email (EN148)
    const { token: nextToken, hash } = newLinkToken();
    const { error } = await complete({ p_next_token_hash: hash });
    if (error) {
      await removeSigned(db, admin, drawing);
      return { error: signerCode(error) ?? "RETRY", status: 409 };
    }
    try {
      const { data: turn } = await db.select("signing_signers", "expires_at").eq("id", next.id).maybeSingle();
      await sendSigningTurn(db, {
        clientId: link.clientId,
        signerId: next.id,
        token: nextToken,
        title: link.title,
        business: link.business,
        name: next.name,
        expiresAt: (turn as { expires_at: string } | null)?.expires_at ?? new Date().toISOString(),
        timeZone: link.timeZone,
      });
    } catch (caught) {
      console.error("signing link: the next signer's email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
    try {
      // the rest of the next group, each with their own link
      await emailTurn(db, { requestId: link.requestId, title: link.title, client: { id: link.clientId, name: link.business, timezone: link.timeZone }, except: [next.id] });
    } catch (caught) {
      console.error("signing link: a next signer's email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
    return { done: true };
  }

  // the last signer: the signed copy carries every signer in order, each with their drawing or typed name and their own events. If it
  // cannot be made, this signer's drawing goes again (fix round 1, M6)
  let stored: { id: number; sha256: string };
  try {
    // Task ES-2a (item 1): sealed last, so the stored SHA-256 is the sealed file's
    const stamped = await stampLast(db, admin, link, signers, original, { name, method, png, signedAt, ip, userAgent, initials, dateSigned });
    stored = await storeSigned(db, admin, link, await sealSigned(admin, stamped, link.business));
  } catch (caught) {
    await removeSigned(db, admin, drawing);
    // fix round 1 (M8): a field on a page the document does not have is never left out of the copy; the signing waits for a new link
    if (caught instanceof Error && caught.message === "FIELD_PAGE") return { error: "FIELDS", status: 409 };
    return refusal(caught);
  }
  const { error: completeError } = await complete({ p_signed_document_id: stored.id, p_signed_sha256: bytea(stored.sha256) });
  if (completeError) {
    await removeSigned(db, admin, stored.id, drawing); // the files of a signing that did not happen (review M2)
    return { error: signerCode(completeError) ?? "RETRY", status: 409 };
  }

  // the signing stands whatever happens to these emails; each outcome is recorded on its signer. This signer's own emailed link is the
  // one in use; anyone else (and a signer in person, or in the portal) gets a fresh link to the copy (EN152), issued only once their email
  // may go.
  for (const s of signers) {
    try {
      const own = s.id === link.signerId && !link.inPerson && !portal;
      const fresh = own ? null : newLinkToken();
      await sendSigningDone(db, {
        clientId: link.clientId,
        signerId: s.id,
        token: fresh?.token ?? token,
        title: link.title,
        business: link.business,
        name: s.name,
        signedSha256: stored.sha256,
        ...(fresh && {
          replaces: !(portal && s.id === link.signerId),
          issue: async () => {
            const { error } = await db.rpc("signing_issue_copy_token", { p_signer_id: s.id, p_token_hash: fresh.hash });
            if (error) throw failure("issue a link to the signed copy", error.code);
          },
        }),
      });
    } catch (caught) {
      console.error("signing link: a signed-copy email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
  }
  // Task ES-2a (item 10): then each copy-only recipient gets theirs
  try {
    await tellCopies(db, link.requestId, { clientId: link.clientId, title: link.title, business: link.business, signedSha256: stored.sha256 });
  } catch (caught) {
    console.error("signing link: the copy emails failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
  }
  return { done: true };
}

const COPY_EVENTS = ["copy_added", "copy_sent", "copy_not_sent"];

type Current = { name: string; method: "typed" | "drawn"; png?: Uint8Array; signedAt: Date; ip: string | null; userAgent: string | null; initials: string; dateSigned: string };

// The signed copy the last signer's route stores: every signer in order, each with their drawing (read again from the vault) or typed name,
// their consent, whether they saw the document, their own events and, when hosted, the host's email; and every field (Task 85b). `current`
// is the signer signing now.
async function stampLast(db: ScopedDb, admin: Admin, link: SigningLink, signers: SignerRow[], original: Uint8Array, current: Current) {
  const { name, method, png, signedAt, ip, userAgent, initials, dateSigned } = current;
  // the fields as they are now: this signer's own typed values were filled a moment ago (Task 85b)
  const { data: fieldData, error: fieldsError } = await db.select("signing_fields", FIELD_COLUMNS).eq("request_id", link.requestId).order("id");
  if (fieldsError) throw failure("read the fields", fieldsError.code);
  const fields = (fieldData ?? []) as unknown as FieldRow[];
  const { data: eventData, error: eventsError } = await db
    .select("signing_events", "signer_id, kind, at, ip, user_agent, email, detail, chain_seq, sha256")
    .in("signer_id", signers.map((s) => s.id))
    .order("id")
    .limit(MAX_EVENTS);
  if (eventsError) throw failure("read the events", eventsError.code);
  const rows = (eventData ?? []) as unknown as EventRow[];
  const hosts = [...new Set([...rows.filter((e) => e.kind === "signed" && e.detail?.host).map((e) => e.detail.host!), ...(link.inPerson ? [link.inPerson.host] : [])])];
  const hostEmails = hosts.length > 0 ? await emailsById(admin, hosts) : new Map<string, string>();
  const host = (id: string | undefined) => (id ? (hostEmails.get(id) ?? "a team member") : undefined);
  // Task ES-2a (item 10): the copy-only recipients; their events are the request's, so no signer's list shows them
  const { data: copyData, error: copiesError } = await db.select("signing_copies", "name, email").eq("request_id", link.requestId).order("position");
  if (copiesError) throw failure("read the copy recipients", copiesError.code);
  const stampSigners: StampSigner[] = [];
  for (const s of signers) {
    const own = rows.filter((e) => e.signer_id === s.id && !COPY_EVENTS.includes(e.kind));
    // Task 87: after a hand-off the place is another person's: only what they did counts for their consent and for having seen the document
    const current = own.slice(own.findLastIndex((e) => e.kind === "handed_off") + 1);
    const mine = s.id === link.signerId;
    const events: CertificateEvent[] = own.map((e) => ({ kind: e.kind, at: e.at, ip: e.ip, userAgent: e.user_agent, email: e.email }));
    // the signing act itself is the last event the certificate lists
    if (mine) events.push({ kind: "signed", at: signedAt.toISOString(), ip, userAgent, email: link.email });
    const consented = current.findLast((e) => e.kind === "consented")?.detail ?? {};
    stampSigners.push({
      position: s.position,
      role: s.role ?? "Signer",
      name: mine ? name : (s.signed_name ?? s.name ?? ""),
      email: s.email ?? "",
      method: mine ? method : s.method === "drawn" ? "drawn" : "typed",
      png: mine ? png : s.method === "drawn" && s.signature_document_id ? await readSealed(db, admin, s.signature_document_id, null) : undefined,
      signedAt: mine ? signedAt : new Date(s.signed_at!),
      opened: seen(current),
      identity: passed(current),
      consent: { version: consented.disclosure_version ?? DISCLOSURE_VERSION, sha256: consented.disclosure_sha256 ?? "" },
      events,
      inPersonHost: mine ? host(link.inPerson?.host) : host(own.findLast((e) => e.kind === "signed")?.detail?.host),
      handoffs: own
        .filter((e) => e.kind === "handed_off")
        .map((e) => ({
          at: new Date(e.at),
          fromName: e.detail.from_name ?? e.detail.from_email ?? "",
          fromEmail: e.detail.from_email ?? e.email ?? "",
          toName: e.detail.to_name ?? "",
          toEmail: e.detail.to_email ?? "",
          byName: e.detail.by_name ?? "",
          reason: e.detail.reason ?? "",
        })),
    });
  }
  return stampSigned({
    original,
    title: link.title,
    business: link.business,
    timeZone: link.timeZone,
    originalSha256: link.originalSha256,
    requestRef: String(link.requestId),
    audit: await auditHead(db, link.requestId),
    verifyUrl: appUrl("/verify"),
    copies: (copyData ?? []) as { name: string | null; email: string }[],
    signers: stampSigners,
    // Task 85b: every field in its box; this signer's own signing fields take what signing_complete stores for them in a moment
    fields: fields.map((f) => {
      const own = f.signer_position === link.position && (SIGNED_KINDS as readonly string[]).includes(f.kind);
      const value = !own ? f.value : f.kind === "initials" ? initials : f.kind === "date_signed" ? dateSigned : name;
      return {
        page: f.page,
        x: Number(f.x),
        y: Number(f.y),
        w: Number(f.w),
        h: Number(f.h),
        kind: f.kind,
        value,
        signerPosition: f.signer_position,
        filledAt: own ? signedAt : f.filled_at ? new Date(f.filled_at) : null,
        label: f.label,
        prefill: f.prefill, // fix round 1 (I3)
      };
    }),
  }, readCjkFont);
}

"use server";

import { z } from "zod";
import { clientCopyProblem, isStatusOnly } from "@/lib/automation/content";
import { businessEmail, emailTurn, tellCopies, tellStopped } from "@/lib/signing/mail";
import { issueInPersonLink } from "@/lib/signing/link";
import { ACCESS_CODE_WORDS, codeHash, IDENTITY_CHECKS, type IdentityCheck, isAccessCode } from "@/lib/signing/identity";
import { randomBytes } from "node:crypto";
import { PLACEHOLDERS, type PlaceholderContext } from "@/lib/automation/placeholders";
import { type Field, type FieldKind, fieldsSchema, missingPrefill, type PREFILL_KEYS, prefillValues, signersWithoutSignature } from "@/lib/signing/fields";
import { boxProblem, type CheckedBox, resaveWords } from "@/lib/signing/boxes";
import { readCjkFont } from "@/lib/signing/cjk-font";
import { checkPdf, checkPng, composePdf, type StampField, stampSigned, textToPdf } from "@/lib/signing/pdf";
import { MAX_LOGO_BYTES, type WrittenDocument, writtenSchema } from "@/lib/signing/document";
import { type Copies, copiesSchema, FIXED_SIGNERS, keptByName, MAX_SIGNERS, type Roles, rolesSchema } from "@/lib/signing/signers";
import { bytea, putSealed, readSealed, removeStored, sha256Hex } from "@/lib/signing/store";
import { DOCUMENT_KINDS, type DocumentKind, neededTemplate, STARTER_KINDS, type StarterKind, starterDocument } from "@/lib/partners/documents";
import type { Json } from "@/lib/database.types";
import { TIME_OF_DAY } from "@/lib/automation/definition";
import { kickEngine } from "@/lib/automation/kick";
import { stripSensitive } from "@/lib/funding/sensitive";
import { describeFilter } from "@/lib/packs/describe";
import { isRecord } from "@/lib/record";
import { localDate, wallClockToIso } from "@/lib/time";
import { segmentFilterSchema } from "@/lib/segments/schema";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId, refuseDemo, requireClientAdmin, type Supabase } from "./common";
import { ActionError, type ActionResult } from "./result";

// Sending a document for signature (Task 84a; the send form is Task 84b). The member's own session checks access (row-level security, then
// signing_create); the service role, through scopedDb, reads the member's own fresh upload (signing_document_key checks it is theirs and
// logs the read), stores a typed document, issues the signer's link (only the server ever sees a token, review C1) and sends the email. The
// PDF's bytes never leave the server. Task 85a: several signers in order (`signers`), Void and in-person signing.

const DAY = 86_400_000;
const NO_SENDER = "Connect an email account first";
const NO_CONTROL = "Leave out line breaks and special characters";
const COPY_RULES = "Leave claims, AI and tool names out of the title and the text.";
// every control character (Unicode Cc, review M2), as the database's [[:cntrl:]] may read them; the text keeps its line breaks and tabs
const CONTROL = /\p{Cc}/u;
const CONTROL_BUT_LINES = /(?![\t\n\r])\p{Cc}/u;
const MARKUP = "This PDF has notes, stamps, drawings or layers that the signed copy would leave out. Print it to PDF first, then upload it again.";
const ACTIVE = "This PDF has scripts, actions or attached files. Print it to PDF first, then upload it again."; // Task 92-2, C71
const UNPREPARED = "This PDF could not be prepared for signing. Print it to PDF first, then upload it again.";
const message = (code: keyof typeof CODE_MESSAGES) => CODE_MESSAGES[code]!;

// Task ES-2a (item 8): each signer's identity check, by position; an access code comes with the code the sender will give them
const identitySchema = z
  .array(z.object({ position: z.int().min(1).max(MAX_SIGNERS), check: z.enum(IDENTITY_CHECKS), code: z.string().max(100).optional() }))
  .max(MAX_SIGNERS)
  .refine((list) => list.every((e) => e.check !== "access_code" || isAccessCode(e.code ?? "")), ACCESS_CODE_WORDS);
type Identity = z.infer<typeof identitySchema>;

const sendSchema = z
  .object({
    client_id: recordId(),
    contact_id: recordId("Choose a contact"),
    opportunity_id: recordId().nullable(),
    title: z.string().trim().min(1, "Give the document a title").max(200, "Use 200 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL),
    source: z.enum(["upload", "text"], { error: "Choose a PDF or type the document" }),
    document_id: recordId().optional(),
    body: z.string().max(50_000, "Use 50,000 characters or fewer").refine((t) => !CONTROL_BUT_LINES.test(t), NO_CONTROL).optional(),
    expires_in_days: z.int().min(1, "Use 1 to 60 days").max(60, "Use 1 to 60 days").default(30), // [A]
    remind_every_days: z.int().min(0, "Use 0 to 14 days").max(14, "Use 0 to 14 days"),
    not_excluded: z.boolean(),
    signers: rolesSchema.optional(),
    // Task 85b: a one-off send with fields on the pages (each signer then needs a signature field, SG010)
    fields: fieldsSchema.optional(),
    copies: copiesSchema.optional(), // Task ES-2a (item 10)
    identity: identitySchema.optional(), // Task ES-2a (item 8)
  })
  .refine((v) => v.source !== "upload" || v.document_id !== undefined, { path: ["document_id"], message: message("SG002") })
  .refine((v) => v.source !== "text" || (v.body ?? "").trim().length > 0, { path: ["body"], message: "Type the document's text" });

// The client as the member sees it (row-level security): null when they do not reach it.
async function memberClient(supabase: Supabase, clientId: number) {
  const { data, error } = await supabase.from("clients").select("id, name, pack_key, timezone").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail("You do not have access to this client. Sign in again with MFA and retry.");
  return data;
}

// A typed document through the vault's own upload path: the member begins it (vault_document_begin: a pending contract they uploaded,
// logged), the server seals it under its row and puts it in Storage, the member completes it.
async function storeText(supabase: Supabase, admin: ReturnType<typeof createAdminSupabase>, input: { client_id: number; contact_id: number; opportunity_id: number | null }, bytes: Uint8Array) {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await supabase.rpc("vault_document_begin", {
    p_client_id: input.client_id,
    p_contact_id: input.contact_id,
    p_opportunity_id: input.opportunity_id as number, // the generated type cannot say a bigint argument may be null
    p_class: "contract",
    p_mime: "application/pdf",
    p_size: bytes.length,
    p_wrapped_key: bytea(wrapped),
    p_kek_version: version,
  });
  const row = data?.[0];
  if (error || !row) throw error ? dbFailure(error, "save the document") : fail("Could not save the document. Please try again.");
  await putSealed(admin, row.storage_path, await seal(dataKey, bytes, documentContext(row.id, "contract")));
  const { error: completeError } = await supabase.rpc("vault_document_complete", { p_document_id: row.id });
  if (completeError) throw dbFailure(completeError, "save the document");
  return row.id;
}

export async function sendForSignature(input: {
  client_id: number;
  contact_id: number;
  opportunity_id: number | null;
  title: string;
  source: "upload" | "text";
  document_id?: number;
  body?: string;
  expires_in_days: number;
  remind_every_days: number;
  not_excluded: boolean;
  // Task 85a: who signs, in order (left out: the contact alone); a team member signs from their own email link
  signers?: Roles;
  // Task 85b: fields on the pages, a one-off send's own
  fields?: z.input<typeof fieldsSchema>;
  // Task ES-2a (item 10): people who get the signed copy and never sign
  copies?: Copies;
  // Task ES-2a (item 8): each signer's identity check (left out: none)
  identity?: { position: number; check: IdentityCheck; code?: string }[];
}): Promise<ActionResult<{ request_id: number; emailed: boolean; copied: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(sendSchema, input);
    const client = await memberClient(supabase, data.client_id);
    await refuseDemo(supabase, data.client_id);
    if (!data.not_excluded) throw fail(message("SG006"));
    const admin = createAdminSupabase();
    const db = scopedDb(admin, data.client_id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    if (isStatusOnly(client.pack_key) && (clientCopyProblem(data.title) || (data.body && clientCopyProblem(data.body)))) throw fail(COPY_RULES);
    const { data: contact, error: contactError } = await supabase.from("contacts").select("first_name, email").eq("id", data.contact_id).eq("client_id", data.client_id).maybeSingle();
    if (contactError) throw dbFailure(contactError, "read the contact");
    if (!contact) throw fail("Choose a contact of this client.");
    const contactSigns = !data.signers || data.signers.some((s) => s.signer === "contact");
    if (contactSigns && !contact.email?.trim()) throw fail(message("SG001"));
    // fix round 1 (M3): the contact's address signs once
    const contactEmail = contact.email?.trim().toLowerCase();
    if (contactSigns && data.signers?.some((s) => typeof s.signer === "object" && "email" in s.signer && s.signer.email.trim().toLowerCase() === contactEmail)) {
      throw fail("Each person signs once. Remove the second one.");
    }
    const signerEmails = [
      ...(contactSigns && contactEmail ? [contactEmail] : []),
      ...(data.signers ?? []).flatMap((s) => (typeof s.signer === "object" && "email" in s.signer ? [s.signer.email.trim().toLowerCase()] : [])),
    ];
    refuseSignerCopies(data.copies, signerEmails);

    let bytes: Uint8Array;
    let documentId: number;
    if (data.source === "text") {
      try {
        bytes = await textToPdf(data.title, data.body!, client.name);
      } catch (caught) {
        if (caught instanceof RangeError) throw fail(message("SG007"));
        throw caught;
      }
      documentId = await storeText(supabase, admin, data, bytes);
    } else {
      documentId = data.document_id!;
      try {
        bytes = await readSealed(db, admin, documentId, userId);
      } catch (caught) {
        if ((caught as { code?: unknown }).code === "SG002") throw fail(message("SG002"));
        throw caught;
      }
    }
    const checked = await checkPdf(bytes);
    if ("error" in checked) throw fail(checked.active ? ACTIVE : checked.markup ? MARKUP : message("SG007"));
    const fields = data.fields ?? [];
    checkFields(fields, checked.pages, data.signers?.length ?? 1);
    await dryRun(bytes, data.title, client, fields);
    if (fields.some((f) => f.prefill)) await checkPrefill(supabase, client, data.contact_id, data.opportunity_id, fields);

    // a minute over the chosen days, so a 1-day link is never read as shorter than a day by the database's own clock
    const expiresAt = new Date(Date.now() + data.expires_in_days * DAY + 60_000).toISOString();
    const { data: requestId, error } = await supabase.rpc("signing_create", {
      p_client_id: data.client_id,
      p_contact_id: data.contact_id,
      p_opportunity_id: data.opportunity_id as number,
      p_title: data.title,
      p_source: data.source,
      p_document_id: documentId,
      p_original_sha256: bytea(sha256Hex(bytes)),
      p_page_count: checked.pages,
      p_expires_at: expiresAt,
      p_remind_every_days: data.remind_every_days,
      p_not_excluded: data.not_excluded,
      ...(data.signers && { p_signers: data.signers }),
      ...(fields.length > 0 && { p_fields: fields }),
    });
    if (error || requestId === null) throw sendRefused(error ?? {});
    await setIdentity(supabase, data.client_id, requestId, data.identity);
    const copied = await addCopies(supabase, data.client_id, requestId, data.copies);
    const emailed = await emailLink(db, requestId, expiresAt, client, false);
    return { ok: true, data: { request_id: requestId, emailed, copied } };
  });
}

/**
 * Task ES-2a (item 8): the signers' identity checks, stored right after the request is made and before any email goes (signing_identity_set;
 * signing_create keeps its arguments). An access code is hashed here (scrypt, a new salt each) and never stored or logged in clear. If
 * storing fails, the request is voided at once, so nothing is ever emailed without the check the sender chose, and the sender is told.
 */
async function setIdentity(supabase: Supabase, clientId: number, requestId: number, identity: Identity | undefined) {
  const checks = (identity ?? []).filter((e) => e.check !== "none");
  if (checks.length === 0) return;
  const entries = await Promise.all(
    checks.map(async (e) => {
      if (e.check !== "access_code") return { position: e.position, check: e.check };
      const salt = randomBytes(16);
      return { position: e.position, check: e.check, salt: salt.toString("hex"), hash: (await codeHash(e.code!, salt)).toString("hex") };
    }),
  );
  const { error } = await supabase.rpc("signing_identity_set", { p_client_id: clientId, p_request_id: requestId, p_checks: entries });
  if (!error) return;
  console.error("signing: the identity checks were not saved", { code: error.code });
  const { error: voidError } = await supabase.rpc("signing_void", { p_client_id: clientId, p_request_id: requestId, p_reason: "The identity check could not be saved." });
  if (voidError) console.error("signing: a request without its identity check was not voided", { code: voidError.code });
  throw fail("Could not save the identity check, so nothing was sent. Please try again.");
}

// Task ES-2a (item 10): a person who signs gets the signed copy already, so they are not one of the copies too.
function refuseSignerCopies(copies: Copies | undefined, signerEmails: string[]) {
  if (copies?.some((c) => signerEmails.includes(c.email.toLowerCase()))) throw fail("A signer gets the signed copy already. Remove them from the copies.");
}

// The copy-only recipients, added right after the request is made (signing_copies_add; signing_create keeps its arguments). If that fails,
// the request still goes to its signers and the sender is told no copy will go (false); the log gets the code only.
async function addCopies(supabase: Supabase, clientId: number, requestId: number, copies: Copies | undefined): Promise<boolean> {
  if (!copies || copies.length === 0) return true;
  const { error } = await supabase.rpc("signing_copies_add", { p_client_id: clientId, p_request_id: requestId, p_copies: copies });
  if (error) console.error("signing: the copy recipients were not added", { code: error.code });
  return !error;
}

// Issues the link of each signer whose turn it is (the server's own token, C1; Task ES-2b: every signer of a group signing at the same time)
// and sends their email: the request email to the first group, the turn email to a later one (Send again after someone signed, Task 85a).
// `only`: one of them (a replaced signer). Whether every email went (a hold or block is recorded on the request, and the tick tries again,
// Task 84b).
async function emailLink(db: ReturnType<typeof scopedDb>, requestId: number, expiresAt: string, client: { id: number; name: string; timezone: string }, replaces: boolean, only?: number) {
  const { data, error } = await db.select("signing_requests", "title").eq("id", requestId).maybeSingle();
  if (error || !data) throw dbFailure(error ?? {}, "read the request");
  return emailTurn(db, { requestId, title: (data as { title: string }).title, client, expiresAt, replaces, ...(only !== undefined && { only }) });
}

const againSchema = z.object({ client_id: recordId(), request_id: recordId() });

/**
 * Send again: a new link (the old one stops working) to the current signer's current email. ES-2a fix round 1 (item 8): it keeps the deadline
 * the sender chose: the current link's (a "Change the deadline" included) while it is more than a day away, else the request's own days
 * from now (as it was sent).
 */
export async function sendSigningAgain(input: { client_id: number; request_id: number }): Promise<ActionResult<{ emailed: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(againSchema, input);
    await refuseDemo(supabase, data.client_id); // SEC-1: a typed demo client emails no one
    const client = await memberClient(supabase, data.client_id);
    const db = scopedDb(createAdminSupabase(), data.client_id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const expiresAt = await againUntil(supabase, data.client_id, data.request_id);
    const { error } = await supabase.rpc("signing_renew", { p_client_id: data.client_id, p_request_id: data.request_id, p_expires_at: expiresAt });
    if (error) throw dbFailure(error, "send the link again");
    return { ok: true, data: { emailed: await emailLink(db, data.request_id, expiresAt, client, true) } };
  });
}

// ES-2a fix round 1 (item 8): Send again's deadline. The current signer's link deadline when it is at least a day and two minutes away (every
// link lasts 1 to 60 days, signing_renew), else the request's own link days from now; a request no longer there gets 30 days and
// signing_renew refuses it with its own words.
async function againUntil(supabase: Supabase, clientId: number, requestId: number): Promise<string> {
  const { data, error } = await supabase
    .from("signing_requests")
    .select("expires_in_days, signing_signers(position, status, expires_at)")
    .eq("id", requestId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw dbFailure(error, "read the deadline");
  const now = Date.now();
  const current = (data?.signing_signers ?? []).filter((s) => s.status !== "signed").sort((a, b) => a.position - b.position)[0];
  const kept = current?.expires_at ? Date.parse(current.expires_at) : NaN;
  if (kept >= now + DAY + 120_000 && kept <= now + 60 * DAY) return new Date(kept).toISOString();
  return new Date(now + (data?.expires_in_days ?? 30) * DAY + 60_000).toISOString();
}

/**
 * ES-2a fix round 1 (item 7): "Send the copy again" on a signed request's page: every copy-only recipient whose copy did not go (held,
 * refused, failed, unknown, or no email sender then) is sent it now (signing_copy_retry frees them, a member with MFA; then each copy email
 * as at signing). How many went, and how many still did not.
 */
export async function sendCopiesAgain(input: { client_id: number; request_id: number }): Promise<ActionResult<{ sent: number; left: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(againSchema, input);
    await refuseDemo(supabase, data.client_id); // SEC-1: a typed demo client emails no one
    const client = await memberClient(supabase, data.client_id);
    const db = scopedDb(createAdminSupabase(), data.client_id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const { data: toSend, error } = await supabase.rpc("signing_copy_retry", { p_client_id: data.client_id, p_request_id: data.request_id });
    if (error) throw dbFailure(error, "send the copy again");
    if (!toSend) return { ok: true, data: { sent: 0, left: 0 } };
    const { data: request, error: readError } = await supabase.from("signing_requests").select("title, signed_sha256").eq("id", data.request_id).eq("client_id", data.client_id).single();
    if (readError) throw dbFailure(readError, "read the signed copy");
    const sent = await tellCopies(db, data.request_id, { clientId: data.client_id, title: request.title, business: client.name, signedSha256: String(request.signed_sha256).replace(/^\\x/, "") });
    return { ok: true, data: { sent, left: toSend - sent } };
  });
}

const deadlineSchema = z.object({
  client_id: recordId(),
  request_id: recordId(),
  // the last day the link works, in the client's time zone (yyyy-mm-dd), 1 to 60 days away: every link is (signing_issue_token)
  until: z.iso.date("Choose a date"),
});

/**
 * Task ES-2a (item 10): a new deadline for the link of the signer whose turn it is, to the end of the chosen day in the client's time zone
 * (signing_deadline): the link they have works until then, and one that expired works again. No email goes; Send again emails a new link.
 */
export async function changeSigningDeadline(input: { client_id: number; request_id: number; until: string }): Promise<ActionResult<{ expires_at: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(deadlineSchema, input);
    const client = await memberClient(supabase, data.client_id);
    const now = Date.now();
    const days = (Date.parse(data.until) - Date.parse(localDate(new Date(now), client.timezone))) / DAY;
    const at = wallClockToIso(`${data.until}T23:59`, client.timezone);
    if (!at || !(days >= 1 && days <= 60)) throw fail("Choose a day from tomorrow to 60 days from now.");
    // the end of that day, kept inside the 1 to 60 days every link has (late tonight, tomorrow can be under a day away)
    const expiresAt = Math.min(Math.max(Date.parse(at), now + DAY + 60_000), now + 60 * DAY);
    const { error } = await supabase.rpc("signing_deadline", { p_client_id: data.client_id, p_request_id: data.request_id, p_expires_at: new Date(expiresAt).toISOString() });
    if (error?.code === "22023") throw fail("Choose a day from tomorrow to 60 days from now.");
    if (error) throw dbFailure(error, "change the deadline");
    return { ok: true, data: { expires_at: new Date(expiresAt).toISOString() } };
  });
}

const voidSchema = z.object({
  client_id: recordId(),
  request_id: recordId(),
  reason: z.string().trim().max(500, "Use 500 characters or fewer").refine((t) => !CONTROL_BUT_LINES.test(t), NO_CONTROL),
});

/**
 * Void (Task 85a): the sender, an owner or an admin stops a request that is not signed yet (signing_void, with the member's session: CR007
 * for other staff, SG005 once it is signed or stopped). Every link dies; every signer who had a link is told by email. How many were told.
 */
export async function voidSigning(input: { client_id: number; request_id: number; reason: string }): Promise<ActionResult<{ told: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(voidSchema, input);
    await refuseDemo(supabase, data.client_id); // SEC-1: a typed demo client emails no one (a void tells every signer)
    const client = await memberClient(supabase, data.client_id);
    const { error } = await supabase.rpc("signing_void", { p_client_id: data.client_id, p_request_id: data.request_id, p_reason: data.reason });
    if (error?.code === "CR007") throw fail("Only the sender, an owner or an admin can void this document.");
    if (error) throw dbFailure(error, "void the document");
    const told = await tellStopped(scopedDb(createAdminSupabase(), data.client_id), data.request_id, client, "voided", null);
    return { ok: true, data: { told } };
  });
}

// ---------------------------------------------------------------- Replace signer (Task 87)

const replaceSchema = z.object({
  client_id: recordId(),
  signer_id: recordId(),
  // no control or invisible format characters (bidi overrides, zero-width): the name opens their email and is on the certificate
  name: z.string().trim().min(1, "Type the new signer's full name").max(200, "Use 200 characters or fewer").refine((t) => !/[\p{Cc}\p{Cf}]/u.test(t), NO_CONTROL),
  // as the database checks it: ASCII-printable only, so no address only looks like another one
  email: z
    .string()
    .trim()
    .max(320, "Use 320 characters or fewer")
    .regex(/^[!-~]*$/, "Type the email address with plain letters, numbers and symbols only")
    .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "Type a whole email address, like name@example.com"),
  reason: z.string().trim().min(1, "Say why, in a few words").max(500, "Use 500 characters or fewer").refine((t) => !CONTROL_BUT_LINES.test(t), NO_CONTROL),
});

/**
 * Replace signer (Task 87, EN175): the sender, an owner or an admin gives a place that has not signed to another person (signing_replace_signer
 * with the member's session: CR007 for other staff, SG005 once signed or stopped, SG014 a partner's own document, SG015 someone already on
 * it, SG011 a team member's address). The place in the order is kept. When it was the signer whose turn it is, their link died at once and
 * the server issues the new person's link and emails it, as Send again does; a signer still waiting gets theirs when their turn comes.
 * `emailed` is null for a waiting signer.
 */
export async function replaceSigner(input: { client_id: number; signer_id: number; name: string; email: string; reason: string }): Promise<ActionResult<{ emailed: boolean | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(replaceSchema, input);
    await refuseDemo(supabase, data.client_id); // SEC-1: a typed demo client emails no one
    const client = await memberClient(supabase, data.client_id);
    const db = scopedDb(createAdminSupabase(), data.client_id);
    const { data: signer, error: signerError } = await supabase.from("signing_signers").select("request_id").eq("id", data.signer_id).eq("client_id", data.client_id).maybeSingle();
    if (signerError) throw dbFailure(signerError, "read the signer");
    if (!signer) throw fail("This signer was not found.");
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const { data: done, error } = await supabase.rpc("signing_replace_signer", {
      p_client_id: data.client_id,
      p_signer_id: data.signer_id,
      p_name: data.name,
      p_email: data.email,
      p_reason: data.reason,
    });
    if (error?.code === "CR007") throw fail("Only the sender, an owner or an admin can replace a signer.");
    if (error?.code === "SG011") throw fail("That address belongs to a team member, who signs from their own link. Void this one and send it again with them as a signer.");
    if (error) throw dbFailure(error, "replace the signer");
    const replaced = done as { current: boolean; expires_at?: string };
    if (!replaced.current) return { ok: true, data: { emailed: null as boolean | null } };
    // at least a day (signing_issue_token's floor), as a reminder near the end of a link
    const expiresAt = new Date(Math.max(Date.parse(replaced.expires_at ?? ""), Date.now() + DAY + 60_000) || Date.now() + DAY + 60_000).toISOString();
    return { ok: true, data: { emailed: await emailLink(db, signer.request_id, expiresAt, client, false, data.signer_id) } };
  });
}

const inPersonSchema = z.object({ client_id: recordId(), signer_id: recordId() });

/**
 * In-person signing (Task 85a): the member hosts the signer whose turn it is on their own device (signing_in_person_start with the member's
 * session records them as host; SG009 out of turn; SG011 for a team member signer). The server then issues the one-use link, valid 15
 * minutes [A]; the address to open in a new tab is returned once and never logged.
 */
export async function startInPerson(input: { client_id: number; signer_id: number }): Promise<ActionResult<{ path: string; expires_at: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(inPersonSchema, input);
    await memberClient(supabase, data.client_id);
    const { data: until, error } = await supabase.rpc("signing_in_person_start", { p_client_id: data.client_id, p_signer_id: data.signer_id });
    if (error || !until) throw dbFailure(error ?? {}, "start signing in person");
    let path: string;
    try {
      path = await issueInPersonLink(scopedDb(createAdminSupabase(), data.client_id), data.signer_id, userId);
    } catch {
      throw fail("The signing page could not be made, so in-person signing was stopped. Try again.");
    }
    return { ok: true, data: { path, expires_at: until } };
  });
}

// ---------------------------------------------------------------- fields and templates (Task 85b)

const TEMPLATE_GONE = "This template was archived or no longer exists. Choose another one.";
const PREFILL_MISSING =
  "This document fills in values from the record (the contact, the deal, the business) that the record does not have. Add them to the record first (a deal's values need a send from that deal), or take those values out of the template.";
const TEMPLATE_CHANGED = "This template's document changed since it was saved. Ask an owner or admin to save the template again.";

// The database's refusals of a send, in words (the codes CODE_MESSAGES has words for go through dbFailure).
function sendRefused(error: { code?: string; message?: string }) {
  const said = error.message ?? "";
  if (error.code === "22023" && /deal/.test(said)) return fail("Choose one of this contact's deals.");
  // Task 85a fix round 1: a team member entered by name and email (I1), a person twice (M3)
  if (error.code === "SG011") return fail("Choose them as a team member: a team member signs from their own email link.");
  if (error.code === "22023" && /once/.test(said)) return fail("Each person signs once. Remove the second one.");
  if (error.code === "22023" && /template/.test(said)) return fail(TEMPLATE_GONE);
  if (error.code === "22023" && /email address/.test(said)) return fail("Type each signer's email address with plain letters, numbers and symbols only.");
  if (error.code === "22023" && /prefilled/.test(said)) return fail(PREFILL_MISSING);
  return dbFailure(error, "send the document");
}

// Every field on a page of the document and for one of its signers; a signature field for each signer (SG010).
function checkFields(fields: Field[], pages: number, signers: number) {
  if (fields.some((f) => f.page > pages)) throw fail(`Put each field on a page of the document (it has ${pages} ${pages === 1 ? "page" : "pages"}).`);
  if (fields.some((f) => f.signer_position > signers)) throw fail("Choose one of the signers for each field.");
  if (signersWithoutSignature(fields, signers).length > 0) throw fail(message("SG010"));
}

// Review M5 (Task 84a): prove now that the signed copy can be made from this file, with its fields, not when the signer presses Sign.
async function dryRun(bytes: Uint8Array, title: string, client: { name: string; timezone: string }, fields: Field[]) {
  const sample: StampField[] = fields.map((f) => ({ ...f, signerPosition: f.signer_position, value: f.kind === "checkbox" ? "yes" : "Sample", filledAt: new Date() }));
  try {
    await stampSigned({
      original: bytes,
      title,
      business: client.name,
      timeZone: client.timezone,
      originalSha256: "0".repeat(64),
      requestRef: "0",
      signers: [
        { position: 1, role: "Signer", name: "Signer", email: "signer@example.com", method: "typed", signedAt: new Date(), opened: null, consent: { version: 1, sha256: "0".repeat(64) }, events: [] },
      ],
      fields: sample,
    }, readCjkFont);
  } catch {
    throw fail(UNPREPARED);
  }
  // ES-2a fix round 1 (items 6, 10, 1b) and fix round 2: the floors and the options, the editor saying the same before saving (boxes.ts)
  const problem = await boxProblem(bytes, fields);
  if (problem) throw fail(problem);
}

// The values the fields fill in from the record (PREFILL_KEYS, I19), read with the member's session and resolved by the placeholders' own
// resolvers, only to name a required one with no value before sending. The database reads and masks the values itself (fix round 1, I4):
// nothing here is passed to it.
async function checkPrefill(
  supabase: Supabase,
  client: { id: number; name: string; timezone: string },
  contactId: number,
  opportunityId: number | null,
  fields: readonly { prefill?: string | null; required: boolean }[],
) {
  const [contact, deal, location] = await Promise.all([
    supabase.from("contacts").select("first_name, last_name, email").eq("id", contactId).eq("client_id", client.id).maybeSingle(),
    opportunityId === null ? null : supabase.from("opportunities").select("name, value_cents").eq("id", opportunityId).eq("client_id", client.id).maybeSingle(),
    supabase.from("locations").select("phone, address").eq("client_id", client.id).order("id").limit(1).maybeSingle(),
  ]);
  for (const read of [contact, deal, location]) if (read?.error) throw dbFailure(read.error, "read the values to fill in");
  const ctx: PlaceholderContext = {
    client: { name: client.name, timezone: client.timezone, booking_url: null, review_url: null },
    location: location.data ?? null,
    contact: contact.data,
    opportunity: deal?.data ?? null,
    appointment: null,
    invoice: null,
    owner: null,
    drafts: {},
    event: {},
    vars: {},
  };
  const values = prefillValues(fields, ctx);
  const missing = missingPrefill(fields, values);
  if (missing.length > 0) {
    // fix round 1 (I2): a written template's values cannot be made optional, so the words name the two fixes that always work
    const one = missing.length === 1;
    const names = missing.map((key) => PLACEHOLDERS[key]?.label.toLowerCase() ?? key).join(", ");
    throw fail(
      `This document fills in the ${names} from the record, and the record has none. Add ${one ? "it" : "them"} to the record first (a deal's values need a send from that deal), or take ${one ? "that value" : "those values"} out of the template.`,
    );
  }
}

const LOGO_WORDS = "Choose a PNG or JPG logo of 200 KB or less";
const UNREADABLE_LOGO = "This logo could not be read. Choose another PNG or JPG.";
// Task 88: the logo as the editor sends it, a PNG in base64 (at most MAX_LOGO_BYTES once decoded)
const logoSchema = z.base64(LOGO_WORDS).max(Math.ceil(MAX_LOGO_BYTES / 3) * 4, LOGO_WORDS).nullish();
const titleSchema = z.string().trim().min(1, "Give the document a title").max(200, "Use 200 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL);

const templateSchema = z
  .object({
    client_id: recordId(),
    template_id: recordId().nullable(),
    name: z.string().trim().min(1, "Give the template a name").max(120, "Use 120 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL),
    title: titleSchema,
    // an uploaded PDF and the fields placed on it, or (Task 88) a document written in the app, whose signing boxes are its fields
    document_id: recordId(message("SG002")).optional(),
    content: writtenSchema.optional(),
    logo: logoSchema,
    roles: rolesSchema,
    expires_in_days: z.int("Use 1 to 60 days").min(1, "Use 1 to 60 days").max(60, "Use 1 to 60 days"),
    remind_every_days: z.int("Use 0 to 14 days").min(0, "Use 0 to 14 days").max(14, "Use 0 to 14 days"),
    fields: fieldsSchema.min(1, "Place a signature field for each signer").optional(),
    not_excluded: z.boolean(),
    // Task ES-2b (item 2): the revision the editor started from (it saves as you go); a save since in another tab or by someone else refuses
    revision: z.int().min(1).optional(),
  })
  .refine((v) => (v.content === undefined) === (v.document_id !== undefined && v.fields !== undefined), { path: ["document_id"], message: message("SG002") });

// The words a written document holds (its text and box labels), for the funding copy rules.
const writtenWords = (doc: WrittenDocument) =>
  doc.blocks.flatMap((b) => ("lines" in b ? b.lines.map((line) => line.map((r) => ("text" in r ? r.text : "")).join("")) : b.type === "field" ? [b.label ?? ""] : [])).join("\n");

// The logo's bytes: a PNG of at most 200 KB and 1200 x 400 pixels (as a drawn signature), else refused in words.
function logoBytes(logo: string | null | undefined): Uint8Array | null {
  if (!logo) return null;
  const bytes = new Uint8Array(Buffer.from(logo, "base64"));
  if (bytes.length > MAX_LOGO_BYTES || !checkPng(bytes)) throw fail(LOGO_WORDS);
  return bytes;
}

// Task 88: a written document as a PDF and its fields (fieldsSchema's own checks), or its refusal in words.
async function compose(content: WrittenDocument, title: string, business: string, roles: string[], logo: Uint8Array | null) {
  let composed: Awaited<ReturnType<typeof composePdf>>;
  try {
    composed = await composePdf(content, { title, business, roles, logo });
  } catch (caught) {
    if (caught instanceof RangeError) throw fail(message("SG007"));
    if (caught instanceof Error && caught.message === "LOGO") throw fail(UNREADABLE_LOGO);
    throw caught;
  }
  const fields = fieldsSchema.safeParse(composed.fields);
  if (!fields.success) throw fail(fields.error.issues[0]?.message ?? UNPREPARED);
  return { bytes: composed.bytes, fields: fields.data, pages: composed.pages };
}

/**
 * Saves a template (owners and admins): a stored contract PDF of the client, who signs it in order, and the fields each fills, placed on its
 * pages. The PDF is read once here (signing_document_key, logged), checked and hashed, and a signed copy with every field is proven possible;
 * then signing_template_save writes the template and its fields in one transaction (audited, M18). A funding client's template names pass
 * clientCopyProblem (EF7).
 */
export async function saveSigningTemplate(input: z.input<typeof templateSchema>): Promise<ActionResult<{ template_id: number; revision: number | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(templateSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const client = await memberClient(supabase, data.client_id);
    if (!data.not_excluded) throw fail(message("SG006"));
    if (isStatusOnly(client.pack_key) && (clientCopyProblem(data.title) || clientCopyProblem(data.name) || (data.content && clientCopyProblem(writtenWords(data.content))))) {
      throw fail(COPY_RULES);
    }
    const admin = createAdminSupabase();
    let bytes: Uint8Array;
    let fields: Field[];
    const logo = data.content ? logoBytes(data.logo) : null;
    if (data.content) {
      // Task 88: rendered here, on the server, then checked as any upload before it is stored
      const roles = [...data.roles].sort((a, b) => a.position - b.position).map((r) => r.role);
      ({ bytes, fields } = await compose(data.content, data.title, client.name, roles, logo));
    } else {
      fields = data.fields!;
      try {
        bytes = await readSealed(scopedDb(admin, data.client_id), admin, data.document_id!, userId);
      } catch (caught) {
        if ((caught as { code?: unknown }).code === "SG002") throw fail(message("SG002"));
        throw caught;
      }
    }
    const checked = await checkPdf(bytes);
    if ("error" in checked) throw fail(checked.active ? ACTIVE : checked.markup ? MARKUP : message("SG007"));
    checkFields(fields, checked.pages, data.roles.length);
    await dryRun(bytes, data.title, client, fields);
    // a written document is stored as the template's contract, unless it is the very file the template already has (same version)
    let documentId = data.document_id!;
    let stored: number | null = null; // a file stored for this save only (fix round 1, I3: removed if the save is refused)
    if (data.content) {
      const same = data.template_id ? await currentFile(supabase, data.client_id, data.template_id, sha256Hex(bytes)) : null;
      // a template's file belongs to no contact or deal (the generated type cannot say a bigint argument may be null)
      if (same === null) stored = await storeText(supabase, admin, { client_id: data.client_id, contact_id: null as unknown as number, opportunity_id: null }, bytes);
      documentId = same ?? stored!;
    }
    const { data: id, error } = await supabase.rpc("signing_template_save", {
      p_client_id: data.client_id,
      p_template_id: data.template_id as number, // null makes a new one (the generated type cannot say a bigint argument may be null)
      p_name: data.name,
      p_title: data.title,
      p_document_id: documentId,
      p_original_sha256: bytea(sha256Hex(bytes)),
      p_page_count: checked.pages,
      p_roles: data.roles,
      p_expires_in_days: data.expires_in_days,
      p_remind_every_days: data.remind_every_days,
      p_fields: fields,
      p_not_excluded: data.not_excluded,
      // Task 88: the written content and its logo, or none (an uploaded PDF: any written content is removed)
      ...(data.content && { p_content: data.content as Json, ...(logo && { p_logo: bytea(logo) }) }),
      ...(data.template_id !== null && data.revision !== undefined && { p_revision: data.revision }),
    });
    if ((error || id === null) && stored !== null) await removeStored(scopedDb(admin, data.client_id), admin, stored);
    if (error?.code === "42501") throw fail(data.template_id ? TEMPLATE_GONE : "Only owners and admins can save templates.");
    // ES-2b: saved since in another tab or by someone else: nothing here was written, and the editor stops saving as you go
    if (error?.code === "SG022") throw new ActionError({ ok: false, error: message("SG022"), fieldErrors: { revision: message("SG022") } });
    if (error || id === null) throw dbFailure(error ?? {}, "save the template");
    // the revision now: a new template is 1; a save from a named revision made the next one (the row's lock held it); else not known here
    return { ok: true, data: { template_id: id, revision: data.template_id === null ? 1 : data.revision !== undefined ? data.revision + 1 : null } };
  });
}

const fromRequestSchema = z.object({
  client_id: recordId(),
  request_id: recordId(),
  name: z.string().trim().min(1, "Give the template a name").max(120, "Use 120 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL),
  not_excluded: z.boolean(),
  // fix round 1 (M1): the email of each signer kept by name and email that the person ticked
  fixed_signers: z.array(z.string().max(320)).max(MAX_SIGNERS).default([]),
});
const FUNDING_TEMPLATE = "The funding application and the fee agreement are made from their own forms each time, so they are not saved as templates.";
const NO_FIELDS = "This document has no fields placed on its pages, so it cannot be a template as it is. Make a new template from it in Templates and place the fields there.";

/**
 * Task ES-2b (item 5): Save as template from a sent request (owners and admins): its document (copied into a new contract file of the
 * template's own, so the request's file and its retention stay the request's), its fields, its signers' roles and who each is (the contact
 * it is sent to, a team member, or a name and email), their signing groups, its link days and reminders. The save is a template save like
 * any other (saveSigningTemplate): the PDF is checked again and every box against the same floors and options; if it is refused, the copy
 * is removed. The template's id. Fix round 1 (M1): each signer kept by name and email (neither the contact nor a team member) is asked to
 * sign every document sent from it, so each must be ticked in the form (`fixed_signers`, their emails), else nothing is saved.
 */
export async function saveRequestAsTemplate(input: z.input<typeof fromRequestSchema>): Promise<ActionResult<{ template_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(fromRequestSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    if (!data.not_excluded) throw fail(message("SG006"));
    const { data: request, error } = await supabase
      .from("signing_requests")
      .select(
        "title, purpose, contact_id, original_document_id, expires_in_days, remind_every_days, signing_signers(position, signing_group, role, contact_id, user_id, name, email), signing_fields(signer_position, kind, page, x, y, w, h, required, label, prefill, options)",
      )
      .eq("id", data.request_id)
      .eq("client_id", data.client_id)
      .maybeSingle();
    if (error) throw dbFailure(error, "read the document");
    if (!request) throw fail("This document was not found.");
    if (request.purpose) throw fail(FUNDING_TEMPLATE);
    if (request.signing_fields.length === 0) throw fail(NO_FIELDS);
    const signers = [...request.signing_signers].sort((a, b) => a.position - b.position);
    const ticked = new Set(data.fixed_signers.map((e) => e.trim().toLowerCase()));
    if (signers.some((s) => keptByName(s, request.contact_id) && !ticked.has((s.email ?? "").trim().toLowerCase()))) throw fail(FIXED_SIGNERS);
    const grouped = new Set(signers.map((s) => s.signing_group)).size < signers.length;
    const roles = signers.map((s) => ({
      position: s.position,
      role: s.role?.trim() || `Signer ${s.position}`,
      signer:
        s.contact_id !== null && s.contact_id === request.contact_id ? ("contact" as const)
        : s.user_id ? { user_id: s.user_id }
        : { name: s.name?.trim() || s.email || "", email: s.email ?? "" },
      ...(grouped && { group: s.signing_group }),
    }));
    const admin = createAdminSupabase();
    const db = scopedDb(admin, data.client_id);
    let bytes: Uint8Array;
    try {
      bytes = await readSealed(db, admin, request.original_document_id, userId);
    } catch (caught) {
      if ((caught as { code?: unknown }).code === "SG002") throw fail(message("SG002"));
      throw caught;
    }
    // the template's own copy of the file: no contact or deal (the generated type cannot say a bigint argument may be null)
    const copy = await storeText(supabase, admin, { client_id: data.client_id, contact_id: null as unknown as number, opportunity_id: null }, bytes);
    const saved = await saveSigningTemplate({
      client_id: data.client_id,
      template_id: null,
      name: data.name,
      title: request.title,
      document_id: copy,
      roles,
      expires_in_days: request.expires_in_days,
      remind_every_days: request.remind_every_days,
      fields: request.signing_fields.map((f) => ({ ...f, x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h), options: f.options as string[] | null, prefill: f.prefill as (typeof PREFILL_KEYS)[number] | null, kind: f.kind as FieldKind })),
      not_excluded: true,
    });
    if (!saved.ok) {
      await removeStored(db, admin, copy);
      return saved;
    }
    return { ok: true, data: { template_id: saved.data.template_id } };
  });
}

// The template's document id when its stored hash is `sha256` (a written document saved again unchanged keeps its file and version).
async function currentFile(supabase: Supabase, clientId: number, templateId: number, sha256: string): Promise<number | null> {
  const { data, error } = await supabase.from("signing_templates").select("document_id, original_sha256").eq("id", templateId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the template");
  return data && data.original_sha256.replace(/^\\x/, "") === sha256 ? data.document_id : null;
}

const previewSchema = z.object({
  client_id: recordId(),
  title: titleSchema,
  roles: z.array(z.string().trim().max(60).refine((t) => !CONTROL.test(t), NO_CONTROL)).min(1).max(MAX_SIGNERS),
  content: writtenSchema,
  logo: logoSchema,
});

/**
 * The page-size preview of a written document (Task 88; owners and admins, as the template editor): the PDF exactly as Save would render
 * it, in base64, and its fields (signing boxes and values) to outline on its pages. Nothing is stored.
 */
export async function previewWrittenDocument(input: z.input<typeof previewSchema>): Promise<ActionResult<{ pdf: string; fields: Field[] }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(previewSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const client = await memberClient(supabase, data.client_id);
    const composed = await compose(data.content, data.title, client.name, data.roles, logoBytes(data.logo));
    return { ok: true, data: { pdf: Buffer.from(composed.bytes).toString("base64"), fields: composed.fields } };
  });
}

const archiveSchema = z.object({ client_id: recordId(), template_id: recordId() });

/** Archives a template (owners and admins): it is no longer offered or sent, and a workflow step that names it fails with words. */
export async function archiveSigningTemplate(input: { client_id: number; template_id: number }): Promise<ActionResult<{ archived: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(archiveSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: rows, error } = await supabase
      .from("signing_templates")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", data.template_id)
      .eq("client_id", data.client_id)
      .is("archived_at", null)
      .select("id");
    if (error) throw dbFailure(error, "archive the template");
    return { ok: true, data: { archived: (rows ?? []).length > 0 } };
  });
}

// The template's file as it was when it was saved (signing_document_key: a live template's document, logged), else TEMPLATE_CHANGED (M8).
// fix round 2 (N3): and its boxes against today's floors and options (boxProblem), so a template saved before them makes no new request; the
// words name the template to open and save again (the editor and template save then say which box)
async function checkTemplateFile(
  db: ReturnType<typeof scopedDb>,
  admin: ReturnType<typeof createAdminSupabase>,
  template: { name: string; document_id: number; original_sha256: string; signing_fields: CheckedBox[] },
  userId: string,
) {
  let bytes: Uint8Array;
  try {
    bytes = await readSealed(db, admin, template.document_id, userId);
  } catch (caught) {
    if ((caught as { code?: unknown }).code === "SG002") throw fail(message("SG002"));
    throw caught;
  }
  if (sha256Hex(bytes) !== template.original_sha256.replace(/^\\x/, "")) throw fail(TEMPLATE_CHANGED);
  const problem = await boxProblem(bytes, template.signing_fields);
  if (problem) throw fail(resaveWords(problem, template.name));
}

const fromTemplateSchema = z.object({
  client_id: recordId(),
  template_id: recordId("Choose a template"),
  contact_id: recordId("Choose a contact"),
  opportunity_id: recordId().nullable(),
  copies: copiesSchema.optional(), // Task ES-2a (item 10)
  identity_all: z.enum(["none", "email_code"]).optional(), // Task ES-2a (item 8): every signer's check (an access code is per person)
  identity: identitySchema.optional(), // ES-2a fix round 1 (item 17): each template signer's own check, an access code included
});

/**
 * Sends a template to a contact (any member who reaches the client): its document (read again and checked against the template's hash, fix
 * round 1 M8), signers and fields, the values filled in from the record (read by the database, I4), its link days and reminders. The
 * template's saver confirmed the exclusions (SG006). Then the server issues the first signer's link and emails it, as a one-off send does.
 */
export async function sendFromTemplate(input: {
  client_id: number;
  template_id: number;
  contact_id: number;
  opportunity_id: number | null;
  copies?: Copies;
  identity_all?: "none" | "email_code";
  identity?: { position: number; check: IdentityCheck; code?: string }[];
}): Promise<ActionResult<{ request_id: number; emailed: boolean; copied: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(fromTemplateSchema, input);
    const client = await memberClient(supabase, data.client_id);
    await refuseDemo(supabase, data.client_id);
    const admin = createAdminSupabase();
    const db = scopedDb(admin, data.client_id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const { data: template, error: templateError } = await supabase
      .from("signing_templates")
      .select("name, expires_in_days, document_id, original_sha256, roles, signing_fields(kind, page, w, h, label, options, prefill, required)")
      .eq("id", data.template_id)
      .eq("client_id", data.client_id)
      .is("archived_at", null)
      .maybeSingle();
    if (templateError) throw dbFailure(templateError, "read the template");
    if (!template) throw fail(TEMPLATE_GONE);
    await checkPrefill(supabase, client, data.contact_id, data.opportunity_id, template.signing_fields);
    await checkTemplateFile(db, admin, template, userId);
    if (data.copies?.length) {
      const roles = rolesSchema.safeParse(template.roles);
      const { data: contact, error: contactError } = await supabase.from("contacts").select("email").eq("id", data.contact_id).eq("client_id", data.client_id).maybeSingle();
      if (contactError) throw dbFailure(contactError, "read the contact");
      const contactEmail = contact?.email?.trim().toLowerCase() ?? "";
      refuseSignerCopies(data.copies, (roles.success ? roles.data : []).flatMap((r) => (r.signer === "contact" ? [contactEmail] : "email" in r.signer ? [r.signer.email.trim().toLowerCase()] : [])));
    }
    // ES-2a fix round 1 (item 17): a check for a signer the template has, each at most once (the one-off send's rule)
    const parsedRoles = rolesSchema.safeParse(template.roles);
    const positions = (parsedRoles.success ? parsedRoles.data : [{ position: 1 }]).map((r) => r.position);
    const chosen = (data.identity ?? []).map((e) => e.position);
    if (chosen.some((p) => !positions.includes(p)) || new Set(chosen).size !== chosen.length) throw fail("Choose one identity check for each signer of the template.");
    // a minute over the chosen days, as a one-off send
    const expiresAt = new Date(Date.now() + template.expires_in_days * DAY + 60_000).toISOString();
    const { data: requestId, error } = await supabase.rpc("signing_create_from_template", {
      p_client_id: data.client_id,
      p_template_id: data.template_id,
      p_contact_id: data.contact_id,
      p_opportunity_id: data.opportunity_id as number,
      p_expires_at: expiresAt,
      p_remind_every_days: null as unknown as number, // the template's
      p_not_excluded: true, // confirmed when the template was saved
    });
    if (error || requestId === null) throw sendRefused(error ?? {});
    if (data.identity) await setIdentity(supabase, data.client_id, requestId, data.identity);
    else if (data.identity_all === "email_code") {
      await setIdentity(supabase, data.client_id, requestId, positions.map((position) => ({ position, check: "email_code" as const })));
    }
    const copied = await addCopies(supabase, data.client_id, requestId, data.copies);
    const emailed = await emailLink(db, requestId, expiresAt, client, false);
    return { ok: true, data: { request_id: requestId, emailed, copied } };
  });
}

// ---------------------------------------------------------------- the partner program's documents (Task 94c; spec §10)

const partnerDocumentSchema = z.object({ client_id: recordId(), partner_id: recordId(), kind: z.enum(DOCUMENT_KINDS, { error: "Choose the agreement or the W-9" }) });

/**
 * Sends a partner their agreement or W-9 (owners and admins): the program's template, checked as any template send, then
 * partner_document_send (the partner's contact, found or made; signing_create_from_template; audited), then the server issues the link and
 * emails it. PD002 paused, PD003 no template chosen, PD004 one still open.
 */
export async function sendPartnerDocument(input: { client_id: number; partner_id: number; kind: DocumentKind }): Promise<ActionResult<{ request_id: number; emailed: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(partnerDocumentSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const client = await memberClient(supabase, data.client_id);
    const admin = createAdminSupabase();
    const db = scopedDb(admin, data.client_id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const [{ data: program, error: programError }, { data: partner, error: partnerError }] = await Promise.all([
      supabase.from("partner_programs").select("agreement_template_id, w9_template_id, unpaid_agreement_template_id").eq("client_id", data.client_id).maybeSingle(),
      supabase.from("partners").select("earns_commission").eq("client_id", data.client_id).eq("id", data.partner_id).maybeSingle(),
    ]);
    if (programError) throw dbFailure(programError, "read the partner program");
    if (partnerError) throw dbFailure(partnerError, "read the partner");
    if (!partner) throw fail("This partner was not found.");
    if (data.kind === "w9" && !partner.earns_commission) throw fail(message("PD009"));
    // fix round 2 (R1): the template partner_document_send will use, so its own file is the one checked and its link days apply
    const templateId = neededTemplate(data.kind, partner.earns_commission, program);
    if (!templateId) throw fail(message("PD003"));
    const { data: template, error: templateError } = await supabase
      .from("signing_templates")
      .select("name, expires_in_days, document_id, original_sha256, signing_fields(kind, page, w, h, label, options)")
      .eq("id", templateId)
      .eq("client_id", data.client_id)
      .is("archived_at", null)
      .maybeSingle();
    if (templateError) throw dbFailure(templateError, "read the template");
    if (!template) throw fail(TEMPLATE_GONE);
    await checkTemplateFile(db, admin, template, userId);
    const expiresAt = new Date(Date.now() + template.expires_in_days * DAY + 60_000).toISOString();
    const { data: requestId, error } = await supabase.rpc("partner_document_send", {
      p_client_id: data.client_id,
      p_partner_id: data.partner_id,
      p_kind: data.kind,
      p_expires_at: expiresAt,
    });
    if (error || requestId === null) throw sendRefused(error ?? {});
    const emailed = await emailLink(db, requestId, expiresAt, client, false);
    return { ok: true, data: { request_id: requestId, emailed } };
  });
}

const starterSchema = z.object({ client_id: recordId() });

/**
 * "Add the starter documents" (owners and admins): Trifecta's starter partner agreement, its version without pay (EN212) and W-9 (placeholders for the client's lawyer to
 * review) become the client's templates, through the same path as a typed document and a saved template, and the program's choice.
 * Task 92 C46: only a slot with no live template gets a starter, and each is chosen as soon as it is made, so a second press adds nothing
 * and a failure part way leaves no template unchosen (the next press fills the rest).
 * ponytail: two presses at the same moment can both fill an empty slot; the button is disabled while it works.
 */
export async function addPartnerStarterDocuments(input: { client_id: number }): Promise<ActionResult<Record<StarterKind, number> & { added: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(starterSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: program, error: programError } = await supabase
      .from("partner_programs")
      .select("name, agreement_template_id, w9_template_id, unpaid_agreement_template_id")
      .eq("client_id", data.client_id)
      .maybeSingle();
    if (programError) throw dbFailure(programError, "read the partner program");
    if (!program) throw fail(message("PD001"));
    const chosen = [program.agreement_template_id, program.unpaid_agreement_template_id, program.w9_template_id].filter((id): id is number => id !== null);
    const { data: live, error: liveError } = await supabase.from("signing_templates").select("id").eq("client_id", data.client_id).in("id", chosen).is("archived_at", null);
    if (liveError) throw dbFailure(liveError, "read the templates");
    const isLive = (id: number | null) => (id !== null && live.some((t) => t.id === id) ? id : null);
    const ids: Record<StarterKind, number | null> = {
      agreement: isLive(program.agreement_template_id),
      unpaid_agreement: isLive(program.unpaid_agreement_template_id),
      w9: isLive(program.w9_template_id),
    };
    const admin = createAdminSupabase();
    let added = 0; // Task 92-7: the message says when nothing was added
    for (const kind of STARTER_KINDS) {
      if (ids[kind] !== null) continue;
      const doc = await starterDocument(kind, program.name);
      // a template's file belongs to no contact or deal (the generated type cannot say a bigint argument may be null)
      const documentId = await storeText(supabase, admin, { client_id: data.client_id, contact_id: null as unknown as number, opportunity_id: null }, doc.bytes);
      const saved = await saveSigningTemplate({
        client_id: data.client_id,
        template_id: null,
        name: doc.name,
        title: doc.title,
        document_id: documentId,
        roles: [{ position: 1, role: "Partner", signer: "contact" }],
        expires_in_days: 30,
        remind_every_days: 3,
        fields: doc.fields,
        not_excluded: true, // a partner agreement and a W-9 are not documents the e-sign exclusions name
      });
      if (!saved.ok) return saved;
      ids[kind] = saved.data.template_id;
      added++;
      const { error } = await supabase.rpc("partner_documents_save", {
        p_client_id: data.client_id,
        p_agreement_template_id: ids.agreement as number,
        p_w9_template_id: ids.w9 as number,
        p_unpaid_agreement_template_id: ids.unpaid_agreement as number,
      });
      if (error) throw dbFailure(error, "choose the partner documents");
    }
    return { ok: true, data: { agreement: ids.agreement!, unpaid_agreement: ids.unpaid_agreement!, w9: ids.w9!, added } };
  });
}

// ---------------------------------------------------------------- bulk send (Task 87, EN175)

const BULK_MAX = 500; // [A] signing_bulk_sends.total
const LABEL_MAX = 100; // signing_bulk_sends.selection_label

// Picked contacts, a saved list, or everyone who matches contact conditions (the contact list's own rules). It travels in the request
// body only, never in an address.
const bulkShapes = z.union([
  z.strictObject({ segment_id: recordId("Choose a saved list") }),
  z.strictObject({ filter: segmentFilterSchema }),
  z.strictObject({ ids: z.array(recordId("Choose a contact")).min(1, "Pick at least one contact").max(BULK_MAX, message("SG017")) }),
]);
// The ids cap is checked first, on the length alone, under selection.ids (the form's key): zod 4.6.7 (GHSA-mrhx-c7xc-m3w5) stops an
// over-long array before its items, and a plain union whose options all stop says only "Invalid input" (EN385). The union never reads
// more than BULK_MAX ids.
const bulkSelection = z
  .unknown()
  .refine((value) => !(isRecord(value) && Array.isArray(value.ids) && value.ids.length > BULK_MAX), { message: message("SG017"), path: ["ids"] })
  .pipe(bulkShapes);
export type BulkSendSelection = z.input<typeof bulkShapes>;
// a workflow's sending hours (Task 81): weekdays 0 (Sunday) to 6, from start up to end, in each contact's zone
const sendWindow = z
  .strictObject({
    weekdays: z.array(z.int().min(0).max(6)).min(1, "Choose at least one day to send on").max(7),
    start: z.string().regex(TIME_OF_DAY, "Choose a start time"),
    end: z.string().regex(TIME_OF_DAY, "Choose an end time"),
  })
  .refine((w) => w.end > w.start, { error: "Choose an end time after the start time", path: ["end"] });
export type BulkSendWindow = z.input<typeof sendWindow>;
export type BulkSendPreview = { total: number; no_email: number; duplicates: number; skipped: { id: number; name: string; reason: "NO_EMAIL" | "DUPLICATE" }[] };

// The words the progress page shows for a selection: the saved list's name, the conditions in words, or how many were picked. An SSN or a
// card number in a condition is removed; at most 100 characters.
async function bulkLabel(supabase: Supabase, clientId: number, selection: z.output<typeof bulkSelection>): Promise<string> {
  const clip = (text: string) => {
    const chars = Array.from(stripSensitive(text.trim()).text);
    return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join("")}…` : chars.join("");
  };
  if ("segment_id" in selection) {
    const { data, error } = await supabase.from("segments").select("name").eq("client_id", clientId).eq("id", selection.segment_id).maybeSingle();
    if (error) throw dbFailure(error, "load the saved list");
    if (!data) throw fail("That saved list no longer exists.");
    return clip(`Saved list: ${data.name}`) || "A saved list";
  }
  if ("filter" in selection) {
    const { data, error } = await supabase.from("field_definitions").select("key, label").eq("client_id", clientId).eq("object", "contact");
    if (error) throw dbFailure(error, "load the custom fields");
    return clip(`Everyone who matches: ${describeFilter(selection.filter, new Map((data ?? []).map((f) => [f.key, f.label])))}`);
  }
  return `${selection.ids.length} picked ${selection.ids.length === 1 ? "contact" : "contacts"}`;
}

const bulkPreviewSchema = z.object({ client_id: recordId(), template_id: recordId("Choose a template"), selection: bulkSelection });

/** Who a bulk send would reach (any member who reaches the client): how many, who has no email and who already has this template open. */
export async function previewBulkSend(input: { client_id: number; template_id: number; selection: BulkSendSelection }): Promise<ActionResult<BulkSendPreview>> {
  return attempt(async () => {
    const { data, supabase } = await begin(bulkPreviewSchema, input);
    const { data: rows, error } = await supabase.rpc("signing_bulk_preview", { p_client_id: data.client_id, p_template_id: data.template_id, p_selection: data.selection as Json });
    if (error?.code === "22023" && /template/.test(error.message)) throw fail(TEMPLATE_GONE);
    if (error) throw dbFailure(error, "count the contacts");
    const row = rows?.[0];
    if (!row) throw fail("Could not count the contacts. Please try again.");
    return { ok: true, data: { total: row.total, no_email: row.no_email, duplicates: row.duplicates, skipped: row.skipped as BulkSendPreview["skipped"] } };
  });
}

const bulkStartSchema = bulkPreviewSchema.extend({ send_window: sendWindow.nullable() });

/**
 * Starts a bulk send (owners and admins): the template's file is checked against its hash once, then signing_bulk_create takes a snapshot
 * of the selection (at most 500 [A]: SG017; none: SG018; a template without the contact as a signer: SG019), and the engine sends the
 * items from the next tick (a short one now). Each request goes through the send's hours and the send gate.
 */
export async function startBulkSend(input: { client_id: number; template_id: number; selection: BulkSendSelection; send_window: BulkSendWindow | null }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(bulkStartSchema, input);
    await refuseDemo(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    await memberClient(supabase, data.client_id);
    const admin = createAdminSupabase();
    const db = scopedDb(admin, data.client_id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const { data: template, error: templateError } = await supabase
      .from("signing_templates")
      .select("name, document_id, original_sha256, signing_fields(kind, page, w, h, label, options)")
      .eq("id", data.template_id)
      .eq("client_id", data.client_id)
      .is("archived_at", null)
      .maybeSingle();
    if (templateError) throw dbFailure(templateError, "read the template");
    if (!template) throw fail(TEMPLATE_GONE);
    await checkTemplateFile(db, admin, template, userId);
    const selection = "ids" in data.selection ? { ids: [...new Set(data.selection.ids)] } : data.selection;
    const { data: id, error } = await supabase.rpc("signing_bulk_create", {
      p_client_id: data.client_id,
      p_template_id: data.template_id,
      p_selection: selection as Json,
      p_selection_label: await bulkLabel(supabase, data.client_id, selection),
      p_send_window: data.send_window as unknown as Json, // null: any time (the generated type cannot say a jsonb argument may be null)
    });
    if (error?.code === "22023" && /template/.test(error.message)) throw fail(TEMPLATE_GONE);
    if (error) throw dbFailure(error, "start the bulk send");
    kickEngine();
    return { ok: true, data: { id } };
  });
}

const bulkPauseSchema = z.object({ client_id: recordId(), bulk_id: recordId(), paused: z.boolean() });

/** Pause or resume a bulk send (owners and admins): requests already made are not touched; Resume carries on where it stopped. */
export async function pauseBulkSend(input: { client_id: number; bulk_id: number; paused: boolean }): Promise<ActionResult<{ paused: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(bulkPauseSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("signing_bulk_pause", { p_client_id: data.client_id, p_bulk_id: data.bulk_id, p_paused: data.paused });
    if (error) throw dbFailure(error, data.paused ? "pause the bulk send" : "resume the bulk send");
    if (!data.paused) kickEngine();
    return { ok: true, data: { paused: data.paused } };
  });
}

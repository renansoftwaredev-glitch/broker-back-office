"use server";

import { z } from "zod";
import { APPLICATION_TITLE, type ApplicationRequestRow, type ApplicationState, applicationState } from "@/lib/funding/application-pdf";
import { composeApplication } from "@/lib/funding/application-server";
import { issueSigningLink } from "@/lib/signing/link";
import { businessEmail, sendSigningRequest, tellStopped } from "@/lib/signing/mail";
import { bytea, putSealed, removeStored } from "@/lib/signing/store";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";
import { attempt, begin, dbFailure, fail, recordId, refuseDemo, type Supabase } from "./common";
import type { ActionResult } from "./result";

// The funding application for staff (Task F1-2d, funding spec §12, bars e and f): send it to sign by email (the staff press is the
// approval), and the deal page's one read of where it stands. The member's own session decides what they reach (row-level security, then
// funding_application_send's own checks: signing_create's, never wider); the service role, through scopedDb, reads the answers, issues the
// signer's link (only the server ever sees a token) and sends signing's own email. The PDF's bytes never leave the server.

const DAY = 86_400_000;
const NO_SENDER = "Connect an email account first";
const NOT_OPEN = "Send the application from an open funding deal.";
// EN674 M2: an older one is voided through signing_void, which only its sender, an owner or an admin may do (CR007)
const OTHER_SENDER = "An earlier application sent by someone else is still waiting to be signed. Its sender, an owner or an admin can send this one.";
const dealSchema = z.object({ opportunity_id: recordId("Choose a deal") });

type Deal = { id: number; status: string; contact_id: number | null; clients: { id: number; name: string; pack_key: string | null; timezone: string } };

// The deal as the member sees it (row-level security): their access to it is the read itself.
async function memberDeal(supabase: Supabase, id: number): Promise<Deal> {
  const { data, error } = await supabase.from("opportunities").select("id, status, contact_id, clients!inner(id, name, pack_key, timezone)").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the deal");
  if (!data) throw fail("You do not have access to this deal. Sign in again with MFA and retry.");
  return data as unknown as Deal;
}

// The composed PDF through the vault's own upload (as storeText in ./signing.ts): the member begins it (a pending contract they uploaded,
// logged), the server seals it under its row and puts it in Storage, the member completes it.
async function storeApplication(supabase: Supabase, admin: ReturnType<typeof createAdminSupabase>, deal: Deal, bytes: Uint8Array): Promise<number> {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await supabase.rpc("vault_document_begin", {
    p_client_id: deal.clients.id,
    p_contact_id: deal.contact_id as number,
    p_opportunity_id: deal.id,
    p_class: "contract",
    p_mime: "application/pdf",
    p_size: bytes.length,
    p_wrapped_key: bytea(wrapped),
    p_kek_version: version,
  });
  const row = data?.[0];
  if (error || !row) throw error ? dbFailure(error, "save the application") : fail("Could not save the application. Please try again.");
  await putSealed(admin, row.storage_path, await seal(dataKey, bytes, documentContext(row.id, "contract")));
  const { error: completeError } = await supabase.rpc("vault_document_complete", { p_document_id: row.id });
  if (completeError) throw dbFailure(completeError, "save the application");
  return row.id;
}

// The signer's link (the server's own token, C1 of Task 84a) and signing's request email; `replaces` when it is the same request sent again
// (its earlier link stops working). Whether it went (a hold or block is recorded on the request, and the tick tries again).
async function emailLink(db: ScopedDb, requestId: number, expiresAt: string, client: Deal["clients"], replaces: boolean): Promise<boolean> {
  const { data, error } = await db.select("signing_signers", "id, name, email").eq("request_id", requestId).eq("position", 1).maybeSingle();
  if (error || !data) throw dbFailure(error ?? {}, "read the signer");
  const signer = data as { id: number; name: string | null; email: string };
  const token = await issueSigningLink(db, signer.id, expiresAt, signer.email);
  const mail = { clientId: client.id, signerId: signer.id, token, title: APPLICATION_TITLE, business: client.name, name: signer.name, expiresAt, timeZone: client.timezone, replaces };
  return (await sendSigningRequest(db, mail)).sent;
}

type Sent = { request_id: number | null; reused?: boolean; voided?: number[] };

/**
 * Send the application to sign (bar e): composed from the deal's current answers, signed by the deal's contact on signing's own link. Hash
 * first (EN674 M2): the same answers' unsigned request is sent again with a fresh link and nothing is stored; other answers store the PDF
 * and make a new request, and every older unsigned one is voided (signing_void) and its signer told (signing's cancelled email).
 */
export async function sendApplicationToSign(input: { opportunity_id: number }): Promise<ActionResult<{ request_id: number; emailed: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dealSchema, input);
    const deal = await memberDeal(supabase, data.opportunity_id);
    if (deal.clients.pack_key !== "funding" || deal.status !== "open" || deal.contact_id === null) throw fail(NOT_OPEN);
    await refuseDemo(supabase, deal.clients.id); // F2-H (Should fix 3): a demo client sends nothing, so nothing is made for an email that never goes
    const admin = createAdminSupabase();
    const db = scopedDb(admin, deal.clients.id);
    if (!(await businessEmail(db)).sender) throw fail(NO_SENDER);
    const doc = await composeApplication(db, deal.id, deal.clients.name);
    // a minute over the 30 days, so the link is never read as shorter than the days by the database's own clock (as sendForSignature)
    const expiresAt = new Date(Date.now() + 30 * DAY + 60_000).toISOString();
    const send = (documentId: number | null) =>
      supabase.rpc("funding_application_send", {
        p_client_id: deal.clients.id,
        p_opportunity_id: deal.id,
        p_document_id: documentId as number, // null: hash first
        p_sha256: bytea(doc.sha256),
        p_page_count: doc.pages,
        p_expires_at: expiresAt,
        p_answers_sha256: bytea(doc.answersSha256), // C575
      });
    const refused = (error: { code?: string; message?: string }) =>
      error.code === "22023" ? fail(NOT_OPEN) : error.code === "CR007" ? fail(OTHER_SENDER) : dbFailure(error, "send the application");
    let answer = await send(null);
    if (answer.error) throw refused(answer.error);
    let sent = answer.data as Sent;
    if (sent.request_id === null) {
      const documentId = await storeApplication(supabase, admin, deal, doc.bytes);
      answer = await send(documentId);
      sent = (answer.data ?? { request_id: null }) as Sent;
      // never left in the vault as a contract no request uses: refused, or a reuse found after the PDF was stored (two presses at once)
      if (answer.error || sent.reused || sent.request_id === null) await removeStored(db, admin, documentId);
      if (answer.error || sent.request_id === null) throw refused(answer.error ?? {});
    }
    for (const stopped of sent.voided ?? []) {
      try {
        await tellStopped(db, stopped, { id: deal.clients.id, name: deal.clients.name }, "voided", null);
      } catch (caught) {
        console.error("application: a cancelled email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
      }
    }
    return { ok: true, data: { request_id: sent.request_id, emailed: await emailLink(db, sent.request_id, expiresAt, deal.clients, sent.reused === true) } };
  });
}

/**
 * The deal page's read (bar f): none, sent and unsigned, signed, or changed since signed (C575: the current answers' digest differs from
 * the one kept at signing; a request from before it, its document's SHA-256), with the request it is about. Sign again is
 * sendApplicationToSign again. F2-C2: the deal's own contact's requests only; an owner's copy is theirs.
 */
export async function getApplicationState(input: { opportunity_id: number }): Promise<ActionResult<{ state: ApplicationState; request_id: number | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dealSchema, input);
    const deal = await memberDeal(supabase, data.opportunity_id);
    const { data: rows, error } = await supabase
      .from("signing_requests")
      .select("id, status, original_sha256, answers_sha256, signed_at, sent_by")
      .eq("opportunity_id", deal.id)
      .eq("purpose", "funding_application")
      .eq("contact_id", deal.contact_id ?? 0);
    if (error) throw dbFailure(error, "read the application");
    const requests = (rows ?? []) as ApplicationRequestRow[];
    // the answers are composed only when a signed copy is there to compare
    const current = requests.some((r) => r.status === "signed") ? await composeApplication(scopedDb(createAdminSupabase(), deal.clients.id), deal.id, deal.clients.name) : null;
    const { state, requestId } = applicationState(requests, current?.sha256 ?? "", current?.answersSha256 ?? "");
    return { ok: true, data: { state, request_id: requestId } };
  });
}

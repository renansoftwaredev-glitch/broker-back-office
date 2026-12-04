import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database, Json } from "@/lib/database.types";
import type { AuthKind } from "@/lib/funding/authorizations";
import { isAgreementShaped } from "@/lib/funding/fee-agreement";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { HoursRange } from "@/lib/conversations/hours";
import { loadFundingFooter } from "@/lib/funding/footer";
import { FUNDING_KINDS, homeSchema, type Step3, step2Schema, step3Schema } from "@/lib/funding/intake";
import { submissionEnded } from "@/lib/funding/missing";
import { type NoFeeReason, noFeeReason } from "@/lib/funding/money";
import { OFF_LINK_STATUSES, type OfferFigures, type OfferView, offerView, STATED_COLUMNS } from "@/lib/funding/offers";
import { LINK_MAX_BODY_BYTES } from "@/lib/funding/thresholds";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { isRecord } from "@/lib/record";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";
import { seal, toBase64 } from "@/lib/vault/crypto";
import { normalizeVaultValue, valueContext } from "@/lib/vault/files";
import { describeScope, type ScopeView } from "@/lib/vault/link-text";
import { newWrappedKey } from "@/lib/vault/server";

// The client's document link, /d/<token> (Funding Task 12, spec §7). The link has no user: the page and its routes check the token, then
// reach the database with the service role through scopedDb (ruling 54); the service-role client is passed in, never made here. Nothing
// here returns a file, a file name, a storage path or a vault id, and nothing logs the token.

// C479 (Task F1-2j): the scope words and the kept signed text are pure, in their own module; they are given on here for this file's callers
export { describeScope, type ScopeLine, type ScopeView, signedApplicationText } from "@/lib/vault/link-text";

export const documentLinkPath = (token: string): string => `/d/${token}`;

/**
 * The token of a link a member just made (a document, offer or stip link), made and seen only here (Ruling EN153, as Task 84a's signer
 * link): its SHA-256 becomes the link's (document_link_issue_token, the service role, through the client's scopedDb), so no member ever
 * chooses or knows one. Returns the link's path, shown once to the member who made it; never logged. When the token cannot be issued,
 * the link is turned off (EN154: no later offer or stip lands on a link nobody can open) and the result is null; the caller says so.
 */
export async function issueDocumentLink(db: ScopedDb, linkId: number, expiresAt: string): Promise<string | null> {
  const { token, hash } = newLinkToken();
  const { error } = await db.rpc("document_link_issue_token", { p_link_id: linkId, p_token_hash: hash, p_expires_at: expiresAt });
  if (!error) return documentLinkPath(token);
  console.error("document link: could not issue a token", { code: error.code ?? "UNEXPECTED" });
  const { error: offError } = await db.update("document_links", { revoked_at: new Date().toISOString() }).eq("id", linkId).is("revoked_at", null);
  if (offError) throw failure("turn off a link whose token was not issued", offError.code);
  return null;
}

export type DocumentLink = { linkId: number; clientId: number; contactId: number; opportunityId: number | null; business: string; timeZone: string };

// An error that carries the database's code, and nothing of its text, for the log.
const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

// The live link with this token, and its business's name (FC33). The one unscoped read of ruling 54, by the token's unique hash, through
// the database's one check (Task F1-2a, funding spec §13.1: document_link_resolve over private.document_link_by_token): the link's own
// first hash or any token row of it (document_link_tokens), so every link already sent and every later send open the same link. Nothing
// for a token that was never issued, was turned off, has expired or is of a client in Deleted (EN100): they all read the same. A
// malformed token is never hashed or looked up. A database failure throws (the page shows its error page; a route answers with a retry
// message).
export async function resolveDocumentLink(admin: SupabaseClient<Database>, token: string): Promise<DocumentLink | null> {
  if (!isLinkToken(token)) return null;
  const { data, error } = await admin.rpc("document_link_resolve", { p_token_hash: tokenHash(token) });
  if (error) throw failure("read a document link", error.code);
  const row = (data ?? [])[0];
  if (!row) return null;
  return {
    linkId: row.link_id,
    clientId: row.client_id,
    contactId: row.contact_id,
    opportunityId: row.opportunity_id,
    business: row.business,
    timeZone: row.timezone, // the client's today decides when an offer has expired (fix round 1, M8)
  };
}

// ---------------------------------------------------------------- the view

export type LinkDocument = { requestId: number; title: string; status: "needed" | "received" | "accepted" | "replace"; reason: string | null; plainText: boolean };
// `scope` null: the page cannot say every key of it, so the box shows its text and no tick (FR27). The title and body are the published
// text's (authorization_texts), never the request's.
// `agreement` (F2-B): the fee agreement, initialled point by point and signed (the sign route), never ticked; its title is the client's
// clauses: the fee agreement's points, its text split where publish joined them (a clause holds no control character, so no blank line)
export type LinkAuthorization = { requestId: number; kind: AuthKind; title: string; body: string; scope: ScopeView | null; done: boolean; agreement?: boolean; clauses?: string[] };
export type LinkView = { business: string; documents: LinkDocument[]; authorizations: LinkAuthorization[]; offers: OfferView[] };

type RequestRow = {
  id: number;
  kind: string;
  status: string;
  reason: string | null;
  title: string | null;
  class: string | null;
  authorization_kind: string | null;
  scope: unknown;
  authorization_texts: { title: string; body: string } | null;
  submission_stips?: { submissions: { id: number; status: string } } | null; // a stip's submission (C442)
  item_key?: string | null;
};

// What the link's page shows, in the order staff asked: titles and statuses (a reason only for "Please replace"), and each authorization's
// published text with its scope in words; then (Task 25) the published offers of the link's deal, each with whether a disclosure comes
// first, the lender's figures and the client's choice (never the disclosure itself, its id or the offer's basis amount). Takes the
// resolved link, whose business name it shows. C442: a stip leaves the page once its submission ended (declined, withdrawn, or another lender
// funded the file): no lender waits for it (the rule link_portal_view and the send apply in SQL). C463 (Task F1-2g): on a deal's link, a
// request whose item the deal's vault holds (link_items_held, the rule the deal page and the send read) shows as accepted.
export async function linkView(db: ScopedDb, link: Pick<DocumentLink, "linkId" | "business" | "contactId" | "opportunityId" | "timeZone">): Promise<LinkView> {
  const { data, error } = await db
    .select("document_requests", "id, kind, status, reason, title, class, authorization_kind, scope, item_key, authorization_texts(title, body), submission_stips(submissions(id, status))")
    .eq("link_id", link.linkId)
    .order("position");
  if (error) throw failure("read a document link's requests", error.code);
  const all = (data ?? []) as unknown as RequestRow[];
  let funded: { id: number; status: string }[] = [];
  if (link.opportunityId !== null && all.some((r) => r.submission_stips)) {
    const read = await db.select("submissions", "id").eq("opportunity_id", link.opportunityId).eq("status", "funded");
    if (read.error) throw failure("read a document link's submissions", read.error.code);
    funded = ((read.data ?? []) as { id: number }[]).map((s) => ({ id: s.id, status: "funded" }));
  }
  const rows = all.filter((r) => !r.submission_stips || !submissionEnded(r.submission_stips.submissions, funded));
  let held: string[] = [];
  if (link.opportunityId !== null) {
    const read = await db.rpc("link_items_held", { p_link_id: link.linkId });
    if (read.error) throw failure("read what a document link's deal holds", read.error.code);
    held = read.data ?? [];
  }
  // fix round 1 (EN734, I1): never a lender's condition (a request with a stip), which wants a new file
  const status = (r: RequestRow) => (r.item_key && !r.submission_stips && held.includes(r.item_key) ? "accepted" : r.status) as LinkDocument["status"];
  return {
    business: link.business,
    documents: rows
      .filter((r) => r.kind === "document" || r.kind === "stip")
      .map((r) => ({
        requestId: r.id,
        title: r.title ?? "",
        status: status(r),
        reason: status(r) === "replace" ? r.reason : null,
        plainText: r.class === "dispute_letter", // a letter may be plain text (FC49)
      })),
    authorizations: rows
      .filter((r) => r.kind === "authorization" && r.authorization_texts)
      .map((r) => {
        // broker P0 Task 13: the database gives an agreement-shaped fee scope only the agreement's own text (document_requests_fee)
        const agreement = r.authorization_kind === "fee_terms" && isAgreementShaped(r.scope);
        return {
          requestId: r.id,
          kind: r.authorization_kind as AuthKind,
          title: agreement ? LINK_COPY.agreementTitle : r.authorization_texts!.title,
          body: r.authorization_texts!.body,
          scope: describeScope(r.scope, r.authorization_kind),
          done: r.status === "done",
          ...(agreement && { agreement, clauses: r.authorization_texts!.body.split("\n\n") }),
        };
      }),
    offers: link.opportunityId === null ? [] : await linkOffers(db, link.linkId, link.opportunityId, link.contactId, link.timeZone),
  };
}

// C445 (Task F1-2f): with F1-2b's figures as the lender states them (STATED_COLUMNS); never basis_amount_cents or a commission (money grant)
const OFFER_COLUMNS = `id, amount_cents, net_disbursed_cents, total_repayment_cents, term_months, payment_cents, payment_frequency, fees_text, prepayment_text, personal_guarantee, collateral_text, holdback_text, rate_text, expires_on, ${STATED_COLUMNS.join(", ")}, disclosure_document_id, client_choice, submissions!inner(status, opportunities!inner(contact_id))`;
type OfferRow = OfferFigures & { id: number; disclosure_document_id: number | null; client_choice: string | null; submissions: { status: string } };

// The published offers of the deal that are still the client's to see, oldest first, in full: only while the deal is still the link's
// contact's (final review M1, as link_disclosure_key and link_offer_choice check); an offer of a declined or withdrawn submission has left
// the link (fix round 1, I1, the rule of those two functions), and one past its expiry date in the client's time zone is marked expired (M8).
// Offers are the lender hub's (ruling PL17): without it on the client's plan none is read. The service role is not limited by the
// restrictive policies, so the plan is asked here. QF-6 (QA-3 row 2, PUBLIC-F04; §13.5): each offer's lender is named only where the link's
// contact agreed to share with that lender (link_offer_lenders, private.link_lender_name's rule, as the portal's items); otherwise null, and
// the card says "Offer {n} from a lender".
// The lender's own name is never read here. `linkId` null: one offer's figures only (the disclosure route), so no name is read at all.
async function offerViews(db: ScopedDb, linkId: number | null, opportunityId: number, contactId: number, timeZone: string, offerId?: number): Promise<OfferView[]> {
  const { data: hub, error: hubError } = await db.rpc("client_module_on", { p_module: "lender_hub" });
  if (hubError) throw failure("read a document link's plan", hubError.code);
  if (hub !== true) return [];
  let query = db
    .select("offers", OFFER_COLUMNS)
    .eq("opportunity_id", opportunityId)
    .eq("submissions.opportunities.contact_id", contactId)
    .not("published_at", "is", null);
  if (offerId !== undefined) query = query.eq("id", offerId);
  const { data, error } = await query.order("id");
  if (error) throw failure("read a document link's offers", error.code);
  const today = localDate(new Date(), timeZone);
  const rows = ((data ?? []) as OfferRow[]).filter((o) => !OFF_LINK_STATUSES.includes(o.submissions.status));
  const lender = new Map<number, string | null>();
  if (linkId !== null && rows.length > 0) {
    const names = await db.rpc("link_offer_lenders", { p_link_id: linkId });
    if (names.error) throw failure("read a document link's lenders", names.error.code);
    for (const n of names.data ?? []) lender.set(n.offer_id, n.lender);
  }
  return rows.map((o) => offerView({ ...o, lender: lender.get(o.id) ?? null, expired: o.expires_on !== null && o.expires_on < today }));
}

// QF-6 fix round 1 (ruling EN804, §13.5): whether the client agreed to share with this offer's lender, by the rule that names it on the card
// (link_offer_lenders): only then does the disclosure route open the lender's disclosure, which names the lender. An offer the read does not
// list (not published, not the link's deal) is not shared either.
export async function offerLenderShared(db: ScopedDb, linkId: number, offerId: number): Promise<boolean> {
  const { data, error } = await db.rpc("link_offer_lenders", { p_link_id: linkId });
  if (error) throw failure("read a document link's lenders", error.code);
  return (data ?? []).some((n) => n.offer_id === offerId && n.lender !== null);
}

// What the page gets: every offer with its figures. Choosing never waits on an attached disclosure (EN661 m-7, revision 1.5, EN642), so
// the figures no longer wait for it either (fix round 1's M10 is undone).
async function linkOffers(db: ScopedDb, linkId: number, opportunityId: number, contactId: number, timeZone: string): Promise<OfferView[]> {
  return offerViews(db, linkId, opportunityId, contactId, timeZone);
}

// One offer's figures, for the disclosure route to send once the open is logged; [] when the link no longer shows it.
export async function linkOfferFigures(db: ScopedDb, link: Pick<DocumentLink, "contactId" | "opportunityId" | "timeZone">, offerId: number) {
  if (link.opportunityId === null) return [];
  return (await offerViews(db, null, link.opportunityId, link.contactId, link.timeZone, offerId))[0]?.figures ?? [];
}

// ---------------------------------------------------------------- the routes

// Every answer of the link's routes: JSON that no cache keeps.
export const linkReply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const linkNotFound = () => linkReply({ error: "Not found" }, 404);

// Whether a route's body may be read: its declared length is at most `max` (LINK_MAX_BODY_BYTES unless the route says; the signer link's
// sign route takes a drawn signature, M1). A body with no length (chunked) is refused too, so nothing reads more than that before the token
// is even looked up. The server holds a body to its declared length.
export function smallBody(request: Request, max = LINK_MAX_BODY_BYTES): boolean {
  const length = request.headers.get("content-length");
  return length !== null && /^[0-9]{1,7}$/.test(length) && Number(length) <= max;
}

// Runs one of the link's routes: the token first (a dead or malformed one is Not found, the same for every case), then `run` with the
// link and the client's scopedDb. A failure `run` does not answer itself (the database or Storage unreachable) gets a retry message the
// page turns into its own words; the log gets the error's code, never the token or the error's text.
export async function linkRoute(admin: SupabaseClient<Database>, token: string, what: string, run: (link: DocumentLink, db: ScopedDb) => Promise<Response>) {
  try {
    const link = await resolveDocumentLink(admin, token);
    return link ? await run(link, scopedDb(admin, link.clientId)) : linkNotFound();
  } catch (error) {
    console.error(`document link: could not ${what}`, { code: (error as { code?: unknown })?.code ?? "UNEXPECTED" });
    return linkReply({ error: "Try again" }, 500);
  }
}

// ---------------------------------------------------------------- the portal (Task F1-2a, funding spec §11.4, §13)

const VALUE_KIND_SET = ["ssn", "itin", "dob", "ein"] as const;
type PortalValueKind = (typeof VALUE_KIND_SET)[number];

/** What the portal's application steps and footer need (lane 2 draws them): never a number, a file or another contact's record. */
export type PortalView = {
  source: "staff" | "online_application";
  // the application while it is unfinished: the answers so far, to show again on steps 2 to 4 (F2-C1: yes or no answers, and the loans or
  // advances listed, each as step 2 posts it)
  application: { asked: boolean; signed: boolean; answers: Record<string, string | number | boolean | null | AnswerAdvance[]> };
  // which identity numbers are on file (stored, or waiting for staff's review): the page says "We already have this on file" and never shows them
  details: { asked: boolean; done: boolean; onFile: Record<PortalValueKind, boolean> };
  footer: string | null; // the broker footer line (§9), null without an address
  // Task F1-2e: the rest is read by the token's hash again (link_held_boxes and link_portal_view), never from the resolved link alone
  // the boxes ticked on step 1 that wait for the first step 2 (EN665, C419): step 2 and the preferences page show them, oldest first
  heldBoxes: { channel: "email" | "voice" | "sms"; purpose: "marketing" | "transactional"; since: string }[];
  pack: string | null; // the client's pack (C430: the footer's funding preferences show only on a funding link)
  consents: { emailMarketing: OnRecord; texts: OnRecord }; // the two choices the preferences page saves, as on record (C430)
  specialist: { name: string | null; phone: string | null; email: string | null; hours: HoursRange[] }; // the deal owner's name, the broker's
  logoUrl: string | null; // as /b/ shows it
  privacyUrl: string | null; // the broker profile's, http(s) only
  file: PortalFile | null; // the route's facts while the deal is the link contact's
  // each document or condition the link asks: `lender` only once the contact authorized that lender (§13.5), `fromLender` either way
  items: { requestId: number; itemKey: string | null; dueOn: string | null; lender: string | null; fromLender: boolean }[];
  signed: { requestId: number; agreedAt: string; version: number; stoppedAt: string | null }[]; // each permission given on the link (What you signed); C440: when it stopped, null while in force
  // C441 (Task F1-2f): each application the link's contact signed, oldest first, with the exact text kept at sign (View on What you signed's
  // card), or null for one signed before that task (no View)
  applications: { requestId: number; signedAt: string; text: string[] | null }[];
  // C470 (Task F1-2h): the closing line's statements facts, months and a date only (never a number): the newest 3 months read ("YYYY-MM",
  // oldest first); the first and last of them only when they run without a gap (fix round 1, M3: never a range over a month not read);
  // and when the six numbers were confirmed, null while any waits. Null with no read statement or no deal. Optional only so a view built
  // before it still types; portalView always sets it.
  statements?: { months: string[]; firstMonth: string | null; lastMonth: string | null; confirmedAt: string | null } | null;
  // C477 (Task F1-2j, funding spec §13.2, §13.5; a release condition): for each published offer the page shows (linkView's offers, by id),
  // whether Trifecta's fee is billed if that offer funds, by deal_mark_funded's order: noFeeReason on the offer's facts, then no_fee_agreed
  // when no fee consent in force names a fee; when billed, the terms the client agreed, as numbers, and when. Never the commission or the
  // fee line (staff's, the money grant). Fix round 1 (EN761): each with the offer's amount in cents as the lender states it (null when it
  // states none), the base §13.2's "about $1,800 if $60,000 is funded" is worked out on (M6).
  offerFees: OfferFee[];
  // F2-2a (funding F-2 spec §9.5): for each published offer the page shows (by id), how often it is paid (one of the offer form's four, or
  // null) and whether staff recorded the client's choice after a call, with when; never who recorded it or what they wrote
  offerTerms: OfferTerms[];
  // F2-C2 (funding F-2 spec §6.6): an owner's own link (another contact of the deal's company with 20% or more), with whether the file is
  // still open; null on any other link. Optional only so a view built before it still types; portalView always sets it.
  // EN908 (I2, M5): on every link of the deal for another contact than its own: whether they still sign (a 20%+ owner), and who listed
  // them on which business's application (names only)
  owner?: PortalOwner | null;
};
export type PortalOwner = { open: boolean; signs: boolean; applicant: string | null; business: string | null };
export type OfferTerms = { offerId: number; every: string | null; chosenOnCall: boolean; chosenAt: string | null };
export type AnswerAdvance = { lender: string; balance_cents: number; payment_cents: number | null; payment_every: string | null };
// The agreed fee: an amount in cents (bp and basis null), or a rate in basis points of what basis names (cents null); agreedAt a timestamp
export type FeeTerms = { cents: number | null; bp: number | null; basis: "funded_amount" | "net_disbursed" | null; agreedAt: string };
export type OfferFee = { offerId: number; amountCents: number | null } & ({ billed: true; terms: FeeTerms } | { billed: false; reason: NoFeeReason });
type OnRecord = { status: "granted" | "revoked"; since: string } | null;
// Dates as stored (timestamps; fundedOn a date); `accepted`, `acceptedLender`, `sent` and `firstSentAt` only with the lender hub on.
export type PortalFile = {
  pipeline: string;
  stage: { key: string; kind: string };
  stageOrder: { key: string; kind: string }[]; // for fileStagePhase
  status: "open" | "won" | "lost";
  accepted: boolean; // a submission accepted or funded
  acceptedLender: string | null;
  sent: number;
  firstSentAt: string | null;
  signedAt: string | null; // the application, signed by the applicant
  itemsAcceptedAt: string | null; // every item on the link accepted: when the last one was
  fundedOn: string | null;
};
// link_portal_view's answer, as the migration builds it (20261108083845_funding_f1_held_read.sql; C440: 20261108235609_funding_f1_signed_stopped.sql;
// C441: 20261109110024_funding_f1_signed_text.sql)
type RawFile = Omit<PortalFile, "stageOrder" | "acceptedLender" | "firstSentAt" | "signedAt" | "itemsAcceptedAt" | "fundedOn"> & {
  stage_order: PortalFile["stageOrder"];
  accepted_lender: string | null;
  first_sent_at: string | null;
  signed_at: string | null;
  items_accepted_at: string | null;
  funded_on: string | null;
};
type RawPortal = {
  pack: string | null;
  consents: { email_marketing: OnRecord; texts: OnRecord };
  specialist: PortalView["specialist"];
  logo_url: string | null;
  privacy_url: string | null;
  file: RawFile | null;
  items: { request_id: number; item_key: string | null; due_on: string | null; lender: string | null; from_lender: boolean }[];
  signed: { request_id: number; agreed_at: string; version: number; stopped_at: string | null }[];
  applications: { request_id: number; signed_at: string; text: string[] | null }[];
  held?: string[]; // C463 (Task F1-2g, 20261109165647_funding_f1_vault_held.sql): the items the deal's vault holds
  // C470 (20261110063821_funding_f1_portal_statements.sql; months: 20261110084637_funding_f1_followups_fix.sql)
  statements?: { months?: string[]; first_month: string | null; last_month: string | null; confirmed_at: string | null } | null;
  // C477 (Task F1-2j, 20261110142407_funding_f1_offer_fees.sql): each offer's no-fee facts, and the fee the client agreed
  offer_fees?: { offer_id: number; amount_cents: number | null; submitted: boolean; sba: boolean; card: boolean; lender_bars_fee: boolean }[];
  fee_terms?: { cents: number | null; bp: number | null; basis: FeeTerms["basis"]; agreed_at: string } | null;
  // F2-2a (20261116053546_funding_f2_2a_offer_choice.sql): each offer's How often and a choice recorded on a call
  offer_terms?: { offer_id: number; payment_every: string | null; chosen_on_call: boolean; chosen_at: string | null }[];
  owner?: { open?: boolean; signs?: boolean; applicant?: string | null; business?: string | null } | null; // F2-C2; EN908 (20261117070000)
};

type PortalDeal = {
  name: string;
  custom: Record<string, unknown> | null;
  contacts: { custom: Record<string, unknown> | null; companies: { name: string; domain: string | null; custom: Record<string, unknown> | null } | null } | null;
};

// The portal's reads for one resolved link, through the client's scopedDb; the held boxes and the file view by the token's hash.
export async function portalView(db: ScopedDb, link: Pick<DocumentLink, "linkId" | "contactId" | "opportunityId" | "business">, token: string): Promise<PortalView> {
  const hash = tokenHash(token);
  const [row, requests, values, reviews, location, held, facts, me, owed] = await Promise.all([
    db.select("document_links", "source").eq("id", link.linkId).maybeSingle(),
    db.select("document_requests", "kind, status").eq("link_id", link.linkId).in("kind", ["application", "details"]),
    db.select("vault_values", "kind").eq("contact_id", link.contactId).is("disposed_at", null),
    db.select("vault_value_reviews", "kind").eq("contact_id", link.contactId),
    db.select("locations", "phone").order("id").limit(1).maybeSingle(),
    db.rpc("link_held_boxes", { p_token_hash: hash }),
    db.rpc("link_portal_view", { p_token_hash: hash }),
    db.select("contacts", "custom").eq("id", link.contactId).maybeSingle(), // F2-C2: step 4's answers are the link's own contact's
    // F2-D (§7.2): the loans or advances step 2 posted (the client's rows no person added), oldest first, to show on step 2 again
    link.opportunityId === null
      ? { data: [], error: null }
      : db.select("funding_advances", "lender_name, balance_cents, payment_cents, payment_every").eq("opportunity_id", link.opportunityId).eq("source", "client").is("created_by", null).order("id"),
  ]);
  for (const [what, result] of [["link", row], ["requests", requests], ["numbers", values], ["reviews", reviews], ["location", location], ["held boxes", held], ["file", facts], ["contact", me], ["advances", owed]] as const) {
    if (result.error) throw failure(`read a portal's ${what}`, result.error.code);
  }
  const raw = facts.data as unknown as RawPortal | null; // null: the link died after it was resolved
  const f = raw?.file ?? null;
  let deal: PortalDeal | null = null;
  if (link.opportunityId !== null) {
    const read = await db.select("opportunities", "name, custom, contacts(custom, companies(name, domain, custom))").eq("id", link.opportunityId).maybeSingle();
    if (read.error) throw failure("read a portal's deal", read.error.code);
    deal = read.data as PortalDeal | null;
  }
  const asked = (requests.data ?? []) as { kind: string; status: string }[];
  const onFile = new Set([...((values.data ?? []) as { kind: string }[]), ...((reviews.data ?? []) as { kind: string }[])].map((v) => v.kind));
  const custom = deal?.custom ?? {};
  const company = deal?.contacts?.companies ?? null;
  const pick = (key: string, from: Record<string, unknown> | null | undefined = custom) => {
    const v = from?.[key];
    return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : null;
  };
  // F2-C2: the link's own contact (the applicant, or the owner an owner's link is for), whose home address step 4 saves
  const person = (me.data as { custom: Record<string, unknown> | null } | null)?.custom ?? null;
  // F2-C1, F2-D: step 2's rows as it posted them (each holds its balance: the client's rows always do)
  const advances: AnswerAdvance[] = ((owed.data ?? []) as { lender_name: string; balance_cents: number; payment_cents: number | null; payment_every: string | null }[]).map((r) => ({
    lender: r.lender_name,
    balance_cents: r.balance_cents,
    payment_cents: r.payment_cents,
    payment_every: r.payment_every,
  }));
  const started = pick("business_started_on");
  const application = asked.find((r) => r.kind === "application");
  const details = asked.find((r) => r.kind === "details");
  return {
    source: (row.data as { source: string } | null)?.source === "online_application" ? "online_application" : "staff",
    application: {
      asked: application !== undefined,
      signed: application?.status === "done",
      answers: {
        legal_name: company?.name ?? null,
        dba: typeof company?.custom?.dba === "string" ? company.custom.dba : null,
        entity_type: pick("entity_type"),
        industry: pick("industry"),
        state: pick("state"),
        started: typeof started === "string" ? started.slice(0, 7) : null,
        monthly_sales_cents: pick("monthly_revenue_stated"),
        existing_advances: pick("existing_advances"),
        credit_range: pick("credit_range_stated"),
        amount_cents: pick("amount_requested"),
        use_of_funds: pick("use_of_funds"),
        needed_by: pick("needed_by"),
        product: pick("product"),
        // F2-C1 (funding F-2 spec §6.2): step 2's new answers, from the company and the deal, and step 4's, from the link's contact
        business_street: pick("business_street", company?.custom),
        business_city: pick("business_city", company?.custom),
        business_zip: pick("business_zip", company?.custom),
        location_phone: pick("location_phone", company?.custom),
        website: company?.domain ?? null,
        incorporation_state: pick("incorporation_state", company?.custom),
        annual_sales_cents: pick("annual_revenue_stated"),
        card_sales_cents: pick("monthly_card_sales_stated"),
        property_type: pick("property_type"),
        property_current: pick("property_current"),
        property_payment_cents: pick("property_payment"),
        landlord_name: pick("landlord_name"),
        landlord_contact: pick("landlord_contact"),
        landlord_phone: pick("landlord_phone"),
        seasonal: pick("seasonal_business"),
        advances,
        home_street: pick("home_street", person),
        home_city: pick("home_city", person),
        home_state: pick("home_state", person),
        home_zip: pick("home_zip", person),
        home_phone: pick("home_phone", person),
      },
    },
    details: {
      asked: details !== undefined,
      done: details?.status === "done" || (raw?.held ?? []).includes("details"), // C463: numbers staff typed into the vault count
      onFile: Object.fromEntries(VALUE_KIND_SET.map((k) => [k, onFile.has(k)])) as Record<PortalValueKind, boolean>,
    },
    footer: await loadFundingFooter(db, { name: link.business, locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null }),
    heldBoxes: (held.data ?? []) as PortalView["heldBoxes"],
    pack: raw?.pack ?? null,
    consents: { emailMarketing: raw?.consents.email_marketing ?? null, texts: raw?.consents.texts ?? null },
    specialist: raw?.specialist ?? { name: null, phone: null, email: null, hours: [] },
    logoUrl: raw?.logo_url ?? null,
    privacyUrl: raw?.privacy_url ?? null,
    file: f && {
      pipeline: f.pipeline,
      stage: f.stage,
      stageOrder: f.stage_order,
      status: f.status,
      accepted: f.accepted,
      acceptedLender: f.accepted_lender,
      sent: f.sent,
      firstSentAt: f.first_sent_at,
      signedAt: f.signed_at,
      itemsAcceptedAt: f.items_accepted_at,
      fundedOn: f.funded_on,
    },
    items: (raw?.items ?? []).map((i) => ({ requestId: i.request_id, itemKey: i.item_key, dueOn: i.due_on, lender: i.lender, fromLender: i.from_lender })),
    signed: (raw?.signed ?? []).map((s) => ({ requestId: s.request_id, agreedAt: s.agreed_at, version: s.version, stoppedAt: s.stopped_at })),
    applications: (raw?.applications ?? []).map((a) => ({ requestId: a.request_id, signedAt: a.signed_at, text: a.text })),
    statements: raw?.statements
      ? { months: raw.statements.months ?? [], firstMonth: raw.statements.first_month, lastMonth: raw.statements.last_month, confirmedAt: raw.statements.confirmed_at }
      : null,
    offerFees: offerFees(raw),
    // only the named fields reach the page
    offerTerms: (raw?.offer_terms ?? []).map((t) => ({ offerId: t.offer_id, every: t.payment_every, chosenOnCall: t.chosen_on_call === true, chosenAt: t.chosen_at })),
    owner: raw?.owner
      ? { open: raw.owner.open === true, signs: raw.owner.signs === true, applicant: raw.owner.applicant ?? null, business: raw.owner.business ?? null }
      : null,
  };
}

// C477: each offer's fee, in deal_mark_funded's order; only the named fields are read, so nothing else a read carries reaches the page
function offerFees(raw: RawPortal | null): OfferFee[] {
  const t = raw?.fee_terms ?? null;
  return (raw?.offer_fees ?? []).map((o) => {
    const reason = noFeeReason({ submitted: o.submitted, sba: o.sba, card: o.card, lenderBarsFee: o.lender_bars_fee });
    const offer = { offerId: o.offer_id, amountCents: o.amount_cents ?? null };
    if (reason !== null || t === null) return { ...offer, billed: false, reason: reason ?? "no_fee_agreed" };
    return { ...offer, billed: true, terms: { cents: t.cents, bp: t.bp, basis: t.basis, agreedAt: t.agreed_at } };
  });
}

// The answers of steps 2 to 4, checked by the same schema as the page (src/lib/funding/intake.ts) and again by link_application_answers
// (F2-C1: step 4 is the applicant's home address).
// "invalid" with each field's message; "closed" when the link asks for no application, it is signed, the file is closed or the client
// attested figures that would change (CR021). Nothing here logs an answer. Dates are checked on the client's calendar (`timeZone`), as the
// page checks them, never on UTC's (C469); the zone defaults to UTC for callers that pass none.
export type AnswersResult = { ok: true } | { ok: false; error: "invalid"; fieldErrors: Record<string, string> } | { ok: false; error: "closed" | "gone" };
export async function saveAnswers(db: ScopedDb, token: string, input: unknown, timeZone = "UTC"): Promise<AnswersResult> {
  const step = isRecord(input) ? input.step : undefined;
  const raw = isRecord(input) ? input.answers : null;
  const today = new Date(`${localDate(new Date(), timeZone)}T12:00:00Z`); // the client's today, as the page takes it (application-steps.tsx)
  const parsed = step === 2 ? step2Schema(today).safeParse(raw) : step === 3 ? step3Schema(today).safeParse(raw) : step === 4 ? homeSchema.safeParse(raw) : null;
  if (!parsed) return { ok: false, error: "invalid", fieldErrors: { step: "Not a step" } };
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { ok: false, error: "invalid", fieldErrors };
  }
  let answers: Record<string, unknown> = parsed.data;
  if (step === 3) {
    const { kind, ...rest } = parsed.data as Step3;
    answers = { ...rest, product: FUNDING_KINDS[kind] };
  }
  const { error } = await db.rpc("link_application_answers", { p_token_hash: tokenHash(token), p_step: step as number, p_answers: answers as Json });
  if (error?.code === "22023" && error.message === "link not found") return { ok: false, error: "gone" };
  if (error?.code === "22023" || error?.code === "CR021") return { ok: false, error: "closed" };
  if (error) throw failure("save a portal's answers", error.code);
  return { ok: true };
}

// The secure details (§13.4): each number normalized as staff entry does, then sealed here, server-side, under its own data key and
// valueContext(client, contact, kind), as the vault seals every value; link_vault_value_set stores it (or, for a contact that already has
// one, keeps it for staff's review, C1) and counts the tries. Answers only what was just typed, as its last 4. No value, ciphertext or token
// is ever logged.
const detailsSchema = z
  .object({ ssn: z.string().max(40), itin: z.string().max(40), dob: z.string().max(40), ein: z.string().max(40) })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined && x.trim() !== ""))
  .refine((v) => !(v.ssn?.trim() && v.itin?.trim()));
export type DetailsResult =
  | { ok: true; values: { kind: PortalValueKind; last4: string; onFile: boolean }[] }
  | { ok: false; error: "invalid"; fields: PortalValueKind[] }
  | { ok: false; error: "limited" | "gone" };
export async function saveDetails(db: ScopedDb, link: Pick<DocumentLink, "clientId" | "contactId">, token: string, input: unknown): Promise<DetailsResult> {
  const parsed = detailsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fields: [] };
  const given = VALUE_KIND_SET.flatMap((kind) => (parsed.data[kind]?.trim() ? [{ kind, raw: parsed.data[kind]! }] : []));
  const normal = given.map(({ kind, raw }) => ({ kind, value: normalizeVaultValue(kind, raw) }));
  const bad = normal.filter((n) => n.value === null).map((n) => n.kind);
  if (bad.length > 0) return { ok: false, error: "invalid", fields: bad };
  const sealed = await Promise.all(
    normal.map(async ({ kind, value }) => {
      const { dataKey, wrapped, version } = await newWrappedKey();
      const ciphertext = await seal(dataKey, new TextEncoder().encode(value!.value), valueContext(link.clientId, link.contactId, kind));
      return { kind, last4: value!.last4, ciphertext: toBase64(ciphertext), wrapped_key: toBase64(wrapped), kek_version: version };
    }),
  );
  const { data, error } = await db.rpc("link_vault_value_set", { p_token_hash: tokenHash(token), p_values: sealed as Json });
  if (error?.code === "22023") return { ok: false, error: "gone" };
  if (error) throw failure("save the secure details", error.code);
  const answer = data as { limited?: boolean; values?: { kind: PortalValueKind; last4: string; on_file: boolean }[] };
  if (answer.limited) return { ok: false, error: "limited" };
  return { ok: true, values: (answer.values ?? []).map((v) => ({ kind: v.kind, last4: v.last4, onFile: v.on_file })) };
}

// Close my file (§13.6) and the email and text preferences (§7): true when done, false when the link no longer opens the file.
export async function closeFile(db: ScopedDb, token: string): Promise<boolean> {
  const { error } = await db.rpc("link_close_file", { p_token_hash: tokenHash(token) });
  if (error?.code === "22023") return false;
  if (error) throw failure("close a file", error.code);
  return true;
}
// null: leave that question as it is (C452)
export async function savePreferences(db: ScopedDb, token: string, prefs: { emailMarketing: boolean | null; texts: boolean | null }): Promise<boolean> {
  const { error } = await db.rpc("link_preferences_set", {
    p_token_hash: tokenHash(token),
    p_email_marketing: prefs.emailMarketing as boolean, // the generated types know no null argument; the definer takes it (C452)
    p_texts: prefs.texts as boolean,
  });
  if (error?.code === "22023") return false;
  if (error) throw failure("save the preferences", error.code);
  return true;
}

// Email me a new link (§13.1) and the portal's Save and finish later (§15.5): any token this link still has a record of, expired or not.
// The database queues the new-link email to the contact's address on file, under its daily limit, or does nothing; the caller answers the
// same either way. A malformed token is never looked up. The one unscoped call besides resolveDocumentLink: the token is all it has.
export async function requestNewLink(admin: SupabaseClient<Database>, token: string): Promise<void> {
  if (!isLinkToken(token)) return;
  const { error } = await admin.rpc("link_new_link_request", { p_token_hash: tokenHash(token) });
  if (error) throw failure("ask for a new link", error.code);
}

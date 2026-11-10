import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database, Json } from "@/lib/database.types";
import type { AuthKind } from "@/lib/funding/authorizations";
import type { HoursRange } from "@/lib/conversations/hours";
import { loadFundingFooter } from "@/lib/funding/footer";
import { FUNDING_KINDS, type Step3, step2Schema, step3Schema } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { submissionEnded } from "@/lib/funding/missing";
import { OFF_LINK_STATUSES, type OfferFigures, type OfferView, offerView, STATED_COLUMNS } from "@/lib/funding/offers";
import { LINK_MAX_BODY_BYTES } from "@/lib/funding/thresholds";
import { formatMoney } from "@/lib/format";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { isRecord } from "@/lib/record";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";
import { seal, toBase64 } from "@/lib/vault/crypto";
import { normalizeVaultValue, valueContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";

// The client's document link, /d/<token> (Funding Task 12, spec §7). The link has no user: the page and its routes check the token, then
// reach the database with the service role through scopedDb (ruling 54); the service-role client is passed in, never made here. Nothing
// here returns a file, a file name, a storage path or a vault id, and nothing logs the token.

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

// ---------------------------------------------------------------- an authorization's scope in words (ruling FR27)

export type ScopeLine = { label: string; value: string };
export type ScopeView = { details: ScopeLine[]; figures: ScopeLine[] };

const words = (value: unknown) =>
  Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v.trim() !== "") ? value.join(", ") : null;
const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);

// Each scope key the page can say, in the order it says them. A key that is not here cannot be said, so its box cannot be ticked.
// target_client_id is said by target_name, the receiving business's name as it was when the link was made (ruling FR28: the database
// checks it equals that client's name), and lender_ids by lender_names, one name per id (the database checks each is that lender's name,
// Task 18), so the page reads no other client and no lender. lender_names comes first, under its kind's own heading (LENDER_NAMES).
const DETAILS: [key: string, label: string, say: (value: unknown) => string | null][] = [
  ["data_classes", LINK_COPY.scopeDataClasses, words],
  ["lender_classes", LINK_COPY.scopeLenderClasses, words],
  ["pull_type", LINK_COPY.scopePull, (v) => (v === "soft" ? LINK_COPY.pullSoft : v === "hard" ? LINK_COPY.pullHard : null)],
  ["product", LINK_COPY.scopeProduct, text],
  ["issuer", LINK_COPY.scopeIssuer, text],
  ["target_name", LINK_COPY.scopeTarget, text],
  ["reports", LINK_COPY.scopeReports, (v) => (v === true ? LINK_COPY.yes : v === false ? LINK_COPY.no : null)],
];
// The attested figures (document_requests_attested_check), in whole cents.
const FIGURES: [key: string, label: string][] = [
  ["monthly_revenue_stated", LINK_COPY.figureMonthlyRevenue],
  ["annual_income_stated", LINK_COPY.figureAnnualIncome],
  ["monthly_debt_stated", LINK_COPY.figureMonthlyDebt],
];
const dollars = (cents: unknown) => (Number.isSafeInteger(cents) && (cents as number) >= 0 ? formatMoney(cents as number) : null);

// The heading the lenders a box names are said under, per kind: what the client agrees each lender may do (the kinds that take
// lender_names, authorization_scope_keys).
const LENDER_NAMES: Partial<Record<AuthKind, string>> = {
  data_sharing: LINK_COPY.scopeLenderNames,
  credit_pull: LINK_COPY.scopeLenderNamesPull,
  application: LINK_COPY.scopeLenderNamesApplication,
};

// FX-0 (C397): the fee consent's fee in one line, as authorization_scope_valid allows it: an amount in whole cents, or a percent in whole
// basis points (0 to 50%) of what it applies to; null when it is not one of the two in full.
const FEE_KEYS = ["fee_cents", "fee_bp", "fee_basis"];
function feeWords(scope: Record<string, unknown>): string | null {
  const after = LINK_COPY.feeAfterFunding;
  const { fee_cents: amount, fee_bp: bp, fee_basis: basis } = scope;
  if (amount !== undefined) return bp === undefined && basis === undefined && dollars(amount) !== null ? `${dollars(amount)}, ${after}` : null;
  const of = basis === "funded_amount" ? LINK_COPY.feeOfFunded : basis === "net_disbursed" ? LINK_COPY.feeOfNet : null;
  return of !== null && Number.isSafeInteger(bp) && (bp as number) >= 0 && (bp as number) <= 5000 ? `${(bp as number) / 100}% ${of}, ${after}` : null;
}

// Every key of a request's scope in plain words, the attested figures as dollars; null (fail closed) when any key or value cannot be
// said in full, never a blank line. `kind` is the request's authorization kind: lender names are said under its heading, and only for
// a kind that has one.
export function describeScope(scope: unknown, kind: string | null = null): ScopeView | null {
  if (!isRecord(scope)) return null;
  const namesLabel = kind !== null && Object.hasOwn(LENDER_NAMES, kind) ? LENDER_NAMES[kind as AuthKind]! : null;
  const ids = scope.lender_ids;
  const namedIds = Array.isArray(ids) && ids.length > 0 && ids.every((id) => Number.isSafeInteger(id) && id > 0) && Array.isArray(scope.lender_names) && scope.lender_names.length === ids.length;
  const said = (key: string) =>
    key === "attested" ||
    DETAILS.some(([known]) => known === key) ||
    (key === "target_client_id" && Object.hasOwn(scope, "target_name")) ||
    (key === "lender_ids" && namedIds) ||
    (key === "lender_names" && namesLabel !== null) ||
    FEE_KEYS.includes(key);
  if (!Object.keys(scope).every(said)) return null;
  const details: ScopeLine[] = [];
  if (Object.hasOwn(scope, "lender_names")) {
    const names = words(scope.lender_names);
    if (names === null) return null;
    details.push({ label: namesLabel!, value: names });
  }
  for (const [key, label, say] of DETAILS) {
    if (!Object.hasOwn(scope, key)) continue;
    const value = say(scope[key]);
    if (value === null) return null;
    details.push({ label, value });
  }
  if (FEE_KEYS.some((key) => Object.hasOwn(scope, key))) {
    const fee = feeWords(scope);
    if (fee === null) return null;
    details.push({ label: LINK_COPY.scopeFee, value: fee });
  }
  const figures: ScopeLine[] = [];
  if (Object.hasOwn(scope, "attested")) {
    const attested = scope.attested;
    if (!isRecord(attested) || Object.keys(attested).length === 0) return null;
    if (Object.keys(attested).some((key) => !FIGURES.some(([known]) => known === key))) return null;
    for (const [key, label] of FIGURES) {
      if (!Object.hasOwn(attested, key)) continue;
      const value = dollars(attested[key]);
      if (value === null) return null;
      figures.push({ label, value });
    }
  }
  return { details, figures };
}

// ---------------------------------------------------------------- the view

export type LinkDocument = { requestId: number; title: string; status: "needed" | "received" | "accepted" | "replace"; reason: string | null; plainText: boolean };
// `scope` null: the page cannot say every key of it, so the box shows its text and no tick (FR27). The title and body are the published
// text's (authorization_texts), never the request's.
export type LinkAuthorization = { requestId: number; kind: AuthKind; title: string; body: string; scope: ScopeView | null; done: boolean };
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
      .map((r) => ({
        requestId: r.id,
        kind: r.authorization_kind as AuthKind,
        title: r.authorization_texts!.title,
        body: r.authorization_texts!.body,
        scope: describeScope(r.scope, r.authorization_kind),
        done: r.status === "done",
      })),
    offers: link.opportunityId === null ? [] : await linkOffers(db, link.opportunityId, link.contactId, link.timeZone),
  };
}

// C445 (Task F1-2f): with F1-2b's figures as the lender states them (STATED_COLUMNS); never basis_amount_cents or a commission (money grant)
const OFFER_COLUMNS = `id, amount_cents, net_disbursed_cents, total_repayment_cents, term_months, payment_cents, payment_frequency, fees_text, prepayment_text, personal_guarantee, collateral_text, holdback_text, rate_text, expires_on, ${STATED_COLUMNS.join(", ")}, disclosure_document_id, client_choice, submissions!inner(status, lenders!inner(name), opportunities!inner(contact_id))`;
type OfferRow = OfferFigures & { id: number; disclosure_document_id: number | null; client_choice: string | null; submissions: { status: string; lenders: { name: string } } };

// The published offers of the deal that are still the client's to see, oldest first, in full: only while the deal is still the link's
// contact's (final review M1, as link_disclosure_key and link_offer_choice check); an offer of a declined or withdrawn submission has left
// the link (fix round 1, I1, the rule of those two functions), and one past its expiry date in the client's time zone is marked expired (M8).
// Offers are the lender hub's (ruling PL17): without it on the client's plan none is read. The service role is not limited by the
// restrictive policies, so the plan is asked here.
async function offerViews(db: ScopedDb, opportunityId: number, contactId: number, timeZone: string, offerId?: number): Promise<OfferView[]> {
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
  return ((data ?? []) as OfferRow[])
    .filter((o) => !OFF_LINK_STATUSES.includes(o.submissions.status))
    .map(({ submissions, ...o }) => offerView({ ...o, lender: submissions.lenders.name, expired: o.expires_on !== null && o.expires_on < today }));
}

// What the page gets: every offer with its figures. Choosing never waits on an attached disclosure (EN661 m-7, revision 1.5, EN642), so
// the figures no longer wait for it either (fix round 1's M10 is undone).
async function linkOffers(db: ScopedDb, opportunityId: number, contactId: number, timeZone: string): Promise<OfferView[]> {
  return offerViews(db, opportunityId, contactId, timeZone);
}

// One offer's figures, for the disclosure route to send once the open is logged; [] when the link no longer shows it.
export async function linkOfferFigures(db: ScopedDb, link: Pick<DocumentLink, "contactId" | "opportunityId" | "timeZone">, offerId: number) {
  if (link.opportunityId === null) return [];
  return (await offerViews(db, link.opportunityId, link.contactId, link.timeZone, offerId))[0]?.figures ?? [];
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
  // the application while it is unfinished: the answers so far, to show again on steps 2 and 3
  application: { asked: boolean; signed: boolean; answers: Record<string, string | number | null> };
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
};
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
};

type PortalDeal = { name: string; custom: Record<string, unknown> | null; contacts: { companies: { name: string; custom: Record<string, unknown> | null } | null } | null };

// The portal's reads for one resolved link, through the client's scopedDb; the held boxes and the file view by the token's hash.
export async function portalView(db: ScopedDb, link: Pick<DocumentLink, "linkId" | "contactId" | "opportunityId" | "business">, token: string): Promise<PortalView> {
  const hash = tokenHash(token);
  const [row, requests, values, reviews, location, held, facts] = await Promise.all([
    db.select("document_links", "source").eq("id", link.linkId).maybeSingle(),
    db.select("document_requests", "kind, status").eq("link_id", link.linkId).in("kind", ["application", "details"]),
    db.select("vault_values", "kind").eq("contact_id", link.contactId).is("disposed_at", null),
    db.select("vault_value_reviews", "kind").eq("contact_id", link.contactId),
    db.select("locations", "phone").order("id").limit(1).maybeSingle(),
    db.rpc("link_held_boxes", { p_token_hash: hash }),
    db.rpc("link_portal_view", { p_token_hash: hash }),
  ]);
  for (const [what, result] of [["link", row], ["requests", requests], ["numbers", values], ["reviews", reviews], ["location", location], ["held boxes", held], ["file", facts]] as const) {
    if (result.error) throw failure(`read a portal's ${what}`, result.error.code);
  }
  const raw = facts.data as unknown as RawPortal | null; // null: the link died after it was resolved
  const f = raw?.file ?? null;
  let deal: PortalDeal | null = null;
  if (link.opportunityId !== null) {
    const read = await db.select("opportunities", "name, custom, contacts(companies(name, custom))").eq("id", link.opportunityId).maybeSingle();
    if (read.error) throw failure("read a portal's deal", read.error.code);
    deal = read.data as PortalDeal | null;
  }
  const asked = (requests.data ?? []) as { kind: string; status: string }[];
  const onFile = new Set([...((values.data ?? []) as { kind: string }[]), ...((reviews.data ?? []) as { kind: string }[])].map((v) => v.kind));
  const custom = deal?.custom ?? {};
  const company = deal?.contacts?.companies ?? null;
  const pick = (key: string) => {
    const v = custom[key];
    return typeof v === "string" || typeof v === "number" ? v : null;
  };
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
  };
}

/**
 * C441 (Task F1-2f, funding spec §12, §13.2, §13.4): the exact text step 5 shows, line by line, as the sign route keeps it with the
 * signature (link_application_text): the application's own words as its PDF prints them (`document`: identity numbers only as their last 4),
 * then each sign box step 5 shows (agreed now or on an earlier try, fix round 1 M1) in its published words and its scope in words when it
 * has one, then the e-records box, What this means and the disclosure consentStep hashes, then the small print. Fix round 1 (C1): every
 * line is split on its line breaks, as the PDF does (an answer typed on two lines), any other control character becomes a space, and blank
 * lines go, so no answer's own characters ever stop the signature.
 */
export function signedApplicationText(document: string[], boxes: { title: string; body: string; scope: ScopeView | null }[], disclosure: string[]): string[] {
  const lines = [
    ...document,
    ...boxes.flatMap((box) => [box.title, box.body, ...[...(box.scope?.details ?? []), ...(box.scope?.figures ?? [])].map((line) => `${line.label}: ${line.value}`)]),
    LINK_COPY.eRecords,
    LINK_COPY.eRecordsMore,
    ...disclosure,
    LINK_COPY.smallPrint,
  ];
  return lines.flatMap((text) => text.split(/\r\n|\r|\n/)).map((line) => line.replace(/\p{Cc}/gu, " ")).filter((line) => line.trim() !== "");
}

// The answers of steps 2 and 3, checked by the same schema as the page (src/lib/funding/intake.ts) and again by link_application_answers.
// "invalid" with each field's message; "closed" when the link asks for no application, it is signed, the file is closed or the client
// attested figures that would change (CR021). Nothing here logs an answer. Dates are checked on the client's calendar (`timeZone`), as the
// page checks them, never on UTC's (C469); the zone defaults to UTC for callers that pass none.
export type AnswersResult = { ok: true } | { ok: false; error: "invalid"; fieldErrors: Record<string, string> } | { ok: false; error: "closed" | "gone" };
export async function saveAnswers(db: ScopedDb, token: string, input: unknown, timeZone = "UTC"): Promise<AnswersResult> {
  const step = isRecord(input) ? input.step : undefined;
  const raw = isRecord(input) ? input.answers : null;
  const today = new Date(`${localDate(new Date(), timeZone)}T12:00:00Z`); // the client's today, as the page takes it (application-steps.tsx)
  const parsed = step === 2 ? step2Schema(today).safeParse(raw) : step === 3 ? step3Schema(today).safeParse(raw) : null;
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

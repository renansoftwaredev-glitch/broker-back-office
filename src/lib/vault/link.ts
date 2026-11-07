import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { AuthKind } from "@/lib/funding/authorizations";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { OFF_LINK_STATUSES, type OfferFigures, type OfferView, offerView } from "@/lib/funding/offers";
import { LINK_MAX_BODY_BYTES } from "@/lib/funding/thresholds";
import { formatMoney } from "@/lib/format";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { isRecord } from "@/lib/record";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";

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

// The live link with this token, and its business's name (FC33). The one unscoped read of ruling 54, in one query by the token's unique
// hash, which finds nothing for a token that was never issued, was turned off or has expired: the three read the same. A malformed token
// is never hashed or looked up. A database failure throws (the page shows its error page; a route answers with a retry message).
export async function resolveDocumentLink(admin: SupabaseClient<Database>, token: string): Promise<DocumentLink | null> {
  if (!isLinkToken(token)) return null;
  const { data, error } = await admin
    .from("document_links")
    .select("id, client_id, contact_id, opportunity_id, clients!inner(name, timezone)")
    .eq("token_hash", tokenHash(token))
    .is("revoked_at", null)
    .is("clients.deleted_at", null) // EN100: a link of a client in Deleted is as dead as an unknown one (the inner join drops the row)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) throw failure("read a document link", error.code);
  if (!data) return null;
  return {
    linkId: data.id,
    clientId: data.client_id,
    contactId: data.contact_id,
    opportunityId: data.opportunity_id,
    business: data.clients.name,
    timeZone: data.clients.timezone, // the client's today decides when an offer has expired (fix round 1, M8)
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
};

// What the link's page shows, in the order staff asked: titles and statuses (a reason only for "Please replace"), and each authorization's
// published text with its scope in words; then (Task 25) the published offers of the link's deal, each with whether a disclosure comes
// first, the lender's figures and the client's choice (never the disclosure itself, its id or the offer's basis amount). Takes the
// resolved link, whose business name it shows.
export async function linkView(db: ScopedDb, link: Pick<DocumentLink, "linkId" | "business" | "contactId" | "opportunityId" | "timeZone">): Promise<LinkView> {
  const { data, error } = await db
    .select("document_requests", "id, kind, status, reason, title, class, authorization_kind, scope, authorization_texts(title, body)")
    .eq("link_id", link.linkId)
    .order("position");
  if (error) throw failure("read a document link's requests", error.code);
  const rows = (data ?? []) as RequestRow[];
  return {
    business: link.business,
    documents: rows
      .filter((r) => r.kind === "document" || r.kind === "stip")
      .map((r) => ({
        requestId: r.id,
        title: r.title ?? "",
        status: r.status as LinkDocument["status"],
        reason: r.status === "replace" ? r.reason : null,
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

const OFFER_COLUMNS =
  "id, amount_cents, net_disbursed_cents, total_repayment_cents, term_months, payment_cents, payment_frequency, fees_text, prepayment_text, personal_guarantee, collateral_text, holdback_text, rate_text, expires_on, disclosure_document_id, client_choice, submissions!inner(status, lenders!inner(name), opportunities!inner(contact_id))";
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

// What the page gets. An offer with a disclosure carries no figures until the disclosure is opened (fix round 1, M10: the disclosure route
// sends them), unless the client already chose: they opened it then (FR48).
async function linkOffers(db: ScopedDb, opportunityId: number, contactId: number, timeZone: string): Promise<OfferView[]> {
  return (await offerViews(db, opportunityId, contactId, timeZone)).map((o) => (o.hasDisclosure && o.choice === null ? { ...o, figures: [] } : o));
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

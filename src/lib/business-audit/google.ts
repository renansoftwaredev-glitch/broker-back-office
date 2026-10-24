// Google's live data for an audit (Audit Task 9; spec §5.6, §5.7, §5.10, §7, §12; plan refresh §T9), through Places API (New) on
// AUDIT_GOOGLE_API_KEY (a server-only Vercel variable). Facts read 2026-10-22 on Google's pages (refresh §2 V1-V6):
//  * Text Search is POST https://places.googleapis.com/v1/places:searchText with X-Goog-Api-Key and X-Goog-FieldMask; pageSize (1-20)
//    replaces the deprecated maxResultCount. Place Details is GET .../v1/places/<id>.
//  * A request bills the highest SKU among its fields: finding the place (id, displayName, formattedAddress) is Text Search Pro; the
//    listing (rating, userRatingCount, regularOpeningHours, websiteUri, nationalPhoneNumber) is Place Details Enterprise; the nearby places
//    with their ratings are Text Search Enterprise. Photos and reviews are never asked for.
//  * Only the place ID may be kept. Nothing here is written anywhere: no table, no log, no frozen report. Each call adds one to
//    business_audit_usage for its SKU, with the member's own session (business_audit_usage_add checks access).
// Every call is fetch(..., { cache: "no-store" }). Errors are codes (PLACES_HTTP_<status>, PLACES_TIMEOUT, PLACES_UNREACHABLE); no
// response is logged. Tests and the e2e run point PLACES_BASE_URL at a mock (refused in production).
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import type { Supabase } from "@/lib/actions/common";
import { testBase } from "@/lib/connectors/test-override";
import { perMinute } from "@/lib/rate-limit";
import { INDUSTRY_AUDITS } from "./industries";
import { type LiveFinding, liveFindings, NEARBY_COUNT, type PlaceLive } from "./live";

const PLACES = "https://places.googleapis.com";
export const FIND_MASK = "places.id,places.displayName,places.formattedAddress";
export const DETAILS_MASK = "id,displayName,formattedAddress,businessStatus,rating,userRatingCount,regularOpeningHours,websiteUri,nationalPhoneNumber,googleMapsUri,primaryType";
export const NEARBY_MASK = "places.id,places.displayName,places.rating,places.userRatingCount,places.websiteUri,places.googleMapsUri";
// [A] a person picks from 5 candidates; nearby asks one more than it shows, so the prospect can be removed and 3 stay (spec §5.10)
const FIND_PAGE = 5;
const NEARBY_PAGE = NEARBY_COUNT + 1;
const PLACES_TIMEOUT_MS = 10_000; // [A] Places answers in well under a second; a page waits at most this long
// the generic search term when the audit has no industry (spec §5.10 uses the pack's)
const GENERIC_TERM = "business";
// A place ID as Google writes them (letters, digits, - and _); anything else is never put in a path.
const PLACE_ID = /^[A-Za-z0-9_-]{1,300}$/;

// [A] refresh §T9: a member's live reads of Google (Show Google data and the printed report alike), 10 a minute, keyed by the member.
export const liveLookups = perMinute(10);

type Sku = "places_text_search_pro" | "places_details_enterprise" | "places_text_search_enterprise";
export type PlaceCandidate = { id: string; name: string; address: string };
export type LiveGoogle =
  | { state: "demo" | "no_place" | "not_set_up" }
  | { state: "error"; code: string }
  | { state: "ok"; at: string; place: PlaceLive | null; nearby: PlaceLive[]; term: string; findings: LiveFinding[] };

// The key, or, with the test override set (tests and the e2e run; refused in production), a stand-in the mock never checks.
function placesSetup(): { base: string; key: string } | null {
  const base = testBase("PLACES_BASE_URL");
  const key = process.env.AUDIT_GOOGLE_API_KEY?.trim() || (base ? "places-mock-only" : "");
  return key ? { base: base ?? PLACES, key } : null;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const nameOf = (p: Record<string, unknown>) => text(record(p.displayName).text) ?? "";

export function toPlace(raw: unknown): PlaceLive | null {
  const p = record(raw);
  const id = text(p.id);
  if (!id) return null;
  return {
    id, name: nameOf(p), address: text(p.formattedAddress), status: text(p.businessStatus), rating: num(p.rating), reviews: num(p.userRatingCount),
    hours: Object.keys(record(p.regularOpeningHours)).length > 0, website: text(p.websiteUri), phone: text(p.nationalPhoneNumber),
    mapsUrl: text(p.googleMapsUri)?.startsWith("https://") ? text(p.googleMapsUri) : null, type: text(p.primaryType),
  };
}

type Ctx = { supabase: Supabase; clientId: number };

async function call(ctx: Ctx, sku: Sku, mask: string, path: string, body: Record<string, unknown> | null): Promise<Record<string, unknown>> {
  const setup = placesSetup();
  if (!setup) throw new ProviderError("PLACES_NOT_SET_UP", null, false, null);
  let response: Response;
  try {
    response = await fetch(`${setup.base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-goog-api-key": setup.key, "x-goog-fieldmask": mask },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(PLACES_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ProviderError(timedOut ? "PLACES_TIMEOUT" : "PLACES_UNREACHABLE", null, true, null);
  }
  // an answered call is billed: counted whatever it said (spec §7 item 6)
  const { error } = await ctx.supabase.rpc("business_audit_usage_add", { p_client_id: ctx.clientId, p_sku: sku });
  if (error) console.error("audit usage not counted", { client: ctx.clientId, sku, code: error.code });
  if (!response.ok) throw new ProviderError(`PLACES_HTTP_${response.status}`, response.status, true, null);
  try {
    return record(await response.json());
  } catch {
    throw new ProviderError("PLACES_BAD_ANSWER", response.status, true, null);
  }
}

/** Google's candidate listings for a business name and city (Text Search Pro). */
export async function findPlaces(ctx: Ctx, query: { name: string; city: string }): Promise<PlaceCandidate[]> {
  const answer = await call(ctx, "places_text_search_pro", FIND_MASK, "/v1/places:searchText", { textQuery: `${query.name}, ${query.city}`, pageSize: FIND_PAGE });
  return (Array.isArray(answer.places) ? answer.places : []).flatMap((raw) => {
    const p = record(raw);
    const id = text(p.id);
    return id && PLACE_ID.test(id) ? [{ id, name: nameOf(p), address: text(p.formattedAddress) ?? "" }] : [];
  }).slice(0, FIND_PAGE);
}

/** The listing itself (Place Details Enterprise), or null when the place ID is not one Google writes. */
export async function placeLive(ctx: Ctx, placeId: string): Promise<PlaceLive | null> {
  if (!PLACE_ID.test(placeId)) return null;
  return toPlace(await call(ctx, "places_details_enterprise", DETAILS_MASK, `/v1/places/${encodeURIComponent(placeId)}`, null));
}

/** The nearby places Google lists for "<term> near <address>" (Text Search Enterprise): the prospect removed, the first 3 kept. */
export async function nearbyLive(ctx: Ctx, term: string, address: string, prospectId: string): Promise<PlaceLive[]> {
  const answer = await call(ctx, "places_text_search_enterprise", NEARBY_MASK, "/v1/places:searchText", { textQuery: `${term} near ${address}`, pageSize: NEARBY_PAGE });
  return (Array.isArray(answer.places) ? answer.places : []).map(toPlace).filter((p): p is PlaceLive => p !== null && p.id !== prospectId).slice(0, NEARBY_COUNT);
}

const one = <T>(embed: T | T[] | null | undefined): T | null => (Array.isArray(embed) ? (embed[0] ?? null) : (embed ?? null));
const codeOf = (error: unknown) => (error instanceof ProviderError ? error.code : "PLACES_FAILED");

/**
 * The live panel's data for one audit, read with the member's session (row-level security decides what shows): the listing, the nearby
 * places and the live gaps. Demo agencies make no call; an audit with no listing chosen makes none either.
 */
export async function liveGoogle(supabase: Supabase, clientId: number, auditId: number): Promise<LiveGoogle> {
  const [audit, client, search] = await Promise.all([
    supabase.from("business_audits").select("place_id, url, pack_key").eq("client_id", clientId).eq("id", auditId).maybeSingle(),
    supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).maybeSingle(),
    supabase.from("business_audit_checks").select("result").eq("client_id", clientId).eq("audit_id", auditId).eq("check_key", "search").maybeSingle(),
  ]);
  for (const read of [audit, client, search]) if (read.error) return { state: "error", code: `DB_${read.error.code ?? "UNKNOWN"}` };
  if (!audit.data) return { state: "error", code: "AUDIT_NOT_FOUND" };
  if (one(client.data?.agencies as { is_demo: boolean } | { is_demo: boolean }[] | null)?.is_demo) return { state: "demo" };
  if (!audit.data.place_id) return { state: "no_place" };
  if (!placesSetup()) return { state: "not_set_up" };
  const term = INDUSTRY_AUDITS[audit.data.pack_key ?? ""]?.search_term ?? GENERIC_TERM;
  const ctx = { supabase, clientId };
  try {
    const place = await placeLive(ctx, audit.data.place_id);
    const nearby = place?.address ? await nearbyLive(ctx, term, place.address, place.id) : [];
    const phones = record(search.data?.result).phones;
    const site = { url: audit.data.url, phones: Array.isArray(phones) ? phones.filter((p): p is string => typeof p === "string") : [] };
    return { state: "ok", at: new Date().toISOString(), place, nearby, term, findings: liveFindings(place, nearby, site, term) };
  } catch (error) {
    return { state: "error", code: codeOf(error) };
  }
}

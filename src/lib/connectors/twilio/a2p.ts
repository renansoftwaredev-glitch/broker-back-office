// A2P 10DLC help, the server half (engine Task 29): the business's website read for the review, each guided step's record read back from
// Twilio with the client's own Account SID and Auth Token, and the daily status read. EN123: a separately owned account files every step
// in Twilio's Console, so nothing here creates a profile, a brand or a campaign; only GET calls (task-29-verify.md rows 9-10). A record the
// API does not return (a Console-made one, row 11) is kept as entered by the owner, who sets its status by hand until a read works.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { safeGet } from "@/lib/automation/net";
import { testBase } from "@/lib/connectors/test-override";
import { htmlToText } from "@/lib/html-text";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import {
  A2P_STATUS_LABELS,
  A2P_STEP_MODES,
  A2P_STEPS,
  type A2pDraft,
  type A2pStatus,
  type A2pStep,
  a2pStatus,
  campaignStatus,
  type SitePage,
  STEP_SID,
} from "./a2p-checks";
import { asHold, type TwilioAuth, twilioCall } from "./client";

export { A2P_STEP_MODES };

// ---------------------------------------------------------------- the website (the review's 30891, 30908, 30932)

const MAX_BYTES = 65_536;

/** A page's words: scripts, styles and tags out, the common entities read (htmlToText, linear time: QF-3 SI1). */
export function pageText(html: string): string {
  return htmlToText(html, { drop: ["script", "style", "noscript"], tag: " " })
    .replace(/\s+/g, " ")
    .trim();
}

// safeGet in production (Task 12's address guard, GET, 64 KB, no redirects). A2P_SITE_BASE_URL, read at call time, sends the read to a
// test server's /__site?url=<address> instead (the mock): it carries nothing secret and is unset in production, as TWILIO_BASE_URL is.
async function get(url: string): Promise<{ status: number; location: string | null; text: string }> {
  const base = testBase("A2P_SITE_BASE_URL"); // refused in production (Task 89)
  if (!base) return safeGet(url);
  const response = await fetch(`${base}/__site?url=${encodeURIComponent(url)}`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const text = new TextDecoder().decode((await response.arrayBuffer()).slice(0, MAX_BYTES));
  return { status: response.status, location: response.headers.get("location"), text };
}

async function readPage(url: string | undefined): Promise<SitePage> {
  if (!url) return null;
  try {
    const page = await get(url.trim());
    if (page.status >= 300 && page.status < 400) return page.location && URL.canParse(page.location, url) ? { movedTo: new URL(page.location, url).toString() } : null;
    return page.status >= 200 && page.status < 300 ? pageText(page.text) : null;
  } catch {
    return null; // not https, an address inside, no answer: the review says it did not answer
  }
}

/** The website's home page and the privacy policy, as carriers would open them. */
export async function readSite(d: A2pDraft): Promise<{ home: SitePage; privacy: SitePage }> {
  const [home, privacy] = await Promise.all([readPage(d.website), readPage(d.privacy_url)]);
  return { home, privacy };
}

// ---------------------------------------------------------------- reading a step's record back

export type StepRead = { found: false } | { found: true; status: string | null; identity: string | null; codes: string[] };
type A2pRecord = { status?: unknown; identity_status?: unknown; campaign_status?: unknown; errors?: unknown };

const codesOf = (errors: unknown): string[] =>
  Array.isArray(errors)
    ? [...new Set(errors.map((e) => String((e as { error_code?: unknown })?.error_code ?? "")).filter((code) => /^\d{3,6}$/.test(code)))].slice(0, 20)
    : [];
const text = (value: unknown) => (typeof value === "string" && value.length <= 40 ? value : null);

/**
 * One step's record, read with the client's own credentials (GET only). 404 or 403: not returned (made in the Console, or not this
 * account's): `found: false`. A "not active" answer is the hold code (asHold); anything else throws as it is.
 */
export async function readStep(auth: TwilioAuth, step: A2pStep, sid: string, serviceSid: string | null, deadline?: number): Promise<StepRead> {
  if (!STEP_SID[step].test(sid)) return { found: false };
  try {
    if (step === "profile") {
      await twilioCall(auth, "trusthub", `/v1/CustomerProfiles/${sid}`, { deadline });
      return { found: true, status: null, identity: null, codes: [] };
    }
    if (step === "service_link") {
      await twilioCall(auth, "messaging", `/v1/Services/${sid}`, { deadline });
      return { found: true, status: null, identity: null, codes: [] };
    }
    if (step === "brand") {
      const brand = await twilioCall<A2pRecord>(auth, "messaging", `/v1/a2p/BrandRegistrations/${sid}`, { deadline });
      return { found: true, status: text(brand.status), identity: text(brand.identity_status), codes: codesOf(brand.errors) };
    }
    if (!serviceSid) return { found: false };
    const campaign = await twilioCall<A2pRecord>(auth, "messaging", `/v1/Services/${serviceSid}/Compliance/Usa2p/${sid}`, { deadline });
    return { found: true, status: text(campaign.campaign_status), identity: null, codes: codesOf(campaign.errors) };
  } catch (error) {
    if (error instanceof ProviderError && (error.status === 404 || error.status === 403)) return { found: false };
    throw asHold(error);
  }
}

// ---------------------------------------------------------------- the registration's state

export type StepDone = { at: string; read: boolean };
export type Registration = {
  brand_type: string;
  form: unknown;
  steps: unknown;
  profile_sid: string | null;
  brand_sid: string | null;
  campaign_sid: string | null;
  brand_status: string | null;
  brand_identity_status: string | null;
  campaign_status: string | null;
  rejection_codes: string[];
  fees_accepted_at: string | null;
  fees_brand_type: string | null;
  brand_resubmissions: number;
};
export const REGISTRATION_COLUMNS =
  "brand_type, form, steps, profile_sid, brand_sid, campaign_sid, brand_status, brand_identity_status, campaign_status, rejection_codes, fees_accepted_at, fees_brand_type, brand_resubmissions";

export function stepsOf(r: Pick<Registration, "steps">): Partial<Record<A2pStep, StepDone>> {
  const raw = typeof r.steps === "object" && r.steps !== null ? (r.steps as Record<string, unknown>) : {};
  const out: Partial<Record<A2pStep, StepDone>> = {};
  for (const step of A2P_STEPS) {
    const done = raw[step] as { at?: unknown; read?: unknown } | undefined;
    if (done && typeof done.at === "string") out[step] = { at: done.at, read: done.read === true };
  }
  return out;
}

export const brandApproved = (r: Pick<Registration, "brand_type" | "brand_status" | "brand_identity_status">) =>
  r.brand_status === "APPROVED" && (r.brand_type !== "sole_proprietor" || r.brand_identity_status === "VERIFIED");

/** Which step may be marked done now, or why not (in words). */
export function stepRefusal(r: Registration, step: A2pStep): string | null {
  if (!r.fees_accepted_at) return "Tick the line on Twilio's fees first: nothing is filed until you do.";
  if (r.rejection_codes.length) return "Fix what was rejected first, then press Fix and resubmit.";
  const done = stepsOf(r);
  const before = A2P_STEPS.slice(0, A2P_STEPS.indexOf(step));
  if (before.some((s) => !done[s])) return "Do the steps in order: finish the one before this first.";
  if (step === "service_link" && !brandApproved(r)) return "Wait for Twilio to approve the brand: we check every day, or tell us what Twilio shows.";
  return null;
}

/** The status the registration's values make (EN124), and its label for a2p_status_set. */
export const registrationStatus = (r: Registration): A2pStatus => a2pStatus(r);
export const statusLabel = (status: A2pStatus) => A2P_STATUS_LABELS[status];

// ---------------------------------------------------------------- the daily read (the Twilio poll calls it)

/**
 * Reads the brand and the campaign of the client's registration (only steps marked done; a record the API does not return keeps the
 * owner's own status), saves what Twilio says, and sets gate 5's status through a2p_status_set, which tells the client and the agency's
 * onboarding deal once per change. A "not active" answer throws (the poll marks the connection); any other failure is logged by code.
 */
export async function pollA2p(db: ScopedDb, auth: TwilioAuth, serviceSid: string | null, deadline: number): Promise<void> {
  const { data, error } = await db.select("a2p_registrations", REGISTRATION_COLUMNS).maybeSingle();
  if (error) throw new ProviderError(`DB_${error.code ?? "unknown"}`.slice(0, 64), null, false, null);
  const r = data as Registration | null;
  if (!r?.fees_accepted_at) return;
  const done = stepsOf(r);
  const next: Registration = { ...r };
  const steps: Record<string, StepDone> = { ...done };
  const codes: string[] = [];
  let lastError: string | null = null;
  for (const step of ["brand", "campaign"] as const) {
    const sid = step === "brand" ? r.brand_sid : r.campaign_sid;
    if (!done[step] || !sid) continue;
    let read: StepRead;
    try {
      read = await readStep(auth, step, sid, serviceSid, deadline);
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "TWILIO_ACCOUNT_INACTIVE") throw failure;
      lastError = failure instanceof ProviderError ? failure.code : "UNEXPECTED";
      console.error("twilio: an A2P status was not read", { code: lastError, step });
      continue;
    }
    if (!read.found) continue; // the owner's own status stays (EN123)
    steps[step] = { at: done[step]!.at, read: true };
    if (step === "brand") {
      next.brand_status = read.status;
      next.brand_identity_status = read.identity;
    } else next.campaign_status = read.status;
    if (read.status === "FAILED") codes.push(...read.codes);
  }
  const status = registrationStatus(next);
  const rejected = status === "rejected" ? [...new Set(codes.length ? codes : r.rejection_codes)] : [];
  const saved = await db
    .update("a2p_registrations", {
      brand_status: next.brand_status,
      brand_identity_status: next.brand_identity_status,
      campaign_status: next.campaign_status,
      rejection_codes: rejected,
      steps,
      last_error_code: lastError,
      checked_at: new Date().toISOString(),
    })
    .select("client_id");
  if (saved.error) throw new ProviderError(`DB_${saved.error.code ?? "unknown"}`.slice(0, 64), null, false, null);
  if (status === "not_started") return;
  const set = await db.rpc("a2p_status_set", { p_status: status, p_label: statusLabel(status) });
  if (set.error) throw new ProviderError(`DB_${set.error.code ?? "unknown"}`.slice(0, 64), null, false, null);
}

// ---------------------------------------------------------------- a shared registered service (F2-O, Ruling EN964)

/** A Messaging Service's A2P status from its campaign as Twilio gives it (GET only; one campaign per service, row 10); not_started with
 *  none. A "not active" answer is the hold code. */
export async function serviceCampaign(auth: TwilioAuth, serviceSid: string, deadline?: number): Promise<A2pStatus> {
  try {
    const body = await twilioCall<unknown>(auth, "messaging", `/v1/Services/${serviceSid}/Compliance/Usa2p`, { deadline });
    return campaignStatus(text(campaignRows(body)[0]?.campaign_status));
  } catch (error) {
    if (error instanceof ProviderError && (error.status === 404 || error.status === 403)) return "not_started";
    throw asHold(error);
  }
}

/** A list answer's rows under the key Twilio names (meta.key), else "compliance" (review m7c: the documented key, read from the answer). */
export function campaignRows(body: unknown): { campaign_status?: unknown }[] {
  if (typeof body !== "object" || body === null) return [];
  const answer = body as Record<string, unknown> & { meta?: { key?: unknown } };
  const rows = answer[typeof answer.meta?.key === "string" ? answer.meta.key : "compliance"];
  return Array.isArray(rows) ? (rows as { campaign_status?: unknown }[]) : [];
}

/** Gate 5's status for a client texting through a shared service: what Twilio says of its campaign, never set by hand (the registration
 *  was filed with the other app). */
export async function pollSharedA2p(db: ScopedDb, auth: TwilioAuth, serviceSid: string, deadline?: number): Promise<A2pStatus> {
  const status = await serviceCampaign(auth, serviceSid, deadline);
  const set = await db.rpc("a2p_status_set", { p_status: status, p_label: statusLabel(status) });
  if (set.error) throw new ProviderError(`DB_${set.error.code ?? "unknown"}`.slice(0, 64), null, false, null);
  return status;
}

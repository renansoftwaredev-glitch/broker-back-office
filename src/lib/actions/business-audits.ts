"use server";

// Audit Tasks 3, 8, 9 and 10 (audit spec §4, §5.5-§5.9, §7, §13): start an audit, find the business on Google, show Google's live data, the
// person checks (a test call or text, its follow-up, an observation, a screenshot), dismiss a finding, delete an audit, and the agency's site
// opt-out list. Thin: zod first, then the member's own session calls the definer functions, which check the member again and answer with a
// code (BA001-BA007, CR007), shown in words (CODE_MESSAGES).
// The service role (Ruling EN367, refresh §T10; pinned in tests/unit/admin-client-guard.test.ts) is used here only after the member's own
// session has read the audit through row-level security: to sign a screenshot's upload or download in the private audit-evidence bucket,
// to write a person check's findings, rebuilt here from the stored rows (carry C186: no member sends a finding sentence), and (Task AU-1)
// to save a person's 1-minute answer with the sentence built here, and to sign the audits' site pictures.
import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { type ObservationRow, OBSERVATION_FIELDS, type PersonCheck, personFindings, SOCIAL_NETWORKS, socialField, type TestRow } from "@/lib/business-audit/people";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import type { Json } from "@/lib/database.types";
import { findPlaces, type LiveGoogle, liveGoogle, liveLookups, type PlaceCandidate } from "@/lib/business-audit/google";
import { confirmSentences } from "@/lib/business-audit/confirm";
import { getAudit } from "@/lib/business-audit/load";
import { buildAuditReport } from "@/lib/business-audit/report";
import { reportInput } from "@/lib/business-audit/review";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { normaliseAuditUrl } from "@/lib/business-audit/parse";
import { kickAuditWorker } from "@/lib/business-audit/server";
import { hasAudits } from "@/lib/nav";
import { getEntitlements } from "@/lib/plans/entitlements";
import { perMinute } from "@/lib/rate-limit";
import { attempt, begin, blankText, dbFailure, fail, phone, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

const done = <T>(data: T): ActionResult<T> => {
  refresh();
  return { ok: true, data };
};

// The generated types call every argument non-null; null is "none" to these functions.
const orNull = <T>(value: T | null | undefined) => (value ?? null) as T;

const ADDRESS = "Enter the website address, like https://example.com";
// A public site's address as the reader can read it: http or https on its own port, a host with a dot, no credentials.
const siteAddress = z.string().transform((text, ctx) => {
  const url = normaliseAuditUrl(text);
  const parsed = url ? new URL(url) : null;
  if (!url || !parsed || parsed.port !== "" || !parsed.hostname.includes(".") || url.length > 2048) {
    ctx.issues.push({ code: "custom", message: ADDRESS, input: text });
    return "";
  }
  return url;
});

const startSchema = z
  .object({
    clientId: recordId(),
    url: siteAddress,
    companyId: recordId().nullish(),
    companyName: blankText(200),
    opportunityId: recordId().nullish(),
    // an industry with audit content (src/lib/business-audit/industries.ts), or null: "Other", the generic checks only
    packKey: z.string().refine((key) => Object.hasOwn(INDUSTRY_AUDITS, key), "Choose an industry").nullish(),
    // the listing's ID as Google writes it (letters, digits, - and _), never other text (fix round 1, M5; the table checks the same)
    placeId: blankText(300).refine((id) => id === null || /^[A-Za-z0-9_-]{1,300}$/.test(id), "Choose a listing Google found").nullish(),
    city: blankText(100).nullish(),
    notOnGoogle: z.boolean().nullish(),
  })
  .refine((s) => s.companyId || s.companyName, { error: "Enter the business name", path: ["companyName"] })
  .refine((s) => !(s.placeId && s.notOnGoogle), { error: "Choose a Google listing or Not on Google, not both", path: ["placeId"] });

/** Starts an audit of a business's website in Trifecta's own account. Returns its id. */
export async function startBusinessAudit(input: z.input<typeof startSchema>): Promise<ActionResult<{ auditId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(startSchema, input);
    const { data: id, error } = await supabase.rpc("business_audit_start", {
      p_client_id: data.clientId,
      p_url: data.url,
      p_company_id: orNull(data.companyId),
      p_company_name: orNull(data.companyName),
      p_opportunity_id: orNull(data.opportunityId),
      p_pack_key: orNull(data.packKey),
      p_place_id: orNull(data.placeId),
      p_city: orNull(data.city),
      p_not_on_google: data.notOnGoogle ?? false,
    });
    if (error) throw dbFailure(error, "start the audit");
    kickAuditWorker(); // the site checks start within seconds; the cron run (every minute) does the rest
    return done({ auditId: id as number });
  });
}

// [A] refresh §T9: each member may search Google, and show its live data, 10 times a minute each; every call is billed.
const GOOGLE_PER_MINUTE = 10;
const finds = perMinute(GOOGLE_PER_MINUTE);
const shows = liveLookups; // shared with the printed report's live strip (google.ts)
const TOO_MANY = "That is 10 Google lookups this minute. Try again in a minute.";
const NOT_SET_UP = "Google's data is not set up yet.";

// Google is asked only for the agency's own ai-agency account (hasAudits, the audit pages' own door; business_audit_start's BA001), and never
// for a demo agency. Read with the member's session: staff assigned to the account read its entitlements (not its plan row).
async function googleTarget(supabase: Supabase, clientId: number): Promise<"demo" | "ok"> {
  const [{ data, error }, access] = await Promise.all([
    supabase.from("clients").select("pack_key, agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).maybeSingle(),
    getEntitlements(clientId),
  ]);
  if (error) throw dbFailure(error, "load the account");
  const one = <T>(embed: T | T[] | null | undefined) => (Array.isArray(embed) ? (embed[0] ?? null) : (embed ?? null));
  const row = data as { pack_key: string | null; agencies: { is_demo: boolean } | { is_demo: boolean }[] | null } | null;
  if (!row) throw dbFailure({ code: "42501" }, "load the account");
  if (!hasAudits(row.pack_key, access)) throw dbFailure({ code: "BA001" }, "load the account");
  return one(row.agencies)?.is_demo ? "demo" : "ok";
}

const findSchema = z.object({ clientId: recordId(), name: requiredText("Enter the business name"), city: requiredText("Enter the city", 100) });

/** Google's candidate listings for the business (New audit's "Find on Google"); demo agencies get none and make no call. */
export async function findBusinessPlaces(input: z.input<typeof findSchema>): Promise<ActionResult<{ demo: boolean; places: PlaceCandidate[] }>> {
  return attempt<{ demo: boolean; places: PlaceCandidate[] }>(async () => {
    const { data, supabase, userId } = await begin(findSchema, input);
    if ((await googleTarget(supabase, data.clientId)) === "demo") return { ok: true, data: { demo: true, places: [] } };
    if (finds.full(userId)) throw fail(TOO_MANY);
    finds.add(userId);
    try {
      return { ok: true, data: { demo: false, places: await findPlaces({ supabase, clientId: data.clientId }, { name: data.name, city: data.city }) } };
    } catch (error) {
      const code = error instanceof Error ? error.message : "PLACES_FAILED";
      if (code !== "PLACES_NOT_SET_UP") console.error("audit place search failed", { client: data.clientId, code });
      throw fail(code === "PLACES_NOT_SET_UP" ? NOT_SET_UP : "Google did not answer. Try again, or choose Not on Google if you searched yourself.");
    }
  });
}

const showSchema = z.object({ clientId: recordId(), auditId: recordId() });

/** The audit's live Google data, read when a person asks for it (never on the page's refresh, carry C187). Nothing of it is stored. */
export async function showGoogleData(input: z.input<typeof showSchema>): Promise<ActionResult<LiveGoogle>> {
  return attempt<LiveGoogle>(async () => {
    const { data, supabase, userId } = await begin(showSchema, input);
    if ((await googleTarget(supabase, data.clientId)) === "demo") return { ok: true, data: { state: "demo" } };
    if (shows.full(userId)) throw fail(TOO_MANY);
    shows.add(userId);
    const live = await liveGoogle(supabase, data.clientId, data.auditId);
    if (live.state === "error") console.error("audit live data failed", { audit: data.auditId, code: live.code });
    return { ok: true, data: live };
  });
}

// ---------------------------------------------------------------- person checks (Task 10)

const at = z.iso.datetime({ offset: true, error: "Enter a date and time" });
const EVIDENCE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
// a screenshot of this audit's own folder, as beginEvidenceUpload names it (the table's check says the same)
const evidencePath = (clientId: number, auditId: number, path: string | null | undefined) =>
  !path || new RegExp(`^${clientId}/${auditId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(png|jpg|webp)$`).test(path);

// The audit as the member's session reads it (row-level security), still open to people (a full one, running or in review): a light audit
// (the lead engine's) takes nothing from people, as business_audit_open says (Task R6a-3 fix round 1, review m5).
async function openAudit(supabase: Supabase, clientId: number, auditId: number) {
  const { data, error } = await supabase.from("business_audits").select("id, status, mode, reader, url, pack_key").eq("client_id", clientId).eq("id", auditId).maybeSingle();
  if (error) throw dbFailure(error, "load the audit");
  if (!data) throw fail("Audit not found.");
  if (data.mode === "light") throw fail("A light check takes no additions; run a full check.");
  if (data.status !== "running" && data.status !== "review") throw fail("This audit is reviewed; start a new one.");
  return data;
}

// A person check's findings, rebuilt from the rows the member's session reads, then written with the service role for this client only
// (business_audit_findings_replace is the service role's). The browser never sends a finding.
async function rebuild(supabase: Supabase, clientId: number, auditId: number, checks: PersonCheck[]) {
  const [tests, observations, client] = await Promise.all([
    supabase.from("business_audit_tests").select("id, channel, placed_at, outside_hours, outcome, answer_seconds, reply_at, checked_until, evidence_id").eq("client_id", clientId).eq("audit_id", auditId),
    supabase.from("business_audit_observations").select("check_key, field, value, seen_at, evidence_id").eq("client_id", clientId).eq("audit_id", auditId),
    supabase.from("clients").select("timezone").eq("id", clientId).maybeSingle(),
  ]);
  for (const read of [tests, observations, client]) if (read.error) throw dbFailure(read.error, "load the person checks");
  const rows = { tests: (tests.data ?? []) as TestRow[], observations: (observations.data ?? []) as ObservationRow[] };
  const zone = client.data?.timezone || "UTC";
  const db = scopedDb(createAdminSupabase(), clientId);
  for (const check of checks) {
    const findings = personFindings(check, rows, new Date(), zone);
    const { error } = await db.rpc("business_audit_findings_replace", { p_audit_id: auditId, p_check_key: check, p_findings: findings as unknown as Json });
    if (error) throw dbFailure(error, "save the findings");
  }
}

const OUTCOMES = ["answered_live", "voicemail", "rang_out", "busy", "phone_menu", "not_textable", "not_delivered", "replied", "auto_reply", "no_reply", "waiting"] as const;
const testSchema = z
  .object({
    clientId: recordId(),
    auditId: recordId(),
    channel: z.enum(["call", "text"]),
    toNumber: phone,
    placedAt: at,
    outsideHours: z.boolean().nullish(),
    outcome: z.enum(OUTCOMES, { error: "Choose what happened" }),
    answerSeconds: z.int({ error: "Enter whole seconds" }).min(0, "Use 0 or more").max(600, "Use 600 seconds or fewer").nullish(),
    replyAt: at.nullish(),
    note: blankText(300).nullish(),
    storagePath: z.string().max(200).nullish(),
  })
  .refine((t) => t.toNumber, { error: "Enter the number you called or texted", path: ["toNumber"] })
  .refine((t) => evidencePath(t.clientId, t.auditId, t.storagePath), { error: "The screenshot is not this audit's", path: ["storagePath"] });

/** Logs a person's test call or text (from an ordinary phone), then rebuilds that check's findings from the stored tests. */
export async function logAuditTest(input: z.input<typeof testSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(testSchema, input);
    const { error } = await supabase.rpc("business_audit_test_log", {
      p_client_id: data.clientId, p_audit_id: data.auditId, p_channel: data.channel, p_to_number: data.toNumber!, p_placed_at: data.placedAt,
      p_outside_hours: orNull(data.outsideHours), p_outcome: data.outcome, p_answer_seconds: orNull(data.answerSeconds), p_reply_at: orNull(data.replyAt),
      p_note: orNull(data.note), p_storage_path: orNull(data.storagePath),
    });
    if (error) throw dbFailure(error, "log the test");
    await rebuild(supabase, data.clientId, data.auditId, ["response", "ads"]); // ads: its side-by-side sentence names a missed call
    return done(true as const);
  });
}

const followSchema = z
  .object({ clientId: recordId(), auditId: recordId(), testId: recordId(), replyAt: at.nullish(), checkedUntil: at.nullish() })
  .refine((f) => f.replyAt || f.checkedUntil, { error: "Enter when they answered, or that no one has yet", path: ["replyAt"] });

/** A missed call's call back or a text's first reply, or how long a person has looked for one; then the findings again. */
export async function followUpAuditTest(input: z.input<typeof followSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(followSchema, input);
    const { error } = await supabase.rpc("business_audit_test_follow_up", {
      p_client_id: data.clientId, p_audit_id: data.auditId, p_test_id: data.testId, p_reply_at: orNull(data.replyAt), p_checked_until: orNull(data.checkedUntil),
    });
    if (error) throw dbFailure(error, "save the follow-up");
    await rebuild(supabase, data.clientId, data.auditId, ["response", "ads"]);
    return done(true as const);
  });
}

// A field's value as a person types it: a count, a rating (0 to 5, one decimal) or a calendar date.
const fieldValue = (type: "number" | "date" | "count_of_10", field: string) =>
  type === "date"
    ? z.iso.date({ error: "Enter a date" })
    : field === "rating"
      ? z.coerce.number({ error: "Enter a number" }).min(0, "Use 0 to 5").max(5, "Use 0 to 5").transform((n) => Math.round(n * 10) / 10)
      : z.coerce.number({ error: "Enter a whole number" }).int("Enter a whole number").min(0, "Use 0 or more")
          .max(type === "count_of_10" ? 10 : 1_000_000, type === "count_of_10" ? "Use 0 to 10" : "Use a smaller number");
const FIELD_TYPES = new Map<string, { check: "reviews" | "ads" | "social"; type: "number" | "date" | "count_of_10" }>([
  ...OBSERVATION_FIELDS.reviews.map((f) => [f.field, { check: "reviews" as const, type: f.type }] as const),
  ...OBSERVATION_FIELDS.ads.map((f) => [f.field, { check: "ads" as const, type: f.type }] as const),
  ...(Object.keys(SOCIAL_NETWORKS) as (keyof typeof SOCIAL_NETWORKS)[]).map((n) => [socialField(n).field, { check: "social" as const, type: "date" as const }] as const),
]);
const observeSchema = z
  .object({
    clientId: recordId(),
    auditId: recordId(),
    check: z.enum(["reviews", "ads", "social"]),
    values: z.record(z.string().max(60), z.string().trim().max(20)),
    seenAt: at,
    note: blankText(300).nullish(),
    storagePath: z.string().max(200).nullish(),
  })
  .transform((o, ctx) => {
    const values: Record<string, number | string> = {};
    for (const [field, raw] of Object.entries(o.values)) {
      const known = FIELD_TYPES.get(field);
      if (!known || known.check !== o.check) {
        ctx.issues.push({ code: "custom", message: "Not a field of this check", path: ["values", field], input: field });
        continue;
      }
      if (raw === "") continue; // left blank: not seen
      const parsed = fieldValue(known.type, field).safeParse(raw);
      if (!parsed.success) ctx.issues.push({ code: "custom", message: parsed.error.issues[0]!.message, path: ["values", field], input: raw });
      else values[field] = parsed.data;
    }
    if (Object.keys(values).length === 0) ctx.issues.push({ code: "custom", message: "Fill in at least one field", path: ["values"], input: o.values });
    if (!evidencePath(o.clientId, o.auditId, o.storagePath)) ctx.issues.push({ code: "custom", message: "The screenshot is not this audit's", path: ["storagePath"], input: o.storagePath });
    return { ...o, values };
  });

/** Keeps what a person saw on the public listing, the ad libraries or a profile (typed by hand), then rebuilds that check's findings. */
export async function recordAuditObservation(input: z.input<typeof observeSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(observeSchema, input);
    for (const [field, value] of Object.entries(data.values)) {
      const { error } = await supabase.rpc("business_audit_observe", {
        p_client_id: data.clientId, p_audit_id: data.auditId, p_check_key: data.check, p_field: field, p_value: value, p_seen_at: data.seenAt,
        p_note: orNull(data.note), p_storage_path: orNull(data.storagePath),
      });
      if (error) throw dbFailure(error, "save what you saw");
    }
    await rebuild(supabase, data.clientId, data.auditId, [data.check]);
    return done(true as const);
  });
}

const uploadSchema = z.object({
  clientId: recordId(),
  auditId: recordId(),
  mime: z.enum(Object.keys(EVIDENCE_TYPES) as [keyof typeof EVIDENCE_TYPES], { error: "Choose a PNG, JPEG or WebP image" }),
});

/** A signed upload for a person's screenshot into this audit's own folder of the private bucket (a Server Action body caps at 1 MB). */
export async function beginEvidenceUpload(input: z.input<typeof uploadSchema>): Promise<ActionResult<{ path: string; token: string }>> {
  return attempt<{ path: string; token: string }>(async () => {
    const { data, supabase } = await begin(uploadSchema, input);
    await openAudit(supabase, data.clientId, data.auditId); // row-level security first
    const path = `${data.clientId}/${data.auditId}/${randomUUID()}.${EVIDENCE_TYPES[data.mime]}`;
    const admin = createAdminSupabase();
    const signed = await admin.storage.from("audit-evidence").createSignedUploadUrl(path);
    if (signed.error) {
      console.error("audit evidence upload not signed", { audit: data.auditId });
      throw fail("Could not reach the file store. Please try again.");
    }
    return { ok: true, data: { path: signed.data.path, token: signed.data.token } };
  });
}

const fileSchema = z.object({ clientId: recordId(), evidenceId: recordId() });
const EVIDENCE_URL_SECONDS = 60; // [A] long enough to open it, as the vault's

/** A one-minute address of a screenshot the member reaches (row-level security reads its evidence row first). */
export async function evidenceFileUrl(input: z.input<typeof fileSchema>): Promise<ActionResult<{ url: string }>> {
  return attempt<{ url: string }>(async () => {
    const { data, supabase } = await begin(fileSchema, input);
    const { data: row, error } = await supabase.from("business_audit_evidence").select("storage_path").eq("client_id", data.clientId).eq("id", data.evidenceId).maybeSingle();
    if (error) throw dbFailure(error, "load the evidence");
    if (!row?.storage_path) throw fail("This evidence has no file.");
    const admin = createAdminSupabase();
    const signed = await admin.storage.from("audit-evidence").createSignedUrl(row.storage_path, EVIDENCE_URL_SECONDS);
    if (signed.error) throw fail("Could not reach the file store. Please try again.");
    return { ok: true, data: { url: signed.data.signedUrl } };
  });
}

// ---------------------------------------------------------------- the 1-minute check and the pictures (Task AU-1)

const confirmSchema = z.object({
  clientId: recordId(),
  findingId: recordId(),
  found: z.boolean({ error: "Choose Yes or No" }),
  note: blankText(300).nullish(),
  storagePath: z.string().max(200).nullish(),
});
// the visitor items a person can judge by looking, which "It is not there" may answer on a Found (spec §8.2, R-M3; the definer says the same)
const VISITOR_CHECKS = new Set(["booking", "offers", "industry"]);
const VISITOR_KEYS = new Set(["phone_not_on_site", "no_privacy_policy"]);

/**
 * A person's answer on a still-to-check item (Yes it is there, or No), or "It is not there" on an automatic Found visitor item (spec §8.2).
 * The member's session reads the finding and its audit (row-level security) and must find an open item of a full walk-through audit (reader
 * 2) in running or review; the sentence and its twins' are built here (carry C186), then the service role saves it through scopedDb, as the
 * freeze does, and the definer checks the person, the audit and the finding again.
 */
export async function confirmAuditCheck(input: z.input<typeof confirmSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(confirmSchema, input);
    const { data: finding, error } = await supabase.from("business_audit_findings").select("id, audit_id, check_key, key, kind, status, origin, evidence_ids")
      .eq("client_id", data.clientId).eq("id", data.findingId).maybeSingle();
    if (error) throw dbFailure(error, "load the finding");
    if (!finding) throw fail("Finding not found.");
    const audit = await openAudit(supabase, data.clientId, finding.audit_id);
    if (audit.reader !== 2) throw fail("Run this audit again to use this check.");
    const answerable = finding.status === "open" && (finding.kind === "unsure"
      || (finding.kind === "ok" && finding.origin === "automatic" && !data.found && (VISITOR_CHECKS.has(finding.check_key) || VISITOR_KEYS.has(finding.key))));
    if (!answerable) throw fail("This check is answered already.");
    if (!evidencePath(data.clientId, finding.audit_id, data.storagePath)) throw fail("The screenshot is not this audit's");
    const [evidence, client] = await Promise.all([
      supabase.from("business_audit_evidence").select("id, kind, url").eq("client_id", data.clientId).in("id", finding.evidence_ids),
      supabase.from("clients").select("timezone").eq("id", data.clientId).maybeSingle(),
    ]);
    for (const read of [evidence, client]) if (read.error) throw dbFailure(read.error, "load the finding");
    // the page the finding names (its first page evidence), else the home page
    const named = new Map((evidence.data ?? []).map((e) => [e.id, e]));
    const page = finding.evidence_ids.map((id) => named.get(id)).find((e) => e?.kind === "page" && e.url)?.url ?? audit.url;
    const words = confirmSentences({
      key: finding.key, found: data.found, page, at: new Date().toISOString(), zone: client.data?.timezone || "UTC", pack: INDUSTRY_AUDITS[audit.pack_key ?? ""] ?? null,
    });
    if (!words) throw fail("This check cannot be answered here.");
    const { error: saveError } = await scopedDb(createAdminSupabase(), data.clientId).rpc("business_audit_finding_confirm", {
      p_audit_id: finding.audit_id, p_finding_id: finding.id, p_found: data.found, p_sentence: words.sentence, p_twins: words.twins as unknown as Json,
      p_user_id: userId, p_note: orNull(data.note), p_storage_path: orNull(data.storagePath),
    });
    if (saveError) throw dbFailure(saveError, "save the answer");
    return done(true as const);
  });
}

const PICTURES_MAX = 100; // the list's newest audits (load.ts LIST_MAX)
const PICTURE_URL_SECONDS = 600; // [A] spec §13: long enough for a lazy-loaded list and a screen share's first paint
const picturesSchema = z.object({ clientId: recordId(), auditIds: z.array(recordId()).max(PICTURES_MAX, "At most 100 audits") });
export type AuditPicture = { auditId: number; evidenceId: number; capturedAt: string; url: string };

/**
 * Each audit's site picture (the speed check's newest screenshot), signed for 10 minutes in one Storage call: only the evidence rows the
 * member's session reads (row-level security), and only files in the client's own audit folders. An audit with no picture is left out.
 */
export async function auditPictures(input: z.input<typeof picturesSchema>): Promise<ActionResult<AuditPicture[]>> {
  return attempt<AuditPicture[]>(async () => {
    const { data, supabase } = await begin(picturesSchema, input);
    if (data.auditIds.length === 0) return { ok: true, data: [] };
    const { data: rows, error } = await supabase.from("business_audit_evidence").select("id, audit_id, storage_path, captured_at")
      .eq("client_id", data.clientId).in("audit_id", data.auditIds).eq("kind", "screenshot").eq("check_key", "speed").order("captured_at", { ascending: false });
    if (error) throw dbFailure(error, "load the pictures");
    const newest = new Map<number, { id: number; audit_id: number; storage_path: string; captured_at: string }>();
    for (const r of rows ?? []) {
      if (r.storage_path !== null && r.storage_path.startsWith(`${data.clientId}/${r.audit_id}/`) && !newest.has(r.audit_id)) newest.set(r.audit_id, { ...r, storage_path: r.storage_path });
    }
    if (newest.size === 0) return { ok: true, data: [] };
    const admin = createAdminSupabase();
    const signed = await admin.storage.from("audit-evidence").createSignedUrls([...newest.values()].map((r) => r.storage_path), PICTURE_URL_SECONDS);
    if (signed.error) {
      console.error("audit pictures not signed", { client: data.clientId });
      throw fail("Could not reach the file store. Please try again.");
    }
    const urls = new Map(signed.data.flatMap((u) => (u.path && u.signedUrl && !u.error ? [[u.path, u.signedUrl] as const] : [])));
    return {
      ok: true,
      data: [...newest.values()].flatMap((r) => (urls.has(r.storage_path)
        ? [{ auditId: r.audit_id, evidenceId: r.id, capturedAt: r.captured_at, url: urls.get(r.storage_path)! }] : [])),
    };
  });
}

// ---------------------------------------------------------------- review and freeze (Task 13)

const freezeSchema = z.object({
  clientId: recordId(),
  auditId: recordId(),
  showEstimates: z.record(z.string().regex(/^[a-z0-9_]{1,60}$/), z.boolean()).default({}),
  includeEvidencePage: z.boolean().default(false),
  // Task AR-4a (AI readiness spec §5 item 4, PG5b): Show hours and money back (Assumption) on page 2, off unless the reviewer turns it on
  showReadinessFigures: z.boolean().default(false),
});

/**
 * Builds the report on the server from what the member's session reads (row-level security), checks it (auditFactsCheck), and freezes it
 * once with the service role for this client (carry C186: the browser sends only the reviewer's choices, never a report). Carry C358: it
 * sends the owner interview's saved time as it read it (none: null), and the freeze refuses the report when the interview changed since
 * (BA013), so an edit racing the freeze is never lost or half-frozen.
 */
export async function freezeAuditReport(input: z.input<typeof freezeSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(freezeSchema, input);
    const audit = await getAudit(supabase, data.clientId, data.auditId);
    if (!audit) throw fail("Audit not found.");
    if (audit.status !== "review") throw fail(audit.status === "done" ? "This audit is reviewed; start a new one." : "A check is still running. Freeze the report once every check has finished.");
    const read = await reportInput(supabase, data.clientId, audit, { show: data.showEstimates, evidencePage: data.includeEvidencePage, readinessFigures: data.showReadinessFigures });
    const built = buildAuditReport(read);
    if (!built.report) throw fail(`The report cannot be frozen yet. ${built.blockers.join(" ")}`.slice(0, 600));
    const { error } = await scopedDb(createAdminSupabase(), data.clientId).rpc("business_audit_review", {
      p_audit_id: data.auditId, p_report: built.report as unknown as Json, p_user_id: userId, p_interview_updated_at: orNull(read.interview?.savedAt),
    });
    if (error) {
      // fix round 1 (EN590, M3): BA013 asks the reviewer to check the preview, so the page shows the interview as stored now first
      if (error.code === "BA013") refresh();
      throw dbFailure(error, "freeze the report");
    }
    return done(true as const);
  });
}

const dismissSchema = z
  .object({ clientId: recordId(), findingId: recordId(), reason: blankText(300), dismiss: z.boolean() })
  .refine((d) => !d.dismiss || (d.reason?.length ?? 0) >= 3, { error: "Say why, in 3 to 300 characters", path: ["reason"] });

/** Dismisses a finding with the reason it is wrong, or opens it again. */
export async function dismissAuditFinding(input: z.input<typeof dismissSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dismissSchema, input);
    const { error } = await supabase.rpc("business_audit_finding_dismiss", {
      p_client_id: data.clientId, p_finding_id: data.findingId, p_reason: orNull(data.dismiss ? data.reason : null), p_dismiss: data.dismiss,
    });
    if (error) throw dbFailure(error, "save the finding");
    return done(true as const);
  });
}

const deleteSchema = z.object({ clientId: recordId(), auditId: recordId() });

/** Deletes an audit and everything in it (owners and admins). */
export async function deleteBusinessAudit(input: z.input<typeof deleteSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(deleteSchema, input);
    const { error } = await supabase.rpc("business_audit_delete", { p_client_id: data.clientId, p_audit_id: data.auditId });
    if (error) throw dbFailure(error, "delete the audit");
    return done(true as const);
  });
}

const SITE = "Enter a site address, like example.com";
// A pasted address is read for its host; kept in lower case without www., as the database keeps it.
const siteDomain = z.string().transform((text, ctx) => {
  const trimmed = text.trim().toLowerCase();
  const host = URL.canParse(trimmed) && /^https?:/.test(trimmed) ? new URL(trimmed).hostname : trimmed;
  const domain = host.replace(/\.$/, "").replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || domain.length > 253) {
    ctx.issues.push({ code: "custom", message: SITE, input: text });
    return "";
  }
  return domain;
});
const optOutSchema = z.object({ agencyId: recordId(), domain: siteDomain, on: z.boolean(), reason: blankText(300) });

/** Adds a site to the agency's opt-out list (no audit reads it again), or removes it (owners and admins). */
export async function setSiteOptOut(input: z.input<typeof optOutSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(optOutSchema, input);
    const { error } = await supabase.rpc("business_audit_optout_set", {
      p_agency_id: data.agencyId, p_domain: data.domain, p_on: data.on, p_reason: orNull(data.reason),
    });
    if (error) throw dbFailure(error, "save the opt-out list");
    return done(true as const);
  });
}

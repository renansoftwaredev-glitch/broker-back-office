// The audit worker (Audit Task 7; spec §4.2, §14; plan refresh §T7). It runs without a user, with the service role: it claims due checks
// across clients (business_audit_claim, by design, as engine_claim; never a client in Deleted or a demo agency), and saves each check through
// scopedDb for its own client (business_audit_check_save, under the claim's lease). One run takes the site checks of up to two audits and
// the slow checks (speed, answers) of one:
//  * the site checks read the site once per audit (robots.txt, the home page, the pages picked from its links), then siteFindings;
//  * speed asks Google's speed test only for a page the reader reads (robots.txt open, not refused), and keeps its screenshot in the
//    audit's own folder.
// Logs carry codes and ids only: no address, no page text, no key (spec §14).
// Task 15: the cron's runs in the 03:00 UTC hour also remove the evidence files the database listed (removeListedEvidence).
import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { jobOffCode } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Database, Json } from "@/lib/database.types";
import { dayIn } from "@/lib/format";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { answerFindings, faqFinding } from "./answer-rules";
import { AnswerError } from "./answers";
import { type DraftEvidence, type DraftFinding, draft } from "./checks";
import { detect } from "./fingerprints";
import { INDUSTRY_AUDITS } from "./industries";
import { phoneKey } from "./live";
import { type ParsedPage, parsePage } from "./parse";
import { pickPages } from "./pick";
import { PARTIAL_CODES, type Reader } from "./reader";
import { isAllowed } from "./robots";
import { type AuditServices, auditServices } from "./services";
import { findWords } from "./signals";
import { siteFindings, socialProfiles } from "./site-rules";
import { speedFindings } from "./speed";
import { REMOVE_BATCH, RETENTION_HOUR_UTC } from "./thresholds";

type Admin = SupabaseClient<Database>;
type Claimed = Database["public"]["Functions"]["business_audit_claim"]["Returns"][number];

export const SITE_CHECKS = ["search", "booking", "tools", "offers", "basics", "industry", "social"] as const;
export const SLOW_CHECKS = ["speed", "answers"] as const;
// [A] refresh §T7: the route works 90 s of its 120. A request starts no later than the budget less 10 s (a request takes at most
// READER_TIMEOUT_MS, 10 s). The kick after a start takes the site checks only, with the same budget (fix round 1, M4): a whole site read
// is up to 18 requests a second apart, so refresh §T7's 20 s left a 10 s window that cut it short; it ends as soon as the read is done.
export const AUDIT_BUDGET_MS = 90_000;
const LAST_REQUEST_MS = 10_000;
const SITE_AUDITS = 2; // [A] audits whose site checks one run takes
const SLOW_AUDITS = 1; // [A] and whose slow checks: Google's speed test alone takes 20 to 60 s (refresh §T6)
const SITE_PHONES_MAX = 5; // [A] the published numbers kept for the listing's phone match (Task 9) and the test call's number (Task 10)
// Words that say a business takes texts (spec §4.3), beside an sms: link.
const TEXTING_WORDS = ["text us", "send us a text", "call or text", "text or call", "text message us"];

type Saved = { kind: string; url?: string; pages?: string[]; fields?: string[]; captured_at: string; quote?: string; sha256?: string; storage_path?: string; note?: string };
type Outcome = {
  status: "done" | "skipped" | "failed" | "person";
  reason: string | null;
  result?: Record<string, Json>;
  findings?: DraftFinding[];
  evidence?: Saved[]; // evidence no finding names (a screenshot)
  cost?: number; // microcents this check spent (the answer sample)
};

// Puts a file in the audit-evidence bucket; false when Storage refused it.
type Store = (path: string, body: Buffer, contentType: string) => Promise<boolean>;

const codeOf = (error: unknown) => (error instanceof ProviderError ? error.code : failureCode(error));
const skipped = (reason: string): Outcome => ({ status: "skipped", reason });
const failed = (reason: string): Outcome => ({ status: "failed", reason });

// ---------------------------------------------------------------- the site

type SiteRead =
  | { code: string; at: string; url: string }
  | { code: null; pages: ParsedPage[]; partial: string[]; shas: Map<string, string>; read: { url: string; status: number; code: string | null }[];
      https: { used: boolean; certificate_ok: boolean; redirects_to_https: boolean | null; hsts: boolean }; googlebotBlocked: boolean; at: string };

// Exported for Task R6a-4's measure of the doubled fetch (EN428 C26): the finder reads a site, then the light audit reads it again here.
export async function readSite(reader: Reader, start: string, notAfter: number): Promise<SiteRead> {
  const home = await reader.page(start, notAfter);
  if (!home.html) return { code: home.code ?? `READER_HTTP_${home.status}`, at: home.fetched_at, url: home.final_url };
  const pages = [parsePage(home.final_url, home.html)];
  const partial = PARTIAL_CODES.has(home.code!) ? [home.final_url] : [];
  const shas = new Map([[home.final_url, home.sha256!]]);
  const read = [{ url: home.final_url, status: home.status, code: home.code }];
  for (const next of pickPages(pages[0]!, []).slice(1)) {
    const page = await reader.page(next, notAfter);
    read.push({ url: page.final_url, status: page.status, code: page.code });
    if (!page.html || shas.has(page.final_url)) continue;
    pages.push(parsePage(page.final_url, page.html));
    shas.set(page.final_url, page.sha256!);
    if (PARTIAL_CODES.has(page.code!)) partial.push(page.final_url);
  }
  const final = new URL(home.final_url);
  const used = final.protocol === "https:";
  // the plain address sends visitors to the secure one: seen already when the audit started from it, else asked once. Only an answer
  // counts (review I1): a followed redirect to https is yes, an answer without one is no; deferred, timed out or failed is unknown (null)
  let redirects: boolean | null = used && new URL(start).protocol === "http:";
  if (used && !redirects) {
    const probe = await reader.page(`http://${final.host}/`, notAfter);
    redirects = new URL(probe.final_url).protocol === "https:" ? true : probe.code === null ? false : null;
  }
  const robots = await reader.robots(final.origin, notAfter); // read already, for the home page
  return {
    code: null, pages, partial, shas, read, at: home.fetched_at,
    https: { used, certificate_ok: true, redirects_to_https: redirects, hsts: home.hsts },
    googlebotBlocked: robots.code === null && !isAllowed(robots.rules, "/", "Googlebot"),
  };
}

// Each finding's evidence as saved rows: the same evidence once, a page with its hash (never its HTML), a service's name in the note.
function toRows(findings: DraftFinding[], shas: Map<string, string>, extra: Saved[] = []) {
  const evidence: Saved[] = [...extra];
  const index = new Map<string, number>();
  const saved = (e: DraftEvidence): Saved => {
    if (e.kind === "page") return { kind: "page", url: e.url, captured_at: e.captured_at, ...(e.quote ? { quote: e.quote } : {}), ...(shas.has(e.url) ? { sha256: shas.get(e.url) } : {}) };
    if (e.kind === "pages_read") return { kind: "pages_read", pages: e.pages, captured_at: e.captured_at };
    if (e.kind === "quote") return { kind: "quote", ...(e.cited[0] ? { url: e.cited[0] } : {}), pages: e.cited, quote: e.excerpt, note: e.question.slice(0, 300), captured_at: e.captured_at };
    return { kind: "api", url: e.url, fields: e.fields, captured_at: e.captured_at, note: e.service };
  };
  const rows = findings.map((f) => ({
    key: f.key, kind: f.kind, severity: f.severity, sentence: f.sentence, values: f.values, tool: f.tool ? { ...f.tool, host_or_link: f.tool.host_or_link.slice(0, 200) } : null, measured_at: f.evidence[0]?.captured_at ?? new Date().toISOString(),
    evidence: f.evidence.map((e) => {
      const row = saved(e);
      const key = JSON.stringify(row);
      if (!index.has(key)) index.set(key, evidence.push(row) - 1);
      return index.get(key)!;
    }),
  }));
  return { evidence, findings: rows };
}

async function runSite(checks: Claimed[], reader: Reader, notAfter: number, zone: string): Promise<Map<number, Outcome & { shas?: Map<string, string> }>> {
  const audit = checks[0]!;
  const out = new Map<number, Outcome & { shas?: Map<string, string> }>();
  const all = (outcome: Outcome) => {
    for (const c of checks) out.set(c.id, outcome);
    return out;
  };
  let site: SiteRead;
  try {
    site = await readSite(reader, audit.url, notAfter);
  } catch (error) {
    return all(failed(codeOf(error)));
  }
  if (site.code === "ROBOTS_DISALLOWED") return all(skipped("ROBOTS_DISALLOWED"));
  if (site.code === "READER_CERTIFICATE") {
    // the certificate is the finding; the other checks could not read the site over it
    const problem = draft("certificate_problem", `Your site's security certificate was not valid when we read it on ${dayIn(site.at, zone)}.`,
      [{ kind: "page", url: site.url, captured_at: site.at }]);
    for (const c of checks) out.set(c.id, c.check_key === "basics" ? { status: "done", reason: null, findings: [problem] } : failed("READER_CERTIFICATE"));
    return out;
  }
  if (site.code !== null) return all(failed(site.code));

  const findings = siteFindings({
    pages: site.pages, partial: site.partial, capturedAt: site.at, detections: detect(site.pages, []), pack: INDUSTRY_AUDITS[audit.pack_key ?? ""] ?? null,
    https: site.https, googlebotBlocked: site.googlebotBlocked, zone,
  });
  const texting = site.pages.some((p) => p.sms.length > 0) || findWords(site.pages, TEXTING_WORDS) !== null;
  // the site's own published numbers (its tel: links), as E.164: a business's main line, never a person's (spec §5.5)
  const phones = [...new Set(site.pages.flatMap((p) => p.tel).map(phoneKey).filter((k): k is string => k !== null))].slice(0, SITE_PHONES_MAX).map((k) => `+1${k}`);
  for (const c of checks) {
    const mine = findings.filter((f) => f.check_key === c.check_key);
    // social: the profiles a site links to wait on a person for their newest posts (Task 10); no link is the information finding
    const status = c.check_key === "social" && !mine.some((f) => f.key === "no_social_links") ? "person" : "done";
    const result: Record<string, Json> = c.check_key === "search" ? { read: site.read, phones } : c.check_key === "booking" ? { texting }
      : c.check_key === "social" ? { profiles: socialProfiles(site.pages) } : {};
    out.set(c.id, { status, reason: null, findings: mine, result, shas: site.shas });
  }
  return out;
}

// ---------------------------------------------------------------- the slow checks

// The assistant-answer sample (Task 11; spec §5.3): the industry's questions for the audit's city, gated on Trifecta's own account's monthly AI
// cap only (refresh §T11: an own account has no AI tier); its cost goes to that account's AI usage (ai_usage_add) and to the check.
// The FAQ finding reads the home page the reader may read.
async function runAnswers(check: Claimed, services: AuditServices, notAfter: number, db: ScopedDb, zone: string): Promise<Outcome> {
  if (!services.answers) return skipped("NOT_SET_UP");
  const block = INDUSTRY_AUDITS[check.pack_key ?? ""];
  if (!block) return skipped("NO_QUESTIONS");
  const { data: audit, error } = await db.select("business_audits", "city, companies!business_audits_client_id_company_id_fkey(name, domain)").eq("id", check.audit_id).maybeSingle();
  if (error) return failed(`DB_${error.code ?? "UNKNOWN"}`);
  const row = audit as { city: string | null; companies: { name: string; domain: string | null } | null } | null;
  const [city, region] = (row?.city ?? "").split(",").map((part) => part.trim());
  if (!city) return skipped("NO_CITY");
  const facts = await db.rpc("ai_step_facts", {});
  if (facts.error) return failed(`DB_${facts.error.code ?? "UNKNOWN"}`);
  const cap = facts.data as { used_microcents?: number; cap_cents?: number | null; ai_off?: boolean; jobs_off?: string[] } | null;
  if (cap?.ai_off === true) return skipped("AI_OFF"); // AIO-1 B3: an owner or admin turned AI off for the account (the door refuses it too)
  if (cap?.jobs_off?.includes("audit")) return skipped(jobOffCode("audit")); // item 12: or the Business audit job (the door refuses it too)
  // Ruling EN970 (F2-P): a null cap is none (our own agency's account); a missing one is $0 (fail closed)
  if (cap?.cap_cents !== null && (cap?.used_microcents ?? 0) >= (cap?.cap_cents ?? 0) * 1_000_000) return skipped("AI_CAP_REACHED");

  const spend = async (model: string, cost: number) => {
    if (cost <= 0) return;
    const added = await db.rpc("ai_usage_add", { p_model: model, p_cost: cost });
    if (added.error) console.error("audit answer cost not counted", { audit: check.audit_id, code: added.error.code });
  };
  const domain = row?.companies?.domain ?? new URL(check.url).hostname.replace(/^www\./, "");
  let sample;
  try {
    sample = await services.answers({
      name: row?.companies?.name ?? domain, domain, city, region: region || null, timezone: null, questions: block.questions.map((q) => q.replaceAll("{city}", city)),
    }, notAfter, aiRun(db, "audit_answers"));
  } catch (error) {
    if (error instanceof AnswerError) {
      await spend(error.model, error.costMicrocents);
      return { ...failed(error.code), cost: error.costMicrocents };
    }
    throw error;
  }
  await spend(sample.model, sample.cost_microcents);
  const home = await services.reader.page(check.url, notAfter);
  const findings = [
    ...answerFindings(sample, { category: block.search_term, city, zone }),
    ...(home.html ? faqFinding(parsePage(home.final_url, home.html), home.fetched_at, zone) : []),
  ];
  return {
    status: "done", reason: null, findings, cost: sample.cost_microcents,
    result: { model: sample.model, searches: sample.searches, named: sample.items.map((i) => i.named), questions: sample.items.length },
  };
}

async function runSlow(check: Claimed, services: AuditServices, notAfter: number, store: Store, db: ScopedDb, zone: string): Promise<Outcome> {
  if (check.check_key === "answers") return runAnswers(check, services, notAfter, db, zone);
  if (!services.speed) return skipped("NOT_SET_UP");
  // never ask Google to load a page our reader would not read: robots.txt closes it (spec §3 rule 4), or the reader refuses it, such as a
  // home page that sends readers to another site (review M3). The same rules as the site checks: closed is skipped, anything else failed.
  const home = await services.reader.page(check.url, notAfter);
  if (!home.html) return home.code === "ROBOTS_DISALLOWED" ? skipped(home.code) : failed(home.code ?? `READER_HTTP_${home.status}`);
  const facts = await services.speed(check.url);
  const { screenshot, ...measured } = facts;
  const extra: Saved[] = [];
  if (screenshot) {
    const path = `${check.client_id}/${check.audit_id}/${randomUUID()}.${screenshot.mime === "image/jpeg" ? "jpg" : screenshot.mime.slice(6)}`;
    if (!(await store(path, Buffer.from(screenshot.base64, "base64"), screenshot.mime))) console.error("audit screenshot not stored", { audit: check.audit_id });
    else extra.push({ kind: "screenshot", storage_path: path, captured_at: facts.run_at, note: "Google's mobile speed test" });
  }
  return { status: "done", reason: null, findings: speedFindings(facts, check.url, zone), evidence: extra, result: { ...measured, request_hosts: measured.request_hosts.slice(0, 100) } as Record<string, Json> };
}

// ---------------------------------------------------------------- the run

async function save(db: ScopedDb, check: Claimed, outcome: Outcome & { shas?: Map<string, string> }): Promise<boolean> {
  const { evidence, findings } = toRows(outcome.findings ?? [], outcome.shas ?? new Map(), outcome.evidence);
  const { error } = await db.rpc("business_audit_check_save", {
    p_check_id: check.id, p_lock: check.locked_until, p_status: outcome.status, p_reason_code: outcome.reason as string, p_result: (outcome.result ?? {}) as Json,
    p_cost_microcents: outcome.cost ?? 0, p_evidence: evidence as unknown as Json, p_findings: findings as unknown as Json,
  });
  if (error) console.error("audit check not saved", { audit: check.audit_id, check: check.check_key, code: error.code });
  return !error;
}

/** Claims due checks and runs them; `slow: false` (the kick after a start) takes the site checks only. */
export async function runAuditWorker({ admin, services, budgetMs = AUDIT_BUDGET_MS, slow = true, now = Date.now }: {
  admin: Admin;
  services: AuditServices;
  budgetMs?: number;
  slow?: boolean;
  now?: () => number;
}): Promise<{ claimed: number; saved: number }> {
  const notAfter = now() + budgetMs - LAST_REQUEST_MS;
  const claim = async (keys: readonly string[], audits: number) => {
    const { data, error } = await admin.rpc("business_audit_claim", { p_keys: [...keys], p_audits: audits });
    if (error) throw new Error(`Could not claim audit checks (database error ${error.code})`);
    return data ?? [];
  };
  const site = await claim(SITE_CHECKS, SITE_AUDITS);
  let slowOnes: Claimed[] = [];
  const zones = new Map<number, string>();
  try {
    slowOnes = slow ? await claim(SLOW_CHECKS, SLOW_AUDITS) : [];
    // each claimed client's time zone, so every sentence's date is the account's day (fix round 1, I1): one read of the claimed clients only
    const ids = [...new Set([...site, ...slowOnes].map((c) => c.client_id))];
    if (ids.length > 0) {
      const { data, error } = await admin.from("clients").select("id, timezone").in("id", ids);
      if (error) throw new Error(`Could not read the accounts' time zones (database error ${error.code})`);
      for (const row of data ?? []) zones.set(row.id, row.timezone || "UTC");
    }
  } catch (error) {
    // a failure after a claim saves every claimed check as failed, so check_save requeues each once (fix round 2, R-M2); a throw left them
    // locked until the next claim marked them CHECK_LOST, a final failure
    const claimed = [...site, ...slowOnes];
    console.error("audit checks not run", { checks: claimed.length, code: codeOf(error) });
    const saved = await Promise.all(claimed.map((c) => save(scopedDb(admin, c.client_id), c, failed(codeOf(error)))));
    return { claimed: claimed.length, saved: saved.filter(Boolean).length };
  }
  const zoneOf = (clientId: number) => zones.get(clientId) ?? "UTC";
  const byAudit = new Map<number, Claimed[]>();
  for (const c of site) byAudit.set(c.audit_id, [...(byAudit.get(c.audit_id) ?? []), c]);
  // the speed test's screenshot, into its client's and audit's own folder of the private bucket
  const store: Store = async (path, body, contentType) => !(await admin.storage.from("audit-evidence").upload(path, body, { contentType, upsert: false })).error;

  const runs: Promise<[Claimed, Outcome & { shas?: Map<string, string> }][]>[] = [
    ...[...byAudit.values()].map(async (checks) => {
      const outcomes = await runSite(checks, services.reader, notAfter, zoneOf(checks[0]!.client_id));
      return checks.map((c): [Claimed, Outcome] => [c, outcomes.get(c.id)!]);
    }),
    ...slowOnes.map(async (c): Promise<[Claimed, Outcome][]> => {
      try {
        return [[c, await runSlow(c, services, notAfter, store, scopedDb(admin, c.client_id), zoneOf(c.client_id))]];
      } catch (error) {
        return [[c, failed(codeOf(error))]];
      }
    }),
  ];
  const done = (await Promise.all(runs)).flat();
  for (const [c, outcome] of done) if (outcome.status === "failed") console.error("audit check failed", { audit: c.audit_id, check: c.check_key, code: outcome.reason });
  const saved = await Promise.all(done.map(([c, outcome]) => save(scopedDb(admin, c.client_id), c, outcome)));
  return { claimed: done.length, saved: saved.filter(Boolean).length };
}

// ---------------------------------------------------------------- the daily retention pass (Audit Task 15; spec §9)

/** True in the UTC hour whose worker runs remove the listed evidence files: after audit-evidence-retention (03:05) and the purge (03:41). */
export const retentionHour = (at: number): boolean => new Date(at).getUTCHours() === RETENTION_HOUR_UTC;

/**
 * Removes the evidence files the database listed (business_audit_removals_due: the 13-month expiry, a purged client's folder, the orphans)
 * through the Storage API, then drops them for each client through scopedDb (business_audit_removals_done drops a path only once its
 * object is gone, so a missing object counts as removed). A Storage error leaves every row listed for the next run; running twice removes
 * nothing twice. Stops at `deadline`. Logs carry a client id, a status or a code, never a path. Returns how many paths were dropped.
 */
export async function removeListedEvidence({ admin, deadline, now = Date.now }: { admin: Admin; deadline: number; now?: () => number }): Promise<number> {
  let removed = 0;
  while (now() <= deadline) {
    const { data: due, error } = await admin.rpc("business_audit_removals_due", { p_limit: REMOVE_BATCH });
    if (error) throw new Error(`audit evidence removals: could not list the files (database error ${error.code})`);
    const byClient = new Map<number, string[]>();
    // a listed path is in its own client's folder (the list's own check); anything else is skipped, never removed
    for (const { client_id, storage_path } of due ?? []) if (storage_path.startsWith(`${client_id}/`)) byClient.set(client_id, [...(byClient.get(client_id) ?? []), storage_path]);
    if (byClient.size === 0) break;
    const { error: removeError } = await admin.storage.from("audit-evidence").remove([...byClient.values()].flat());
    if (removeError) {
      console.error("audit evidence files not removed", { status: "status" in removeError ? removeError.status : undefined });
      break;
    }
    let dropped = 0;
    for (const [clientId, paths] of byClient) {
      const { data, error: doneError } = await scopedDb(admin, clientId).rpc("business_audit_removals_done", { p_paths: paths });
      if (doneError) console.error("audit evidence removals not dropped", { client: clientId, code: doneError.code });
      else dropped += data ?? 0;
    }
    removed += dropped;
    if (dropped === 0 || (due ?? []).length < REMOVE_BATCH) break; // nothing moved, or nothing more listed: the next run goes on
  }
  return removed;
}

// ---------------------------------------------------------------- the lead engine's audits (Task R6a-3; Ruling EN414; EN428 C2, C28)
// The service role's entry points, called through scopedDb for Trifecta's own account; a refusal is a DbError with its code (BA001, BA002,
// BA004, BA008, 42501).

/** A finding as the contract's version 1 gives it (business_audit_findings_for_company: the newest reviewed audit's open gaps). */
export type ContractFinding = Database["public"]["Functions"]["business_audit_findings_for_company"]["Returns"][number];
/**
 * Version 2: also the newest auto_done light audit's gaps when no reviewed audit is newer (an auto_failed one, which read nothing, is
 * skipped), with the audit's mode and status and the finding's origin. One row per key, the newest; never a key a person dismissed on a
 * reviewed audit of the company.
 */
export type ContractFindingV2 = ContractFinding & { mode: "full" | "light"; origin: "automatic" | "person"; status: string };

const must = <T>({ data, error }: { data: T | null; error: { code?: string } | null }, what: string): T => {
  if (error || data === null) throw new DbError(what, error?.code);
  return data;
};

/**
 * Starts a light audit of the company's site: its 7 automated checks, no person task; the worker's next run takes it. Its id.
 * `holdUntil` (Task R6a-5 fix round 1, review m11): the checks start held until then (at most ten minutes), so the worker never takes them
 * before the caller's own claim (runLightAuditSite); a caller that stops before it loses nothing, the hold runs out.
 */
export async function startLightAudit(db: ScopedDb, input: { companyId: number; url: string; packKey: string; holdUntil?: string }): Promise<number> {
  return must(await db.rpc("business_audit_light_start", {
    p_company_id: input.companyId, p_url: input.url, p_pack_key: input.packKey, ...(input.holdUntil ? { p_hold_until: input.holdUntil } : {}),
  }), "start the light audit");
}

/** The company's findings, contract version 2 (business_audit_findings_v2_for_worker). */
export async function findingsV2(db: ScopedDb, companyId: number): Promise<ContractFindingV2[]> {
  return must(await db.rpc("business_audit_findings_v2_for_worker", { p_company_id: companyId }), "read the audit findings") as ContractFindingV2[];
}

/** [A] Task R6a-5 fix round 1 (EN448, review C1): the time a light audit's whole site read needs (up to 18 requests a second apart, plus slow answers). */
export const LIGHT_READ_MS = 30_000;

/**
 * Task R6a-5 (review m9, EN428 C26): a light audit's site checks now, read through the caller's reader (the finder's), so the one-second gap
 * per site holds across the finder's reads and the audit's. business_audit_light_claim holds the audit's other checks (speed) meanwhile and
 * lets them go after, for the worker. The checks saved, and `cut`: fix round 1 (EN448, review C1), a read is never a verdict unless it is
 * whole. With less than LIGHT_READ_MS before `notAfter` nothing is claimed; a read the deadline cut short (a request deferred) saves
 * nothing, and letting go with the claim's own lock queues its checks again as they were, for the worker. Either way `cut` is true.
 */
export async function runLightAuditSite(db: ScopedDb, auditId: number, reader: Reader, notAfter: number, zone: string): Promise<{ saved: number; cut: boolean }> {
  // no keys: the waiting checks go back to the worker, and the claimed ones with the lock `until` that were not saved are queued again
  const claim = async (keys: string[], until: string) =>
    must(await db.rpc("business_audit_light_claim", { p_audit_id: auditId, p_keys: keys, p_until: until }), "claim the light audit's site checks");
  if (notAfter - Date.now() < LIGHT_READ_MS) {
    await claim([], new Date().toISOString());
    return { saved: 0, cut: true };
  }
  const claimed = await claim([...SITE_CHECKS], new Date(notAfter + LAST_REQUEST_MS).toISOString());
  let cut = false;
  const mark = <T extends { code: string | null }>(result: T): T => {
    if (result.code === "READER_DEFERRED") cut = true;
    return result;
  };
  const watched: Reader = { robots: async (origin, until) => mark(await reader.robots(origin, until)), page: async (url, until) => mark(await reader.page(url, until)) };
  try {
    if (claimed.length === 0) return { saved: 0, cut };
    const outcomes = await runSite(claimed, watched, notAfter, zone);
    if (cut) return { saved: 0, cut };
    return { saved: (await Promise.all(claimed.map((c) => save(db, c, outcomes.get(c.id)!)))).filter(Boolean).length, cut };
  } finally {
    await claim([], claimed[0]?.locked_until ?? new Date().toISOString());
  }
}

/**
 * A full audit for a positive reply: the company's site from its newest audit, its person tasks the run owner's and marked optional. Its id.
 * Task R6f-2 (carry C246): on the reply's deal (the company's own; null: none), so "Use audit findings" finds it from the deal. R6f-3 (M1): a
 * deal of another company is left off (the audit starts with none), never refused.
 */
export async function startFullAuditForReply(db: ScopedDb, companyId: number, ownerUserId: string, opportunityId: number | null): Promise<number> {
  return must(await db.rpc("business_audit_reply_start", { p_company_id: companyId, p_owner_user_id: ownerUserId, p_opportunity_id: opportunityId as number }),
    "start the full audit");
}

/**
 * A run after an audit starts (site checks only), so its first results show within the minute; the cron run does the rest. It runs in
 * after(), within the start page's maxDuration (business-audits/new/page.tsx).
 */
export function kickAuditWorker(): void {
  const failedKick = (error: unknown) => console.error("audit kick failed", { code: codeOf(error) });
  try {
    after(async () => {
      try {
        await runAuditWorker({ admin: createAdminSupabase(), services: auditServices(), slow: false });
      } catch (error) {
        failedKick(error);
      }
    });
  } catch (error) {
    failedKick(error); // after() outside a request scope
  }
}

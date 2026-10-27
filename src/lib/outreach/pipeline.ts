// Task R6a-5 (spec "What runs, every weekday" steps 1-9 and 11-12, the yield gates; Rulings EN414, EN415, EN416; EN428 C2, C3, C22, C26):
// the daily finding pipeline. findDay works one running prospecting run of Trifecta's own account, under the run's lease (one worker at a
// time). The find job calls it every minute; each call does what its time allows and the next goes on:
//  1. settle: leads a person kept in Check these, and leads still waiting for one, get their light audit; a lead whose light audit is done
//     is qualified (tiers 1-5 against the run's minimum, 3 by default; hooks only_phone and no_booking): finished leads go to Ready, the rest
//     are skipped with their reason. A lead whose light audit's findings are stale (over 30 days) gets a new light audit first;
//  2. on a weekday from 05:00 in the account's zone, the day's pull is set once: the week's shortfall / 0.125. The coverage plan moves on
//     by itself past used-up areas (and tells the owners), and warns under 4 weeks of supply;
//  3. pull the next candidates of the current area (never one in the seen ledger, never Texas while it is off: OB017 skips the area and
//     the plan's later areas are pulled meanwhile), dedupe them (domain, then the phone's last 10 digits), and check each business: cleaned
//     out (closed, chain, national brand, opted out, blocked, a current client, already in the CRM, a word outreach never uses, no site), the
//     free pre-screen (a lead-generation site goes to Check these; a site that refuses our reader waits as a phone-only lead), its own site
//     confirmed, its licence, its published address (MX mandatory; a notice refuses), a published main line; then the lead, its finder's
//     company, its facts and its light audit, whose site checks are read through the same reader (review m9);
//  4. count "Didn't make it" by reason, set the yield gate and tell the owners when it trips.
// Step 10 (drafting the first email) is R6a-7's: `hooks.draftFirstEmail` is called once for each lead that reaches Ready (EN428 C3).
// R6a-7 fix round 1 (Ruling EN462, review task-r6a-7-review.md): R1 a call first tries step 10 again for the run's Ready leads whose first
// email was not written and that have a model call left (outbound_first_email_due), at most every 15 minutes of the job's time; R5 the hook
// answers "in_crm" when the lead's address is already a contact (the lead is dropped, never linked), counted in Didn't make it.
// The run never moves to Running by itself: a run that is not running is left as it is.
// Fix round 1 (Ruling EN448; review task-r6a-5-review.md): C1 the deadline is checked before each business, and every read of a business
// stops at it: a business cut short is unfinished (never a verdict, never counted, never seen; a later call checks it again), and a light
// audit's read cut short goes back to the worker; I1 a lead or business whose check throws is tried at most twice (a permanent error once),
// then skipped as check_failed, and the run goes on; I2 a platform's page is never a business's site; I3 a refusing site waits as a
// phone-only lead; m1 a pause stops the call; m2 the plan moves by an area's key; m3 a person's skip is never undone; m4 Ready and its
// signals in one step; m5 no re-check loop; m6 the day's pull in its own columns, the run's totals beside the plan's areas; m8 weekdays
// only; m9 a system skip keeps no address; m12 later areas while Texas waits; m13 lead-gen and a person's skips counted.
// Fix round 2 (Ruling EN451; re-review task-r6a-5-re-review-1.md): N1 a deferred read is a deadline cut only when the call's time is short;
// with time left it is the site's own Crawl-delay, and the call goes on; a business cut twice waits as a phone-only lead; N2 each area's
// supply is counted again before the plan moves; N3 the candidates bring each record's unseen twins; m2 the current area by its key;
// a failed try's second try is a later call's; every shared host's origin is no site (one list, hosts.ts); settle stops at a pause; a DNS
// lookup that times out is asked again by a later call before any 12-month verdict.
import "server-only";
import { randomUUID } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { phoneKey } from "@/lib/business-audit/live";
import { isSharedHost } from "@/lib/business-audit/hosts";
import { normaliseAuditUrl, type ParsedPage, siteHost } from "@/lib/business-audit/parse";
import { isPlatformHost, type Reader } from "@/lib/business-audit/reader";
import { findingsV2, runLightAuditSite, startLightAudit } from "@/lib/business-audit/server";
import { auditServices } from "@/lib/business-audit/services";
import { READER_TIMEOUT_MS } from "@/lib/business-audit/thresholds";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { isoToWallClock, localDate, localPeriod } from "@/lib/time";
import { type CoveragePlan, type Gate, nextArea, pullSize, weeksOf, yieldGate } from "./coverage";
import { dedupe, siteOf } from "./dedupe";
import type { Trade } from "./sources/overture";
import { type FoundAddress, findAddresses } from "./site/addresses";
import { confirmOwnSite } from "./site/confirm";
import { type Dns, hasMx, systemDns } from "./site/mx";
import { prescreen } from "./site/prescreen";
import { readSitePages } from "./site/read";
import { personEvidence, recheckFirst, signalsOf, tierOf } from "./tiers";
import { restrictedLead } from "./words";

export const DEFAULT_WEEKLY_TARGET = 36; // [A] spec: about 36 finished leads a week in ramp week 3, until the run's mailboxes give its target
export const FIND_HOUR = 5; // [A] 05:00 in the run's zone, Monday to Friday
const LEASE_SECONDS = 300;
const BATCH = 20; // candidates read at a time
const PARALLEL = 4; // [A] businesses checked at once: different sites, each with its own one-second gap
const SETTLE_MAX = 50; // leads looked at per call
const REDRAFT_MAX = 20; // R6a-7 fix round 1 (R1): Ready leads whose first email is tried again per call
// ponytail: the job is due every minute; a failure that lasts (the AI add-on off, no written replies left) would be tried and logged each
// minute per lead, so one try per run every 15 minutes. A per-lead next-try time if a lead's own failures need their own clock.
const REDRAFT_EVERY_MS = 15 * 60_000;
const START_MARGIN_MS = 45_000; // [A] no new business is started with less time than one takes (about 10 s a site plus slow answers)
const DEFAULT_BUDGET_MS = 240_000;
const MAX_ATTEMPTS = 2; // I1, N1, the DNS rule: tries of a business or lead, one a call
// I1: errors a retry cannot mend (a value the database refuses: bad input, a broken reference, a check), given up at once
const PERMANENT = new Set(["DB_22001", "DB_22023", "DB_22P02", "DB_23502", "DB_23503", "DB_23514"]);
const ATTEMPTS_KEPT = 500; // ponytail: the open tries are forgotten all at once past this (rows replaced by a release); per-row expiry if it matters
// the industry block each trade's light audit reads (packs/overlays); electrical has none
const TRADE_PACK: Record<Trade, string> = { hvac: "hvac", plumbing: "plumbing", roofing: "roofing", electrical: "", law: "law-firm" };
const FINISHED_STATES = ["ready", "approved", "contacted", "done", "ended"]; // ended: finished, and its run ended later (R6c-3, EN460 I3)

export const DIDNT_MAKE_IT = ["closed", "chain", "national_brand", "opted_out", "blocked", "client", "in_crm", "restricted_word", "no_site", "dead_site",
  "lead_gen", "refused_reader", "wrong_site", "no_phone", "no_address", "notice", "no_mx", "below_tier", "check_failed"] as const;
export type DidntMakeItReason = (typeof DIDNT_MAKE_IT)[number];
export type FindDayResult = { pulled: number; finished: number; didntMakeIt: Record<DidntMakeItReason, number>; gate: Gate; skipped?: "OB017" };
export type FindHooks = {
  // R6a-7 wires it (EN428 C3); "in_crm" (fix round 1, R5): the lead's address is already a contact, and the lead was dropped as in_crm
  draftFirstEmail?: (db: ScopedDb, leadId: number) => Promise<"in_crm" | void>;
  deadline?: number; // epoch ms; the job's share of the worker's budget
  reader?: Reader; // the audit's reader (tests: the site mock's)
  dns?: Dns; // tests: a fake resolver
};

type Licence = { board: string; type: string; number: string; expires_on: string | null; by: "phone" | "name" };
type Candidate = {
  id: number; source_id: string; release: string; area: string; name: string; category: Trade; address: string | null; city: string | null;
  state: string | null; postal: string | null; phone_e164: string | null; website: string | null; domain: string | null; brand: string | null;
  operating_status: string | null; licence_lines: string[] | null; drop_reason: DidntMakeItReason | null; licences: Licence[];
};
type AreaCounts = { candidates: number; qualified: number; addressed: number; finished: number; didnt: Partial<Record<DidntMakeItReason, number>> };
type Counts = {
  skipped?: "OB017" | null;
  supply_weeks?: number;
  by_person?: number; // m13: leads a person skipped before they were ever ready ("Skipped by a person"), with the run's Didn't make it
  today?: { day: string; pulled: number; finished: number; didnt: Partial<Record<DidntMakeItReason, number>> };
  total?: AreaCounts; // m6: the run's, for the yield gate; `areas` keeps only the plan's areas
  areas?: Record<string, AreaCounts>;
  // I1, N1, the DNS rule: tries not yet given up, by place:<id> (it threw), cut:<id> (a read deferred), dns:<id> (a lookup timed out), with
  // <id> the business's lowest record id, or lead:<lead id>
  attempts?: Record<string, number>;
  redrafted_at?: string; // R6a-7 fix round 1 (R1): when the run's missed first emails were last tried again (the job's time, ISO)
};
type Run = { id: number; name: string; status: string; kind: string; trades: string[]; coverage_plan: CoveragePlan; weekly_target: number | null; min_strength: number;
  find_counts: Counts; find_day: string | null; find_left: number; yield_gate: Gate };
type Lead = { id: number; state: string; company_id: number | null; audit_id: number | null; reason: string | null; place_record_ids: number[] };
type Fact = { lead_id: number; kind: string; value: Json };
// `tried`: the businesses (their lowest record id) already tried in this call: a later batch of the call leaves them for a later call
type Ctx = { db: ScopedDb; run: Run; zone: string; now: Date; deadline: number; reader: Reader; dns: Dns; hooks: FindHooks; counts: Counts; plan: CoveragePlan;
  result: FindDayResult; capped: boolean; tried: Set<number> };

const codeOf = (error: unknown) => (error instanceof ProviderError ? error.code : failureCode(error));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const timeLeft = (ctx: Ctx) => ctx.deadline - Date.now() > START_MARGIN_MS;
// C1: a request starts no later than the deadline less one request's longest time
const notAfter = (ctx: Ctx) => ctx.deadline - READER_TIMEOUT_MS;
const ok = <T>({ data, error }: { data: T | null; error: { code?: string } | null }, what: string): T => {
  if (error) throw new DbError(what, error.code);
  return data as T;
};
const zero = () => Object.fromEntries(DIDNT_MAKE_IT.map((r) => [r, 0])) as Record<DidntMakeItReason, number>;
const blank = (): AreaCounts => ({ candidates: 0, qualified: 0, addressed: 0, finished: 0, didnt: {} });
const sumOf = (areas: Record<string, AreaCounts> = {}): AreaCounts => Object.values(areas).reduce((t, a) => {
  for (const [r, n] of Object.entries(a.didnt ?? {})) t.didnt[r as DidntMakeItReason] = (t.didnt[r as DidntMakeItReason] ?? 0) + (n ?? 0);
  return { ...t, candidates: t.candidates + (a.candidates ?? 0), qualified: t.qualified + (a.qualified ?? 0), addressed: t.addressed + (a.addressed ?? 0),
    finished: t.finished + (a.finished ?? 0) };
}, blank());
const today = (ctx: Ctx) => ctx.counts.today!;

// ---------------------------------------------------------------- counting

// The area's counts and the run's totals together.
function bump(ctx: Ctx, area: string, change: (a: AreaCounts) => void) {
  ctx.counts.areas ??= {};
  change((ctx.counts.areas[area] ??= blank()));
  change((ctx.counts.total ??= blank()));
}
function countDidnt(ctx: Ctx, area: string, reason: DidntMakeItReason) {
  bump(ctx, area, (a) => void (a.didnt[reason] = (a.didnt[reason] ?? 0) + 1));
  today(ctx).didnt[reason] = (today(ctx).didnt[reason] ?? 0) + 1;
  ctx.result.didntMakeIt[reason] += 1;
}
function countPulled(ctx: Ctx, area: string) {
  bump(ctx, area, (a) => void (a.candidates += 1));
  today(ctx).pulled += 1;
  ctx.result.pulled += 1;
}

function gateOf(counts: Counts): Gate {
  const t = counts.total ?? blank();
  const didnt = Object.values(t.didnt).reduce((s, n) => s + (n ?? 0), 0) + (counts.by_person ?? 0);
  return yieldGate({ settled: t.finished + didnt, finished: t.finished, qualified: t.qualified, addressed: t.addressed });
}

// I1: a failed try of `key`, at most one a call (the caller tries each business and lead once a call); true when it is given up (a
// permanent error, or the second try, in a later call), so the caller settles it.
function givenUp(ctx: Ctx, key: string, code?: string): boolean {
  const attempts = (ctx.counts.attempts ??= {});
  const tries = (attempts[key] ?? 0) + 1;
  if ((code !== undefined && PERMANENT.has(code)) || tries >= MAX_ATTEMPTS) {
    delete attempts[key];
    return true;
  }
  if (Object.keys(attempts).length >= ATTEMPTS_KEPT) ctx.counts.attempts = {};
  ctx.counts.attempts[key] = tries;
  return false;
}
const forget = (ctx: Ctx, key: string) => void (ctx.counts.attempts && delete ctx.counts.attempts[key]);

// ---------------------------------------------------------------- the run's state

async function notice(ctx: Ctx, kind: "low_yield" | "low_address" | "area_moved" | "plan_used_up", key: string) {
  const { error } = await ctx.db.rpc("outbound_run_notice", { p_run_id: ctx.run.id, p_kind: kind, p_key: key });
  if (error) console.error("outbound notice failed", { runId: ctx.run.id, kind, code: error.code }); // the run's state is saved anyway
}

// m2: the plan's current area, by its key, and its warning, merged into the plan as it is now in one update (a person may have changed its
// areas meanwhile: their edit is kept, and an index it moved is never written)
async function savePlan(ctx: Ctx) {
  ok(await ctx.db.rpc("outbound_run_plan_set", {
    p_run_id: ctx.run.id, p_area_key: (ctx.plan.areas[ctx.plan.current]?.key ?? null) as string, p_warn: ctx.plan.warn ?? false,
  }), "save the run's plan");
}

async function saveCounts(ctx: Ctx) {
  // m6: only the plan's areas keep their own counts; the run's totals keep every area's
  const keys = new Set(ctx.plan.areas.map((a) => a.key));
  ctx.counts.areas = Object.fromEntries(Object.entries(ctx.counts.areas ?? {}).filter(([key]) => keys.has(key)));
  const gate = gateOf(ctx.counts);
  ok(await ctx.db.update("outbound_runs", { find_counts: ctx.counts as NonNullable<Json>, find_day: ctx.run.find_day, find_left: ctx.run.find_left, yield_gate: gate })
    .eq("id", ctx.run.id), "save the run's counts");
  if (gate !== "ok" && gate !== ctx.run.yield_gate) await notice(ctx, gate, today(ctx).day);
  ctx.run.yield_gate = gate;
  ctx.result.gate = gate;
}

// Moves the plan on (and tells the owners) once the current area's supply is used up; `weeks` per area as last counted.
async function movePlan(ctx: Ctx, currentWeeks: number) {
  const before = ctx.plan.current;
  ctx.plan = nextArea(ctx.plan, currentWeeks);
  if (ctx.plan.current !== before) {
    await savePlan(ctx);
    if (ctx.plan.current >= ctx.plan.areas.length) await notice(ctx, "plan_used_up", ctx.plan.areas.at(-1)?.key ?? "none");
    else await notice(ctx, "area_moved", ctx.plan.areas[ctx.plan.current]!.key);
  }
}

// m1: a pause (or stop) that lands during the call ends it before the next batch
async function running(ctx: Ctx): Promise<boolean> {
  const row = ok(await ctx.db.select("outbound_runs", "status").eq("id", ctx.run.id).maybeSingle(), "read the run's status") as { status: string } | null;
  return row?.status === "running";
}

// m13: the leads a person skipped before they were ever ready (Check these, kept), for Didn't make it ("Skipped by a person") and the gate.
// ponytail: reads their ids, so a run counts at most the API's row limit of them; a count query if a run's skips ever pass it.
async function personSkips(ctx: Ctx): Promise<number> {
  const rows = ok(await ctx.db.select("outbound_leads", "id").eq("run_id", ctx.run.id).eq("state", "skipped").not("decided_by", "is", null).is("verdict", null),
    "count the person's skips") as unknown[] | null;
  return (rows ?? []).length;
}

// ---------------------------------------------------------------- one business (steps 2 to 9)

const sortAddresses = (addresses: FoundAddress[]) => [...addresses].sort((a, b) => Number(b.role) - Number(a.role) || Number(a.personal) - Number(b.personal));

// `unknown`: no address has MX and a lookup could not tell (the DNS rule: asked again by a later call before no_mx stands)
async function addressOf(ctx: Ctx, pages: ParsedPage[]): Promise<{ address: FoundAddress | null; reason: DidntMakeItReason | null; unknown?: boolean }> {
  const found = findAddresses(pages);
  if (found.notice === "email") return { address: null, reason: "notice" }; // an SMS-only notice does not refuse
  if (found.addresses.length === 0) return { address: null, reason: "no_address" };
  const mx = new Map<string, boolean | null>();
  for (const a of sortAddresses(found.addresses)) {
    if (!mx.has(a.domain)) mx.set(a.domain, await hasMx(a.domain, ctx.dns));
    if (mx.get(a.domain)) return { address: a, reason: null };
  }
  return { address: null, reason: "no_mx", unknown: [...mx.values()].includes(null) };
}

// C1: one business's reads, each stopped at the call's deadline. A deferred request (its turn came after it) means the business was read
// only in part: `state.cut`. N1: the call itself stops only when its time is short (timeLeft, before each business): a deferral with time
// left is the site's own Crawl-delay.
function cutReader(ctx: Ctx) {
  const state = { cut: false };
  const until = notAfter(ctx);
  const mark = <T extends { code: string | null }>(result: T): T => {
    if (result.code === "READER_DEFERRED") state.cut = true;
    return result;
  };
  const reader: Reader = { robots: async (origin) => mark(await ctx.reader.robots(origin, until)), page: async (url) => mark(await ctx.reader.page(url, until)) };
  return { reader, state };
}

async function dropped(ctx: Ctx, group: Candidate[], reason: DidntMakeItReason): Promise<true> {
  ok(await ctx.db.rpc("outbound_seen_add", { p_place_record_ids: group.map((r) => r.id), p_lead_id: null as unknown as number }), "mark the business seen");
  countPulled(ctx, group[0]!.area);
  countDidnt(ctx, group[0]!.area, reason);
  return true;
}

// The open data's facts of a business: its trade, area and location.
function recordFacts(ctx: Ctx, rec: Candidate) {
  const area = ctx.plan.areas.find((a) => a.key === rec.area);
  const attribution = (rec.licence_lines ?? []).join("; ").slice(0, 300) || null;
  return {
    attribution,
    facts: [
      { kind: "trade", value: { label: "Trade", trade: rec.category }, source_kind: "overture", attribution },
      { kind: "area", value: { label: "Area", key: rec.area, name: area?.name ?? rec.area }, source_kind: "overture", attribution },
      { kind: "location", value: { label: "Location", city: rec.city, county: null, state: rec.state }, source_kind: "overture", attribution },
    ],
  };
}
const sourceRefs = (kept: Candidate[]) => kept.map((r) => ({ source: "overture", id: r.source_id, release: r.release, area: r.area }));

// I3 (spec step 5, "Phone-only leads"): a site that refuses our reader is never read under another name; the business waits as a phone-only
// lead (skipped by nobody, with its reason and its published number, no light audit) for Phone first, which waits for the national registry.
async function phoneOnly(ctx: Ctx, group: Candidate[], reason: DidntMakeItReason, host: string): Promise<boolean> {
  const rec = group[0]!;
  const phone = group.map((r) => r.phone_e164).find((p) => p) ?? null;
  if (!phone) return dropped(ctx, group, reason);
  const kept = group.slice(0, 10);
  const { facts, attribution } = recordFacts(ctx, rec);
  const leadId = ok(await ctx.db.rpc("outbound_leads_add", {
    p_run_id: ctx.run.id,
    p_lead: {
      name: rec.name, domain: host, place_record_ids: kept.map((r) => r.id), state: "skipped", reason, source_refs: sourceRefs(kept),
      facts: [...facts, { kind: "phone", value: { label: "Phone", phone }, source_kind: "overture", attribution }],
    } as Json,
  }), "add the phone-only lead");
  if (leadId === null) return false; // another worker added it, or the run stopped (m1)
  countPulled(ctx, rec.area);
  countDidnt(ctx, rec.area, reason);
  return true;
}

// N1: a business whose read was deferred is unfinished: never a verdict, never seen. With the call's time short that was the deadline; with
// time left, the site's own Crawl-delay put its pages past the call's window. At its second deferral, in a later call, it waits as a
// phone-only lead (the I3 path).
async function unfinished(ctx: Ctx, group: Candidate[], id: number, host: string): Promise<boolean> {
  return givenUp(ctx, `cut:${id}`) ? phoneOnly(ctx, group, "refused_reader", host) : false;
}

// True when the business is settled (dropped, or a lead); false when it is unfinished (C1, N1: cut short; m1: the run stopped; the DNS
// rule: a lookup that could not tell), checked again by a later call. `id`: its lowest record id.
async function checkBusiness(ctx: Ctx, group: Candidate[], id: number): Promise<boolean> {
  const rec = group[0]!;
  const cleaned = group.map((r) => r.drop_reason).find((r) => r !== null);
  if (cleaned) return dropped(ctx, group, cleaned);
  // I2: the business's own site among its records; a shared host's page (a platform, a directory, a link page, a builder's own domain, a
  // Google Site's origin: hosts.ts) is no site of its own
  const website = siteOf(group);
  const start = website ? normaliseAuditUrl(website) : null;
  if (!start || isSharedHost(new URL(start).hostname) || isPlatformHost(new URL(start).hostname)) return dropped(ctx, group, "no_site");
  const host = siteHost(start);
  if (restrictedLead({ name: rec.name, domain: host })) return dropped(ctx, group, "restricted_word");

  const { reader, state } = cutReader(ctx);
  const screened = await prescreen(start, reader, ctx.dns);
  if (state.cut) return unfinished(ctx, group, id, host);
  if (!screened.ok) {
    if (screened.reason === "national_brand") return dropped(ctx, group, "national_brand");
    // the DNS rule: a lookup that timed out is asked again by a later call; the second time it stands as dead
    if (screened.reason === "dns_unknown") return givenUp(ctx, `dns:${id}`) ? dropped(ctx, group, "dead_site") : false;
    return screened.phoneOnly ? phoneOnly(ctx, group, "refused_reader", host) : dropped(ctx, group, "dead_site");
  }
  const pages = await readSitePages(start, reader); // never after a phone-only pre-screen (review m9)
  if (state.cut) return unfinished(ctx, group, id, host);
  if (pages.length === 0) return dropped(ctx, group, "dead_site");
  const phones = [...new Set(group.map((r) => r.phone_e164 && phoneKey(r.phone_e164)).filter((p): p is string => !!p))];
  const licences = group.flatMap((r) => r.licences ?? []);
  const numbers = licences.map((l) => l.number);
  const own = (phones.length ? phones : [undefined]).some((phone10) => confirmOwnSite(pages, { phone10, licenceNumbers: numbers, host }));
  if (!own) return dropped(ctx, group, "wrong_site");
  // the licence: its number on the site, or the licence file's number for this phone (TSBPE); no match only means no licence fact
  const licence = licences.find((l) => confirmOwnSite(pages, { licenceNumbers: [l.number], host })) ?? licences.find((l) => l.by === "phone") ?? null;
  const { address, reason, unknown } = await addressOf(ctx, pages);
  if (unknown && !givenUp(ctx, `dns:${id}`)) return false; // the DNS rule: no_mx stands only at the second unknown lookup
  // a published main line (R6a-6: test calls need one): the record's number, else the site's own
  const recordPhone = group.map((r) => r.phone_e164).find((p) => p) ?? null;
  const siteKey = pages.flatMap((p) => p.tel).map(phoneKey).find((k) => k !== null);
  const sitePhone = recordPhone ? null : siteKey ? `+1${siteKey}` : null;
  if (!recordPhone && !sitePhone) return dropped(ctx, group, "no_phone");
  const flagged = screened.flagged === "leadgen" && licence === null;
  if (flagged && reason) return dropped(ctx, group, "lead_gen"); // m13: a person is never asked about a site that cannot finish

  const { facts: base, attribution } = recordFacts(ctx, rec);
  const home = pages[0]!.url;
  const facts = [
    ...base,
    { kind: "website", value: { label: "Website", url: home }, source_kind: "site", source_ref: home },
    recordPhone
      ? { kind: "phone", value: { label: "Phone", phone: recordPhone }, source_kind: "overture", attribution }
      : { kind: "phone", value: { label: "Phone", phone: sitePhone }, source_kind: "site", source_ref: home },
    ...(licence ? [{ kind: "licence", value: { label: "Licensed", text: `${licence.number.startsWith(licence.type) ? "" : `${licence.type} `}${licence.number}${licence.expires_on ? `, active until ${licence.expires_on}` : ""}`,
      board: licence.board, number: licence.number, type: licence.type, expires_on: licence.expires_on }, source_kind: "state_record", attribution: "State licence record" }] : []),
    ...(address ? [{ kind: "email_found", value: { label: "Email found on", page: address.page }, source_kind: "site", source_ref: address.page, personal: address.personal }] : []),
    ...(flagged ? [{ kind: "site_flag", value: { label: "Check this site", why: "It looks like a lead-generation site" }, source_kind: "site", source_ref: home }] : []),
  ];
  const kept = group.slice(0, 10); // a lead keeps at most 10 place records
  const leadId = ok(await ctx.db.rpc("outbound_leads_add", {
    p_run_id: ctx.run.id,
    p_lead: {
      name: rec.name, domain: siteHost(home), place_record_ids: kept.map((r) => r.id), state: flagged ? "check" : "finding", email: address?.address ?? null,
      email_personal: address?.personal ?? false, reason, facts, source_refs: sourceRefs(kept),
    } as Json,
  }), "add the lead");
  if (leadId === null) return false; // another worker added this business (it counts there), or the run stopped (m1): checked again if it goes on
  countPulled(ctx, rec.area);
  const lead = { id: leadId, company_id: null, place_record_ids: kept.map((r) => r.id) };
  if (!flagged) await guardLead(ctx, lead, rec.area, () => startAudit(ctx, lead, home, rec.category, rec.area));
  return true;
}

// C1 and I1: one business of a batch, at most once a call. False when it waits for a later call: not started (too little time left), cut
// short, a lookup that could not tell, or a failed try that is not given up yet; a given-up one is seen and counted as check_failed.
async function tryBusiness(ctx: Ctx, group: Candidate[]): Promise<boolean> {
  const id = Math.min(...group.map((r) => r.id));
  if (!timeLeft(ctx) || ctx.tried.has(id)) return false;
  ctx.tried.add(id);
  const key = `place:${id}`;
  try {
    const settled = await checkBusiness(ctx, group, id);
    if (settled) for (const kind of ["place", "cut", "dns"]) forget(ctx, `${kind}:${id}`);
    return settled;
  } catch (error) {
    const code = codeOf(error);
    console.error("outbound candidate failed", { runId: ctx.run.id, placeRecordId: group[0]!.id, code });
    if (!givenUp(ctx, key, code)) return false;
    try {
      return await dropped(ctx, group, "check_failed");
    } catch (again) {
      console.error("outbound candidate not marked", { runId: ctx.run.id, placeRecordId: group[0]!.id, code: codeOf(again) });
      return false;
    }
  }
}

// ---------------------------------------------------------------- the light audit and the verdict (steps 7 and 9)

// A system skip: its reason (and strength), and no address kept (m9: a personal one has no use any more). False when a person decided the
// lead meanwhile (m3): nothing is written.
async function skipLead(ctx: Ctx, lead: Pick<Lead, "id" | "place_record_ids">, area: string, reason: DidntMakeItReason, tier?: { strength: number; hook: string | null }): Promise<boolean> {
  const { data, error } = await ctx.db.update("outbound_leads", {
    state: "skipped", reason, decided_at: new Date().toISOString(), email: null, email_personal: false, email_status: "none", address_source: null,
    ...(tier ? { strength: tier.strength, tier: tier.hook ?? "fits" } : {}),
  }).eq("id", lead.id).in("state", ["kept", "finding"]).select("id");
  if (error) throw new DbError("skip the lead", error.code);
  if (!data?.length) return false;
  ok(await ctx.db.rpc("outbound_seen_add", { p_place_record_ids: lead.place_record_ids, p_lead_id: lead.id }), "mark the business seen");
  countDidnt(ctx, area, reason);
  return true;
}

// I1: a lead's step that throws is tried again by the next call, at most twice (a permanent error once); then the lead is skipped as
// check_failed and the run goes on.
async function guardLead(ctx: Ctx, lead: Pick<Lead, "id" | "place_record_ids">, area: string, step: () => Promise<void>) {
  const key = `lead:${lead.id}`;
  try {
    await step();
    forget(ctx, key);
  } catch (error) {
    const code = codeOf(error);
    console.error("outbound lead failed", { runId: ctx.run.id, leadId: lead.id, code });
    if (!givenUp(ctx, key, code)) return;
    try {
      await skipLead(ctx, lead, area, "check_failed");
    } catch (again) {
      console.error("outbound lead not skipped", { runId: ctx.run.id, leadId: lead.id, code: codeOf(again) });
    }
  }
}

async function startAudit(ctx: Ctx, lead: Pick<Lead, "id" | "company_id" | "place_record_ids">, url: string, trade: Trade, area: string) {
  if (ctx.capped) return; // this month's light check limit: the lead waits
  let companyId = lead.company_id;
  if (companyId === null) {
    const row = ok(await ctx.db.select("outbound_leads", "company_id").eq("id", lead.id).maybeSingle(), "read the lead") as { company_id: number | null } | null;
    companyId = row?.company_id ?? null;
  }
  if (companyId === null) return;
  let auditId: number;
  try {
    // m11: its checks start held for this call's own claim below
    auditId = await startLightAudit(ctx.db, { companyId, url, packKey: TRADE_PACK[trade] ?? "", holdUntil: new Date(ctx.deadline).toISOString() });
  } catch (error) {
    if (error instanceof DbError && error.code === "BA002") return void (await skipLead(ctx, lead, area, "opted_out"));
    if (error instanceof DbError && error.code === "BA008") {
      ctx.capped = true;
      return;
    }
    if (!(error instanceof DbError && error.code === "BA004")) throw error;
    // I1: a light audit of the company runs already (a call stopped before it linked it): that one; a person's full audit: the lead waits
    const running = ok(await ctx.db.select("business_audits", "id").eq("company_id", companyId).eq("mode", "light").eq("status", "running")
      .order("id", { ascending: false }).limit(1).maybeSingle(), "read the running light audit") as { id: number } | null;
    if (!running) return;
    auditId = running.id;
  }
  // m3: never over a person's skip that landed meanwhile
  const { data: linked, error } = await ctx.db.update("outbound_leads", { state: "finding", audit_id: auditId }).eq("id", lead.id).in("state", ["kept", "finding"]).select("id");
  if (error) throw new DbError("link the light audit", error.code);
  if (!linked?.length) return; // its hold runs out and the worker reads it
  // C1: a read cut short is queued again for the worker; N1: the call stops only when its time is short (timeLeft, before each business)
  await runLightAuditSite(ctx.db, auditId, ctx.reader, notAfter(ctx), ctx.zone);
}

const factOf = (facts: Fact[], kind: string): Record<string, unknown> | null => {
  const value = facts.find((f) => f.kind === kind)?.value;
  return isObject(value) ? value : null;
};

async function qualify(ctx: Ctx, lead: Lead, facts: Fact[], area: string) {
  const findings = await findingsV2(ctx.db, lead.company_id!);
  if (recheckFirst(findings)) {
    // re-checked before any draft quotes them (spec "Stale proof"); m5: only what a light audit can measure again
    const website = factOf(facts, "website")?.url;
    const trade = factOf(facts, "trade")?.trade;
    if (typeof website === "string" && typeof trade === "string") return startAudit(ctx, lead, website, trade as Trade, area);
  }
  const person = personEvidence(facts);
  const tier = tierOf(findings, person);
  if (tier.strength < ctx.run.min_strength) return void (await skipLead(ctx, lead, area, "below_tier", tier));
  if (lead.reason) {
    const reason = (DIDNT_MAKE_IT as readonly string[]).includes(lead.reason) ? (lead.reason as DidntMakeItReason) : "no_address";
    if (await skipLead(ctx, lead, area, reason, tier)) bump(ctx, area, (a) => void (a.qualified += 1));
    return;
  }
  // m4: Ready and its signals in one step; false when the lead is no longer being checked (a person skipped it)
  const moved = ok(await ctx.db.rpc("outbound_lead_ready", {
    p_lead_id: lead.id, p_strength: tier.strength, p_tier: tier.hook ?? "fits",
    p_signals: signalsOf(findings, person).map((s) => ({ kind: s.kind, strength: s.strength, finding_id: s.findingId })) as Json,
  }), "queue the lead");
  if (!moved) return;
  const dropped = (await firstEmail(ctx, lead.id)) === "in_crm";
  bump(ctx, area, (a) => {
    a.qualified += 1;
    a.addressed += 1;
    if (!dropped) a.finished += 1;
  });
  if (dropped) return countDidnt(ctx, area, "in_crm"); // R6a-7 fix round 1 (R5)
  today(ctx).finished += 1;
  ctx.result.finished += 1;
}

// Step 10 for one lead (R6a-7): the hook; a failure is logged and the lead stays in Ready without an email, for redraft to try again.
async function firstEmail(ctx: Ctx, leadId: number): Promise<"in_crm" | void> {
  if (!ctx.hooks.draftFirstEmail) return;
  try {
    return await ctx.hooks.draftFirstEmail(ctx.db, leadId);
  } catch (error) {
    console.error("first email not drafted", { leadId, code: codeOf(error) });
  }
}

// R6a-7 fix round 1 (R1): step 10 again for the run's Ready leads whose first email was not written (the model busy, the AI add-on off, no
// written replies left, a function stopped mid-draft) and that have a model call left; the draft's call ledger caps the calls at 2 and the
// contact is made once, so a try never writes twice. At most every REDRAFT_EVERY_MS of the job's time (a time before the last try runs).
async function redraft(ctx: Ctx) {
  if (!ctx.hooks.draftFirstEmail) return;
  const since = ctx.now.getTime() - Date.parse(ctx.counts.redrafted_at ?? "");
  if (since >= 0 && since < REDRAFT_EVERY_MS) return;
  ctx.counts.redrafted_at = ctx.now.toISOString();
  const due = (ok(await ctx.db.rpc("outbound_first_email_due", { p_run_id: ctx.run.id, p_limit: REDRAFT_MAX }), "read the first emails to write") ?? []) as number[];
  for (const leadId of due) {
    if (!timeLeft(ctx) || !(await running(ctx))) break;
    // ponytail: a lead dropped here as in_crm (its contact failed at Ready, and one with its address came since) is not counted again
    await firstEmail(ctx, leadId);
  }
}

async function settle(ctx: Ctx) {
  const leads = (ok(await ctx.db.select("outbound_leads", "id, state, company_id, audit_id, reason, place_record_ids").eq("run_id", ctx.run.id)
    .in("state", ["kept", "finding"]).order("id").limit(SETTLE_MAX), "read the leads being checked") ?? []) as Lead[];
  if (leads.length === 0) return;
  const ids = leads.map((l) => l.id);
  const facts = (ok(await ctx.db.select("lead_facts", "lead_id, kind, value").in("lead_id", ids), "read the leads' facts") ?? []) as Fact[];
  const auditIds = leads.map((l) => l.audit_id).filter((id): id is number => id !== null);
  const audits = new Map(((auditIds.length ? ok(await ctx.db.select("business_audits", "id, status").in("id", auditIds), "read the light audits") : []) as { id: number; status: string }[])
    .map((a) => [a.id, a.status]));
  for (const lead of leads) {
    if (!timeLeft(ctx) || !(await running(ctx))) break; // m1 (re-review M6): a pause that lands during settle starts no more light audits
    const own = facts.filter((f) => f.lead_id === lead.id);
    const area = String(factOf(own, "area")?.key ?? ctx.plan.areas[ctx.plan.current]?.key ?? "unknown");
    const status = lead.audit_id === null ? null : audits.get(lead.audit_id);
    await guardLead(ctx, lead, area, async () => {
      if (lead.state === "kept" || status === null || status === undefined) {
        const website = factOf(own, "website")?.url;
        const trade = factOf(own, "trade")?.trade;
        if (typeof website === "string" && typeof trade === "string") await startAudit(ctx, lead, website, trade as Trade, area);
      } else if (status === "auto_failed") {
        await skipLead(ctx, lead, area, "dead_site"); // the audit could read nothing of the site
      } else if (status === "auto_done") {
        await qualify(ctx, lead, own, area);
      } // running: the worker finishes its speed check
    });
  }
}

// ---------------------------------------------------------------- the day's pull (steps 1 to 3)

async function setDay(ctx: Ctx, day: string) {
  const week = localPeriod("week", ctx.now, ctx.zone).start;
  const recent = (ok(await ctx.db.select("outbound_leads", "state").eq("run_id", ctx.run.id).gte("created_at", week), "count the week's leads") ?? []) as { state: string }[];
  const waiting = (ok(await ctx.db.select("outbound_leads", "id").eq("run_id", ctx.run.id).in("state", ["check", "kept", "finding"]), "count the leads in progress") ?? []) as unknown[];
  ctx.run.find_day = day;
  ctx.run.find_left = pullSize(ctx.run.weekly_target ?? DEFAULT_WEEKLY_TARGET, recent.filter((l) => FINISHED_STATES.includes(l.state)).length + waiting.length);
  await countSupply(ctx);
  const warned = ctx.plan.warn;
  await movePlan(ctx, ctx.plan.areas[ctx.plan.current]?.weeks ?? 0);
  if (ctx.plan.warn !== warned) await savePlan(ctx);
  ctx.counts.supply_weeks = Math.round(ctx.plan.areas.slice(ctx.plan.current).reduce((s, a) => s + (a.weeks ?? 0), 0) * 10) / 10;
}

// The supply left in each area from the current one on, in weeks at the run's target. N2: counted again whenever the plan may move (each
// area's weeks live only in memory), so an area that runs out in a later call moves the plan to the next area with supply, never past it.
async function countSupply(ctx: Ctx) {
  const target = ctx.run.weekly_target ?? DEFAULT_WEEKLY_TARGET;
  const supply = (ok(await ctx.db.rpc("outbound_supply", { p_run_id: ctx.run.id }), "count the supply") ?? []) as { area: string; candidates: number }[];
  const weeks = new Map(supply.map((s) => [s.area, weeksOf(Number(s.candidates), target)]));
  ctx.plan = { ...ctx.plan, areas: ctx.plan.areas.map((a) => (weeks.has(a.key) ? { ...a, weeks: weeks.get(a.key)! } : a)) };
}

// m12: the plan's next area after `after` (null: after the current one), pulled while the current one is skipped (Texas while it is off)
const laterArea = (ctx: Ctx, after: string | null): string | null => {
  const from = after === null ? ctx.plan.current : ctx.plan.areas.findIndex((a) => a.key === after);
  return from < 0 ? null : (ctx.plan.areas[from + 1]?.key ?? null);
};

async function pull(ctx: Ctx) {
  const day = localDate(ctx.now, ctx.zone);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const hour = Number(isoToWallClock(ctx.now.toISOString(), ctx.zone).slice(11, 13));
  if (weekday < 1 || weekday > 5) return; // m8: weekdays only
  if (ctx.run.find_day !== day && hour >= FIND_HOUR) await setDay(ctx, day);
  if (ctx.run.find_day !== day) return; // a day's pull is that day's: none before 05:00, and a remainder never carries over
  let borrowed: string | null = null; // m12: a later area of the plan, while the current one is skipped
  while (ctx.run.find_left > 0 && !ctx.capped && timeLeft(ctx)) {
    if (!(await running(ctx))) return; // m1
    const area = borrowed ?? ctx.plan.areas[ctx.plan.current]?.key; // m2: by the area's key
    if (!area) {
      ctx.run.find_left = 0; // the plan is used up
      return;
    }
    const { data, error } = await ctx.db.rpc("outbound_candidates", { p_run_id: ctx.run.id, p_limit: Math.min(BATCH, ctx.run.find_left), p_area: area });
    if (error?.code === "OB017") {
      // Texas is off (EN416): the area is skipped today (the owner sees OB017's words on the run); the plan's later areas go on
      ctx.counts.skipped = "OB017";
      ctx.result.skipped = "OB017";
      borrowed = laterArea(ctx, borrowed);
      if (!borrowed) return;
      continue;
    }
    if (error) throw new DbError("read the candidates", error.code);
    if (!borrowed) ctx.counts.skipped = null;
    const rows = (data ?? []) as unknown as Candidate[];
    if (rows.length === 0) {
      if (borrowed) {
        borrowed = laterArea(ctx, borrowed);
        if (!borrowed) return;
        continue;
      }
      await countSupply(ctx); // N2
      await movePlan(ctx, 0); // the current area is used up
      if (ctx.plan.current >= ctx.plan.areas.length) ctx.run.find_left = 0;
      continue;
    }
    const groups = dedupe(rows);
    let settled = 0;
    for (let i = 0; i < groups.length; i += PARALLEL) { // C1: tryBusiness checks the time before each business
      settled += (await Promise.all(groups.slice(i, i + PARALLEL).map((group) => tryBusiness(ctx, group)))).filter(Boolean).length;
    }
    ctx.run.find_left = Math.max(0, ctx.run.find_left - settled); // C1: a business not settled stays unseen and is pulled again
    await saveCounts(ctx);
    if (settled === 0) return; // I1: what is left of this batch waits for a later call (each business is tried once a call)
  }
}

// ---------------------------------------------------------------- findDay

const asCounts = (v: unknown): Counts => {
  const counts = { ...(isObject(v) ? v : {}) } as Counts & { day?: unknown; left?: unknown };
  delete counts.day; // m6: in their own columns now
  delete counts.left;
  counts.total ??= sumOf(counts.areas);
  return counts;
};
// m2: the current area where its current_key is (outbound_run_plan_set writes it), else the number `current`, as private.outbound_plan_current
// reads it, so a person's edit of the areas before it never moves the work
const asPlan = (v: unknown): CoveragePlan => {
  const plan = isObject(v) ? v : {};
  const areas = Array.isArray(plan.areas) ? (plan.areas as CoveragePlan["areas"]) : [];
  const byKey = typeof plan.current_key === "string" ? areas.findIndex((a) => a.key === plan.current_key) : -1;
  const current = byKey >= 0 ? byKey : Math.min(typeof plan.current === "number" ? plan.current : 0, areas.length);
  return { areas, current, ...(typeof plan.warn === "boolean" ? { warn: plan.warn } : {}) };
};

export async function findDay(db: ScopedDb, runId: number, now: Date, hooks: FindHooks = {}): Promise<FindDayResult> {
  const result: FindDayResult = { pulled: 0, finished: 0, didntMakeIt: zero(), gate: "ok" };
  const token = randomUUID();
  const zone = ok(await db.rpc("outbound_run_lease", { p_run_id: runId, p_token: token, p_seconds: LEASE_SECONDS }), "take the run's lease");
  const row = ok(await db.select("outbound_runs", "id, name, status, kind, trades, coverage_plan, weekly_target, min_strength, find_counts, find_day, find_left, yield_gate")
    .eq("id", runId).maybeSingle(), "read the run") as Run | null;
  result.gate = row?.yield_gate ?? "ok";
  if (!zone) return result; // another worker has this run
  try {
    if (!row || row.status !== "running" || row.kind !== "prospecting") return result;
    const counts = asCounts(row.find_counts);
    const day = localDate(now, zone);
    if (counts.today?.day !== day) counts.today = { day, pulled: 0, finished: 0, didnt: {} };
    const ctx: Ctx = {
      db, run: row, zone, now, deadline: hooks.deadline ?? Date.now() + DEFAULT_BUDGET_MS, reader: hooks.reader ?? auditServices().reader,
      dns: hooks.dns ?? systemDns(), hooks, counts, plan: asPlan(row.coverage_plan), result, capped: false, tried: new Set(),
    };
    try {
      // the day's work goes on when the retry cannot be read
      await redraft(ctx).catch((error) => console.error("first emails not tried again", { runId, code: codeOf(error) }));
      await settle(ctx);
      await pull(ctx);
    } finally {
      try {
        ctx.counts.by_person = await personSkips(ctx);
      } catch (error) {
        console.error("outbound person skips not counted", { runId, code: codeOf(error) }); // the last count stays
      }
      await saveCounts(ctx);
    }
    return result;
  } finally {
    const { error } = await db.rpc("outbound_run_lease", { p_run_id: runId, p_token: token, p_seconds: 0 });
    if (error) console.error("outbound lease not let go", { runId, code: error.code }); // it runs out by itself
  }
}

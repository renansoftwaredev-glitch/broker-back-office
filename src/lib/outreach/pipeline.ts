// Task R6a-5 (spec "What runs, every weekday" steps 1-9 and 11-12, the yield gates; Rulings EN414, EN415, EN416; EN428 C2, C3, C22, C26):
// the daily finding pipeline. findDay works one running prospecting run of Trifecta's own account, under the run's lease (one worker at a
// time). The find job calls it every minute; each call does what its time allows and the next goes on:
//  1. settle: leads a person kept in Check these, and leads still waiting for one, get their light audit; a lead whose light audit is done
//     is qualified (tiers 1-5 against the run's minimum, 3 by default; hooks only_phone and no_booking): finished leads go to Ready, the rest
//     are skipped with their reason. A lead whose findings are stale (over 30 days) gets a new light audit first;
//  2. on a weekday from 05:00 in the account's zone, the day's pull is set once: the week's shortfall / 0.125. The coverage plan moves on
//     by itself past used-up areas (and tells the owners), and warns under 4 weeks of supply;
//  3. pull the next candidates of the current area (never one in the seen ledger, never Texas while it is off: OB017 skips the area),
//     dedupe them (domain, then the phone's last 10 digits), and check each business: cleaned out (closed, chain, national brand, opted out,
//     blocked, a current client, already in the CRM, a word outreach never uses, no site), the free pre-screen (a lead-generation site goes
//     to Check these), its own site confirmed, its licence, its published address (MX mandatory; a notice refuses), a published main line;
//     then the lead, its finder's company, its facts and its light audit, whose site checks are read through the same reader (review m9);
//  4. count "Didn't make it" by reason, set the yield gate and tell the owners when it trips.
// Step 10 (drafting the first email) is R6a-7's: `hooks.draftFirstEmail` is called once for each lead that reaches Ready (EN428 C3).
// The run never moves to Running by itself: a run that is not running is left as it is.
import "server-only";
import { randomUUID } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { phoneKey } from "@/lib/business-audit/live";
import { type ParsedPage, siteHost } from "@/lib/business-audit/parse";
import type { Reader } from "@/lib/business-audit/reader";
import { findingsV2, runLightAuditSite, startLightAudit } from "@/lib/business-audit/server";
import { auditServices } from "@/lib/business-audit/services";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { isoToWallClock, localDate, localPeriod } from "@/lib/time";
import { type CoveragePlan, type Gate, nextArea, pullSize, weeksOf, yieldGate } from "./coverage";
import { dedupe } from "./dedupe";
import type { Trade } from "./sources/overture";
import { type FoundAddress, findAddresses } from "./site/addresses";
import { confirmOwnSite } from "./site/confirm";
import { type Dns, hasMx, systemDns } from "./site/mx";
import { prescreen } from "./site/prescreen";
import { readSitePages } from "./site/read";
import { personEvidence, signalsOf, tierOf } from "./tiers";
import { restrictedLead } from "./words";

export const DEFAULT_WEEKLY_TARGET = 36; // [A] spec: about 36 finished leads a week in ramp week 3, until the run's mailboxes give its target
export const FIND_HOUR = 5; // [A] 05:00 in the run's zone, Monday to Friday
const LEASE_SECONDS = 300;
const BATCH = 20; // candidates read at a time
const PARALLEL = 4; // [A] businesses checked at once: different sites, each with its own one-second gap
const SETTLE_MAX = 50; // leads looked at per call
const START_MARGIN_MS = 45_000; // [A] no new business is started with less time than one takes (about 10 s a site plus slow answers)
const DEFAULT_BUDGET_MS = 240_000;
// the industry block each trade's light audit reads (packs/overlays); electrical has none
const TRADE_PACK: Record<Trade, string> = { hvac: "hvac", plumbing: "plumbing", roofing: "roofing", electrical: "", law: "law-firm" };
const FINISHED_STATES = ["ready", "approved", "contacted", "done"];

export const DIDNT_MAKE_IT = ["closed", "chain", "national_brand", "opted_out", "blocked", "client", "in_crm", "restricted_word", "no_site", "dead_site",
  "refused_reader", "wrong_site", "no_phone", "no_address", "notice", "no_mx", "below_tier"] as const;
export type DidntMakeItReason = (typeof DIDNT_MAKE_IT)[number];
export type FindDayResult = { pulled: number; finished: number; didntMakeIt: Record<DidntMakeItReason, number>; gate: Gate; skipped?: "OB017" };
export type FindHooks = {
  draftFirstEmail?: (db: ScopedDb, leadId: number) => Promise<void>; // R6a-7 wires it (EN428 C3)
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
  day?: string; // the day whose pull was set
  left?: number; // candidates still to pull that day
  skipped?: "OB017" | null;
  supply_weeks?: number;
  today?: { day: string; pulled: number; finished: number; didnt: Partial<Record<DidntMakeItReason, number>> };
  areas?: Record<string, AreaCounts>;
};
type Run = { id: number; name: string; status: string; kind: string; trades: string[]; coverage_plan: CoveragePlan; weekly_target: number | null; min_strength: number;
  find_counts: Counts; yield_gate: Gate };
type Lead = { id: number; state: string; company_id: number | null; audit_id: number | null; reason: string | null; place_record_ids: number[] };
type Fact = { lead_id: number; kind: string; value: Json };
type Ctx = { db: ScopedDb; run: Run; zone: string; now: Date; deadline: number; reader: Reader; dns: Dns; hooks: FindHooks; counts: Counts; plan: CoveragePlan;
  result: FindDayResult; capped: boolean };

const codeOf = (error: unknown) => (error instanceof ProviderError ? error.code : failureCode(error));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const timeLeft = (ctx: Ctx) => ctx.deadline - Date.now() > START_MARGIN_MS;
const ok = <T>({ data, error }: { data: T | null; error: { code?: string } | null }, what: string): T => {
  if (error) throw new DbError(what, error.code);
  return data as T;
};
const zero = () => Object.fromEntries(DIDNT_MAKE_IT.map((r) => [r, 0])) as Record<DidntMakeItReason, number>;
const areaOf = (ctx: Ctx, key: string): AreaCounts => {
  ctx.counts.areas ??= {};
  return (ctx.counts.areas[key] ??= { candidates: 0, qualified: 0, addressed: 0, finished: 0, didnt: {} });
};
const today = (ctx: Ctx) => ctx.counts.today!;

// ---------------------------------------------------------------- counting

function countDidnt(ctx: Ctx, area: string, reason: DidntMakeItReason) {
  const a = areaOf(ctx, area);
  a.didnt[reason] = (a.didnt[reason] ?? 0) + 1;
  today(ctx).didnt[reason] = (today(ctx).didnt[reason] ?? 0) + 1;
  ctx.result.didntMakeIt[reason] += 1;
}
function countPulled(ctx: Ctx, area: string) {
  areaOf(ctx, area).candidates += 1;
  today(ctx).pulled += 1;
  ctx.result.pulled += 1;
}

function gateOf(counts: Counts): Gate {
  const areas = Object.values(counts.areas ?? {});
  const sum = (f: (a: AreaCounts) => number) => areas.reduce((s, a) => s + f(a), 0);
  const finished = sum((a) => a.finished);
  return yieldGate({ settled: finished + sum((a) => Object.values(a.didnt).reduce((s, n) => s + (n ?? 0), 0)), finished, qualified: sum((a) => a.qualified),
    addressed: sum((a) => a.addressed) });
}

// ---------------------------------------------------------------- the run's state

async function notice(ctx: Ctx, kind: "low_yield" | "low_address" | "area_moved" | "plan_used_up", key: string) {
  const { error } = await ctx.db.rpc("outbound_run_notice", { p_run_id: ctx.run.id, p_kind: kind, p_key: key });
  if (error) console.error("outbound notice failed", { runId: ctx.run.id, kind, code: error.code }); // the run's state is saved anyway
}

// The plan's current area and warning, merged into the plan as it is now (a person may have changed its areas meanwhile).
async function savePlan(ctx: Ctx) {
  const fresh = ok(await ctx.db.select("outbound_runs", "coverage_plan").eq("id", ctx.run.id).maybeSingle(), "read the run's plan") as { coverage_plan: CoveragePlan } | null;
  const plan = isObject(fresh?.coverage_plan) ? fresh.coverage_plan : ctx.run.coverage_plan;
  const areas = Array.isArray(plan.areas) ? plan.areas : [];
  const current = Math.min(ctx.plan.current, areas.length);
  ok(await ctx.db.update("outbound_runs", { coverage_plan: { ...plan, current, warn: ctx.plan.warn ?? false } as NonNullable<Json> }).eq("id", ctx.run.id), "save the run's plan");
}

async function saveCounts(ctx: Ctx) {
  const gate = gateOf(ctx.counts);
  ok(await ctx.db.update("outbound_runs", { find_counts: ctx.counts as NonNullable<Json>, yield_gate: gate }).eq("id", ctx.run.id), "save the run's counts");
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
    if (ctx.plan.current >= ctx.plan.areas.length) await notice(ctx, "plan_used_up", String(ctx.plan.areas.length));
    else await notice(ctx, "area_moved", String(ctx.plan.current));
  }
}

// ---------------------------------------------------------------- one business (steps 2 to 9)

const sortAddresses = (addresses: FoundAddress[]) => [...addresses].sort((a, b) => Number(b.role) - Number(a.role) || Number(a.personal) - Number(b.personal));

async function addressOf(ctx: Ctx, pages: ParsedPage[]): Promise<{ address: FoundAddress | null; reason: DidntMakeItReason | null }> {
  const found = findAddresses(pages);
  if (found.notice === "email") return { address: null, reason: "notice" }; // an SMS-only notice does not refuse
  if (found.addresses.length === 0) return { address: null, reason: "no_address" };
  const mx = new Map<string, boolean>();
  for (const a of sortAddresses(found.addresses)) {
    if (!mx.has(a.domain)) mx.set(a.domain, await hasMx(a.domain, ctx.dns));
    if (mx.get(a.domain)) return { address: a, reason: null };
  }
  return { address: null, reason: "no_mx" };
}

async function dropped(ctx: Ctx, group: Candidate[], reason: DidntMakeItReason) {
  countPulled(ctx, group[0]!.area);
  countDidnt(ctx, group[0]!.area, reason);
  ok(await ctx.db.rpc("outbound_seen_add", { p_place_record_ids: group.map((r) => r.id), p_lead_id: null as unknown as number }), "mark the business seen");
}

async function checkBusiness(ctx: Ctx, group: Candidate[]) {
  const rec = group[0]!;
  const cleaned = group.map((r) => r.drop_reason).find((r) => r !== null);
  if (cleaned) return dropped(ctx, group, cleaned);
  const website = group.map((r) => r.website).find((w) => w);
  if (!website) return dropped(ctx, group, "no_site");
  const host = siteHost(website);
  if (restrictedLead({ name: rec.name, domain: host })) return dropped(ctx, group, "restricted_word");

  const screened = await prescreen(website, ctx.reader, ctx.dns);
  if (!screened.ok) {
    return dropped(ctx, group, screened.reason === "national_brand" ? "national_brand" : screened.phoneOnly ? "refused_reader" : "dead_site");
  }
  const pages = await readSitePages(website, ctx.reader); // never after a phone-only pre-screen (review m9)
  if (pages.length === 0) return dropped(ctx, group, "dead_site");
  const phones = [...new Set(group.map((r) => r.phone_e164 && phoneKey(r.phone_e164)).filter((p): p is string => !!p))];
  const licences = group.flatMap((r) => r.licences ?? []);
  const numbers = licences.map((l) => l.number);
  const own = (phones.length ? phones : [undefined]).some((phone10) => confirmOwnSite(pages, { phone10, licenceNumbers: numbers, host }));
  if (!own) return dropped(ctx, group, "wrong_site");
  // the licence: its number on the site, or the licence file's number for this phone (TSBPE); no match only means no licence fact
  const licence = licences.find((l) => confirmOwnSite(pages, { licenceNumbers: [l.number], host })) ?? licences.find((l) => l.by === "phone") ?? null;
  const { address, reason } = await addressOf(ctx, pages);
  // a published main line (R6a-6: test calls need one): the record's number, else the site's own
  const recordPhone = group.map((r) => r.phone_e164).find((p) => p) ?? null;
  const siteKey = pages.flatMap((p) => p.tel).map(phoneKey).find((k) => k !== null);
  const sitePhone = recordPhone ? null : siteKey ? `+1${siteKey}` : null;
  if (!recordPhone && !sitePhone) return dropped(ctx, group, "no_phone");
  const flagged = screened.flagged === "leadgen" && licence === null;
  if (flagged && reason) return dropped(ctx, group, reason); // a person is never asked about a site that cannot finish

  const area = ctx.plan.areas.find((a) => a.key === rec.area);
  const attribution = (rec.licence_lines ?? []).join("; ").slice(0, 300) || null;
  const home = pages[0]!.url;
  const facts = [
    { kind: "trade", value: { label: "Trade", trade: rec.category }, source_kind: "overture", attribution },
    { kind: "area", value: { label: "Area", key: rec.area, name: area?.name ?? rec.area }, source_kind: "overture", attribution },
    { kind: "location", value: { label: "Location", city: rec.city, county: null, state: rec.state }, source_kind: "overture", attribution },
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
      email_personal: address?.personal ?? false, reason, facts, source_refs: kept.map((r) => ({ source: "overture", id: r.source_id, release: r.release, area: r.area })),
    } as Json,
  }), "add the lead");
  if (leadId === null) return; // another worker added this business; it counts there
  countPulled(ctx, rec.area);
  if (!flagged) await startAudit(ctx, { id: leadId, company_id: null, place_record_ids: kept.map((r) => r.id) }, home, rec.category, rec.area);
}

// ---------------------------------------------------------------- the light audit and the verdict (steps 7 and 9)

async function skipLead(ctx: Ctx, lead: Pick<Lead, "id" | "place_record_ids">, area: string, reason: DidntMakeItReason, tier?: { strength: number; hook: string | null }) {
  ok(await ctx.db.update("outbound_leads", { state: "skipped", reason, decided_at: new Date().toISOString(), ...(tier ? { strength: tier.strength, tier: tier.hook ?? "fits" } : {}) })
    .eq("id", lead.id).in("state", ["kept", "finding"]), "skip the lead");
  ok(await ctx.db.rpc("outbound_seen_add", { p_place_record_ids: lead.place_record_ids, p_lead_id: lead.id }), "mark the business seen");
  countDidnt(ctx, area, reason);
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
    auditId = await startLightAudit(ctx.db, { companyId, url, packKey: TRADE_PACK[trade] ?? "" });
  } catch (error) {
    if (error instanceof DbError && error.code === "BA002") return skipLead(ctx, lead, area, "opted_out");
    if (error instanceof DbError && error.code === "BA008") {
      ctx.capped = true;
      return;
    }
    throw error;
  }
  ok(await ctx.db.update("outbound_leads", { state: "finding", audit_id: auditId }).eq("id", lead.id), "link the light audit");
  await runLightAuditSite(ctx.db, auditId, ctx.reader, ctx.deadline - 10_000, ctx.zone);
}

const factOf = (facts: Fact[], kind: string): Record<string, unknown> | null => {
  const value = facts.find((f) => f.kind === kind)?.value;
  return isObject(value) ? value : null;
};

async function qualify(ctx: Ctx, lead: Lead, facts: Fact[], area: string) {
  const findings = await findingsV2(ctx.db, lead.company_id!);
  if (findings.some((f) => f.stale)) {
    // re-checked before any draft quotes them (spec "Stale proof")
    const website = factOf(facts, "website")?.url;
    const trade = factOf(facts, "trade")?.trade;
    if (typeof website === "string" && typeof trade === "string") return startAudit(ctx, lead, website, trade as Trade, area);
  }
  const person = personEvidence(facts);
  const tier = tierOf(findings, person);
  if (tier.strength < ctx.run.min_strength) return skipLead(ctx, lead, area, "below_tier", tier);
  areaOf(ctx, area).qualified += 1;
  if (lead.reason) return skipLead(ctx, lead, area, (DIDNT_MAKE_IT as readonly string[]).includes(lead.reason) ? (lead.reason as DidntMakeItReason) : "no_address", tier);
  areaOf(ctx, area).addressed += 1;
  const { data: moved, error } = await ctx.db.update("outbound_leads", { state: "ready", strength: tier.strength, tier: tier.hook ?? "fits", verdict: "fits" })
    .eq("id", lead.id).eq("state", "finding").select("id");
  if (error) throw new DbError("queue the lead", error.code);
  if (!moved?.length) return;
  for (const s of signalsOf(findings, person)) {
    ok(await ctx.db.rpc("lead_signal_add", { p_lead_id: lead.id, p_kind: s.kind, p_strength: s.strength, p_finding_id: s.findingId as number }), "add the lead's signal");
  }
  areaOf(ctx, area).finished += 1;
  today(ctx).finished += 1;
  ctx.result.finished += 1;
  if (ctx.hooks.draftFirstEmail) {
    try {
      await ctx.hooks.draftFirstEmail(ctx.db, lead.id);
    } catch (error) {
      console.error("first email not drafted", { leadId: lead.id, code: codeOf(error) }); // the lead stays in Ready without one
    }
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
    if (!timeLeft(ctx)) break;
    const own = facts.filter((f) => f.lead_id === lead.id);
    const area = String(factOf(own, "area")?.key ?? ctx.plan.areas[ctx.plan.current]?.key ?? "unknown");
    const status = lead.audit_id === null ? null : audits.get(lead.audit_id);
    if (lead.state === "kept" || status === null || status === undefined) {
      const website = factOf(own, "website")?.url;
      const trade = factOf(own, "trade")?.trade;
      if (typeof website === "string" && typeof trade === "string") await startAudit(ctx, lead, website, trade as Trade, area);
    } else if (status === "auto_failed") {
      await skipLead(ctx, lead, area, "dead_site"); // the audit could read nothing of the site
    } else if (status === "auto_done") {
      await qualify(ctx, lead, own, area);
    } // running: the worker finishes its speed check
  }
}

// ---------------------------------------------------------------- the day's pull (steps 1 to 3)

async function setDay(ctx: Ctx, day: string) {
  const week = localPeriod("week", ctx.now, ctx.zone).start;
  const recent = (ok(await ctx.db.select("outbound_leads", "state").eq("run_id", ctx.run.id).gte("created_at", week), "count the week's leads") ?? []) as { state: string }[];
  const waiting = (ok(await ctx.db.select("outbound_leads", "id").eq("run_id", ctx.run.id).in("state", ["check", "kept", "finding"]), "count the leads in progress") ?? []) as unknown[];
  const target = ctx.run.weekly_target ?? DEFAULT_WEEKLY_TARGET;
  ctx.counts.day = day;
  ctx.counts.left = pullSize(target, recent.filter((l) => FINISHED_STATES.includes(l.state)).length + waiting.length);
  // the supply left in each area from the current one on, in weeks at the run's target
  const supply = (ok(await ctx.db.rpc("outbound_supply", { p_run_id: ctx.run.id }), "count the supply") ?? []) as { area: string; candidates: number }[];
  const weeks = new Map(supply.map((s) => [s.area, weeksOf(Number(s.candidates), target)]));
  ctx.plan = { ...ctx.plan, areas: ctx.plan.areas.map((a) => (weeks.has(a.key) ? { ...a, weeks: weeks.get(a.key)! } : a)) };
  const warned = ctx.plan.warn;
  await movePlan(ctx, ctx.plan.areas[ctx.plan.current]?.weeks ?? 0);
  if (ctx.plan.warn !== warned) await savePlan(ctx);
  ctx.counts.supply_weeks = Math.round(ctx.plan.areas.slice(ctx.plan.current).reduce((s, a) => s + (a.weeks ?? 0), 0) * 10) / 10;
}

async function pull(ctx: Ctx) {
  const day = localDate(ctx.now, ctx.zone);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const hour = Number(isoToWallClock(ctx.now.toISOString(), ctx.zone).slice(11, 13));
  if (ctx.counts.day !== day && weekday >= 1 && weekday <= 5 && hour >= FIND_HOUR) await setDay(ctx, day);
  while ((ctx.counts.left ?? 0) > 0 && !ctx.capped && timeLeft(ctx)) {
    const { data, error } = await ctx.db.rpc("outbound_candidates", { p_run_id: ctx.run.id, p_limit: Math.min(BATCH, ctx.counts.left!) });
    if (error?.code === "OB017") {
      // Texas is off (EN416): the area is skipped today; the owner sees OB017's words on the run
      ctx.counts.skipped = "OB017";
      ctx.result.skipped = "OB017";
      return;
    }
    if (error) throw new DbError("read the candidates", error.code);
    ctx.counts.skipped = null;
    const rows = (data ?? []) as unknown as Candidate[];
    if (rows.length === 0) {
      await movePlan(ctx, 0); // the current area is used up
      if (ctx.plan.current >= ctx.plan.areas.length) ctx.counts.left = 0;
      continue;
    }
    const groups = dedupe(rows);
    for (let i = 0; i < groups.length; i += PARALLEL) {
      await Promise.all(groups.slice(i, i + PARALLEL).map(async (group) => {
        try {
          await checkBusiness(ctx, group);
        } catch (error) {
          console.error("outbound candidate failed", { runId: ctx.run.id, placeRecordId: group[0]!.id, code: codeOf(error) });
        }
      }));
    }
    ctx.counts.left = Math.max(0, ctx.counts.left! - groups.length);
    await saveCounts(ctx);
  }
}

// ---------------------------------------------------------------- findDay

const asCounts = (v: unknown): Counts => (isObject(v) ? (v as Counts) : {});
const asPlan = (v: unknown): CoveragePlan => {
  const plan = isObject(v) ? v : {};
  return { areas: Array.isArray(plan.areas) ? (plan.areas as CoveragePlan["areas"]) : [], current: typeof plan.current === "number" ? plan.current : 0,
    ...(typeof plan.warn === "boolean" ? { warn: plan.warn } : {}) };
};

export async function findDay(db: ScopedDb, runId: number, now: Date, hooks: FindHooks = {}): Promise<FindDayResult> {
  const result: FindDayResult = { pulled: 0, finished: 0, didntMakeIt: zero(), gate: "ok" };
  const token = randomUUID();
  const zone = ok(await db.rpc("outbound_run_lease", { p_run_id: runId, p_token: token, p_seconds: LEASE_SECONDS }), "take the run's lease");
  const row = ok(await db.select("outbound_runs", "id, name, status, kind, trades, coverage_plan, weekly_target, min_strength, find_counts, yield_gate").eq("id", runId)
    .maybeSingle(), "read the run") as Run | null;
  result.gate = row?.yield_gate ?? "ok";
  if (!zone) return result; // another worker has this run
  try {
    if (!row || row.status !== "running" || row.kind !== "prospecting") return result;
    const counts = asCounts(row.find_counts);
    const day = localDate(now, zone);
    if (counts.today?.day !== day) counts.today = { day, pulled: 0, finished: 0, didnt: {} };
    const ctx: Ctx = {
      db, run: row, zone, now, deadline: hooks.deadline ?? Date.now() + DEFAULT_BUDGET_MS, reader: hooks.reader ?? auditServices().reader,
      dns: hooks.dns ?? systemDns(), hooks, counts, plan: asPlan(row.coverage_plan), result, capped: false,
    };
    try {
      await settle(ctx);
      await pull(ctx);
    } finally {
      await saveCounts(ctx);
    }
    return result;
  } finally {
    const { error } = await db.rpc("outbound_run_lease", { p_run_id: runId, p_token: token, p_seconds: 0 });
    if (error) console.error("outbound lease not let go", { runId, code: error.code }); // it runs out by itself
  }
}

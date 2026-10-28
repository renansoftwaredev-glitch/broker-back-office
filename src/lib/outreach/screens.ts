// Task R6a-7 (lead engine spec rev 8 "Screens"; R6a-5's report "For R6a-7"): what the prospecting pages read. Runs, leads, their facts, their
// light check's findings, their first emails and the sender's outreach mailbox, all through the member's own session (row-level security:
// members of the account; the pages are Trifecta's own account's only, their layout's 404). Nothing here holds the service role.
import "server-only";
import { notFound } from "next/navigation";
import type { Supabase } from "@/lib/actions/common";
import { formatPhone } from "@/lib/contacts/phone";
import type { Json } from "@/lib/database.types";
import { localDate, localPeriod } from "@/lib/time";
import type { CoveragePlan, Gate } from "./coverage";
import { inToReview } from "./review-rules";
import { leadFactText } from "./fact-sheet";
import { sourceStopped } from "./lead-words";
import { TRADE_WORDS } from "./phrases";
import type { Trade } from "./sources/overture";
import type { RunStatus } from "./types";

const rowsOf = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T[] => {
  if (error) throw new Error(`could not ${what} (${error.code ?? "unknown"})`);
  return (data ?? []) as T[];
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const one = <T>(embed: T | T[] | null | undefined): T | null => (Array.isArray(embed) ? (embed[0] ?? null) : (embed ?? null));

export type Counts = {
  skipped?: "OB017" | null;
  supply_weeks?: number;
  by_person?: number;
  today?: { day: string; pulled: number; finished: number; didnt: Record<string, number> };
  total?: { candidates: number; qualified: number; addressed: number; finished: number; didnt: Record<string, number> };
  areas?: Record<string, { candidates: number; finished: number }>;
};
export type Run = {
  id: number; name: string; status: RunStatus; trades: string[]; coverage_plan: CoveragePlan & { warn?: boolean }; sources: string[]; weekly_target: number | null;
  min_strength: number; email_mode: string; daily_cap: number | null; workflow_id: number | null; calendar_id: number | null; ends_on: string | null;
  paused_reason: string | null; yield_gate: Gate; find_counts: Counts; find_day: string | null; find_left: number; created_at: string;
  reviewers: string[]; // R6b-4 fix round 1 (EN467, Q2): the people named to approve its emails
};
const RUN_COLUMNS = "id, name, status, trades, coverage_plan, sources, weekly_target, min_strength, email_mode, daily_cap, workflow_id, calendar_id, ends_on, paused_reason, yield_gate, find_counts, find_day, find_left, created_at, reviewers";

export const planOf = (run: Pick<Run, "coverage_plan">): { areas: { key: string; name: string; state: string; weeks?: number }[]; current: number; warn: boolean } => {
  const plan = isObject(run.coverage_plan) ? run.coverage_plan : { areas: [], current: 0 };
  const areas = Array.isArray(plan.areas) ? plan.areas : [];
  const key = (plan as { current_key?: unknown }).current_key;
  const byKey = typeof key === "string" ? areas.findIndex((a) => a.key === key) : -1;
  return { areas, current: byKey >= 0 ? byKey : Math.min(typeof plan.current === "number" ? plan.current : 0, areas.length), warn: plan.warn === true };
};
/** Today's counts in the account's zone (R6a-5: find_counts.today is the day the pipeline last counted). */
export const todayOf = (run: Pick<Run, "find_counts">, zone: string, now = new Date()) =>
  run.find_counts?.today?.day === localDate(now, zone) ? run.find_counts.today : { day: localDate(now, zone), pulled: 0, finished: 0, didnt: {} as Record<string, number> };

export async function loadRun(supabase: Supabase, clientId: number, runId: number): Promise<Run> {
  const { data, error } = await supabase.from("outbound_runs").select(RUN_COLUMNS).eq("client_id", clientId).eq("id", runId).eq("kind", "prospecting").maybeSingle();
  if (error) throw new Error(`could not load the run (${error.code})`);
  if (!data) notFound();
  return data as unknown as Run;
}

export type RunCard = Run & { ready: number; approved: number; check: number; checking: number };
/** The account's prospecting runs, newest first, each with its leads waiting by state. */
export async function loadRuns(supabase: Supabase, clientId: number): Promise<RunCard[]> {
  const [runs, leads] = await Promise.all([
    supabase.from("outbound_runs").select(RUN_COLUMNS).eq("client_id", clientId).eq("kind", "prospecting").order("id", { ascending: false }),
    // ponytail: the waiting leads' rows, not counts; a count per run and state if a run ever holds thousands waiting
    supabase.from("outbound_leads").select("run_id, state").eq("client_id", clientId).in("state", ["ready", "approved", "check", "kept", "finding"]).limit(10_000),
  ]);
  const waiting = rowsOf<{ run_id: number; state: string }>(leads, "count the leads");
  const count = (runId: number, ...states: string[]) => waiting.filter((l) => l.run_id === runId && states.includes(l.state)).length;
  return rowsOf<Run>(runs, "load the runs").map((r) => ({
    ...r, ready: count(r.id, "ready"), approved: count(r.id, "approved"), check: count(r.id, "check"), checking: count(r.id, "kept", "finding"),
  }));
}

// ---------------------------------------------------------------- leads and their first emails

export type EmailCheck = {
  id: number; subject: string | null; body: string | null; rules: string; problems: string[]; fact: string | null; factReasons: string[]; passed: boolean;
  approvedAt: string | null; sender: string | null; at: string; factIds: string[];
  stale: boolean; // R6b-4 fix round 1 (EN467, B4): it quotes a finding over 30 days old or no longer open, so it is not approved
};

// R6b-4 fix round 1 (EN467, B4; spec "Stale proof"): the drafts that quote a finding measured more than 30 days ago, or one no longer open
// (dismissed, or gone), as outreach_draft_approve refuses them (OB033). Read through the member's session.
const FINDING_ID = /^finding:(\d{1,18})$/;
const findingIdsOf = (structure: Json): number[] => {
  const s = isObject(structure) ? structure : {};
  const lines = [s.subject, ...(Array.isArray(s.sentences) ? s.sentences : [])];
  return lines.flatMap((l) => (isObject(l) && Array.isArray(l.facts) ? l.facts : [])).flatMap((f) => {
    const m = typeof f === "string" ? FINDING_ID.exec(f) : null;
    return m ? [Number(m[1])] : [];
  });
};
export async function staleChecks(supabase: Supabase, clientId: number, checks: { id: number; structure: Json }[], now = new Date()): Promise<Set<number>> {
  const ids = [...new Set(checks.flatMap((c) => findingIdsOf(c.structure)))];
  if (ids.length === 0) return new Set();
  const rows = rowsOf<{ id: number; status: string; measured_at: string }>(
    await supabase.from("business_audit_findings").select("id, status, measured_at").eq("client_id", clientId).in("id", ids),
    "read the findings the emails quote",
  );
  const fresh = new Set(rows.filter((f) => f.status === "open" && now.getTime() - Date.parse(f.measured_at) <= STALE_MS).map((f) => f.id));
  return new Set(checks.filter((c) => findingIdsOf(c.structure).some((id) => !fresh.has(id))).map((c) => c.id));
}
export type LeadCard = {
  id: number; name: string; domain: string | null; trade: string | null; city: string | null; state: string; strength: number | null; tier: string | null; reason: string | null;
  email: string | null; contactId: number | null; createdAt: string; why: string | null; email1: EmailCheck | null;
  emailFailed: boolean; // fix round 1 (EN462, R1): in Ready with no first email, and its draft's model calls used: it could not be written
  sourceStopped: boolean; // R6c-4 (the merge's C232): its address source is stopped, so its first email waits for the stop's lift
  county: string | null; // Task R6b-4 (carry C231): the leads' area filter
  toReview: boolean; // Task R6b-4 (Screen decision 2): its first email is in To review (a check flagged it, or a person edited it)
};
type LeadRow = {
  id: number; state: string; strength: number | null; tier: string | null; reason: string | null; email: string | null; contact_id: number | null; created_at: string;
  decided_by: string | null; decided_at: string | null; address_source: string | null; companies: { name: string; domain: string | null } | null;
};
type FactRow = { lead_id: number; kind: string; value: Json };
type CheckRow = {
  id: number; lead_id: number; subject: string | null; body: string | null; rules_result: string; rules_problems: Json; fact_result: string | null; fact_reasons: Json;
  passed: boolean | null; approved_at: string | null; sender_id: string | null; created_at: string; structure: Json; edited_by: string | null;
};
const LEAD_COLUMNS = "id, state, strength, tier, reason, email, contact_id, created_at, decided_by, decided_at, address_source, companies!outbound_leads_client_id_company_id_fkey(name, domain)";

const factValue = (facts: FactRow[], leadId: number, kind: string, key: string): string | null => {
  const value = facts.find((f) => f.lead_id === leadId && f.kind === kind)?.value;
  const v = isObject(value) ? value[key] : null;
  return typeof v === "string" ? v : null;
};
const texts = (value: Json, key: "message" | "reason"): string[] =>
  (Array.isArray(value) ? value : []).map((p) => (isObject(p) && typeof p[key] === "string" ? (p[key] as string) : typeof p === "string" ? p : "")).filter(Boolean);
const factIdsOf = (structure: Json): string[] => {
  const sentences = isObject(structure) && Array.isArray(structure.sentences) ? structure.sentences : [];
  return [...new Set(sentences.flatMap((s) => (isObject(s) && Array.isArray(s.facts) ? s.facts.filter((f): f is string => typeof f === "string") : [])))];
};

// Each sender's outreach mailbox, as the email goes from it (R6c-3 binds a draft to its sender's mailbox): "Dana Reyes <dana@...>".
export async function senderNames(supabase: Supabase, clientId: number, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const boxes = rowsOf<{ person_id: string; first_name: string; last_name: string; address: string | null }>(
    await supabase.from("sender_mailboxes").select("person_id, first_name, last_name, address").eq("client_id", clientId).in("person_id", ids).eq("status", "connected").order("id"),
    "read the mailboxes",
  );
  const names = new Map<string, string>();
  for (const b of boxes) if (!names.has(b.person_id)) names.set(b.person_id, `${b.first_name} ${b.last_name}${b.address ? ` <${b.address}>` : ""}`);
  return names;
}

async function cardsOf(supabase: Supabase, clientId: number, rows: LeadRow[]): Promise<LeadCard[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((l) => l.id);
  const [facts, checks, stops] = await Promise.all([
    supabase.from("lead_facts").select("lead_id, kind, value").eq("client_id", clientId).in("lead_id", ids),
    supabase.from("outreach_checks").select("id, lead_id, subject, body, rules_result, rules_problems, fact_result, fact_reasons, passed, approved_at, sender_id, created_at, structure, edited_by")
      .eq("client_id", clientId).in("lead_id", ids).eq("kind", "draft").eq("step", 1).is("superseded_by", null),
    supabase.from("outreach_source_stops").select("address_source").eq("client_id", clientId).is("lifted_at", null),
  ]);
  const stopped = new Set(rowsOf<{ address_source: string }>(stops, "read the stopped address sources").map((s) => s.address_source));
  const factRows = rowsOf<FactRow>(facts, "read the facts");
  const checkRows = rowsOf<CheckRow>(checks, "read the first emails");
  const missing = rows.filter((l) => l.state === "ready" && !checkRows.some((c) => c.lead_id === l.id)).map((l) => l.id);
  const [names, failed, stale] = await Promise.all([
    senderNames(supabase, clientId, [...new Set(checkRows.map((c) => c.sender_id).filter((s): s is string => s !== null))]),
    missing.length ? supabase.rpc("outbound_first_email_failed", { p_client_id: clientId, p_lead_ids: missing }) : Promise.resolve({ data: [] as number[], error: null }),
    staleChecks(supabase, clientId, checkRows),
  ]);
  if (failed.error) throw new Error(`could not read the first emails not written (${failed.error.code})`);
  const unwritten = new Set(failed.data ?? []);
  return rows.map((l) => {
    const c = checkRows.find((x) => x.lead_id === l.id);
    return {
      id: l.id, name: l.companies?.name ?? "A business", domain: l.companies?.domain ?? null, trade: factValue(factRows, l.id, "trade", "trade"),
      city: factValue(factRows, l.id, "location", "city"), state: l.state, strength: l.strength, tier: l.tier, reason: l.reason, email: l.email, contactId: l.contact_id,
      createdAt: l.created_at, why: factValue(factRows, l.id, "site_flag", "why"), emailFailed: unwritten.has(l.id), county: factValue(factRows, l.id, "location", "county"),
      sourceStopped: sourceStopped(stopped, l.address_source, l.state),
      toReview: c !== undefined && c.approved_at === null && inToReview({ step: 1, passed: c.passed === true, editedBy: c.edited_by }),
      email1: c ? {
        id: c.id, subject: c.subject, body: c.body, rules: c.rules_result, problems: texts(c.rules_problems, "message"), fact: c.fact_result, factReasons: texts(c.fact_reasons, "reason"),
        passed: c.passed === true, approvedAt: c.approved_at, sender: c.sender_id ? (names.get(c.sender_id) ?? null) : null, at: c.created_at, factIds: factIdsOf(c.structure),
        stale: stale.has(c.id),
      } : null,
    };
  });
}

export type LeadsData = {
  ready: LeadCard[]; approved: LeadCard[]; check: LeadCard[]; ended: LeadCard[]; checking: number;
  didnt: Record<string, number>; byPerson: number; samples: Record<string, string[]>; total: number;
};
/** A run's leads by queue: Ready to approve, approved and waiting to go, Check these, and Didn't make it today with samples. */
export async function loadLeads(supabase: Supabase, clientId: number, run: Run, zone: string, now = new Date()): Promise<LeadsData> {
  const day = localPeriod("day", now, zone).start;
  const [waiting, skipped] = await Promise.all([
    supabase.from("outbound_leads").select(LEAD_COLUMNS).eq("client_id", clientId).eq("run_id", run.id).in("state", ["ready", "approved", "check", "kept", "finding", "ended"]).order("created_at", { ascending: false }).limit(500),
    supabase.from("outbound_leads").select(LEAD_COLUMNS).eq("client_id", clientId).eq("run_id", run.id).eq("state", "skipped").gte("decided_at", day).order("decided_at", { ascending: false }).limit(500),
  ]);
  const rows = rowsOf<LeadRow>(waiting, "read the leads").map((l) => ({ ...l, companies: one(l.companies) }));
  const today = todayOf(run, zone, now);
  const skippedRows = rowsOf<LeadRow>(skipped, "read the leads that didn't make it").map((l) => ({ ...l, companies: one(l.companies) }));
  const samples: Record<string, string[]> = {};
  for (const l of skippedRows) if (l.reason && !l.decided_by && (samples[l.reason] ??= []).length < 3) samples[l.reason]!.push(l.companies?.name ?? "A business");
  const cards = await cardsOf(supabase, clientId, rows.filter((l) => ["ready", "approved", "check", "ended"].includes(l.state)));
  const didnt = today.didnt ?? {};
  const byPerson = skippedRows.filter((l) => l.decided_by !== null).length;
  return {
    ready: cards.filter((c) => c.state === "ready"), approved: cards.filter((c) => c.state === "approved"), check: cards.filter((c) => c.state === "check"),
    ended: cards.filter((c) => c.state === "ended"), // R6c-3 (EN460 I3, EN461): released, and its run ended before its email went
    checking: rows.filter((l) => l.state === "kept" || l.state === "finding").length,
    didnt, byPerson, samples, total: Object.values(didnt).reduce((s, n) => s + n, 0) + byPerson,
  };
}

// ---------------------------------------------------------------- one lead (the drawer)

// A fact as the drawer lists it: numbered, with its source (a finding's "finding:<audit mode>", or the lead fact's source_kind), its day and
// its credit. `id` is the fact sheet's ("finding:<id>", "fact:<id>"), so the email's citations get the same numbers.
export type DrawerFact = { id: string; n: number; key: string; text: string; source: string; date: string; credit: string | null; stale: boolean };
export type TestCall = { id: number; status: string; answered: boolean | null; direction: string; duration_seconds: number | null; created_at: string; outcome: string | null; outcome_at: string | null };
export type LeadDetail = LeadCard & {
  phone: string | null; website: string | null; facts: DrawerFact[]; placeId: string | null; testFact: { placedAt: string; outcome: string } | null;
  callBack: { calledBack: boolean; at: string } | null; lastCall: TestCall | null; blocked: { contact: string | null; call: string | null };
  createdByFinder: { contact: boolean; company: boolean }; auditId: number | null;
};

/** One lead with its facts (its open map data listing, its site checks' findings, its other facts), its test call and its blocks. */
export async function loadLead(supabase: Supabase, clientId: number, runId: number, leadId: number, now = new Date()): Promise<LeadDetail | null> {
  const lead = await supabase.from("outbound_leads").select(`${LEAD_COLUMNS}, place_id, audit_id, company_id, contact_created_by_finder, company_created_by_finder`)
    .eq("client_id", clientId).eq("run_id", runId).eq("id", leadId).maybeSingle();
  if (lead.error) throw new Error(`could not read the lead (${lead.error.code})`);
  if (!lead.data) return null;
  const row = { ...(lead.data as unknown as LeadRow), companies: one((lead.data as unknown as LeadRow).companies) };
  const extra = lead.data as unknown as { place_id: string | null; audit_id: number | null; company_id: number | null; contact_created_by_finder: boolean; company_created_by_finder: boolean };
  const none = Promise.resolve({ data: [], error: null });
  const [[card], facts, findings, audits, blocked, calls] = await Promise.all([
    cardsOf(supabase, clientId, [row]),
    supabase.from("lead_facts").select("id, kind, value, source_kind, attribution, fetched_at").eq("client_id", clientId).eq("lead_id", leadId).order("id"),
    extra.company_id === null ? none
      : supabase.from("business_audit_findings").select("id, audit_id, key, sentence, measured_at").eq("client_id", clientId).eq("company_id", extra.company_id)
        .eq("kind", "lack").is("dismissed_by", null).order("id"),
    extra.company_id === null ? none : supabase.from("business_audits").select("id, mode").eq("client_id", clientId).eq("company_id", extra.company_id),
    supabase.rpc("outbound_lead_blocked", { p_client_id: clientId, p_lead_id: leadId }),
    row.contact_id === null ? none
      : supabase.from("calls").select("id, status, answered, direction, duration_seconds, created_at, outcome, outcome_at").eq("client_id", clientId).eq("contact_id", row.contact_id)
        .eq("purpose", "test").order("id", { ascending: false }).limit(1),
  ]);
  if (blocked.error) throw new Error(`could not read the lead's blocks (${blocked.error.code})`);
  const factRows = rowsOf<{ id: number; kind: string; value: Json; source_kind: string; attribution: string | null; fetched_at: string }>(facts, "read the facts");
  const modes = new Map(rowsOf<{ id: number; mode: string }>(audits, "read the site checks").map((a) => [a.id, a.mode]));
  const value = (kind: string, key: string) => factValue(factRows.map((f) => ({ lead_id: leadId, kind: f.kind, value: f.value })), leadId, kind, key);
  // the open map data's listing (the lead's trade and location, which the fact sheet keeps as fields) is the first fact, with its credit
  const listed = factRows.find((f) => f.kind === "trade") ?? factRows.find((f) => f.kind === "location");
  const trade = value("trade", "trade");
  const tradeName = trade && Object.hasOwn(TRADE_WORDS, trade) ? TRADE_WORDS[trade as Trade].name : null;
  const where = [value("location", "city"), value("location", "state")].filter(Boolean).join(", ");
  const list: Omit<DrawerFact, "n">[] = [
    ...(listed ? [{ id: "listing", key: "listing", source: listed.source_kind, date: listed.fetched_at, credit: listed.attribution, stale: false,
      text: `Listed as ${tradeName ? `${/^(hvac|[aeiou])/i.test(tradeName) ? "an" : "a"} ${tradeName}` : "a"} business${where ? ` in ${where}` : ""}.` }] : []),
    ...rowsOf<{ id: number; audit_id: number; key: string; sentence: string; measured_at: string }>(findings, "read the findings").map((f) => ({
      id: `finding:${f.id}`, key: f.key, text: f.sentence, source: `finding:${modes.get(f.audit_id) ?? "light"}`, date: f.measured_at, credit: null,
      stale: now.getTime() - Date.parse(f.measured_at) > STALE_MS,
    })),
    ...factRows.filter((f) => !OWN_FIELDS.has(f.kind)).map((f) => ({
      id: `fact:${f.id}`, key: f.kind, source: f.source_kind, date: f.fetched_at, credit: f.attribution, stale: false,
      text: f.kind === "phone" && isObject(f.value) && typeof f.value.phone === "string" ? `Phone: ${formatPhone(f.value.phone)}` : leadFactText(f.value),
    })),
  ];
  const test = factRows.filter((f) => f.kind === "test_call").at(-1)?.value;
  const back = factRows.filter((f) => f.kind === "call_back").at(-1)?.value;
  return {
    ...card!,
    phone: value("phone", "phone"), website: value("website", "url"), placeId: extra.place_id, auditId: extra.audit_id,
    facts: list.map((f, i) => ({ ...f, n: i + 1 })),
    testFact: isObject(test) && typeof test.placed_at === "string" ? { placedAt: test.placed_at, outcome: String(test.outcome ?? "") } : null,
    callBack: isObject(back) && typeof back.at === "string" ? { calledBack: back.called_back === true, at: back.at } : null,
    lastCall: rowsOf<TestCall>(calls, "read the test calls")[0] ?? null,
    blocked: (blocked.data ?? { contact: null, call: null }) as { contact: string | null; call: string | null },
    createdByFinder: { contact: extra.contact_created_by_finder, company: extra.company_created_by_finder },
  };
}

// spec "Stale proof": a finding measured over 30 days ago is measured again before an email quotes it
const STALE_MS = 30 * 86_400_000;
// the listing's own fields, and the test call's facts (shown with the watch)
const OWN_FIELDS = new Set(["trade", "area", "location", "test_call", "call_back"]);

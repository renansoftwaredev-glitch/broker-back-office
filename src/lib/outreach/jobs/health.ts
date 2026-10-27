// Task R6c-4 (the plan's job table: health, every 6 hours, writing cap_today at the window's start; spec "Deliverability plan"; EN428 C9, C13,
// C32; carry C226): the deliverability job. Each run, as the service role:
//  1. ends prospecting steps held more than 5 business days on any hold (outbound_held_end, C226);
//  2. checks each outreach domain's records and its link address u.<domain> live again (Health every 6 hours; C226: the link check runs here);
//  3. reads every connected outreach mailbox's signals (outreach_health_read) and writes what planHealth decides (sender_health_apply,
//     through scopedDb for its client): cap_today and paused_reason, never send_gate.
// Fix round 1 (Ruling EN463): one domain's failed check is logged and counted, and the run goes on (D9); the standing rule stops an address
// source above 10 hard bounces of a domain's last 200 sends (outreach_source_stops_apply), and a stopped source's waiting addresses are
// re-checked (a mail exchanger; DNS only) before their first email (D3); a Google warning lowers the account's runs to by hand once per
// warning, audited (outreach_warning_fallback, D8); each write carries the time of its read, so it never overwrites a newer Resume (D10).
// Due from :45 to :59 of 2, 8, 14 and 20 o'clock in New York (Trifecta's own zone [A], as the release's), so the 8:45 run sets cap_today
// before the 9:00 window opens; a mailbox checked within the hour is skipped, so the window's later minutes cost a read. People's actions
// (a seed test, a spam-rate entry, Resume) ask checkHealth for their own mailboxes at once.
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { type HealthRow, planHealth, type RawSignals, type SlowReason } from "../deliverability/health";
import { checkDomainRecords, checkLinkAlias } from "../dns-check";
import { type Dns, hasMx, systemDns } from "../site/mx";
import type { Admin, Job } from "./index";

export const HEALTH_ZONE = "America/New_York"; // [A] Trifecta's own zone (the Florida pilot)
const HOURS = new Set([2, 8, 14, 20]);
const LOCAL = new Intl.DateTimeFormat("en-US", { timeZone: HEALTH_ZONE, hour: "numeric", minute: "numeric", hourCycle: "h23" });
const CHECKED_WITHIN_MS = 60 * 60 * 1000;
/** The re-checks of a stopped source's addresses one run makes at most [A]; the rest wait for the next run. */
export const RECHECKS_PER_RUN = 200;

/** Whether `now` is a health time: from :45 to :59 of 2, 8, 14 and 20 o'clock in New York. */
export function healthDue(now: Date): boolean {
  const parts = Object.fromEntries(LOCAL.formatToParts(now).map((p) => [p.type, p.value]));
  return HOURS.has(Number(parts.hour)) && Number(parts.minute) >= 45;
}

type ReadRow = {
  client_id: number; mailbox_id: number; domain_id: number; domain: string; connected_at: string | null; readable: boolean; paused: boolean; paused_kind: string | null;
  ramp_cap: number; ramp_at: string | null; slowed_until: string | null; slowed_reason: string | null; health_checked_at: string | null; gate_failed: boolean;
  seed_required: boolean; signals: Json; read_at: string;
};
const date = (at: string | null) => (at === null ? null : new Date(at));
export const healthRowOf = (r: ReadRow): HealthRow => ({
  connectedAt: date(r.connected_at), readable: r.readable, paused: r.paused, pausedKind: r.paused_kind, rampCap: r.ramp_cap, rampAt: date(r.ramp_at),
  slowedUntil: date(r.slowed_until), slowedReason: r.slowed_reason as SlowReason | null, gateFailed: r.gate_failed, seedRequired: r.seed_required,
  signals: r.signals as RawSignals,
});

async function read(admin: Admin, now: Date, clientId?: number): Promise<ReadRow[]> {
  const { data, error } = await admin.rpc("outreach_health_read", { p_at: now.toISOString(), ...(clientId !== undefined && { p_client_id: clientId }) });
  if (error) throw new DbError("read the mailboxes' signals", error.code);
  return (data ?? []) as ReadRow[];
}

// A domain's four records and its link address, looked up live and saved for its client; a lookup that failed changes nothing.
async function checkDomain(admin: Admin, clientId: number, domainId: number, domain: string): Promise<boolean> {
  try {
    const db = scopedDb(admin, clientId);
    const checked = await db.rpc("sender_domain_checked", { p_domain_id: domainId, p_records: await checkDomainRecords(domain) });
    if (checked.error) throw new DbError("save the record check", checked.error.code);
    const links = await db.rpc("sender_domain_links_checked", { p_domain_id: domainId, p_aligned: await checkLinkAlias(domain) });
    if (links.error) throw new DbError("save the link address check", links.error.code);
    return true;
  } catch (error) {
    if (error instanceof ProviderError) return false;
    throw error;
  }
}

type RecheckRow = { client_id: number; lead_id: number; email: string };

// A stopped source's waiting addresses (EN463 D3): each domain asked for a mail exchanger once (DNS only, never SMTP); a yes lets the lead
// be released, a no ends it, and an unknown answer leaves it for the next run.
async function recheck(admin: Admin, dns: Dns): Promise<{ rechecked: number; ended: number }> {
  const done = { rechecked: 0, ended: 0 };
  const { data, error } = await admin.rpc("outreach_recheck_due", { p_limit: RECHECKS_PER_RUN });
  if (error) throw new DbError("read the addresses to re-check", error.code);
  const answers = new Map<string, Promise<boolean | null>>();
  for (const r of (data ?? []) as RecheckRow[]) {
    const domain = r.email.slice(r.email.lastIndexOf("@") + 1);
    if (!answers.has(domain)) answers.set(domain, hasMx(domain, dns));
    const ok = await answers.get(domain)!;
    if (ok === null) continue;
    const { error: recordError } = await scopedDb(admin, r.client_id).rpc("outreach_recheck_record", { p_lead_id: r.lead_id, p_ok: ok });
    if (recordError) throw new DbError("save the address re-check", recordError.code);
    done.rechecked++;
    if (!ok) done.ended++;
  }
  return done;
}

export type HealthScope = { clientId: number; mailboxIds?: number[]; domainId?: number };
export type HealthReport = {
  ended: number; domains: number; checked: number; paused: number; slowed: number; failed: number; sourcesStopped: number; rechecked: number; lowered: number;
};
/** What the job reaches outside the database, handed in by tests. */
export type HealthDeps = { dns?: Dns };

const logged = (what: string, error: unknown, ids: Record<string, number>) =>
  console.error(what, { code: error instanceof ProviderError ? error.code : failureCode(error), ...ids });

/**
 * One health run at `now`. With no scope (the job): steps held too long end, the due mailboxes' domains are checked again, then each mailbox
 * not checked within the hour gets its write. With a scope (a person's action, after their own definer allowed it): only those mailboxes of
 * that client, at once, with no lookups.
 */
export async function checkHealth(admin: Admin, now: Date, scope?: HealthScope, deps: HealthDeps = {}): Promise<HealthReport> {
  const report: HealthReport = { ended: 0, domains: 0, checked: 0, paused: 0, slowed: 0, failed: 0, sourcesStopped: 0, rechecked: 0, lowered: 0 };
  if (!scope) {
    const { data, error } = await admin.rpc("outbound_held_end", { p_at: now.toISOString() });
    if (error) throw new DbError("end the steps held too long", error.code);
    report.ended = data ?? 0;
    const stops = await admin.rpc("outreach_source_stops_apply", { p_at: now.toISOString() });
    if (stops.error) throw new DbError("stop the address sources that bounce", stops.error.code);
    report.sourcesStopped = stops.data ?? 0;
    try {
      report.rechecked = (await recheck(admin, deps.dns ?? systemDns())).rechecked;
    } catch (error) {
      report.failed++;
      logged("address re-check failed", error, {});
    }
  }
  const inScope = (r: ReadRow) =>
    scope
      ? (scope.mailboxIds === undefined || scope.mailboxIds.includes(r.mailbox_id)) && (scope.domainId === undefined || scope.domainId === r.domain_id)
      : r.health_checked_at === null || now.getTime() - Date.parse(r.health_checked_at) >= CHECKED_WITHIN_MS;
  let rows = (await read(admin, now, scope?.clientId)).filter(inScope);
  if (!scope && rows.length > 0) {
    const domains = new Map(rows.map((r) => [r.domain_id, r]));
    for (const r of domains.values()) {
      try {
        if (await checkDomain(admin, r.client_id, r.domain_id, r.domain)) report.domains++;
      } catch (error) {
        report.failed++; // EN463 D9: one domain's error is its own; the others and every mailbox write go on
        logged("domain check failed", error, { clientId: r.client_id, domainId: r.domain_id });
      }
    }
    const due = new Set(rows.map((r) => r.mailbox_id));
    rows = (await read(admin, now)).filter((r) => due.has(r.mailbox_id)); // the records as just checked
  }
  for (const r of rows) {
    try {
      const plan = planHealth(healthRowOf(r), now);
      const { data: written, error } = await scopedDb(admin, r.client_id).rpc("sender_health_apply", {
        p_mailbox_id: r.mailbox_id, p_health: { ...plan, read_at: r.read_at } as unknown as Json,
      });
      if (error) throw new DbError("write the mailbox's health", error.code);
      if (written === false) continue; // resumed after the read: the next run reads it again (EN463 D10)
      report.checked++;
      if (plan.pause) report.paused++;
      if (plan.slowed_until !== null && (r.slowed_until === null || Date.parse(r.slowed_until) <= now.getTime())) report.slowed++; // a slow that starts now
    } catch (error) {
      report.failed++;
      logged("mailbox health failed", error, { clientId: r.client_id, mailboxId: r.mailbox_id });
    }
  }
  // a Google warning in any mailbox lowers the account's runs to by hand, once per warning (EN463 D8)
  for (const clientId of new Set(rows.map((r) => r.client_id))) {
    try {
      const { data: lowered, error } = await scopedDb(admin, clientId).rpc("outreach_warning_fallback", {});
      if (error) throw new DbError("lower the runs to by hand", error.code);
      if (lowered) report.lowered++;
    } catch (error) {
      report.failed++;
      logged("warning fallback failed", error, { clientId });
    }
  }
  return report;
}

export const healthJob: Job = {
  due: async (now) => healthDue(now),
  run: async (admin, now) => checkHealth(admin, now),
};

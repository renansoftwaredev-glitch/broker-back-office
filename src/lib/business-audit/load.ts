// The audit screens' reads (Audit Task 8), with the member's own session: row-level security decides what shows (staff not assigned to
// Trifecta's account see no row). Every query names the client too.
import type { Supabase } from "@/lib/actions/common";
import { CHECK_KEYS, CHECK_LABELS, type CheckKey } from "./checks";
import type { AuditReport } from "./report";
import { type CheckStatus, reasonWords } from "./words";

// the checks the worker runs (the rest wait on a person or read Google live)
const AUTOMATED = new Set<string>(["speed", "search", "answers", "booking", "tools", "offers", "basics", "industry", "social"]);
const LIST_MAX = 100; // [A] the newest audits the list shows
const finished = (status: string) => status !== "queued" && status !== "running";

export type AuditStatus = "running" | "review" | "done" | "failed";
export type AuditListRow = {
  id: number;
  company: string;
  domain: string | null;
  status: AuditStatus;
  startedAt: string;
  reviewedAt: string | null;
  gaps: number;
  automated: { done: number; total: number };
};

type Company = { name: string; domain: string | null } | { name: string; domain: string | null }[] | null;
const one = <T>(embed: T | T[] | null): T | null => (Array.isArray(embed) ? (embed[0] ?? null) : embed);
const toolOf = (raw: unknown): AuditFinding["tool"] => {
  const t = (raw ?? null) as { name?: unknown; catalog?: unknown } | null;
  return t && typeof t.name === "string" ? { name: t.name, catalog: typeof t.catalog === "string" ? t.catalog : null } : null;
};
const fail = (what: string, error: { code?: string }) => new Error(`could not load ${what} (database error ${error.code ?? "unknown"})`);

/** The client's audits, newest first, with each one's open gaps and how many automated checks have finished. */
export async function listAudits(supabase: Supabase, clientId: number): Promise<AuditListRow[]> {
  const { data, error } = await supabase
    .from("business_audits")
    .select("id, status, started_at, reviewed_at, companies!business_audits_client_id_company_id_fkey(name, domain), business_audit_checks(check_key, status), business_audit_findings(kind, status)")
    .eq("client_id", clientId)
    .eq("mode", "full") // a light audit is the lead engine's (Ruling EN414): never on the audit screens
    .order("started_at", { ascending: false })
    .limit(LIST_MAX);
  if (error) throw fail("the audits", error);
  return ((data ?? []) as unknown as {
    id: number; status: AuditStatus; started_at: string; reviewed_at: string | null; companies: Company;
    business_audit_checks: { check_key: string; status: string }[]; business_audit_findings: { kind: string; status: string }[];
  }[]).map((a) => {
    const automated = a.business_audit_checks.filter((c) => AUTOMATED.has(c.check_key));
    return {
      id: a.id,
      company: one(a.companies)?.name ?? "",
      domain: one(a.companies)?.domain ?? null,
      status: a.status,
      startedAt: a.started_at,
      reviewedAt: a.reviewed_at,
      gaps: a.business_audit_findings.filter((f) => f.kind === "lack" && f.status === "open").length,
      automated: { done: automated.filter((c) => finished(c.status)).length, total: automated.length },
    };
  });
}

export type AuditEvidence = { id: number; kind: string; url: string | null; pages: string[]; capturedAt: string; quote: string | null; note: string | null; file: boolean };
export type AuditFinding = {
  id: number;
  check: CheckKey;
  key: string;
  kind: "lack" | "ok" | "info";
  severity: number;
  sentence: string;
  measuredAt: string;
  reason: string | null; // why it was dismissed
  evidence: AuditEvidence[];
  tool: { name: string; catalog: string | null } | null; // tool_seen only: the tool, kept out of the sentence
};
export type AuditCheck = { key: CheckKey; label: string; status: CheckStatus; reason: string | null; reasonCode: string | null };
// A person's test as the audit page lists it (Task 10), and what the site showed that the person checks start from.
export type AuditTest = {
  id: number; channel: "call" | "text" | "form"; toNumber: string | null; placedAt: string; outsideHours: boolean | null; outcome: string;
  answerSeconds: number | null; replyAt: string | null; checkedUntil: string | null; evidenceId: number | null;
};
export type AuditPeople = {
  tests: AuditTest[];
  observations: Record<string, { value: unknown; seenAt: string }>;
  phones: string[]; // the site's published numbers (E.164), from the search check
  texting: boolean; // the site offers texting (the booking check)
  profiles: { network: string; url: string }[]; // the social profiles the site links (the social check)
  pagesRead: number; // how many pages the site read took in (the search check)
};
export type AuditDetail = {
  id: number;
  url: string;
  status: AuditStatus;
  packKey: string | null;
  placeId: string | null; // the only Google value kept (spec §7)
  city: string | null;
  startedAt: string;
  reviewedAt: string | null;
  requestedBy: string | null;
  company: string;
  domain: string | null;
  deal: { id: number; name: string } | null;
  checks: AuditCheck[];
  automated: { done: number; total: number };
  parts: { key: CheckKey; label: string; findings: AuditFinding[] }[];
  dismissed: AuditFinding[];
  people: AuditPeople;
  report: AuditReport | null; // the frozen report, set once at review (Task 13)
};

/** One audit: its 14 checks in order with their state in words, its open findings by check (each with its evidence), the dismissed ones. */
export async function getAudit(supabase: Supabase, clientId: number, auditId: number): Promise<AuditDetail | null> {
  const [audit, checks, findings, evidence, tests, observations] = await Promise.all([
    supabase
      .from("business_audits")
      .select("id, url, status, pack_key, place_id, city, report, started_at, reviewed_at, requested_by, opportunity_id, companies!business_audits_client_id_company_id_fkey(name, domain), opportunities!business_audits_client_id_opportunity_id_fkey(name)")
      .eq("client_id", clientId)
      .eq("id", auditId)
      .eq("mode", "full") // so a light audit has no page and no printed report (Ruling EN414)
      .maybeSingle(),
    supabase.from("business_audit_checks").select("check_key, status, reason_code, result").eq("client_id", clientId).eq("audit_id", auditId),
    supabase
      .from("business_audit_findings")
      .select("id, check_key, key, kind, severity, sentence, status, dismissed_reason, evidence_ids, measured_at, tool")
      .eq("client_id", clientId)
      .eq("audit_id", auditId)
      .order("severity", { ascending: false })
      .order("id"),
    supabase.from("business_audit_evidence").select("id, kind, url, pages, captured_at, quote, note, storage_path").eq("client_id", clientId).eq("audit_id", auditId),
    supabase.from("business_audit_tests").select("id, channel, to_number, placed_at, outside_hours, outcome, answer_seconds, reply_at, checked_until, evidence_id")
      .eq("client_id", clientId).eq("audit_id", auditId).order("placed_at"),
    supabase.from("business_audit_observations").select("field, value, seen_at").eq("client_id", clientId).eq("audit_id", auditId),
  ]);
  for (const [what, read] of [["the audit", audit], ["its checks", checks], ["its findings", findings], ["its evidence", evidence], ["its tests", tests],
    ["its observations", observations]] as const) {
    if (read.error) throw fail(what, read.error);
  }
  const row = audit.data as unknown as (Omit<AuditDetail, "company" | "domain" | "deal" | "checks" | "automated" | "parts" | "dismissed" | "packKey" | "placeId" | "startedAt" | "reviewedAt" | "requestedBy" | "people" | "report"> & {
    report: unknown;
    pack_key: string | null; place_id: string | null; started_at: string; reviewed_at: string | null; requested_by: string | null; opportunity_id: number | null; companies: Company;
    opportunities: { name: string } | { name: string }[] | null;
  }) | null;
  if (!row) return null;

  const stored = new Map(((checks.data ?? []) as { check_key: string; status: CheckStatus; reason_code: string | null; result: unknown }[]).map((c) => [c.check_key, c]));
  const resultOf = (key: string) => (stored.get(key)?.result ?? {}) as Record<string, unknown>;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  const allChecks: AuditCheck[] = CHECK_KEYS.map((key) => {
    const c = stored.get(key);
    return { key, label: CHECK_LABELS[key], status: c?.status ?? "queued", reason: reasonWords(c?.reason_code ?? null), reasonCode: c?.reason_code ?? null };
  });
  const automated = allChecks.filter((c) => AUTOMATED.has(c.key));

  const byId = new Map(((evidence.data ?? []) as { id: number; kind: string; url: string | null; pages: string[] | null; captured_at: string; quote: string | null; note: string | null; storage_path: string | null }[])
    .map((e): [number, AuditEvidence] => [e.id, { id: e.id, kind: e.kind, url: e.url, pages: e.pages ?? [], capturedAt: e.captured_at, quote: e.quote, note: e.note, file: e.storage_path !== null }]));
  const shaped = ((findings.data ?? []) as { id: number; check_key: CheckKey; key: string; kind: AuditFinding["kind"]; severity: number; sentence: string; status: string; dismissed_reason: string | null; evidence_ids: number[]; measured_at: string; tool: unknown }[])
    .map((f) => ({
      check: f.check_key,
      open: f.status === "open",
      finding: {
        id: f.id, check: f.check_key, key: f.key, kind: f.kind, severity: f.severity, sentence: f.sentence, measuredAt: f.measured_at, reason: f.dismissed_reason,
        evidence: f.evidence_ids.flatMap((id) => byId.get(id) ?? []),
        tool: toolOf(f.tool),
      } satisfies AuditFinding,
    }));
  const parts = CHECK_KEYS.map((key) => ({ key, label: CHECK_LABELS[key], findings: shaped.filter((f) => f.open && f.check === key).map((f) => f.finding) }))
    .filter((p) => p.findings.length > 0);

  return {
    id: row.id,
    url: row.url,
    status: row.status,
    packKey: row.pack_key,
    placeId: row.place_id,
    city: row.city,
    startedAt: row.started_at,
    reviewedAt: row.reviewed_at,
    requestedBy: row.requested_by,
    company: one(row.companies)?.name ?? "",
    domain: one(row.companies)?.domain ?? null,
    deal: row.opportunity_id === null ? null : { id: row.opportunity_id, name: one(row.opportunities)?.name ?? "" },
    checks: allChecks,
    automated: { done: automated.filter((c) => finished(c.status)).length, total: automated.length },
    parts,
    dismissed: shaped.filter((f) => !f.open).map((f) => f.finding),
    report: row.report && typeof row.report === "object" && (row.report as { v?: unknown }).v === 1 ? (row.report as AuditReport) : null,
    people: {
      tests: ((tests.data ?? []) as { id: number; channel: AuditTest["channel"]; to_number: string | null; placed_at: string; outside_hours: boolean | null; outcome: string;
        answer_seconds: number | null; reply_at: string | null; checked_until: string | null; evidence_id: number | null }[]).map((t) => ({
        id: t.id, channel: t.channel, toNumber: t.to_number, placedAt: t.placed_at, outsideHours: t.outside_hours, outcome: t.outcome, answerSeconds: t.answer_seconds,
        replyAt: t.reply_at, checkedUntil: t.checked_until, evidenceId: t.evidence_id,
      })),
      observations: Object.fromEntries(((observations.data ?? []) as { field: string; value: unknown; seen_at: string }[]).map((o) => [o.field, { value: o.value, seenAt: o.seen_at }])),
      phones: strings(resultOf("search").phones),
      texting: resultOf("booking").texting === true,
      pagesRead: Array.isArray(resultOf("search").read) ? (resultOf("search").read as { code?: unknown }[]).filter((r) => r?.code === null).length : 0,
      profiles: (Array.isArray(resultOf("social").profiles) ? (resultOf("social").profiles as unknown[]) : []).flatMap((p) => {
        const r = (p ?? {}) as Record<string, unknown>;
        return typeof r.network === "string" && typeof r.url === "string" && r.url.startsWith("https://") ? [{ network: r.network, url: r.url }] : [];
      }),
    },
  };
}

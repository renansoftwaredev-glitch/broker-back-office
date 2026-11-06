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

// Task AU-1 (spec §8.1, R-I4): exactly what the item states need (lane 2's itemStates), filled from the same columns by getAudit and
// listAudits, so a list row's counts always equal the work view's. Findings in id order, tests in the order they were placed (then id).
export type AuditItemInput = {
  packKey: string | null;
  place: "chosen" | "not_on_google" | null; // a listing chosen at the start, the person's "Not on Google", or neither
  texting: boolean; // the booking check: the site offers texting
  profiles: number; // the social profiles the site links (the social check)
  checks: { key: CheckKey; status: CheckStatus; reasonCode: string | null }[]; // all 14, in order; a missing row reads as queued
  findings: { key: string; kind: AuditFinding["kind"]; status: "open" | "dismissed"; origin: AuditFinding["origin"]; metBy: AuditFinding["metBy"] }[];
  tests: { channel: AuditTest["channel"]; outsideHours: boolean | null; outcome: string; replyAt: string | null; checkedUntil: string | null }[];
};
export type AuditListRow = {
  id: number;
  company: string;
  domain: string | null;
  city: string | null;
  status: AuditStatus;
  startedAt: string;
  reviewedAt: string | null;
  gaps: number;
  automated: { done: number; total: number };
  walkReady: boolean; // reader 2: the walk-through (AU-7 switches new audits to it); reader 1 keeps today's row
  items: AuditItemInput;
  walk: unknown; // a frozen report's walk part (report.walk, AU-5), read by the list as stored; null when there is none
};

type CheckRow = { check_key: string; status: CheckStatus; reason_code: string | null; texting?: unknown; profiles?: unknown };
type FindingRow = { id: number; key: string; kind: AuditFinding["kind"]; status: string; origin: AuditFinding["origin"]; met_by: AuditFinding["metBy"] };
type TestRow = { id: number; placed_at: string; channel: AuditTest["channel"]; outside_hours: boolean | null; outcome: string; reply_at: string | null; checked_until: string | null };

// the social profiles a check row's result names: https links with a network, as the person checks read them
const profilesOf = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((p) => {
  const r = (p ?? {}) as Record<string, unknown>;
  return typeof r.network === "string" && typeof r.url === "string" && r.url.startsWith("https://") ? [{ network: r.network, url: r.url }] : [];
});
const checksOf = (rows: CheckRow[]) => {
  const stored = new Map(rows.map((c) => [c.check_key, c]));
  return CHECK_KEYS.map((key) => ({ key, status: stored.get(key)?.status ?? ("queued" as CheckStatus), reasonCode: stored.get(key)?.reason_code ?? null }));
};

/** The item states' input from an audit's rows, the same for the work view and the list. */
function itemInput(audit: { pack_key: string | null; place_id: string | null }, checks: CheckRow[], findings: FindingRow[], tests: TestRow[]): AuditItemInput {
  const byKey = new Map(checks.map((c) => [c.check_key, c]));
  return {
    packKey: audit.pack_key,
    place: audit.place_id !== null ? "chosen" : byKey.get("profile")?.status === "done" ? "not_on_google" : null,
    texting: byKey.get("booking")?.texting === true,
    profiles: profilesOf(byKey.get("social")?.profiles).length,
    checks: checksOf(checks),
    findings: [...findings].sort((a, b) => a.id - b.id)
      .map((f) => ({ key: f.key, kind: f.kind, status: f.status === "open" ? "open" : "dismissed", origin: f.origin, metBy: f.met_by ?? null })),
    tests: [...tests].sort((a, b) => a.placed_at.localeCompare(b.placed_at) || a.id - b.id)
      .map((t) => ({ channel: t.channel, outsideHours: t.outside_hours, outcome: t.outcome, replyAt: t.reply_at, checkedUntil: t.checked_until })),
  };
}

type Company = { name: string; domain: string | null } | { name: string; domain: string | null }[] | null;
const one = <T>(embed: T | T[] | null): T | null => (Array.isArray(embed) ? (embed[0] ?? null) : embed);
const toolOf = (raw: unknown): AuditFinding["tool"] => {
  const t = (raw ?? null) as { name?: unknown; catalog?: unknown } | null;
  return t && typeof t.name === "string" ? { name: t.name, catalog: typeof t.catalog === "string" ? t.catalog : null } : null;
};
const fail = (what: string, error: { code?: string }) => new Error(`could not load ${what} (database error ${error.code ?? "unknown"})`);

/** The client's audits, newest first, with each one's open gaps, how many automated checks have finished and its item states' input. */
export async function listAudits(supabase: Supabase, clientId: number): Promise<AuditListRow[]> {
  const { data, error } = await supabase
    .from("business_audits")
    .select("id, status, started_at, reviewed_at, pack_key, place_id, city, reader, walk:report->walk, companies!business_audits_client_id_company_id_fkey(name, domain), "
      + "business_audit_checks(check_key, status, reason_code, texting:result->texting, profiles:result->profiles), business_audit_findings(id, key, kind, status, origin, met_by), "
      + "business_audit_tests(id, placed_at, channel, outside_hours, outcome, reply_at, checked_until)")
    .eq("client_id", clientId)
    .eq("mode", "full") // a light audit is the lead engine's (Ruling EN414): never on the audit screens
    .order("started_at", { ascending: false })
    .limit(LIST_MAX);
  if (error) throw fail("the audits", error);
  return ((data ?? []) as unknown as {
    id: number; status: AuditStatus; started_at: string; reviewed_at: string | null; pack_key: string | null; place_id: string | null; city: string | null;
    reader: number; walk?: unknown; companies: Company; business_audit_checks: CheckRow[]; business_audit_findings: FindingRow[]; business_audit_tests?: TestRow[];
  }[]).map((a) => {
    const automated = a.business_audit_checks.filter((c) => AUTOMATED.has(c.check_key));
    return {
      id: a.id,
      company: one(a.companies)?.name ?? "",
      domain: one(a.companies)?.domain ?? null,
      city: a.city ?? null,
      status: a.status,
      startedAt: a.started_at,
      reviewedAt: a.reviewed_at,
      gaps: a.business_audit_findings.filter((f) => f.kind === "lack" && f.status === "open").length,
      automated: { done: automated.filter((c) => finished(c.status)).length, total: automated.length },
      walkReady: a.reader === 2,
      items: itemInput(a, a.business_audit_checks, a.business_audit_findings, a.business_audit_tests ?? []),
      walk: a.walk ?? null,
    };
  });
}

export type AuditEvidence = { id: number; kind: string; url: string | null; pages: string[]; capturedAt: string; quote: string | null; note: string | null; file: boolean };
export type AuditFinding = {
  id: number;
  check: CheckKey;
  key: string;
  kind: "lack" | "ok" | "info" | "unsure"; // ok: Found; unsure: the reader could not answer, "Still to check" (Task AU-1)
  origin: "automatic" | "person"; // the worker's, or a person's answer
  metBy: "booking" | null; // a twin signal whose state comes from book online (spec §5.6)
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
  parts: { key: CheckKey; label: string; findings: AuditFinding[] }[]; // the open gaps and information, by check (today's page)
  // Task AU-1 (spec §8.1, CR M17): the open Found and still-to-check rows, by check, kept out of `parts` until the walk-through shows them
  found: { key: CheckKey; label: string; findings: AuditFinding[] }[];
  unsure: { key: CheckKey; label: string; findings: AuditFinding[] }[];
  dismissed: AuditFinding[];
  people: AuditPeople;
  report: AuditReport | null; // the frozen report, set once at review (Task 13)
  picture: { evidenceId: number; capturedAt: string } | null; // the speed check's newest screenshot (signed by auditPictures)
  walkReady: boolean; // reader 2: the walk-through
  builder: { key: string; label: string; url: string | null } | null; // the site builder the booking check saw (team only)
  requestPages: string[]; // the pages the site check asks the speed check to run (the booking row's request_pages)
  items: AuditItemInput;
};

/** One audit: its 14 checks in order with their state in words, its open findings by check (each with its evidence), the dismissed ones. */
export async function getAudit(supabase: Supabase, clientId: number, auditId: number): Promise<AuditDetail | null> {
  const [audit, checks, findings, evidence, tests, observations] = await Promise.all([
    supabase
      .from("business_audits")
      .select("id, url, status, pack_key, place_id, city, reader, report, started_at, reviewed_at, requested_by, opportunity_id, companies!business_audits_client_id_company_id_fkey(name, domain), opportunities!business_audits_client_id_opportunity_id_fkey(name)")
      .eq("client_id", clientId)
      .eq("id", auditId)
      .eq("mode", "full") // so a light audit has no page and no printed report (Ruling EN414)
      .maybeSingle(),
    supabase.from("business_audit_checks").select("check_key, status, reason_code, result").eq("client_id", clientId).eq("audit_id", auditId),
    supabase
      .from("business_audit_findings")
      .select("id, check_key, key, kind, severity, sentence, status, dismissed_reason, evidence_ids, measured_at, tool, origin, met_by")
      .eq("client_id", clientId)
      .eq("audit_id", auditId)
      .order("severity", { ascending: false })
      .order("id"),
    supabase.from("business_audit_evidence").select("id, check_key, kind, url, pages, captured_at, quote, note, storage_path").eq("client_id", clientId).eq("audit_id", auditId),
    supabase.from("business_audit_tests").select("id, channel, to_number, placed_at, outside_hours, outcome, answer_seconds, reply_at, checked_until, evidence_id")
      .eq("client_id", clientId).eq("audit_id", auditId).order("placed_at"),
    supabase.from("business_audit_observations").select("field, value, seen_at").eq("client_id", clientId).eq("audit_id", auditId),
  ]);
  for (const [what, read] of [["the audit", audit], ["its checks", checks], ["its findings", findings], ["its evidence", evidence], ["its tests", tests],
    ["its observations", observations]] as const) {
    if (read.error) throw fail(what, read.error);
  }
  const row = audit.data as unknown as (Pick<AuditDetail, "id" | "url" | "status" | "city"> & {
    report: unknown; reader: number;
    pack_key: string | null; place_id: string | null; started_at: string; reviewed_at: string | null; requested_by: string | null; opportunity_id: number | null; companies: Company;
    opportunities: { name: string } | { name: string }[] | null;
  }) | null;
  if (!row) return null;

  const checkRows = (checks.data ?? []) as { check_key: string; status: CheckStatus; reason_code: string | null; result: unknown }[];
  const stored = new Map(checkRows.map((c) => [c.check_key, c]));
  const resultOf = (key: string) => (stored.get(key)?.result ?? {}) as Record<string, unknown>;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  const allChecks: AuditCheck[] = checksOf(checkRows).map((c) => ({ ...c, label: CHECK_LABELS[c.key], reason: reasonWords(c.reasonCode) }));
  const automated = allChecks.filter((c) => AUTOMATED.has(c.key));

  const evidenceRows = (evidence.data ?? []) as { id: number; check_key: string; kind: string; url: string | null; pages: string[] | null; captured_at: string; quote: string | null; note: string | null; storage_path: string | null }[];
  const byId = new Map(evidenceRows
    .map((e): [number, AuditEvidence] => [e.id, { id: e.id, kind: e.kind, url: e.url, pages: e.pages ?? [], capturedAt: e.captured_at, quote: e.quote, note: e.note, file: e.storage_path !== null }]));
  const findingRows = (findings.data ?? []) as (FindingRow & { check_key: CheckKey; severity: number; sentence: string; dismissed_reason: string | null; evidence_ids: number[]; measured_at: string; tool: unknown })[];
  const shaped = findingRows
    .map((f) => ({
      check: f.check_key,
      open: f.status === "open",
      finding: {
        id: f.id, check: f.check_key, key: f.key, kind: f.kind, severity: f.severity, sentence: f.sentence, measuredAt: f.measured_at, reason: f.dismissed_reason,
        evidence: f.evidence_ids.flatMap((id) => byId.get(id) ?? []),
        tool: toolOf(f.tool),
        origin: f.origin,
        metBy: f.met_by ?? null,
      } satisfies AuditFinding,
    }));
  // the open findings of some kinds, by check in the checks' order
  const byCheck = (kinds: AuditFinding["kind"][]) => CHECK_KEYS
    .map((key) => ({ key, label: CHECK_LABELS[key], findings: shaped.filter((f) => f.open && f.check === key && kinds.includes(f.finding.kind)).map((f) => f.finding) }))
    .filter((p) => p.findings.length > 0);
  const testRows = (tests.data ?? []) as (TestRow & { to_number: string | null; answer_seconds: number | null; evidence_id: number | null })[];
  const shot = evidenceRows.filter((e) => e.check_key === "speed" && e.kind === "screenshot").sort((a, b) => b.captured_at.localeCompare(a.captured_at))[0];
  const built = resultOf("booking").builder as { key?: unknown; label?: unknown; url?: unknown } | null | undefined;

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
    parts: byCheck(["lack", "info"]),
    found: byCheck(["ok"]),
    unsure: byCheck(["unsure"]),
    dismissed: shaped.filter((f) => !f.open).map((f) => f.finding),
    report: row.report && typeof row.report === "object" && (row.report as { v?: unknown }).v === 1 ? (row.report as AuditReport) : null,
    picture: shot ? { evidenceId: shot.id, capturedAt: shot.captured_at } : null,
    walkReady: row.reader === 2,
    builder: built && typeof built.key === "string" && typeof built.label === "string"
      ? { key: built.key, label: built.label, url: typeof built.url === "string" ? built.url : null } : null,
    requestPages: strings(resultOf("booking").request_pages),
    items: itemInput(row, checkRows.map((c) => ({ ...c, texting: (c.result as { texting?: unknown } | null)?.texting, profiles: (c.result as { profiles?: unknown } | null)?.profiles })),
      findingRows, testRows),
    people: {
      tests: testRows.map((t) => ({
        id: t.id, channel: t.channel, toNumber: t.to_number, placedAt: t.placed_at, outsideHours: t.outside_hours, outcome: t.outcome, answerSeconds: t.answer_seconds,
        replyAt: t.reply_at, checkedUntil: t.checked_until, evidenceId: t.evidence_id,
      })),
      observations: Object.fromEntries(((observations.data ?? []) as { field: string; value: unknown; seen_at: string }[]).map((o) => [o.field, { value: o.value, seenAt: o.seen_at }])),
      phones: strings(resultOf("search").phones),
      texting: resultOf("booking").texting === true,
      pagesRead: Array.isArray(resultOf("search").read) ? (resultOf("search").read as { code?: unknown }[]).filter((r) => r?.code === null).length : 0,
      profiles: profilesOf(resultOf("social").profiles),
    },
  };
}

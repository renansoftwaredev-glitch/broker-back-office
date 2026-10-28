// Task R6b-1 (spec "Structured writing" 1): the fact sheet a draft is written and checked against: the lead's stored facts and its open
// findings (contract v2: one row per key, dismissed keys dropped, auto_failed light audits skipped), each with an id, what it says, the
// finding's need, its date and source, plus Trifecta's company facts. Never a Google value: lead facts have no Google source kind, the
// contract never stores live Google findings, and the lead's place_id is never read.
// What R6a-5 writes for this sheet: lead facts of kind `trade` ({trade}), `area` ({key, name}) and `location` ({city, county, state}) give the
// lead's trade, area and place; without them the run's only trade and its current area are used.
// Fix round 1 (Ruling EN444, review I6): only a finding can back a sentence that speaks for Trifecta (a record of our own action on the
// prospect); a lead fact never does, whatever its source, since a site fact holds the prospect's own words.
import { CHECK_LABELS, type CheckKey, FINDINGS, isFindingKey } from "@/lib/business-audit/checks";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { LIGHT_CHECKS } from "@/lib/business-audit/checks";
import { findingsV2 } from "@/lib/business-audit/server";
import { DbError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { isRecord } from "@/lib/record";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { CompanyFact } from "./company-facts";
import { TRADE_WORDS } from "./phrases";
import type { Trade } from "./sources/overture";

export type SheetFact = {
  id: string; // "finding:{business_audit_findings.id}" or "fact:{lead_facts.id}"
  kind: "finding" | "lead";
  key: string; // the finding's key, or the lead fact's kind
  text: string; // the finding's sentence, or the lead fact's label and values
  need: string | null; // what fixes a finding (its default need); null for lead facts
  check: string | null; // a finding's check key ("booking"); null for lead facts
  topic: string | null; // a finding's check, in words ("online booking and after-hours")
  date: string; // YYYY-MM-DD it was measured or recorded, in Eastern time
  source: string; // "light audit", "full audit", or the lead fact's source kind
};

export type FactSheet = {
  leadId: number;
  business: { name: string; domain: string | null; city: string | null; county: string | null; state: string | null };
  contactFirstName: string | null;
  trade: { key: string; name: string; words: string[] } | null;
  area: { key: string; name: string } | null;
  facts: SheetFact[];
  company: CompanyFact[];
};

// ponytail: one zone, Eastern, for the pilot's Florida leads; the run's own zone when prospecting leaves it
const SHEET_ZONE = "America/New_York";
const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: SHEET_ZONE }).format(new Date(iso));

/**
 * Task R6d-2 fix round 2 (Ruling EN482 R1): the newest day we read lead `leadId`'s company's site (YYYY-MM-DD, New York), whatever its age:
 * an answer's footer ("we looked at {site} on {date}" stays true however long ago). The site checks are the light audit's (LIGHT_CHECKS);
 * null when it was never read.
 */
export async function siteReadEver(db: ScopedDb, leadId: number): Promise<string | null> {
  const { data, error } = await db.select("outbound_leads", "company_id").eq("id", leadId).maybeSingle();
  if (error) throw new DbError("read the lead", error.code);
  const companyId = (data as { company_id: number | null } | null)?.company_id ?? null;
  if (companyId === null) return null;
  return (await findingsV2(db, companyId)).filter((f) => (LIGHT_CHECKS as readonly string[]).includes(f.check_key)).map((f) => dayOf(f.measured_at)).sort().at(-1) ?? null;
}
const SHEET_FIELDS = new Set(["trade", "area", "location"]);

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** A lead fact's words: "{label}: {text}", or its label and its other plain values ("Licence: dbpr_construction, CAC1810001"). */
export function leadFactText(value: Json): string {
  if (!isRecord(value)) return "";
  const label = str(value.label);
  const text = str(value.text);
  const rest = text ?? Object.entries(value).filter(([k, v]) => k !== "label" && ["string", "number", "boolean"].includes(typeof v)).map(([, v]) => String(v)).join(", ");
  return label ? `${label}: ${rest}` : rest;
}

const topicOf = (check: string): string | null => {
  const label = Object.hasOwn(CHECK_LABELS, check) ? CHECK_LABELS[check as CheckKey] : null;
  return label && !label.startsWith("Google") ? label[0]!.toLowerCase() + label.slice(1) : label;
};
const needOf = (key: string): string | null =>
  isFindingKey(key) ? FINDINGS[key].need : (Object.values(INDUSTRY_AUDITS).flatMap((a) => a.signals).find((s) => s.key === key)?.need ?? null);

const rows = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T[] => {
  if (error) throw new DbError(what, error.code);
  return (data ?? []) as T[];
};

type LeadRow = { id: number; run_id: number; company_id: number | null; contact_id: number | null };
type FactRow = { id: number; kind: string; value: Json; source_kind: string; fetched_at: string; expires_at: string | null; personal: boolean };

/** The lead's sheet, through the service role's scopedDb for Trifecta's own account. */
export async function buildFactSheet(db: ScopedDb, leadId: number, companyFacts: CompanyFact[], now = new Date()): Promise<FactSheet> {
  const [lead] = rows<LeadRow>(await db.select("outbound_leads", "id, run_id, company_id, contact_id").eq("id", leadId), "read the lead");
  if (!lead) throw new DbError("read the lead", "P0002");
  const [companies, contacts, runs, leadFacts, findings] = await Promise.all([
    lead.company_id === null ? { data: [], error: null } : db.select("companies", "name, domain").eq("id", lead.company_id),
    lead.contact_id === null ? { data: [], error: null } : db.select("contacts", "first_name").eq("id", lead.contact_id),
    db.select("outbound_runs", "trades, coverage_plan").eq("id", lead.run_id),
    db.select("lead_facts", "id, kind, value, source_kind, fetched_at, expires_at, personal").eq("lead_id", leadId).order("id"),
    lead.company_id === null ? [] : findingsV2(db, lead.company_id),
  ]);
  const company = rows<{ name: string; domain: string | null }>(companies, "read the company")[0];
  const contact = rows<{ first_name: string | null }>(contacts, "read the contact")[0];
  const run = rows<{ trades: string[]; coverage_plan: Json }>(runs, "read the run")[0];
  // a personal address and an expired fact never reach the writer
  const facts = rows<FactRow>(leadFacts, "read the lead's facts").filter((f) => !f.personal && (f.expires_at === null || new Date(f.expires_at) > now));
  const field = (kind: string) => facts.find((f) => f.kind === kind)?.value;

  const tradeKey = (isRecord(field("trade")) ? str((field("trade") as Record<string, unknown>).trade) : null) ?? (run?.trades.length === 1 ? run.trades[0]! : null);
  const trade = tradeKey && Object.hasOwn(TRADE_WORDS, tradeKey) ? { key: tradeKey, ...TRADE_WORDS[tradeKey as Trade] } : null;
  const plan = isRecord(run?.coverage_plan) ? run.coverage_plan : {};
  const planned = Array.isArray(plan.areas) && typeof plan.current === "number" ? plan.areas[plan.current] : null;
  const areaValue = isRecord(field("area")) ? field("area") : planned;
  const area = isRecord(areaValue) && str(areaValue.key) && str(areaValue.name) ? { key: str(areaValue.key)!, name: str(areaValue.name)! } : null;
  const place = isRecord(field("location")) ? (field("location") as Record<string, unknown>) : {};

  return {
    leadId,
    business: { name: company?.name ?? "", domain: company?.domain ?? null, city: str(place.city), county: str(place.county), state: str(place.state) },
    contactFirstName: str(contact?.first_name),
    trade,
    area,
    facts: [
      ...findings
        .filter((f) => !f.stale)
        .map((f): SheetFact => ({
          id: `finding:${f.id}`, kind: "finding", key: f.key, check: f.check_key, text: f.sentence, need: needOf(f.key), topic: topicOf(f.check_key),
          date: dayOf(f.measured_at), source: `${f.mode} audit`,
        })),
      ...facts
        .filter((f) => !SHEET_FIELDS.has(f.kind))
        .map((f): SheetFact => ({
          id: `fact:${f.id}`, kind: "lead", key: f.kind, check: null, text: leadFactText(f.value), need: null, topic: null, date: dayOf(f.fetched_at),
          source: f.source_kind,
        })),
    ],
    company: companyFacts,
  };
}

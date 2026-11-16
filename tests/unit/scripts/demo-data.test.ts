import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { clientCopyProblem } from "@/lib/automation/content";
import { parseDefinition, type WorkflowDefinition, type WorkflowNode } from "@/lib/automation/definition";
import { CHECK_KEYS, CHECK_LABELS } from "@/lib/business-audit/checks";
import { applyAuditToDraft, auditForProposal } from "@/lib/business-audit/for-proposal";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import type { AuditDetail, AuditEvidence, AuditFinding } from "@/lib/business-audit/load";
import type { SavedInterview } from "@/lib/business-audit/interview";
import { READINESS_WORDS } from "@/lib/business-audit/readiness";
import { answersFinishSchema, answersReadSchema, answersSaveSchema, PACK_BUSINESS_TYPES } from "@/lib/business-audit/readiness-registry";
import { auditFactsCheck, buildAuditReport } from "@/lib/business-audit/report";
import { type NeedsStatus, workflowNeeds } from "@/lib/automation/needs";
import { publishErrors } from "@/lib/automation/publish-check";
import { checklistTasks } from "@/lib/checklists";
import { normalizePhone } from "@/lib/contacts/phone";
import { type FieldDefinition, validateCustom } from "@/lib/fields/validate";
import { claimProblems } from "@/lib/funding/claims";
import { dealFacts } from "@/lib/funding/deal-facts";
import { growthSteps } from "@/lib/funding/gaps";
import { type FundingFile, stuckReasons } from "@/lib/funding/hq";
import { homeSchema, step1Schema, step2Schema, step3Schema } from "@/lib/funding/intake";
import { type Criteria, matchLenders } from "@/lib/funding/match";
import { FLAG_WORDS, proposeFigures, type SavedPeriod } from "@/lib/funding/statements";
import { feeCents, noFeeReason } from "@/lib/funding/money";
import { readinessInputsSchema } from "@/lib/funding/readiness-schema";
import { CARD_PRODUCTS } from "@/lib/funding/submissions";
import { clientFlags, FLAG_LABELS, type FlagInput } from "@/lib/hq/flags";
import { loadAllPacks } from "@/lib/packs/load";
import { clientCap, offerSetup, usageNotice, usageState } from "@/lib/plans/setup";
import { CATALOG } from "@/lib/proposals/catalog";
import { draftSchema, prefillDraft } from "@/lib/proposals/draft";
import { MODULES } from "@/lib/proposals/modules";
import { DEFAULT_OFFER } from "@/lib/proposals/offer";
import { addDays, daysBetween, localDate, localPeriod } from "@/lib/time";
import { generateDataKey, unseal } from "@/lib/vault/crypto";
import { documentContext, sniffType } from "@/lib/vault/files";
import {
  DEMO_CALENDAR_EMAILS,
  DEMO_SOURCE,
  DEMO_STAFF,
  DEMO_WEEK,
  type DemoAuditPlan,
  type DemoClient,
  type DemoRunStep,
  type DemoRunTask,
  demoAudit,
  demoReadiness,
  demoCalendars,
  demoConversations,
  demoFolders,
  demoKek,
  demoSendingRules,
  demoWorkflows,
  DEMO_OWNER_NAME,
  DESK_HISTORY,
  type DemoStatements,
  type DemoWalkThrough,
  generateDemo,
  placeholderPdf,
  sealPlaceholder,
  statementPeriod,
  WALK_CLOSED_DAYS,
  WALK_FUNDED_BUSINESS_DAYS,
  walkThroughPlan,
  WEB_LEAD_SOURCE,
  withChanges,
} from "../../../scripts/demo-data";

const packs = loadAllPacks();
const DAY = 86_400_000;

// Instants that stress "relative to now": a mid-week afternoon, just after local Monday midnight, the first of a month a few minutes after
// midnight, late Sunday night (still Sunday in Denver, already Monday in New York), a daylight-saving change day, and the last evening of a month.
const NOWS = [
  "2026-10-07T19:30:00Z",
  "2026-10-05T05:10:00Z",
  "2026-10-01T05:20:00Z",
  "2026-10-12T04:50:00Z",
  "2026-11-01T08:30:00Z",
  "2026-03-08T09:30:00Z",
  "2026-10-31T23:30:00Z",
].map((iso) => new Date(iso));

const plan = (now: Date, seed = 2026): DemoClient[] => generateDemo({ seed, now, packs });
const client = (clients: DemoClient[], key: string) => clients.find((c) => c.key === key)!;
const ms = (iso: string) => Date.parse(iso);
const KEYS = ["northside", "clearflow", "summit", "hartley", "trifecta", "funding"];

// A pack's workflow template as the strict parser reads it (apply_pack installs exactly this as version 1).
function template(c: DemoClient, key: string): WorkflowDefinition {
  const parsed = parseDefinition(packs.find((p) => p.key === c.packKey)!.workflows![key]!.definition, "strict");
  if (!parsed.ok) throw new Error(`${c.packKey}: ${key} does not read`);
  return parsed.def;
}
// Every step id of a definition, nested lists included, in order.
function nodeIds(nodes: WorkflowNode[]): string[] {
  return nodes.flatMap((node) => {
    const nested =
      node.type === "if_else"
        ? [...node.branches.flatMap((b) => b.nodes), ...node.else]
        : node.type === "split"
          ? node.paths.flatMap((p) => p.nodes)
          : node.type === "wait" && "on_timeout" in node.wait
            ? node.wait.on_timeout
            : [];
    return [node.id, ...nodeIds(nested)];
  });
}
// The tasks a client's sample runs made (the checklist ones are the client's own tasks).
const runTasks = (steps: DemoRunStep[]): DemoRunTask[] => steps.flatMap((s) => (s.did === "task" || (s.did === "blocked" && s.then === "task") ? [s.task] : []));

describe("the plan", () => {
  const clients = plan(NOWS[0]!);

  test("has the six demo clients, each marked (Demo), in their own time zones and packs", () => {
    expect(clients.map((c) => [c.name, c.packKey, c.timezone])).toEqual([
      ["Northside Heating & Air (Demo)", "hvac", "America/Chicago"],
      ["Clearflow Plumbing (Demo)", "plumbing", "America/Chicago"],
      ["Summit Roofing (Demo)", "roofing", "America/Denver"],
      ["Hartley & Cole Law (Demo)", "law-firm", "America/New_York"],
      ["Trifecta (Demo)", "ai-agency", "America/Chicago"],
      ["Trifecta Funding (Demo)", "funding", "America/New_York"],
    ]);
    for (const c of clients) expect(c.name).toContain("(Demo)");
  });

  test("gives every client 20 to 35 contacts with fictional emails and phones", () => {
    for (const c of clients) {
      expect(c.contacts.length).toBeGreaterThanOrEqual(20);
      expect(c.contacts.length).toBeLessThanOrEqual(35);
      const emails = c.contacts.flatMap((x) => (x.email ? [x.email] : []));
      const phones = c.contacts.flatMap((x) => (x.phone ? [x.phone] : []));
      expect(emails.length).toBeGreaterThan(c.contacts.length * 0.6);
      expect(phones.length).toBeGreaterThan(c.contacts.length * 0.6);
      for (const email of emails) expect(email).toMatch(/^[a-z]+\.[a-z]+@example\.com$/);
      for (const phone of phones) {
        expect(phone).toMatch(/^\+1[2-9]\d{2}5550(1\d{2})$/); // +1 AAA 555 0100 to 0199
        expect(normalizePhone(phone), `${phone} passes the app's phone check`).toBe(phone);
      }
      expect(new Set(emails).size).toBe(emails.length);
      expect(new Set(phones).size).toBe(phones.length);
      expect(c.contacts.every((x) => x.email || x.phone)).toBe(true);
      expect(normalizePhone(c.location.phone)).toBe(c.location.phone);
      expect(c.location.phone).toMatch(/^\+1[2-9]\d{2}5550(1\d{2})$/);
    }
  });

  test("is deterministic: the same seed and now give the same plan, another seed gives another", () => {
    expect(plan(NOWS[0]!)).toEqual(plan(NOWS[0]!));
    const other = plan(NOWS[0]!, 7);
    expect(other).not.toEqual(clients);
    expect(other[0]!.contacts.map((c) => c.lastName)).not.toEqual(clients[0]!.contacts.map((c) => c.lastName));
  });

  test("spreads contacts over the sources and fills the pack's custom fields and tags validly", () => {
    for (const c of clients) {
      const pack = packs.find((p) => p.key === c.packKey)!;
      const fields = [...pack.fields, ...(c.customBuild?.fields.map((f) => ({ ...f, required: false })) ?? [])];
      const defs = (object: string): FieldDefinition[] => fields.filter((f) => f.object === object);
      const tags = new Set([...pack.tags, ...(c.customBuild?.tags ?? [])]);
      expect(new Set(c.contacts.map((x) => x.source)).size, `${c.key}: sources`).toBeGreaterThanOrEqual(5);
      for (const contact of c.contacts) {
        const result = validateCustom(defs("contact"), contact.custom);
        expect(result.ok, `${c.key} contact: ${JSON.stringify(result)}`).toBe(true);
        for (const tag of contact.tags) expect(tags.has(tag), `${c.key}: tag ${tag}`).toBe(true);
      }
      for (const deal of c.deals) {
        const result = validateCustom(defs("opportunity"), deal.custom);
        expect(result.ok, `${c.key} deal ${deal.name}: ${JSON.stringify(result)}`).toBe(true);
      }
      expect(c.contacts.some((x) => Object.keys(x.custom).length > 2)).toBe(true);
      expect(c.deals.some((d) => Object.keys(d.custom).length > 2)).toBe(true);
    }
  });

  test("puts deals in every open stage of the first pipeline (Trifecta: Sales and Onboarding; Trifecta Funding: Business funding), with sample values", () => {
    for (const c of clients) {
      const pack = packs.find((p) => p.key === c.packKey)!;
      const pipelines = c.key === "trifecta" ? ["sales", "delivery"] : c.key === "funding" ? ["business_funding"] : [pack.pipelines[0]!.key];
      for (const key of pipelines) {
        const open = pack.pipelines.find((p) => p.key === key)!.stages.filter((s) => s.kind === "open").map((s) => s.key);
        const used = new Set(c.deals.filter((d) => d.pipeline === key && d.status === "open").map((d) => d.stage));
        expect([...used].sort(), `${c.key}/${key}`).toEqual([...open].sort());
      }
      for (const deal of c.deals) {
        expect(Number.isInteger(deal.valueCents) && deal.valueCents >= 0 && deal.valueCents <= 6_000_000).toBe(true);
        expect(deal.contact).toBeGreaterThanOrEqual(0);
        expect(deal.contact).toBeLessThan(c.contacts.length);
      }
      expect(c.deals.filter((d) => d.status === "won").length).toBeGreaterThanOrEqual(2);
      expect(c.deals.filter((d) => d.status === "lost").length).toBeGreaterThanOrEqual(1);
    }
  });

  test("every business or deal name in the Trifecta account is marked (Demo), so no invented business passes for a real one", () => {
    const trifecta = client(clients, "trifecta");
    expect(trifecta.deals.length).toBeGreaterThan(20);
    for (const deal of trifecta.deals) expect(deal.name, deal.name).toContain("(Demo)");
  });

  test("the demo staff member is assigned to two demo clients and never to the ai-agency client", () => {
    expect(DEMO_STAFF.email).toBe("demo-staff@trifecta.test");
    expect(new Set(DEMO_STAFF.clientKeys).size).toBe(2);
    for (const key of DEMO_STAFF.clientKeys) {
      const assigned = clients.find((c) => c.key === key);
      expect(assigned, key).toBeDefined();
      expect(assigned!.packKey).not.toBe("ai-agency"); // staff do not see the agency's own pipeline by default (ruling TR3)
    }
  });

  test("clients are made with the loaded pack's version", () => {
    for (const c of clients) expect(c.packVersion).toBe(packs.find((p) => p.key === c.packKey)!.version);
  });

  test("consent records name no channel the app does not have (no replies, forms or recordings)", () => {
    for (const c of clients) for (const x of c.consents) expect(`${x.source} ${x.evidence}`).not.toMatch(/stop|web form|opt-in|recording/i);
  });

  test("Summit Roofing has a custom build on top of its pack: one pipeline, three fields, two tags", () => {
    const summit = client(clients, "summit");
    const build = summit.customBuild!;
    expect(build.pipelines).toHaveLength(1);
    expect(build.pipelines[0]!.name).toBe("Insurance supplements");
    expect(build.pipelines[0]!.stages.map((s) => [s.name, s.kind])).toEqual([
      ["Supplement needed", "open"],
      ["Photos and measurements sent", "open"],
      ["Adjuster reviewing", "open"],
      ["Approved", "won"],
      ["Denied", "lost"],
    ]);
    expect(build.fields.map((f) => [f.label, f.type])).toEqual([
      ["Supplement claim number", "text"],
      ["Carrier", "dropdown"],
      ["Approved supplement amount", "money"],
    ]);
    expect(build.tags).toHaveLength(2);
    const roofing = packs.find((p) => p.key === "roofing")!;
    const taken = new Set(roofing.fields.map((f) => `${f.object}.${f.key}`));
    for (const f of build.fields) expect(taken.has(`${f.object}.${f.key}`), `${f.key} must not clash with the pack`).toBe(false);
    expect(new Set(summit.deals.filter((d) => d.pipeline === "insurance_supplements").map((d) => d.stage))).toEqual(
      new Set(["supplement_needed", "photos_sent", "adjuster_reviewing", "approved", "denied"]),
    );
    expect(clients.filter((c) => c.customBuild)).toHaveLength(1);
  });

  test("funding demo: a $50,000 funded deal with a $5,000 fee, a stuck deal, a paused lender, every lender marked (Demo)", () => {
    expect(clients.filter((c) => c.funding).map((c) => c.key)).toEqual(["funding"]);
    const funding = client(clients, "funding");
    const f = funding.funding!;
    const today = localDate(NOWS[0]!, funding.timezone);

    // three fictional lenders inserted with their final status (the status guard refuses a later direct write); criteria per product, each
    // value sourced as demo data
    expect(DEMO_SOURCE).toBe("Demo data, not a real lender");
    expect(f.lenders.map((l) => [l.name, l.status])).toEqual([
      ["Example Capital (Demo)", "active"],
      ["Sample Funding (Demo)", "active"],
      ["Fictional Lending (Demo)", "active"], // C581: the walk-through's third lender you work with (funding F-2 spec §16)
      ["Placeholder Bank (Demo)", "paused"],
    ]);
    expect(f.lenders.filter((l) => l.bansDoubleFunding).map((l) => l.name)).toEqual(["Sample Funding (Demo)"]);
    for (const l of f.lenders) {
      expect(l.criteria.length, l.name).toBeGreaterThan(0);
      expect(new Set(l.criteria.map((c) => c.product)).size, `${l.name}: one row per product (FR41)`).toBe(l.criteria.length);
      for (const c of l.criteria) expect(Object.keys(c.values).length).toBeGreaterThan(0);
      expect(l.agreement.signedOn <= today).toBe(true);
    }
    expect(f.verifiedOn <= today).toBe(true);

    // the funded deal: business funding, through an active lender with its signed agreement on file (FR45), a product with a fee line
    const deal = funding.deals[f.funded.deal]!;
    const lender = f.lenders.find((l) => l.name === f.funded.lender)!;
    expect([deal.pipeline, deal.status, deal.custom.product, deal.custom.amount_requested]).toEqual(["business_funding", "open", f.funded.product, 50_000]);
    expect([lender.status, lender.agreement.signedFile]).toEqual(["active", true]);
    expect(lender.criteria.find((c) => c.product === f.funded.product)?.values.pull_type, "the pull type the package check reads").toBe("soft");
    // the agreement leaves the extra-fee and clawback terms unstated, so the screens show "not stated" and the fee is not barred
    expect(lender.agreement.terms).not.toHaveProperty("extra_client_fee_allowed");
    expect(lender.agreement.terms).not.toHaveProperty("clawback_days");
    expect(noFeeReason({ submitted: true, sba: f.funded.product === "SBA", card: CARD_PRODUCTS.includes(f.funded.product), lenderBarsFee: null })).toBeNull();
    // FX-0: the fee is the one the client agrees to in the fee consent, 10% of the net disbursed
    expect(f.funded.fee).toEqual({ fee_bp: 1000, fee_basis: "net_disbursed" });
    expect([f.funded.fundedCents, f.funded.netDisbursedCents, feeCents(f.funded.netDisbursedCents, f.funded.fee.fee_bp)]).toEqual([5_000_000, 5_000_000, 500_000]);
    expect(lender.agreement.commission, "an expected commission").toMatchObject({ product: f.funded.product, basis: "funded_amount" });
    expect([f.funded.offer.amount_cents, f.funded.offer.net_disbursed_cents]).toEqual([5_000_000, 5_000_000]);
    expect(f.funded.offer.expires_on > today).toBe(true);
    expect(f.funded.documents.map((d) => d.class)).toEqual(["bank_statement"]);

    // readiness inputs on the personal funding deal's contact (FR38), and two verified tradelines with a date and a source (FR34) on the
    // business credit deal at Tier 2
    const personal = funding.deals.filter((d) => d.pipeline === "personal_funding").map((d) => d.contact);
    expect(f.readiness.some((r) => personal.includes(r.contact))).toBe(true);
    for (const r of f.readiness) expect(readinessInputsSchema.safeParse(r.inputs).success).toBe(true);
    const credit = funding.deals[f.tradelines.deal]!;
    expect([credit.pipeline, credit.stage]).toEqual(["business_credit", "tier_2"]);
    expect(f.tradelines.rows).toHaveLength(2);
    for (const t of f.tradelines.rows) {
      expect(t.vendor).toContain("(Demo)");
      expect(t.approvedOn <= t.seenOn && t.seenOn <= today).toBe(true);
      expect(t.source).toMatch(/^Demo data/);
    }

    // no figure promised; won funding deals come only from Mark funded (CR024), so the plan has none
    expect(funding.deals.filter((d) => ["business_funding", "personal_funding"].includes(d.pipeline) && d.status === "won")).toEqual([]);
    expect(funding.billing).toBeNull();
  });

  test("the demo has a client near its AI cap and an own account", () => {
    const setup = offerSetup(DEFAULT_OFFER); // the demo agency saves DEFAULT_OFFER, the FR72 launch prices

    // Own accounts are the clients on the funding and credit-repair packs (FR70) and the agency's own client, which its owner marks by hand
    // (PL6, PL14): an ai-agency pack alone never makes one, so no other ai-agency client is. An own account is billed nothing (PL10) and has
    // no AI use counted: it has no cap.
    expect(clients.filter((c) => c.plan === "own").map((c) => c.key)).toEqual(["trifecta", "funding"]);
    for (const c of clients) expect(c.plan === "own", c.key).toBe(c.packKey === "funding" || c.packKey === "credit-repair" || c.key === "trifecta");
    expect(client(clients, "trifecta").packKey).toBe("ai-agency");
    for (const c of clients.filter((x) => x.plan === "own")) expect([c.billing, c.aiUse], c.key).toEqual([null, {}]);

    // One live client is on Starter, whose AI tier is AI Plus, with 85% of its message cap used this month; the demo staff member sees it.
    const near = clients.filter((c) => Object.keys(c.aiUse).length > 0);
    expect(near.map((c) => c.key)).toEqual(["northside"]);
    const northside = near[0]!;
    expect(northside.plan).toBe("starter");
    const tier = setup.ai[setup.plans.starter.ai_tier!];
    expect(tier.name).toBe("AI Plus");
    const cap = clientCap(tier.caps.ai_messages, 1); // every demo client has one location
    expect(cap).toBe(1500);
    expect(northside.aiUse).toEqual({ ai_messages: 1275 });
    expect(usageState(1275, cap)).toBe("near");
    expect(usageNotice("ai_messages", { used: 1275, included: cap })).toBe("Written replies and drafts: 1,275 of 1,500 used this month.");
    expect(DEMO_STAFF.clientKeys).toContain("northside");
  });

  test("every other demo client is on a plan, and its billed fees are that plan's launch prices", () => {
    expect(clients.map((c) => [c.key, c.plan])).toEqual([
      ["northside", "starter"],
      ["clearflow", "starter"],
      ["summit", "growth"], // the custom roofing build; no add-on, which a roofer would not buy
      ["hartley", "growth"],
      ["trifecta", "own"],
      ["funding", "own"],
    ]);
    expect(client(clients, "summit").customBuild).not.toBeNull();
    for (const c of clients) {
      if (c.plan === "own" || !c.billing) continue;
      const offered = DEFAULT_OFFER.plans[c.plan];
      expect([c.billing.monthlyFeeCents, c.billing.setupFeeCents], c.key).toEqual([offered.monthly_cents, offered.setup_cents]);
    }
  });

  test("Trifecta (Demo)'s pipeline shows only the launch prices: a deal is a plan's first year, a renewal its 12 months, a demo client's own plan", () => {
    const prices = (key: "starter" | "growth" | "complete") => ({ key, setup: DEFAULT_OFFER.plans[key].setup_cents! / 100, monthly: DEFAULT_OFFER.plans[key].monthly_cents! / 100 });
    const plans = (["starter", "growth", "complete"] as const).map(prices);
    const trifecta = client(clients, "trifecta");
    const dollars = (d: { valueCents: number }) => d.valueCents / 100;

    // every plan price a deal carries is one plan's launch price, and the deal is worth that plan's first year or its renewal year
    const priced = trifecta.deals.filter((d) => d.custom.monthly_fee !== undefined);
    expect(priced.length).toBeGreaterThan(20);
    for (const d of priced) {
      const p = plans.find((x) => x.monthly === d.custom.monthly_fee && x.setup === d.custom.setup_fee);
      expect(p, `${d.name}: ${d.custom.setup_fee} + ${d.custom.monthly_fee}`).toBeDefined();
      expect([p!.setup + 12 * p!.monthly, 12 * p!.monthly], d.name).toContain(dollars(d));
    }
    // a demo client appears again under its own plan's price
    for (const c of clients) {
      if (c.plan === "own") continue;
      const p = prices(c.plan);
      expect(dollars(trifecta.deals.find((d) => d.name === `${c.name}: onboarding`)!), `${c.key} onboarding`).toBe(p.setup + 12 * p.monthly);
      const renewal = trifecta.deals.find((d) => d.name === `${c.name}: renewal`);
      if (renewal) expect(dollars(renewal), `${c.key} renewal`).toBe(12 * p.monthly);
    }
  });

  test("no demo text names a tool or makes a claim the check refuses", () => {
    const funding = client(clients, "funding");
    const texts: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === "string") texts.push(value);
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    // other seeds too, so every note, task and field value the plan can pick is read, not only the ones seed 2026 picks
    for (const seed of [2026, 1, 2, 3, 4, 5, 6, 7, 8, 9]) walk(client(plan(NOWS[0]!, seed), "funding"));
    expect(texts.length).toBeGreaterThan(2000);
    for (const text of texts) expect(claimProblems(text), text).toEqual([]);
    // what the client reads on the link: the five authorization texts (FC52: title and body read together), the lender's name and the offer
    const f = funding.funding!;
    expect(Object.keys(f.texts)).toEqual(["e_records", "data_sharing", "credit_pull", "application", "fee_terms"]);
    for (const t of Object.values(f.texts)) expect(claimProblems(`${t.title}\n${t.body}`)).toEqual([]);
    expect(claimProblems(f.funded.offer.rate_text, { lenderDocument: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------- Task F1-8: the funding desk (funding spec §23's F1-8 row)

// The records that light up every F-1 screen, as pure plan data the seed writes: the broker profile (a), two online applications, statements
// read as rows (never a model call), the client's file at Offers, files funded in earlier months (b); all sample data (d).
describe("the funding desk (Task F1-8): records for every F-1 screen", () => {
  const desk = (now: Date) => {
    const funding = client(plan(now), "funding");
    return { funding, d: funding.funding!.desk, today: localDate(now, funding.timezone) };
  };
  // the reads the seed saves for these statements, as the reader saves them (one read per month's file), in proposeFigures' shape
  const saved = (s: DemoStatements): SavedPeriod[] =>
    s.months.map((m, i) => ({ ...statementPeriod(m), read_id: i + 1, file: `statement-${i + 1}.pdf`, file_sha256: `${i}`.repeat(64), page_count: 4, pages_scanned: [1, 2, 3, 4] }));
  // private.add_business_days, as deal_mark_funded counts a commission late (5 business days after it is due)
  const businessDays = (day: string, n: number) => {
    let d = day;
    for (let left = n; left > 0; ) {
      d = addDays(d, 1);
      if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) left -= 1;
    }
    return d;
  };

  test("(a) the broker profile has a business address and a phone, so every footer and the portal's disclosure read real lines", () => {
    const { d } = desk(NOWS[0]!);
    expect(d.broker.address).toMatch(/, NY \d{5}$/);
    expect(normalizePhone(d.broker.phone)).toBe(d.broker.phone);
    expect(d.broker.legal_name).toContain("(Demo)");
    expect(d.broker.email).toMatch(/@example\.com$/);
    expect(d.broker.privacy_policy_url).toMatch(/^https:\/\/example\.com\//);
    expect(d.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  test("(b) two online applications through the page's own checks: one stopped after step 2, one signed; made-up people and businesses", () => {
    for (const now of NOWS) {
      const { funding, d, today } = desk(now);
      const day = new Date(`${today}T12:00:00Z`); // the client's today, as the page checks steps 2 and 3
      expect(d.applicants.map((a) => [a.step3 === null, a.sign])).toEqual([
        [true, false],
        [false, true],
      ]);
      for (const a of d.applicants) {
        const one = step1Schema.safeParse({ first_name: a.first, last_name: a.last, email: a.email, phone: a.phone, ownership_percent: a.share, texts: a.texts, marketing: false });
        expect(one.success, a.email).toBe(true);
        expect(step2Schema(day).safeParse(a.step2).success, `${a.email} step 2`).toBe(true);
        if (a.step3) expect(step3Schema(day).safeParse(a.step3).success, `${a.email} step 3`).toBe(true);
        if (a.home) expect(homeSchema.safeParse(a.home).success, `${a.email} step 4`).toBe(true); // Task F2-C1
        expect(Boolean(a.home), "the signed one gave the home address step 4 asks").toBe(a.sign);
        expect(a.email).toMatch(/@example\.com$/);
        expect(funding.contacts.some((c) => c.email === a.email), "a new person: no contact of the plan has the email").toBe(false);
        expect(String(a.step2.legal_name)).toContain("(Demo)");
        expect((a.step2.owners as unknown[]).length, "one owner each: one photo ID holds the item (C466)").toBe(0);
      }
    }
  });

  test("(b) statements read as rows over the 3 months before the client's month: six numbers by the reader's own rule, one flag in its words", () => {
    for (const now of NOWS) {
      const { funding, d, today } = desk(now);
      const month = (back: number) => {
        const m = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
        m.setUTCMonth(m.getUTCMonth() - back);
        return m.toISOString().slice(0, 7);
      };
      for (const [s, stage, confirmed] of [[d.review, "in_review", false], [d.portal.statements, "decisions_in", true]] as const) {
        expect([funding.deals[s.deal]!.pipeline, funding.deals[s.deal]!.stage, s.confirmed]).toEqual(["business_funding", stage, confirmed]);
        expect(s.months.map((m) => m.month), `${now.toISOString()}: the latest 3 months (C465)`).toEqual([month(3), month(2), month(1)]);
        const periods = saved(s);
        for (const p of periods) expect(p.period_end.slice(0, 7), "each statement ends in its own month").toBe(p.period_start.slice(0, 7));
        const proposal = proposeFigures(periods);
        for (const [key, figure] of Object.entries(proposal.figures)) expect(figure.value, `${now.toISOString()} ${key}`).not.toBeNull();
        expect(proposal.figures.nsfs_90d.value).toBe(1);
        expect(proposal.flags, "no flag across the files: the one flag is the page's own").toEqual([]);
        expect(s.flag.detail.startsWith(FLAG_WORDS[s.flag.kind])).toBe(true);
        expect(s.flag.month).toBeLessThan(s.months.length);
      }
    }
  });

  test("(b) the client's file at Offers: two offers from the two active lenders with the new figures as stated; a lender's item; texts agreed", () => {
    for (const now of NOWS) {
      const { funding, d, today } = desk(now);
      const lenders = funding.funding!.lenders;
      expect(d.portal.offers.map((o) => o.lender)).toEqual(["Example Capital (Demo)", "Sample Funding (Demo)"]);
      for (const { lender, product, offer } of d.portal.offers) {
        const l = lenders.find((x) => x.name === lender)!;
        expect(l.status).toBe("active");
        expect(l.criteria.map((c) => c.product)).toContain(product);
        expect(offer.net_disbursed_cents! <= offer.amount_cents! && offer.amount_cents! < offer.total_repayment_cents!).toBe(true);
        expect([offer.apr_bp, offer.apr_basis, offer.lender_fees_cents, offer.term_text].every((v) => v !== null && v !== undefined), "the new figures").toBe(true);
        expect(daysBetween(today, offer.expires_on!), "never expiring within 2 days, so no file reads stuck").toBeGreaterThan(2);
        for (const words of [offer.rate_text!, offer.fees_text!]) expect(claimProblems(words, { lenderDocument: true })).toEqual([]);
      }
      expect(d.portal.offers[1]!.offer).toMatchObject({ factor_rate: 1.33, holdback_bp: 1000 });
      // F2-2a fix round 1 (EN883, M6): How often, so the cards and the link show "about $X a month"
      expect(d.portal.offers.map((o) => o.offer.payment_every)).toEqual(["monthly", "daily"]);
      expect(d.portal.offers.map((o) => o.lender)).toContain(d.portal.stip.lender);
      expect(d.portal.stip.dueOn > today && localDate(new Date(d.portal.textsAt), funding.timezone) <= today && d.portal.linkExpiresOn > today).toBe(true);
      expect(funding.deals[d.stopSharing]!.name).toMatch(/^Expansion term loan: /);
    }
  });

  test("(b) Funding HQ: files funded over the months before this one, paid, a clawback, one late and one not due; one renewal check due", () => {
    for (const now of NOWS) {
      const { funding, d, today } = desk(now);
      const lender = funding.funding!.lenders.find((l) => l.name === "Example Capital (Demo)")!;
      const rule = lender.agreement.commission!;
      expect(d.history.map((h) => funding.deals[h.deal]!.name.split(": ")[0])).toEqual(DESK_HISTORY.map((h) => h.label));
      for (const h of d.history) {
        const deal = funding.deals[h.deal]!;
        // at Closing in the plan (won funding deals come only from Mark funded), a term loan, so Example Capital's rule makes the commission
        expect([deal.pipeline, deal.stage, deal.status, deal.custom.product]).toEqual(["business_funding", "closing", "open", rule.product]);
        expect(h.fundedOn <= today && lender.agreement.signedOn < h.fundedOn).toBe(true);
        if (h.paid) expect([h.paid.cents, h.paid.on <= today]).toEqual([(h.cents * rule.rate_bp) / 10_000, true]);
        if (h.clawback) expect(h.paid !== null && h.clawback.cents <= h.paid.cents && h.clawback.on <= today && h.clawback.on >= h.paid.on).toBe(true);
      }
      const due = (h: (typeof d.history)[number]) => addDays(h.fundedOn, rule.payout_days);
      expect(d.history.filter((h) => !h.paid && businessDays(due(h), 5) < today).length, "one late commission").toBe(1);
      expect(d.history.filter((h) => !h.paid && today < due(h)).length, "one not due yet").toBe(1);
      expect(d.history.filter((h) => h.clawback).length).toBe(1);
      // spread over months (fix round 1, I1: early in the year the files kept in this year share its first months; five in November)
      expect(new Set(d.history.map((h) => h.fundedOn.slice(0, 7))).size, "spread over months").toBeGreaterThanOrEqual(3);
      // the renewal check: Example Capital's renewal_check_days after funding; Funding HQ lists checks from 90 days back to 30 days ahead
      const checks = d.history.map((h) => addDays(h.fundedOn, lender.agreement.terms.renewal_check_days!));
      expect(checks.filter((c) => c >= addDays(today, -90) && c <= addDays(today, 30)).length, "one renewal check due").toBe(1);
    }
  });
});

// Task F1-8 fix round 1 (EN756): I1 the commission rows the walk-through reads are this year's, as Funding HQ's table shows only this year;
// I2 no desk record is dated before what it depends on; M1 the Offers and Lenders deals fit the demo lenders, the walk-through deals are the
// owner's, and the history files were opened before they were funded.
describe("the funding desk's dates, fits and owner (Task F1-8 fix round 1, EN756)", () => {
  const JAN = new Date("2027-01-10T17:00:00Z"); // noon Jan 10 in New York: 9 days into the year
  const FEB = new Date("2027-02-20T17:00:00Z"); // 50 days into the year
  const NOV = new Date("2026-11-10T17:00:00Z");
  // Task F1-11 (C483, F1-8's re-review N1): 08:00 Jan 1 in New York, when three history files fund today, before the day's 11:00
  const JAN1 = new Date("2027-01-01T13:00:00Z");
  const CLOCKS = [...NOWS, JAN, FEB, NOV, JAN1];
  const planAt = (now: Date) => {
    const funding = client(plan(now), "funding");
    return { funding, d: funding.funding!.desk, today: localDate(now, funding.timezone) };
  };
  const fundedOn = (d: ReturnType<typeof planAt>["d"], label: string) => d.history[DESK_HISTORY.findIndex((h) => h.label === label)]!.fundedOn;

  test("I1: at a fixed January and November clock, the files the commissions table shows are funded on these days", () => {
    const at = (now: Date) => Object.fromEntries(DESK_HISTORY.map((h) => [h.label, fundedOn(planAt(now).d, h.label)]));
    // January: the paid, the clawed back and the not-due files spread over this year's 9 days; a commission is late only 30 days and 5
    // business days after funding, so the late file is last year's; the renewal file is always 190 days back
    expect(at(JAN)).toEqual({ "Bakery ovens": "2026-07-04", "Delivery van": "2027-01-01", "Salon chairs": "2026-10-07", "Second kitchen": "2027-01-06", "Cold storage": "2027-01-08" });
    // November: as the walk-through tells it, May to October
    expect(at(NOV)).toEqual({ "Bakery ovens": "2026-05-04", "Delivery van": "2026-07-03", "Salon chairs": "2026-08-07", "Second kitchen": "2026-09-11", "Cold storage": "2026-10-16" });
  });

  test("I1: at every clock the paid, clawed-back and not-due files are this year's, and the late one is from 40 days into the year", () => {
    for (const now of CLOCKS) {
      const { d, today } = planAt(now);
      const year = today.slice(0, 4);
      for (const label of ["Delivery van", "Second kitchen", "Cold storage"]) expect(fundedOn(d, label).slice(0, 4), `${now.toISOString()} ${label}`).toBe(year);
      expect(fundedOn(d, "Salon chairs").slice(0, 4) === year, `${now.toISOString()} the late file`).toBe(daysBetween(`${year}-01-01`, today) >= 40);
      const clawback = d.history[DESK_HISTORY.findIndex((h) => h.label === "Delivery van")]!.clawback!;
      expect(clawback.on.slice(0, 4), "the clawback is recorded this year").toBe(year);
    }
    // in November the files spread over five months
    expect(new Set(planAt(NOV).d.history.map((h) => h.fundedOn.slice(0, 7))).size).toBe(5);
  });

  test("I2, M1: no desk record is dated before what it depends on: contact, deal, its moves, permission, send, decision, funding, payment", () => {
    for (const now of CLOCKS) {
      const { funding, d, today } = planAt(now);
      const tz = funding.timezone;
      const day = (iso: string) => localDate(new Date(iso), tz);
      for (const deal of funding.deals) {
        const contact = funding.contacts[deal.contact]!;
        expect(ms(deal.createdAt) >= ms(contact.createdAt), `${deal.name}: made after its contact`).toBe(true);
        for (const m of deal.moves) expect(ms(m.at) >= ms(deal.createdAt) && ms(m.at) <= now.getTime(), `${deal.name}: its moves`).toBe(true);
      }
      for (const h of d.history) {
        const deal = funding.deals[h.deal]!;
        const label = `${now.toISOString()} ${deal.name}`;
        // opened, then the permission to share, then the send, the lender's answer, the funding, the payment and the clawback
        expect(ms(deal.createdAt) < ms(h.agreedAt) && ms(h.agreedAt) < ms(h.sentAt) && ms(h.sentAt) < ms(h.decidedAt), label).toBe(true);
        expect(day(h.decidedAt) <= h.fundedOn && h.fundedOn <= today, label).toBe(true);
        // C483: the close and the move to Funded go on the funding day, never after now
        expect(ms(h.decidedAt) < ms(h.fundedAt) && ms(h.fundedAt) <= now.getTime() && day(h.fundedAt) === h.fundedOn, `${label}: funded at ${h.fundedAt}`).toBe(true);
        for (const m of deal.moves) expect(day(m.at) <= h.fundedOn, `${label}: moved to Closing before it funded`).toBe(true);
        if (h.paid) expect(h.fundedOn <= h.paid.on && h.paid.on <= today, label).toBe(true);
        if (h.clawback) expect(h.paid!.on <= h.clawback.on && h.clawback.on <= today, label).toBe(true);
      }
      // the texts consent of the file at Offers: given when its contact applied, never before the contact existed
      const portal = funding.deals[d.portal.deal]!;
      expect(ms(d.portal.textsAt) >= ms(funding.contacts[portal.contact]!.createdAt) && ms(d.portal.textsAt) <= now.getTime()).toBe(true);
    }
  });

  test("M1: the Offers and Lenders deals are term loans every active lender fits, by the app's own match; the walk-through deals are the owner's", () => {
    const { funding, d } = planAt(NOWS[0]!);
    const pack = packs.find((p) => p.key === "funding")!;
    const defs = pack.fields.filter((f) => f.object === "opportunity");
    // a criteria row as the table holds it: every column the plan leaves out is null
    const row = (product: string, values: Record<string, unknown>) =>
      new Proxy({ product, ...values } as Record<string, unknown>, { get: (t, k) => (typeof k === "string" && k in t ? t[k] : null) }) as unknown as Criteria;
    const lenders = funding.funding!.lenders.map((l, id) => ({
      id, name: l.name, status: l.status, hasActiveAgreement: true, bans_double_funding: l.bansDoubleFunding, criteria: l.criteria.map((c) => row(c.product, c.values)),
    }));
    for (const index of [d.portal.deal, d.lendersDeal]) {
      const deal = funding.deals[index]!;
      const stored = validateCustom(defs, deal.custom);
      if (!stored.ok) throw new Error(JSON.stringify(stored));
      const fits = matchLenders(dealFacts(stored.value as Record<string, unknown>, [], []), lenders).filter((m) => m.result.kind === "fits").map((m) => m.name);
      expect(fits.sort(), deal.name).toEqual(["Example Capital (Demo)", "Fictional Lending (Demo)", "Sample Funding (Demo)"]); // C581: three
    }
    expect([funding.deals[d.portal.deal]!.stage, funding.deals[d.lendersDeal]!.stage]).toEqual(["decisions_in", "matching"]);
    for (const index of [d.portal.deal, d.lendersDeal, d.review.deal, d.stopSharing, d.stuck, ...d.history.map((h) => h.deal)]) {
      expect(funding.deals[index]!.mine, funding.deals[index]!.name).toBe(true);
    }
    expect(funding.deals[d.stuck]!.name).toMatch(/^Inventory for the busy season: /);
    expect(DEMO_OWNER_NAME.split(" ")).toHaveLength(2);
    expect(claimProblems(DEMO_OWNER_NAME)).toEqual([]);
  });
});

// Task C581 (ruling EN926; funding F-2 spec §16 "Before the walk-through"): the files the 10/10 walk-through opens on the funding demo
// client. The seed asks SQL for the funded file's day (70 business days back, holidays included: G4); here it is 70 weekdays back, and up
// to 10 days further for the holidays a window may hold, since every date of that file follows from its day.
describe("the 10/10 walk-through's set (C581, funding F-2 spec §16)", () => {
  const pack = packs.find((p) => p.key === "funding")!;
  const defs = (object: string) => pack.fields.filter((f) => f.object === object);
  // as the seed asks SQL, weekdays only: from the next weekday after today, n + 1 weekdays back (n business days up to today, any weekday)
  const weekdaysBack = (today: string, n: number) => {
    const step = (from: string, by: 1 | -1) => {
      let d = addDays(from, by);
      while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, by);
      return d;
    };
    let d = step(today, 1);
    for (let i = 0; i <= n; i++) d = step(d, -1);
    return d;
  };
  const at = (now: Date, holidays = 0) => {
    const funding = client(plan(now), "funding");
    const today = localDate(now, funding.timezone);
    const fundedOn = addDays(weekdaysBack(today, WALK_FUNDED_BUSINESS_DAYS), -holidays);
    return { funding, today, fundedOn, w: walkThroughPlan(now, funding.timezone, fundedOn) };
  };
  // a criteria row as the table holds it (every column the plan leaves out is null), and the lenders as the deal page matches them
  const row = (product: string, values: Record<string, unknown>) =>
    new Proxy({ product, ...values } as Record<string, unknown>, { get: (t, k) => (typeof k === "string" && k in t ? t[k] : null) }) as unknown as Criteria;
  const lenders = (funding: DemoClient) =>
    funding.funding!.lenders.map((l, id) => ({ id, name: l.name, status: l.status, hasActiveAgreement: true, bans_double_funding: l.bansDoubleFunding, criteria: l.criteria.map((c) => row(c.product, c.values)) }));
  const facts = (custom: Record<string, unknown>) => {
    const stored = validateCustom(defs("opportunity"), custom);
    if (!stored.ok) throw new Error(JSON.stringify(stored.errors));
    return dealFacts(stored.value as Record<string, unknown>, [], []);
  };
  const files = (w: DemoWalkThrough) => [w.funded, w.closed, w.declined];
  const workWith = (funding: DemoClient) => funding.funding!.lenders.filter((l) => l.status === "active" && l.agreement.signedFile);

  test("step 5: three lenders you work with take term loans, each with a signed agreement and requirements; a new term loan file fits all three", () => {
    const { funding } = at(NOWS[0]!);
    expect(workWith(funding).map((l) => l.name)).toEqual(["Example Capital (Demo)", "Sample Funding (Demo)", "Fictional Lending (Demo)"]);
    for (const l of workWith(funding)) {
      const term = l.criteria.find((c) => c.product === "Term loan");
      expect(Object.keys(term?.values ?? {}).filter((k) => k !== "pull_type").length, `${l.name}: its term loan requirements`).toBeGreaterThanOrEqual(2);
      expect(term?.values.pull_type, l.name).toBe("soft"); // what the package check reads
    }
    // a file as step 2 fills it in (a term loan, 3 years in business, $40,000 a month, 650-699): sendable to all three in one press
    const file = facts({ product: "Term loan", amount_requested: 50_000, entity_type: "LLC", state: "NY", industry: "Restaurant", months_in_business: 36, monthly_revenue_stated: 40_000, credit_range_stated: "650-699" });
    const sendable = matchLenders(file, lenders(funding)).filter((m) => m.canSubmit && m.result.kind === "fits");
    expect(sendable.map((m) => m.name).sort()).toEqual(["Example Capital (Demo)", "Fictional Lending (Demo)", "Sample Funding (Demo)"]);
  });

  test("made-up people and businesses: @example.com, 555-01xx numbers no other demo record uses, (Demo) businesses, fields the pack takes", () => {
    for (const now of NOWS) {
      const { funding, w } = at(now);
      const d = funding.funding!.desk;
      const emails = new Set([...funding.contacts.map((c) => c.email), ...d.applicants.map((a) => a.email), d.broker.email]);
      const phones = new Set([...funding.contacts.map((c) => c.phone), ...d.applicants.map((a) => a.phone), d.broker.phone, funding.location.phone]);
      for (const f of files(w)) {
        expect(f.person.email, f.label).toMatch(/^[a-z]+\.demo@example\.com$/);
        expect(f.person.phone, f.label).toMatch(/^\+1\d{3}55501\d\d$/);
        expect(normalizePhone(f.person.phone), "a number the app's phone check accepts").toBe(f.person.phone);
        expect([emails.has(f.person.email), phones.has(f.person.phone)], `${f.label}: a person of its own`).toEqual([false, false]);
        expect(f.business).toMatch(/ \(Demo\)$/);
        expect(validateCustom(defs("opportunity"), f.custom).ok, `${f.label}: the deal's fields`).toBe(true);
        expect(f.custom.product, f.label).toBeTruthy();
        expect(pack.pipelines.find((p) => p.key === "business_funding")!.stages.find((s) => s.key === f.stage)?.kind, `${f.label} waits at an open stage`).toBe("open");
        expect(f.moves.at(-1)?.to, `${f.label}: its moves end at its stage`).toBe(f.stage);
        for (const [i, m] of f.moves.entries()) if (i > 0) expect(m.from, f.label).toBe(f.moves[i - 1]!.to);
        for (const words of [f.business, f.label, String(f.custom.use_of_funds)]) expect(claimProblems(words)).toEqual([]);
      }
      expect(new Set(files(w).map((f) => f.person.email)).size).toBe(3);
      expect(new Set(files(w).map((f) => f.person.phone)).size).toBe(3);
    }
  });

  test("step 9: the funded file funded 70 business days back on a daily-payment offer, about half paid down, under the fee agreement, every date in order", () => {
    for (const now of NOWS) {
      for (const holidays of [0, 10]) {
        const { funding, today, fundedOn, w } = at(now, holidays);
        const f = w.funded;
        const label = `${now.toISOString()} +${holidays}`;
        expect([f.close.to, f.close.on, f.agreement], label).toEqual(["funded", fundedOn, true]);
        expect(daysBetween(fundedOn, today), "70 business days are at least 98 calendar days").toBeGreaterThanOrEqual(98);
        // the offer: paid each business day, with the payment and the payback renewals read (F2-F: "about N% paid down")
        const o = f.offer;
        expect([o.payment_every, o.amount_cents, o.net_disbursed_cents]).toEqual(["daily", f.cents, f.netCents]);
        expect(o.payment_cents! > 0 && o.total_repayment_cents! > o.amount_cents! && f.netCents <= f.cents).toBe(true);
        const paid = WALK_FUNDED_BUSINESS_DAYS * o.payment_cents!;
        expect(paid < o.total_repayment_cents! && 2 * paid >= o.total_repayment_cents!, "past half, not paid off").toBe(true);
        for (const words of [o.rate_text!, o.fees_text!, o.term_text!, o.payment_frequency!]) expect(claimProblems(words, { lenderDocument: true })).toEqual([]);
        // one send, to the lender it funded with, accepted; the file fits that lender's product
        expect(f.sends.map((s) => [s.lender, s.product, s.status])).toEqual([[f.lender, f.custom.product, "accepted"]]);
        const fit = matchLenders(facts(f.custom), lenders(funding)).find((m) => m.name === f.lender)!;
        expect([fit.canSubmit, fit.result.kind]).toEqual([true, "fits"]);
        // the person, the file, its permissions, the send, the offer, the client's choice, the lender's yes, the funding
        const s = f.sends[0]!;
        const order = [f.contactAt, f.emailConsent!, f.openedAt, f.agreedAt, s.sentAt, s.offerAt!, f.chosenAt, s.decidedAt!, f.close.at].map(ms);
        expect(order, label).toEqual([...order].sort((a, b) => a - b));
        expect(new Set(order).size, label).toBe(order.length);
        for (const m of f.moves) expect(ms(m.at) > ms(f.openedAt) && localDate(new Date(m.at), funding.timezone) <= fundedOn, label).toBe(true);
        expect(ms(f.close.at) <= now.getTime() && localDate(new Date(f.close.at), funding.timezone) === fundedOn, label).toBe(true);
        expect(localDate(new Date(s.offerAt!), funding.timezone) <= o.expires_on!, "chosen before the offer expired").toBe(true);
      }
    }
  });

  test("step 10: the closed file closed 60 days ago after going to 2 lenders under the signed fee agreement, so its midway check is due today", () => {
    for (const now of NOWS) {
      const { funding, today, w } = at(now);
      const f = w.closed;
      expect([f.close.to, f.close.on, addDays(f.close.on, 60), f.agreement]).toEqual(["changed_mind", addDays(today, -WALK_CLOSED_DAYS), today, true]);
      expect(f.sends.map((s) => s.status)).toEqual(["submitted", "submitted"]); // neither declined: both are watched
      const names = workWith(funding).map((l) => l.name);
      for (const s of f.sends) expect(names, s.lender).toContain(s.lender);
      expect(new Set(f.sends.map((s) => s.lender)).size).toBe(2);
      const order = [f.contactAt, f.openedAt, f.agreedAt, ...f.sends.map((s) => s.sentAt), f.close.at].map(ms);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      for (const m of f.moves) expect(ms(m.at) > ms(f.openedAt) && ms(m.at) < ms(f.close.at)).toBe(true);
      expect(ms(f.close.at) <= now.getTime() && localDate(new Date(f.close.at), funding.timezone) === f.close.on).toBe(true);
    }
  });

  test("steps 8 and 11: every lender you work with declined the declined file before it closed lost, and its growth card has steps to show", () => {
    for (const now of NOWS) {
      const { funding, today, w } = at(now);
      const f = w.declined;
      expect([f.close.to, f.agreement]).toEqual(["declined_by_all", false]);
      expect(f.sends.map((s) => s.lender).sort()).toEqual(workWith(funding).map((l) => l.name).sort());
      for (const s of f.sends) {
        expect([s.status, s.product, s.declineCode !== null]).toEqual(["declined", f.custom.product, true]);
        expect(ms(f.agreedAt) < ms(s.sentAt) && ms(s.sentAt) < ms(s.decidedAt!) && ms(s.decidedAt!) < ms(f.close.at)).toBe(true);
      }
      expect(ms(f.contactAt) < ms(f.openedAt) && ms(f.openedAt) < ms(f.agreedAt) && ms(f.close.at) <= now.getTime()).toBe(true);
      expect(f.close.on > addDays(today, -30) && f.close.on <= today, "declined recently").toBe(true);
      for (const m of f.moves) expect(ms(m.at) > ms(f.openedAt) && ms(m.at) < ms(f.close.at)).toBe(true);
      // the card: at least two gaps against the lenders you work with, each in words the client may read
      const growth = growthSteps(facts(f.custom), lenders(funding), today);
      expect(growth.entered).toBe(true);
      expect(growth.steps.length).toBeGreaterThanOrEqual(2);
      for (const s of growth.steps) expect(claimProblems(s.line)).toEqual([]);
    }
  });

  test("steps 9 and 11: the funded and declined files' contacts agreed to marketing email, after they came in", () => {
    for (const now of NOWS) {
      const { w } = at(now);
      expect(files(w).map((f) => f.emailConsent !== null)).toEqual([true, false, true]);
      for (const f of files(w)) {
        if (f.emailConsent) expect(ms(f.emailConsent) > ms(f.contactAt) && ms(f.emailConsent) <= now.getTime()).toBe(true);
        expect(ms(f.contactAt) < ms(f.openedAt)).toBe(true);
      }
    }
  });
});

describe("workflows", () => {
  const now = NOWS[0]!;
  const clients = plan(now);
  const plans = new Map(clients.map((c) => [c.key, demoWorkflows(c, now, packs)]));
  const wf = (key: string) => plans.get(key)!;

  // Task 97: the demo shows folders: a few with workflows in them and one subfolder, filed with templates the client's pack installs
  test("the trade clients open with folders, one of them a subfolder, each holding templates their pack installs", () => {
    const withFolders = clients.filter((c) => demoFolders(c).length > 0);
    expect(withFolders.map((c) => c.key).sort()).toEqual(["clearflow", "northside"]);
    for (const c of withFolders) {
      const folders = demoFolders(c);
      const installed = Object.keys(packs.find((p) => p.key === c.packKey)!.workflows ?? {});
      expect(folders.filter((f) => f.parent !== null).map((f) => `${f.parent} › ${f.name}`)).toEqual(["Leads › Missed calls"]);
      folders.forEach((f, i) => {
        expect(f.workflows.length, `${c.key}: ${f.name}`).toBeGreaterThan(0);
        for (const key of f.workflows) expect(installed, `${c.key}: ${key}`).toContain(key);
        if (f.parent !== null) expect(folders.slice(0, i).map((x) => x.name)).toContain(f.parent); // parents first
      });
      expect(new Set(folders.flatMap((f) => f.workflows)).size).toBe(folders.flatMap((f) => f.workflows).length); // each in one folder
    }
  });

  test("demo runs only use templates of the client's pack, and no demo message is ever 'sent'", () => {
    let messages = 0;
    for (const c of clients) {
      const { on, runs } = wf(c.key);
      const installed = Object.keys(packs.find((p) => p.key === c.packKey)!.workflows ?? {});
      for (const key of on) expect(installed, `${c.key}: ${key}`).toContain(key);
      for (const run of runs) {
        expect(on, `${c.key}: a run of a workflow that is off`).toContain(run.workflow);
        const def = template(c, run.workflow);
        expect(def.triggers.map((t) => t.id)).toContain(run.trigger);
        expect(run.subject).toBe(def.settings.subject);
        const ids = nodeIds(def.nodes);
        for (const step of run.steps) expect(ids, `${c.key}: ${run.workflow} step ${step.node}`).toContain(step.node);
        for (const step of run.steps) {
          if (step.did !== "message") continue;
          messages++;
          expect(step.status).toBe("demo");
          expect(step.body).not.toContain("{{");
          expect(step.subject).not.toContain("{{");
        }
      }
      expect(JSON.stringify(runs)).not.toMatch(/"status":"sent"/);
    }
    expect(messages).toBeGreaterThan(0);
  });

  test("only Northside, Clearflow and Trifecta (Demo) switch workflows on; the funding client never does (EN86)", () => {
    expect(KEYS.map((key) => [key, wf(key).on])).toEqual([
      ["northside", ["speed_to_lead"]],
      ["clearflow", ["speed_to_lead"]],
      ["summit", []],
      ["hartley", []],
      ["trifecta", ["agency_sales_checklists", "agency_onboarding_checklists"]],
      ["funding", []],
    ]);
    for (const key of ["summit", "hartley", "funding"]) expect(wf(key).runs).toEqual([]);
    // the only change the owner publishes is Clearflow's (EN90)
    expect(KEYS.filter((key) => wf(key).changes.length > 0)).toEqual(["clearflow"]);
    // a lead webhook where Speed to lead is on, and nowhere else (EN91)
    expect(KEYS.map((key) => [key, wf(key).webhook])).toEqual([
      ["northside", "Website form"],
      ["clearflow", "Website form"],
      ["summit", null],
      ["hartley", null],
      ["trifecta", null],
      ["funding", null],
    ]);
  });

  test("every Speed to lead run belongs to a lead delivered to the client's lead webhook, so the Workflows list asks for no webhook (EN91)", () => {
    const status = (webhook: boolean): NeedsStatus => ({ email: false, sms: false, sending: null, a2p: "not_started", payments: false, calendar: false, connected: new Set(webhook ? ["webhooks"] : []), gaps: [] });
    const asksForWebhook = (def: WorkflowDefinition, webhook: boolean) => workflowNeeds(def, status(webhook)).some((line) => /webhook/i.test(line));
    for (const c of clients) {
      const { on, webhook, runs } = wf(c.key);
      const delivered = c.contacts.flatMap((x, i) => (x.delivered ? [i] : []));
      if (!on.includes("speed_to_lead")) {
        expect(delivered, `${c.key}: web leads with nothing to start`).toEqual([]);
        continue;
      }
      const def = template(c, "speed_to_lead");
      expect(def.triggers.map((t) => t.kind)).toEqual(["lead.received"]); // "New lead": only a lead webhook's delivery queues it
      expect(asksForWebhook(def, false)).toBe(true); // what the list said before the client had a webhook
      expect(webhook).toBe(WEB_LEAD_SOURCE);
      expect(asksForWebhook(def, true)).toBe(false);
      expect(runs.filter((run) => run.workflow === "speed_to_lead").map((run) => run.contact)).toEqual(delivered);
      for (const i of delivered) {
        const lead = c.contacts[i]!;
        // as webhook_delivery makes a delivered lead: the form's source, no import mark, no owner, no tags of its own
        expect([lead.source, lead.importedAt, lead.mine, lead.tags]).toEqual([WEB_LEAD_SOURCE, null, false, []]);
      }
      // the seed delivers them after the other records, so none of those may point at them
      const pointers = [...c.deals.map((d) => d.contact), ...c.tasks.map((t) => t.contact), ...c.notes.map((n) => n.contact), ...c.consents.map((x) => x.contact)];
      expect(pointers.filter((i) => i !== null && delivered.includes(i))).toEqual([]);
      expect(delivered).toEqual(c.contacts.map((_, i) => i).slice(c.contacts.length - delivered.length)); // the web leads come last
    }
  });

  // Task 100b: Speed to lead tells the team, makes a call task due now, emails and texts at once, then follows up for 7 days, so each lead's
  // run is still active at the follow-up wait due after now (the leads are 76, 50 and 12 hours old)
  test("Northside: three Speed to lead runs, each active at its next follow-up; two leads' emails recorded Demo: not sent, one lead with no email address whose emails are blocked with their tasks (EN89)", () => {
    const { runs } = wf("northside");
    const northside = client(clients, "northside");
    expect(runs.map((run) => run.status)).toEqual(["active", "active", "active"]);
    expect(new Set(runs.map((run) => run.contact)).size).toBe(3);
    const first = ["n_deal01:deal", "n_tag001:tag", "n_alert01:notice", "n_call01:task"];
    // fix round 1 (I2): each timeout first checks the deal is still in its first stage (it is: nobody moved it), then goes on
    const hours = ["n_reply01:blocked", "n_wait01:wait", "n_wait01:timeout", "n_still001:branch", "n_call02:task", "n_wait02:wait", "n_wait02:timeout", "n_still002:branch", "n_call03:task", "n_wait03:wait"];
    expect(runs.map((run) => run.steps.map((s) => `${s.node}:${s.did}`))).toEqual([
      [...first, "n_mail01:message", ...hours, "n_wait03:timeout", "n_still003:branch", "n_nudge01:message", "n_call04:task", "n_wait04:wait", "n_wait04:timeout", "n_still004:branch", "n_mail02:message", "n_call05:task", "n_wait05:wait"],
      [...first, "n_mail01:blocked", ...hours, "n_wait03:timeout", "n_still003:branch", "n_nudge01:blocked", "n_call04:task", "n_wait04:wait"],
      [...first, "n_mail01:message", ...hours],
    ]);
    for (const run of runs) for (const step of run.steps.filter((s) => s.did === "branch")) expect(step).toMatchObject({ branch: "else" });
    for (const run of runs) expect(run.steps.at(-1)).toMatchObject({ did: "wait", event: "message.replied" });
    const sent = runs.flatMap((run) => run.steps.flatMap((step) => (step.did === "message" ? [{ run, step }] : [])));
    const lead = (i: number) => northside.contacts[runs[i]!.contact]!.firstName;
    expect(sent.map(({ step }) => step.subject)).toEqual([
      "Northside Heating & Air (Demo) got your request",
      "Still want help with your request?",
      `Still need help, ${lead(0)}?`,
      "Northside Heating & Air (Demo) got your request",
    ]);
    for (const { run, step } of sent) {
      expect(step.body).toContain(`Hi ${northside.contacts[run.contact]!.firstName},`);
      expect(step.body).toContain(northside.location.phone);
    }
    expect(sent[0]!.step.body).toContain("Thanks for reaching out to Northside Heating & Air (Demo).");
    // the first text has no email fallback (the email went just before it): blocked with NO_CONSENT, and the run goes on
    for (const run of runs) expect(run.steps.find((s) => s.node === "n_reply01")).toMatchObject({ did: "blocked", channel: "sms", reason: "NO_CONSENT", then: "continue" });
    const blocked = runs.flatMap((run) => run.steps.flatMap((step) => (step.did === "blocked" && step.then === "task" ? [{ run, step }] : [])));
    // engine_begin blocks an email to a contact with no address (NO_EMAIL), and the step's on_fail (task) makes its task: what the real
    // engine records for a demo client (the gate never blocks a transactional email for consent)
    expect(blocked.map(({ step }) => [step.reason, step.task.title])).toEqual([
      ["NO_EMAIL", "Email not sent: they have no email address. Contact them another way."],
      ["NO_EMAIL", "Email not sent: they have no email address. Contact them another way."],
    ]);
    for (const { run } of blocked) expect([northside.contacts[run.contact]!.email, northside.contacts[run.contact]!.phone !== null, northside.contacts[run.contact]!.delivered]).toEqual([null, true, true]);
    for (const { run } of sent) expect(northside.contacts[run.contact]!.email).not.toBeNull();
    for (const run of runs) {
      const name = northside.contacts[run.contact]!.firstName;
      expect(run.steps[0]).toMatchObject({ did: "deal", name: `${name} web lead`, pipeline: "sales", stage: "new_lead" });
      expect(run.steps[1]).toMatchObject({ did: "tag", tag: "web_lead" });
      expect(run.steps[2]).toMatchObject({ did: "notice", text: `New lead: ${name}. Call them within 5 minutes.` });
      expect(run.steps[3]).toMatchObject({ did: "task", task: { title: `Call ${name} about their request. Once you reach them, move the deal on and the follow-ups stop` } });
      expect(ms((run.steps[3] as { task: { dueAt: string } }).task.dueAt)).toBe(ms(run.steps[3]!.at)); // due now
    }
  });

  test("Clearflow has one failed run, so HQ lists Workflow failing for it", () => {
    const clearflow = client(clients, "clearflow");
    const { runs, changes } = wf("clearflow");
    // the owner changed the first email to stop the workflow when it cannot go out, and published that as version 2 (EN90)
    expect(changes).toEqual([{ workflow: "speed_to_lead", node: "n_mail01", onFail: { mode: "stop" } }]);
    const reply = (def: WorkflowDefinition) => def.nodes.find((node) => node.id === "n_mail01") as { on_fail?: unknown };
    expect(reply(template(clearflow, "speed_to_lead")).on_fail).toEqual({ mode: "task" }); // as the pack installs it
    const changed = withChanges(template(clearflow, "speed_to_lead"), "speed_to_lead", changes);
    expect(reply(changed).on_fail).toEqual({ mode: "stop" });
    expect(parseDefinition(changed, "strict").ok).toBe(true);
    expect(publishErrors(changed)).toEqual([]);
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run!.status).toBe("failed");
    expect(run!.steps.map((s) => [s.node, s.did])).toEqual([
      ["n_deal01", "deal"],
      ["n_tag001", "tag"],
      ["n_alert01", "notice"],
      ["n_call01", "task"],
      ["n_mail01", "blocked"],
    ]);
    // a lead that left only a phone number: the first email is blocked with NO_EMAIL, and that step now stops the run
    expect(run!.steps.at(-1)).toMatchObject({ reason: "NO_EMAIL", then: "stop" });
    expect([clearflow.contacts[run!.contact]!.email, clearflow.contacts[run!.contact]!.source, clearflow.contacts[run!.contact]!.delivered]).toEqual([null, "Website form", true]);
    expect(clients.filter((c) => wf(c.key).runs.some((r) => r.status === "failed")).map((c) => c.key)).toEqual(["clearflow"]);
    const flags = clientFlags(
      { client_since: "2026-01-01", last_lead_on: "2026-10-07", oldest_overdue_on: null, last_sync_status: null, funding_stuck: 0, workflow_problems: runs.filter((r) => r.status === "failed").length, billing_status: null, term_ends_on: null, started_on: null, went_live_on: null },
      "2026-10-07",
    );
    expect(flags.map((flag) => FLAG_LABELS[flag])).toEqual(["Workflow failing"]);
  });

  test("Trifecta (Demo): both stage-checklist workflows on, one completed run per checklist they added", () => {
    const trifecta = client(clients, "trifecta");
    const { runs } = wf("trifecta");
    expect(runs.map((run) => [run.workflow, trifecta.deals[run.deal!]!.pipeline, trifecta.deals[run.deal!]!.stage, run.status])).toEqual([
      ["agency_sales_checklists", "sales", "discovery_held", "completed"],
      ["agency_sales_checklists", "sales", "proposal_sent", "completed"],
      ["agency_sales_checklists", "sales", "contract_out", "completed"],
      ["agency_onboarding_checklists", "delivery", "build", "completed"],
    ]);
    const listed = trifecta.tasks.flatMap((task, i) => (task.checklist ? [i] : []));
    expect(runs.flatMap((run) => run.steps.flatMap((step) => (step.did === "checklist" ? step.tasks : []))).sort((a, b) => a - b)).toEqual(listed);
    for (const run of runs) {
      expect(run.subject).toBe("opportunity");
      expect(run.contact).toBe(trifecta.deals[run.deal!]!.contact);
      expect(run.steps).toHaveLength(1);
      const [step] = run.steps;
      if (step!.did !== "checklist") throw new Error("not a checklist step");
      for (const i of step!.tasks) {
        const task = trifecta.tasks[i]!;
        expect(task.deal).toBe(run.deal);
        expect(task.createdAt).toBe(step!.at);
        expect(task.unassigned === true).toBe(!trifecta.deals[run.deal!]!.mine); // the deal's owner gets them, as checklist_add assigns
      }
    }
  });

  test("no workflow text names a tool or makes a claim the check refuses", () => {
    for (const c of clients) {
      for (const run of wf(c.key).runs) {
        for (const step of run.steps) {
          const texts = step.did === "message" ? [step.subject, step.body] : step.did === "task" || (step.did === "blocked" && step.then === "task") ? [step.task.title] : [];
          for (const text of texts) {
            expect(clientCopyProblem(text), text).toBeNull();
            expect(claimProblems(text), text).toEqual([]);
          }
        }
      }
    }
  });
});

// Task R4a-1: the Conversations inbox opens with Northside's customers, three of them unread, two of the five the owner's own (Mine)
describe("conversations", () => {
  test.each(NOWS.map((now) => [now.toISOString(), now] as const))("at %s: Northside only, after each contact was made, some unread", (_, now) => {
    const clients = plan(now);
    for (const c of clients) if (c.key !== "northside") expect(demoConversations(c, now)).toEqual([]);
    const northside = client(clients, "northside");
    const entries = demoConversations(northside, now);
    const people = new Set(entries.map((e) => e.contact));
    expect(people.size).toBe(5);
    for (const e of entries) {
      const person = northside.contacts[e.contact]!;
      expect(person.delivered).toBeUndefined(); // a hand-made contact, which has its id before the seed reaches this
      expect(person.phone).not.toBeNull();
      expect(ms(e.at)).toBeGreaterThan(ms(person.createdAt));
      expect(ms(e.at)).toBeLessThan(now.getTime());
      if (e.kind === "text") expect(e.body).not.toMatch(/\$|\d{3}-\d{2}-\d{4}/); // no money, nothing the mask would remove
    }
    expect(entries.map((e) => ms(e.at))).toEqual(entries.map((e) => ms(e.at)).sort((a, b) => a - b)); // in the order they happened
    const unreadPeople = new Set(entries.filter((e) => !e.read).map((e) => e.contact));
    expect(unreadPeople.size).toBe(3);
    expect([...people].filter((i) => northside.contacts[i]!.mine).length).toBe(2);
    // each conversation is read or not as a whole, and an unread one ends with something from the customer (a text in or a missed call)
    for (const i of people) {
      const own = entries.filter((e) => e.contact === i);
      expect(new Set(own.map((e) => e.read)).size).toBe(1);
      const last = own.at(-1)!;
      if (!last.read) expect(last.kind === "call" ? !last.answered : last.direction === "in").toBe(true);
    }
  });
});

describe("the vault's placeholder documents", () => {
  test("a placeholder is a one-page PDF that reads Demo placeholder, with a cross-reference table that points at each object", () => {
    const pdf = placeholderPdf();
    expect(sniffType(pdf)).toBe("application/pdf");
    const text = new TextDecoder().decode(pdf);
    expect(text).toContain("(Demo placeholder) Tj");
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1);
    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, i) => expect(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`).toBe(true));
  });

  test("sealed under one row's context, a placeholder opens on that row only (ruling FR19)", async () => {
    const key = generateDataKey();
    const sealed = await sealPlaceholder(key, 41, "funding_confirmation");
    expect(await unseal(key, sealed, documentContext(41, "funding_confirmation"))).toEqual(placeholderPdf());
    await expect(unseal(key, sealed, documentContext(42, "funding_confirmation"))).rejects.toThrow("cannot decrypt");
    await expect(unseal(key, sealed, documentContext(41, "lender_disclosure"))).rejects.toThrow("cannot decrypt");
  });

  test("the seed stops without a 32-byte VAULT_KEK_V1, and the message never carries the value", () => {
    const message = "Set VAULT_KEK_V1 in .env.local to seed vault documents";
    const short = Buffer.alloc(16, 7).toString("base64");
    for (const raw of [undefined, "", short, "not base64!"]) {
      expect(() => demoKek(raw)).toThrow(message);
      try {
        demoKek(raw);
      } catch (error) {
        expect((error as Error).message).toBe(message);
      }
    }
    expect(demoKek(Buffer.alloc(32, 7).toString("base64"))).toEqual(new Uint8Array(32).fill(7));
  });
});

describe.each(NOWS.map((now) => [now.toISOString(), now] as const))("dates, relative to now (%s)", (_label, now) => {
  const clients = plan(now);
  const t = now.getTime();

  test("nothing is dated in the future, and every deal closes after it opens", () => {
    for (const c of clients) {
      const times = [
        ...c.contacts.flatMap((x) => [x.createdAt, x.importedAt]),
        ...c.deals.flatMap((d) => [d.createdAt, d.updatedAt, d.closedAt, ...d.moves.map((m) => m.at)]),
        ...c.notes.map((n) => n.at),
        ...c.consents.map((x) => x.capturedAt),
        ...c.tasks.flatMap((x) => [x.doneAt, x.createdAt]),
      ];
      for (const time of times) if (time) expect(ms(time), `${c.key}: ${time}`).toBeLessThanOrEqual(t);
      for (const d of c.deals) {
        expect(ms(d.createdAt)).toBeGreaterThanOrEqual(ms(c.contacts[d.contact]!.createdAt));
        expect(ms(d.updatedAt)).toBeGreaterThanOrEqual(ms(d.createdAt));
        if (d.closedAt) expect(ms(d.closedAt)).toBeGreaterThan(ms(d.createdAt));
        expect(d.closedAt === null).toBe(d.status === "open");
      }
    }
  });

  test("some contacts were created this week by hand, so new leads show; imported ones are older and never count", () => {
    for (const c of clients) {
      const week = localPeriod("week", now, c.timezone);
      const leads = c.contacts.filter((x) => x.importedAt === null && ms(x.createdAt) >= ms(week.start) && ms(x.createdAt) <= t);
      expect(leads.length, c.key).toBeGreaterThanOrEqual(5);
      expect(new Set(leads.map((x) => x.source)).size, `${c.key}: sources of the new leads`).toBeGreaterThanOrEqual(3);
      const imported = c.contacts.filter((x) => x.importedAt !== null);
      expect(imported.length).toBeGreaterThanOrEqual(4);
      for (const x of imported) expect(ms(x.createdAt)).toBeLessThan(ms(week.start));
      expect(c.contacts.some((x) => x.importedAt === null && ms(x.createdAt) < ms(week.start))).toBe(true); // earlier weeks have hand-made contacts too
    }
  });

  test("deals are won this month in the client's time zone, one is lost, and some were won earlier", () => {
    for (const c of clients) {
      const month = localPeriod("month", now, c.timezone);
      const won = c.deals.filter((d) => d.status === "won");
      const thisMonth = won.filter((d) => ms(d.closedAt!) >= ms(month.start));
      expect(thisMonth.length, `${c.key}: won this month`).toBeGreaterThanOrEqual(2);
      if (c.key !== "trifecta") expect(won.length, `${c.key}: won before this month`).toBeGreaterThan(thisMonth.length);
      for (const d of c.deals.filter((x) => x.status === "lost")) expect(ms(d.closedAt!)).toBeLessThan(t);
    }
  });

  test("tasks are due today, overdue by 1 to 6 days, upcoming or done", () => {
    for (const c of clients) {
      const dayEnd = ms(localPeriod("day", now, c.timezone).end);
      const today = localDate(now, c.timezone);
      const open = c.tasks.filter((x) => x.doneAt === null);
      const dueToday = open.filter((x) => ms(x.dueAt) >= t && ms(x.dueAt) < dayEnd);
      const overdue = open.filter((x) => ms(x.dueAt) < t);
      expect(dueToday.length, `${c.key}: due today`).toBeGreaterThanOrEqual(4);
      expect(overdue.length, `${c.key}: overdue`).toBeGreaterThanOrEqual(3);
      for (const x of overdue) {
        const days = daysBetween(localDate(new Date(x.dueAt), c.timezone), today);
        expect(days, `${c.key}: ${x.title}`).toBeGreaterThanOrEqual(1);
        expect(days).toBeLessThanOrEqual(6);
      }
      expect(c.tasks.filter((x) => x.doneAt !== null).length).toBeGreaterThanOrEqual(3);
      expect(open.some((x) => ms(x.dueAt) >= dayEnd)).toBe(true); // upcoming
      for (const x of c.tasks) {
        expect(x.contact === null || x.contact < c.contacts.length).toBe(true);
        if (x.deal !== null) expect(c.deals[x.deal]!.contact).toBe(x.contact);
      }
    }
  });

  test("timeline notes sit on contacts and deals", () => {
    for (const c of clients) {
      expect(c.notes.length, c.key).toBeGreaterThanOrEqual(6);
      for (const n of c.notes) if (n.deal !== null) expect(c.deals[n.deal]!.contact).toBe(n.contact);
    }
  });

  test("sample runs start after their lead arrived or their deal entered its stage, end by now, and leave no work overdue by days", () => {
    for (const c of clients) {
      const { runs } = demoWorkflows(c, now, packs);
      for (const run of runs) {
        const started = ms(run.startedAt);
        const deal = run.deal === null ? null : c.deals[run.deal]!;
        expect(started).toBeGreaterThan(ms(deal ? (deal.moves.at(-1)?.at ?? deal.createdAt) : c.contacts[run.contact]!.createdAt));
        let last = started;
        for (const step of run.steps) {
          expect(ms(step.at), `${c.key}: ${step.node}`).toBeGreaterThan(last);
          last = ms(step.at);
          const after = run.steps[run.steps.indexOf(step) + 1];
          if (step.did === "wait" && after) expect(ms(step.until)).toBeLessThan(ms(after.at));
          if (step.did === "wait" && !after) expect([run.status, ms(step.until) > t]).toEqual(["active", true]); // a run still waiting now
        }
        expect(last, `${c.key}: ${run.workflow} ends by now`).toBeLessThanOrEqual(t);
        for (const task of runTasks(run.steps)) {
          expect(ms(task.createdAt)).toBeLessThanOrEqual(t);
          if (task.doneAt !== null) expect(ms(task.doneAt)).toBeLessThanOrEqual(t);
          else expect(daysBetween(localDate(new Date(task.dueAt), c.timezone), localDate(now, c.timezone)), task.title).toBeLessThanOrEqual(1);
        }
      }
      // a checklist a workflow added is due from that moment, and a task due before now has since been done
      for (const task of c.tasks.filter((x) => x.createdAt !== undefined)) {
        expect(ms(task.createdAt!)).toBeLessThanOrEqual(t);
        expect(task.doneAt !== null).toBe(ms(task.dueAt) < t);
        if (task.doneAt !== null) expect(ms(task.doneAt)).toBeGreaterThanOrEqual(ms(task.createdAt!));
      }
    }
  });

  // What stuckReasons (src/lib/funding/hq.ts) says of the plan's open funding deals, as funding_files() reads them: the stage entered at the
  // newest stage change, else when the deal was made. The seed adds links and submissions to the funded deal only, which leaves Matching.
  const stuckTexts = (c: DemoClient): string[][] => {
    const pack = packs.find((p) => p.key === c.packKey)!;
    const funded = new Set(c.funding?.desk.history.map((h) => h.deal)); // marked funded by the seed (Task F1-8): not open in the database
    return c.deals.flatMap((d, i) => {
      if ((d.pipeline !== "business_funding" && d.pipeline !== "personal_funding") || funded.has(i)) return [];
      const stage = pack.pipelines.find((p) => p.key === d.pipeline)!.stages.find((s) => s.key === d.stage)!;
      const file: FundingFile = {
        client_id: 1, opportunity_id: 1, name: d.name, pipeline_key: d.pipeline, stage_name: stage.name, stage_kind: stage.kind, created_on: null, closed_on: null,
        entered_stage_at: d.moves.at(-1)?.at ?? d.createdAt, today: localDate(now, c.timezone), follow_up_due_at: null, decided: false, link_created_at: null,
        docs_requested: 0, docs_received: 0, docs_complete_at: null, overdue_stips: 0, offer_expires_on: null, offer_chosen: false, funded_cents: null, funded_on: null,
        time_zone: c.timezone,
      };
      const reasons = stuckReasons(file, now);
      return reasons.length > 0 ? [reasons.map((r) => r.text)] : [];
    });
  };

  test("one funding file is stuck, 8 days in Docs Needed; every other open funding file entered its stage within the week", () => {
    expect(clients.map(stuckTexts)).toEqual([[], [], [], [], [], [["8 days in Docs Needed"]]]);
    // whatever the random draws: other seeds give the same one stuck file
    for (const seed of [1, 2, 3, 4, 5]) expect(stuckTexts(client(plan(now, seed), "funding")), `seed ${seed}`).toEqual([["8 days in Docs Needed"]]);
  });

  // The HQ rules themselves (src/lib/hq/flags.ts), fed what agency_hq_summary would read from this plan.
  const flagsOf = (c: DemoClient) => {
    const today = localDate(now, c.timezone);
    const local = (iso: string) => localDate(new Date(iso), c.timezone);
    const leads = c.contacts.filter((x) => x.importedAt === null && ms(x.createdAt) <= t && ms(x.createdAt) >= t - 61 * DAY).map((x) => local(x.createdAt)).sort();
    const { runs } = demoWorkflows(c, now, packs);
    const open = [...c.tasks, ...runs.flatMap((run) => runTasks(run.steps))].filter((x) => x.doneAt === null);
    const overdue = open.filter((x) => ms(x.dueAt) < t).map((x) => local(x.dueAt)).sort();
    const input: FlagInput = {
      client_since: today, // the client is created when the seed runs
      last_lead_on: leads.at(-1) ?? null,
      oldest_overdue_on: overdue[0] ?? null,
      last_sync_status: null,
      funding_stuck: stuckTexts(c).length,
      // what agency_hq_summary counts of the seeded workflows: their failed runs (no guard pause, refusal, connection or schedule is seeded)
      workflow_problems: runs.filter((run) => run.status === "failed").length,
      billing_status: c.billing?.status ?? null,
      term_ends_on: c.billing?.termEndsOn ?? null,
      started_on: c.billing?.startedOn ?? null,
      went_live_on: c.billing?.wentLiveOn ?? null,
    };
    return clientFlags(input, today);
  };

  test("the billing rows, the stuck funding file and the failed run make the HQ flags show: past due, renewal in 20 days, onboarding slow, funding files stuck, workflow failing", () => {
    const [northside, clearflow, summit, hartley, trifecta, funding] = KEYS.map((key) => client(clients, key));
    expect(flagsOf(northside!)).toEqual([]);
    expect(flagsOf(clearflow!)).toEqual(["overdue_work", "workflow_failing", "payment_problem"]);
    expect(flagsOf(summit!)).toEqual(["renewal_due"]);
    expect(flagsOf(hartley!)).toEqual(["onboarding_slow"]);
    expect(flagsOf(trifecta!)).toEqual([]);
    expect(flagsOf(funding!)).toEqual(["funding_stuck"]);
    expect(funding!.billing).toBeNull();

    const billed = clients.filter((c) => c.billing);
    expect(billed.filter((c) => c.billing!.status === "past_due").map((c) => c.key)).toEqual(["clearflow"]);
    const today = (c: DemoClient) => localDate(now, c.timezone);
    expect(daysBetween(today(summit!), summit!.billing!.termEndsOn)).toBe(20);
    expect(hartley!.billing!.wentLiveOn).toBeNull();
    expect(northside!.billing).toMatchObject({ status: "active" });
    expect(northside!.billing!.wentLiveOn).not.toBeNull();
    expect(trifecta!.billing).toBeNull();
  });

  test("Hartley & Cole started exactly 15 business days ago", () => {
    const hartley = client(clients, "hartley");
    const today = localDate(now, hartley.timezone);
    const start = hartley.billing!.startedOn;
    let weekdays = 0;
    for (let day = addDays(start, 1); day <= today; day = addDays(day, 1)) {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (weekday !== 0 && weekday !== 6) weekdays++;
    }
    expect(weekdays).toBe(15);
  });

  test("fees are in a sensible range and the dates are consistent", () => {
    for (const c of clients) {
      const b = c.billing;
      if (!b) continue;
      expect(b.monthlyFeeCents).toBeGreaterThanOrEqual(49_700); // Starter's price
      expect(b.monthlyFeeCents).toBeLessThanOrEqual(229_700); // Complete's price
      expect(b.setupFeeCents).toBeGreaterThanOrEqual(49_700);
      expect(b.setupFeeCents).toBeLessThanOrEqual(299_700);
      expect(b.termEndsOn >= b.startedOn).toBe(true);
      if (b.wentLiveOn) expect(b.wentLiveOn >= b.startedOn).toBe(true);
    }
  });
});

describe("stage checklists", () => {
  test("the deals Trifecta's checklist workflows ran for get their stage's checklist tasks, once each, from the moment they entered it", () => {
    const trifecta = client(plan(NOWS[0]!), "trifecta");
    const items = trifecta.tasks.filter((x) => x.checklist);
    expect(items.length).toBeGreaterThan(5);
    const pack = packs.find((p) => p.key === "ai-agency")!;
    for (const x of items) {
      expect(pack.checklists?.[x.checklist!.pipeline]?.[x.checklist!.stage]?.[x.checklist!.item]?.title).toBe(x.title);
      expect(x.deal).not.toBeNull();
    }
    expect(new Set(items.map((x) => `${x.deal}/${x.checklist!.item}`)).size).toBe(items.length); // one task per deal and item
    for (const x of items) {
      const list = pack.checklists![x.checklist!.pipeline]![x.checklist!.stage]!;
      expect(x.dueAt).toBe(checklistTasks(list, new Date(x.createdAt!), trifecta.timezone)[x.checklist!.item]!.due_at);
    }
    // the funding client has no checklist workflow: its first open deals at three checklist stages get theirs now, as the button does
    const funding = client(plan(NOWS[0]!), "funding");
    expect(funding.tasks.filter((x) => x.checklist).length).toBeGreaterThan(0);
    for (const x of funding.tasks.filter((x) => x.checklist)) expect([x.createdAt, x.unassigned]).toEqual([undefined, undefined]);
  });
});

// Ruling EN284 (Task R4a-2 fix round 3): every demo client's texting is approved, as demo.test.ts sets it up, so a demo text meets every gate
// (consent first) and, let through, is recorded "Demo: not sent"; a status-only client (funding) texts through GoHighLevel (gate 2a).
test("the demo plan gives every demo client approved texting, the funding client through GoHighLevel", () => {
  const plans = plan(new Date("2026-10-17T12:00:00Z"));
  expect(plans.length).toBeGreaterThan(0);
  for (const p of plans) {
    const provider = p.packKey === "funding" ? "ghl" : "twilio";
    expect(demoSendingRules(p), p.key).toEqual({ sms_provider: provider, a2p_status: "approved", a2p_provider: provider });
  }
  expect(plans.some((p) => p.packKey === "funding")).toBe(true);
});

// Task R5a-1: Northside's calendars as the R5 mockups draw them, relative to now: 3 calendars, 3 people, 12 visits on the next two weeks'
// weekdays inside their person's week, never two of one person at once, each with a contact who has a phone; no other client has any.
describe("demoCalendars", () => {
  test.each(NOWS)("at %s", (iso) => {
    const now = new Date(iso);
    const clients = generateDemo({ seed: 2026, now, packs });
    const northside = clients.find((c) => c.key === "northside")!;
    const cal = demoCalendars(northside, now)!;
    expect(clients.filter((c) => c.key !== "northside").map((c) => demoCalendars(c, now))).toEqual(clients.slice(1).map(() => null));
    expect([cal.calendars.length, cal.people.length, cal.appointments.length]).toEqual([3, 3, 12]);
    expect(cal.people.map((p) => p.email)).toEqual([...DEMO_CALENDAR_EMAILS]);
    const hvac = packs.find((p) => p.key === "hvac")!;
    for (const c of cal.calendars) expect(hvac.services!.map((s) => s.name), c.name).toContain(c.service);
    expect(Object.keys(cal.prices).sort()).toEqual(hvac.services!.map((s) => s.name).sort());
    expect(cal.ownServices).toEqual([{ name: "Emergency call", durationMin: 60, priceCents: 14900 }]); // review n3: the mockups' own service
    for (const own of cal.ownServices) expect(hvac.services!.map((s) => s.name)).not.toContain(own.name);
    const today = localDate(now, northside.timezone);
    const local = (at: string) => new Intl.DateTimeFormat("en-CA", { timeZone: northside.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
    for (const a of cal.appointments) {
      const [day, time] = local(a.startsAt).split(", ") as [string, string];
      const [, endTime] = local(a.endsAt).split(", ") as [string, string];
      expect(day > today && day <= addDays(today, 14), `${a.startsAt} is in the next two weeks`).toBe(true);
      expect([0, 6]).not.toContain(new Date(`${day}T12:00:00Z`).getUTCDay());
      expect(time >= DEMO_WEEK.weekdays.opens && endTime <= DEMO_WEEK.weekdays.closes, `${a.startsAt} is inside the week`).toBe(true);
      expect(cal.calendars[a.calendar]!.people).toContain(a.person);
      expect(Date.parse(a.endsAt) - Date.parse(a.startsAt)).toBe(cal.calendars[a.calendar]!.durationMin * 60_000);
      expect(northside.contacts[a.contact]!.phone).not.toBeNull();
      const overlap = cal.appointments.some((b) => b !== a && b.person === a.person && b.startsAt < a.endsAt && a.startsAt < b.endsAt);
      expect(overlap, `${a.startsAt} overlaps another visit of the same person`).toBe(false);
    }
    expect(cal.appointments.filter((a) => a.status === "confirmed")).toHaveLength(4);
    // Task R5c-1: the three calendars behind one link
    expect(cal.group).toEqual({ name: "Book with Northside", slug: "book", description: "Pick a visit, then a time that suits you.", calendars: [0, 1, 2] });
  });
});

// Audit Task 16 (refresh G6): Trifecta (Demo)'s prospect Lumen Aesthetics (Demo), a fictional med spa, with an audit built from the JSON
// fixture by the real rules and no service; the seed freezes its report and saves a proposal draft that uses it. Here the plan is read as
// the review reads the stored rows (an AuditDetail), so the report and the draft are the ones the seed makes.
// A demo audit plan's rows as getAudit shapes them: the evidence by its index as its id
function auditDetail(a: DemoAuditPlan): AuditDetail {
  const ev = (i: number): AuditEvidence => {
    const e = a.evidence[i]!;
    return { id: i + 1, kind: e.kind, url: e.url, pages: e.pages ?? [], capturedAt: e.captured_at, quote: e.quote, note: e.note, file: e.screenshot };
  };
  const findings: AuditFinding[] = a.findings.map((f, i) => ({
    id: i + 1, check: f.check_key, key: f.key, kind: f.kind, severity: f.severity, sentence: f.sentence, measuredAt: f.measured_at, reason: null,
    evidence: f.evidence.map(ev), tool: f.tool ? { name: (f.tool as { name: string }).name, catalog: (f.tool as { catalog: string | null }).catalog } : null,
    origin: f.origin, metBy: null,
  }));
  return {
    id: 1, url: a.audit.url, status: "review", packKey: a.audit.packKey, placeId: a.audit.placeId, city: a.audit.city, startedAt: a.audit.startedAt, reviewedAt: null,
    requestedBy: null, company: a.company.name, domain: a.company.domain, deal: { id: 1, name: a.deal.name },
    checks: a.checks.map((c) => ({ key: c.key, label: CHECK_LABELS[c.key], status: c.status, reason: null, reasonCode: c.reason })),
    automated: { done: 9, total: 9 },
    parts: CHECK_KEYS.map((key) => ({ key, label: CHECK_LABELS[key], findings: findings.filter((f) => f.check === key) })).filter((p) => p.findings.length > 0),
    dismissed: [],
    people: { tests: [], observations: {}, phones: [a.contact.phone], texting: false, profiles: [], pagesRead: 3 },
    report: null,
    found: [], unsure: [], picture: null, walkReady: false, builder: null, requestPages: [], items: { packKey: a.audit.packKey, place: null, texting: false, profiles: 0, checks: [], findings: [], tests: [] },
  };
}
const roiOf = (key: string) => {
  const p = packs.find((x) => x.key === key)!;
  return { key: p.key, name: p.name, version: p.version, roi: p.roi! };
};

describe("demoAudit", () => {
  const now = new Date("2026-10-24T16:00:00Z");
  const clients = generateDemo({ seed: 2026, now, packs });
  const trifecta = client(clients, "trifecta");
  const a = demoAudit(trifecta, now)!;
  const zone = trifecta.timezone;
  const detail = () => auditDetail(a);
  const roi = roiOf("med-spa");
  const built = buildAuditReport({
    audit: detail(), pack: roi, audit_block: INDUSTRY_AUDITS["med-spa"] ?? null, catalog: CATALOG, modules: MODULES, prepared_by: "Trifecta Demo", show_estimates: {},
    today: localDate(now, zone), zone,
  });

  test("the demo Trifecta account has Lumen Aesthetics (Demo) with a reviewed audit and a proposal draft that uses it", () => {
    expect(clients.filter((c) => c.key !== "trifecta").map((c) => demoAudit(c, now))).toEqual(clients.filter((c) => c.key !== "trifecta").map(() => null));
    expect([a.company.name, a.deal.name, a.deal.stage, a.deal.custom.industry, a.audit.packKey]).toEqual(["Lumen Aesthetics (Demo)", "Lumen Aesthetics (Demo): Growth plan", "discovery_held", "Med spa", "med-spa"]);
    // two logged test calls (one rang out, one answered), a reviews check, two tools seen, a placeholder screenshot
    expect(a.tests.map((t) => t.outcome)).toEqual(["rang_out", "answered_live"]);
    expect(a.observations.map((o) => o.field).sort()).toEqual(["newest_review_on", "rating", "replies_in_newest_10", "review_count"]);
    expect(a.findings.filter((f) => f.key === "tool_seen").map((f) => (f.tool as { name: string }).name).sort()).toEqual(["HubSpot", "Tidio"]);
    expect(a.evidence.filter((e) => e.screenshot).map((e) => e.note)).toEqual([expect.stringContaining("Demo placeholder")]);
    expect(a.findings.map((f) => f.key)).toEqual(expect.arrayContaining(["call_not_answered", "no_callback", "reviews_unreplied", "no_online_booking"]));
    // no service is called for a demo: the speed test and the assistant answers are skipped as a demo (DEMO, review M-7); the ads check waits on a person
    expect(a.checks.filter((c) => c.status !== "done").map((c) => `${c.key}:${c.status}:${c.reason}`)).toEqual(["speed:skipped:DEMO", "answers:skipped:DEMO", "ads:person:null"]);
    // the report the seed freezes passes its check, and the draft that uses it leads with its gaps and lists both tools
    expect(built.blockers).toEqual([]);
    const report = built.report!;
    expect(auditFactsCheck(report)).toEqual([]);
    expect(report.lacks.length).toBeGreaterThanOrEqual(4);
    const tools = a.findings.filter((f) => f.key === "tool_seen").map((f) => f.tool);
    const feed = auditForProposal(1, now.toISOString(), report, tools, CATALOG)!;
    const { draft } = applyAuditToDraft(prefillDraft({ business: a.company.name, person: `${a.contact.firstName} ${a.contact.lastName}`, custom: a.deal.custom }, [roi]), feed, CATALOG);
    expect(draft.pack_key).toBe("med-spa");
    expect(draft.audit).toEqual({ id: 1, found: report.lacks.map((l) => l.n) });
    expect(draft.tools.map((t) => CATALOG.find((r) => r.id === t.catalog_id)?.tool).sort()).toEqual(["HubSpot", "Tidio"]);
    expect(draftSchema.safeParse(draft).success).toBe(true);
  });

  test("every demo audit sentence passes the claims check and every lack has evidence", () => {
    for (const f of a.findings) {
      expect(claimProblems(f.sentence), f.sentence).toEqual([]);
      if (f.kind === "lack") expect(f.evidence.length, f.key).toBeGreaterThan(0);
      for (const i of f.evidence) expect(a.evidence[i], `${f.key} evidence ${i}`).toBeDefined();
    }
    for (const t of a.tests) expect(a.evidence[t.evidence]!.kind).toBe("person");
    // one finding per key and kind (Task AU-1: an answered call's Found sits beside a missed call's gap), but a tool_seen per tool
    const keys = a.findings.filter((f) => f.key !== "tool_seen").map((f) => `${f.key}:${f.kind}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("the demo audit names no real business: every domain ends in .example, the email is example.com and the phone is fictional", () => {
    const urls = [a.audit.url, ...a.evidence.flatMap((e) => [e.url, ...(e.pages ?? [])]).filter((u): u is string => u !== null)];
    for (const url of urls) expect(new URL(url).hostname, url).toMatch(/\.example$/);
    expect(a.company.domain).toMatch(/\.example$/);
    expect(a.contact.email).toMatch(/@example\.com$/);
    expect(a.contact.phone).toMatch(/^\+1\d{3}5550(1\d\d)$/);
    for (const t of a.tests) expect(t.toNumber).toBe(a.contact.phone);
    for (const f of a.findings) expect(f.sentence).not.toMatch(/https?:\/\/(?![a-z-]+\.example\b)/);
  });

  test("every date is relative to now, in the account's zone: the start before the calls, the calls before the review", () => {
    for (const iso of NOWS) {
      const later = demoAudit(client(generateDemo({ seed: 2026, now: iso, packs }), "trifecta"), iso)!;
      expect(Date.parse(later.audit.startedAt)).toBeLessThan(Math.min(...later.tests.map((t) => Date.parse(t.placedAt))));
      for (const t of later.tests) expect(Date.parse(t.placedAt)).toBeLessThan(iso.getTime());
      for (const t of later.tests) if (t.checkedUntil) expect(Date.parse(t.checkedUntil)).toBeLessThanOrEqual(iso.getTime());
      for (const o of later.observations) expect(Date.parse(o.seen_at)).toBeLessThan(iso.getTime());
    }
  });

  // Task R6a-3 (EN414 point 3): the contract v2 tells the worker's findings from a person's
  test("each demo finding carries its origin: the site's are automatic, the test calls' and the reviews check's are a person's", () => {
    const person = a.findings.filter((f) => f.origin === "person").map((f) => f.check_key);
    expect(person.length).toBeGreaterThan(0);
    for (const check of person) expect(["response", "reviews", "booking"]).toContain(check);
    for (const f of a.findings.filter((x) => x.origin === "automatic")) expect(["response", "reviews"], f.key).not.toContain(f.check_key);
    expect(a.findings.every((f) => f.origin === "automatic" || f.origin === "person")).toBe(true);
  });
});

// Task AR-6 (ai-readiness-spec.md revision 2.1, §16, §18, §19): Trifecta (Demo)'s fictional Florida HVAC prospect, whose audit is built as
// demoAudit's is and whose owner interview is finished (the med-spa prospect cannot take one, BA009). The seed saves the interview through
// the save definer as the demo owner and freezes the report with the switch on and no evidence page; here the same report is built from the
// plan, as the review reads the stored rows and the interview.
describe("demoReadiness", () => {
  const now = new Date("2026-10-24T16:00:00Z");
  const clients = generateDemo({ seed: 2026, now, packs });
  const trifecta = client(clients, "trifecta");
  const r = demoReadiness(trifecta, now)!;
  const zone = trifecta.timezone;
  // the interview as getInterview reads the row the definer leaves: finished, both ticks, the answers through the read schema
  const interview: SavedInterview = {
    status: "done", businessType: null, how: r.interview.how, ownerAgreed: true, notHealth: true, answers: answersReadSchema.parse(r.interview.answers),
    savedAt: now.toISOString(), finishedAt: now.toISOString(),
  };
  const build = (modules = MODULES) => buildAuditReport({
    audit: auditDetail(r), pack: roiOf("hvac"), audit_block: INDUSTRY_AUDITS.hvac ?? null, catalog: CATALOG, modules, prepared_by: "Trifecta Demo", show_estimates: {},
    today: localDate(now, zone), zone, include_evidence_page: false, interview, show_readiness_figures: true,
  });

  test("the demo Trifecta account has one fictional Florida HVAC prospect at Discovery held, with a finished interview the save would take", () => {
    expect(clients.filter((c) => c.key !== "trifecta").map((c) => demoReadiness(c, now))).toEqual(clients.filter((c) => c.key !== "trifecta").map(() => null));
    expect([r.deal.stage, r.deal.custom.industry, r.audit.packKey, r.interview.how]).toEqual(["discovery_held", "HVAC", "hvac", "phone"]);
    expect(r.company.name).toMatch(/ \(Demo\)$/);
    expect(r.company.name).not.toBe(demoAudit(trifecta, now)!.company.name);
    expect(r.audit.city).toMatch(/, FL$/);
    // made up: a .example site, an example.com email, a phone in the fictional 555-0100 to 555-0199 range under a Florida area code
    const urls = [r.audit.url, ...r.evidence.flatMap((e) => [e.url, ...(e.pages ?? [])]).filter((u): u is string => u !== null)];
    for (const url of urls) expect(new URL(url).hostname, url).toMatch(/\.example$/);
    expect(r.company.domain).toMatch(/\.example$/);
    expect(r.contact.email).toMatch(/@example\.com$/);
    expect(r.contact.phone).toMatch(/^\+1(239|305|321|352|386|407|561|727|754|772|786|813|850|863|904|941|954)5550(1\d\d)$/);
    for (const t of r.tests) expect(t.toNumber).toBe(r.contact.phone);
    for (const f of r.findings) expect(claimProblems(f.sentence), f.sentence).toEqual([]);
    // what Save and finish checks before the definer: the save schema (no key the interview does not ask) and the finish rules for HVAC
    expect(answersSaveSchema.safeParse(r.interview.answers).success).toBe(true);
    expect(answersFinishSchema(PACK_BUSINESS_TYPES.hvac!).safeParse(r.interview.answers).error?.issues ?? []).toEqual([]);
  });

  test("its report, with the switch on and no evidence page, passes its check and page 2 prints every section and the hours", () => {
    const built = build();
    expect(built.blockers).toEqual([]);
    const report = built.report!;
    expect(auditFactsCheck(report)).toEqual([]);
    expect(report.lacks.length).toBeGreaterThanOrEqual(3);
    expect(report.evidence_page).toBeNull();
    const p = report.readiness!;
    expect(p.shown).toBe(true);
    // Before we start at its cap with its overflow line; a line in each of the three windows; the groundwork with its fix and a line
    expect(p.before_we_start.fixes).toHaveLength(4);
    expect(p.before_we_start.more).toMatch(/^and \d+ more setup steps? we go through with you$/);
    for (const key of ["first_30", "days_31_60", "days_61_90"] as const) expect(p.windows.find((w) => w.key === key)!.lines.length, key).toBeGreaterThan(0);
    expect(p.windows.find((w) => w.key === "after_90")!.lines).toEqual([]);
    expect(p.groundwork.heading).toBe(READINESS_WORDS.groundwork);
    expect(p.groundwork.fixes.length).toBeGreaterThan(0);
    expect(p.groundwork.lines.length).toBeGreaterThan(0);
    expect(p.more_tasks).toBeNull(); // every task prints, so the groundwork's line is not cut
    // the switch's hours and money, each labelled Assumption
    expect(p.hours?.tile).toMatch(/^By day 90: about \d+–\d+ hours a month back \(Assumption\)$/);
    expect(p.money?.text).toMatch(/^That time is worth about \$\d+ to \$\d+ a month at your \$\d+(\.\d\d)? an hour \(Assumption\)\.$/);
    expect(p.tile.groundwork).toBe(1);
  });

  // lane 1's receptionist may ship first (MODULES.ai_agents live builds B1): the three windows each still hold a line
  test("with the receptionist built, page 2 still has a line in each of the three windows and the groundwork", () => {
    const p = build({ ...MODULES, ai_agents: { ...MODULES.ai_agents, status: "live", delivered_on: "trifecta", evidence: "src/lib/receptionist" } }).report!.readiness!;
    for (const key of ["first_30", "days_31_60", "days_61_90"] as const) expect(p.windows.find((w) => w.key === key)!.lines.length, key).toBeGreaterThan(0);
    expect(p.groundwork.lines.length).toBeGreaterThan(0);
  });

  test("every date is relative to now, in the account's zone: the start before the calls, the calls before now", () => {
    for (const iso of NOWS) {
      const later = demoReadiness(client(generateDemo({ seed: 2026, now: iso, packs }), "trifecta"), iso)!;
      expect(Date.parse(later.audit.startedAt)).toBeLessThan(Math.min(...later.tests.map((t) => Date.parse(t.placedAt))));
      for (const t of later.tests) expect(Date.parse(t.placedAt)).toBeLessThan(iso.getTime());
      for (const t of later.tests) if (t.checkedUntil) expect(Date.parse(t.checkedUntil)).toBeLessThanOrEqual(iso.getTime());
      for (const o of later.observations) expect(Date.parse(o.seen_at)).toBeLessThan(iso.getTime());
    }
  });
});

// Task F1-11 part B: what scripts/seed-demo.ts does with the plan, read from its source (it writes to a database, so no unit runs it).
// C479: the signed application's kept text is built by the sign route's own pure builder, each box with its scope in words, never a copy of
// it; the server-only link.ts is not imported (tsx would throw). F1-11's review M6 (C483): the history file's close and its move to Funded
// are written at the plan's fundedAt (11:00 on the funding day, never after now), never at a fixed hour.
describe("the seed's use of the plan and the signed text (C479, C483 / M6)", () => {
  const seed = readFileSync("scripts/seed-demo.ts", "utf8");
  const between = (from: string, to: string) => {
    const start = seed.indexOf(from);
    const end = seed.indexOf(to, start);
    expect(start, from).toBeGreaterThan(-1);
    expect(end, to).toBeGreaterThan(start);
    return seed.slice(start, end);
  };

  test("C479: the kept text is signedApplicationText's, each box built with describeScope(scope, kind), from the pure module", () => {
    expect(seed).toMatch(/import \{ describeScope, signedApplicationText \} from "@\/lib\/vault\/link-text";/);
    expect(seed).not.toMatch(/from "@\/lib\/vault\/link";/);
    const sign = between('"read the application\'s permissions"', '"keep the signed application\'s text"');
    expect(sign).toMatch(/signedApplicationText\(/);
    expect(sign).toMatch(/scope: describeScope\(b\.scope, b\.authorization_kind\)/);
    // no copy of the builder: the e-records words, What this means and the small print come from it alone
    expect(sign).not.toMatch(/LINK_COPY\.(eRecords|eRecordsMore|smallPrint)/);
    expect(between("async function apply(", '"read the application\'s permissions"')).toMatch(/select\("id, kind, authorization_kind, scope, authorization_texts\(title, body\)"\)/);
  });

  test("M6: the history file's close and its move to Funded are both written at h.fundedAt, and nothing in the seed sets a fixed hour", () => {
    const funded = between('"deal_mark_funded"', '"find the commission"');
    expect(funded).toMatch(/set closed_at = \$\{sqlText\(h\.fundedAt\)\}::timestamptz/);
    expect(funded).toMatch(/set created_at = \$\{sqlText\(h\.fundedAt\)\}::timestamptz/);
    expect(funded.match(/closed_at =|created_at =/g)).toHaveLength(2);
    expect(seed).not.toMatch(/T\d\d:\d\d:\d\d(\.\d+)?Z['"`]?\)?::timestamptz/);
  });

  // C581: the walk-through set through the app's own functions where a member acts: the funded file's day counted in SQL (G4), Mark funded,
  // the bill and the payment on its fee line; the closed and declined files closed by a move, so the 120-day watch's trigger decides
  test("C581: the funded file's day is SQL's, it is marked funded and paid through the app's functions, and the others close by a move", () => {
    const walk = between("async function seedWalkThrough(", "// ---------------------------------------------------------------- workflow folders");
    expect(walk).toMatch(/private\.add_business_days\(private\.add_business_days\(private\.client_today\(\$\{clientId\}\), 1\), -\$\{WALK_FUNDED_BUSINESS_DAYS \+ 1\}\)/);
    for (const call of ['"deal_mark_funded"', '"fee_update"', '"fee_payment_add"', '"move_opportunity"']) expect(walk).toContain(`owner.session.rpc(${call}`);
    expect(walk).not.toMatch(/insert into public\.funding_watches|from\("funding_watches"\)\.insert/); // the trigger opens the watch
    expect(between("async function seedFunding(", "// ---------------------------------------------------------------- the funding desk")).toMatch(/await seedWalkThrough\(/);
  });
});

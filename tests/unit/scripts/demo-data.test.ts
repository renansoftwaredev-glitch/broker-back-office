import { describe, expect, test } from "vitest";
import { normalizePhone } from "@/lib/contacts/phone";
import { type FieldDefinition, validateCustom } from "@/lib/fields/validate";
import { clientFlags, type FlagInput } from "@/lib/hq/flags";
import { loadAllPacks } from "@/lib/packs/load";
import { addDays, daysBetween, localDate, localPeriod } from "@/lib/time";
import { DEMO_STAFF, type DemoClient, generateDemo } from "../../../scripts/demo-data";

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

describe("the plan", () => {
  const clients = plan(NOWS[0]!);

  test("has the five demo clients, each marked (Demo), in their own time zones and packs", () => {
    expect(clients.map((c) => [c.name, c.packKey, c.timezone])).toEqual([
      ["Northside Heating & Air (Demo)", "hvac", "America/Chicago"],
      ["Clearflow Plumbing (Demo)", "plumbing", "America/Chicago"],
      ["Summit Roofing (Demo)", "roofing", "America/Denver"],
      ["Hartley & Cole Law (Demo)", "law-firm", "America/New_York"],
      ["Trifecta (Demo)", "ai-agency", "America/Chicago"],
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

  test("puts deals in every open stage of the first pipeline (Trifecta: Sales and Onboarding), with sample values", () => {
    for (const c of clients) {
      const pack = packs.find((p) => p.key === c.packKey)!;
      const pipelines = c.key === "trifecta" ? ["sales", "delivery"] : [pack.pipelines[0]!.key];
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
        ...c.tasks.map((x) => x.doneAt),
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

  // The HQ rules themselves (src/lib/hq/flags.ts), fed what agency_hq_summary would read from this plan.
  const flagsOf = (c: DemoClient) => {
    const today = localDate(now, c.timezone);
    const local = (iso: string) => localDate(new Date(iso), c.timezone);
    const leads = c.contacts.filter((x) => x.importedAt === null && ms(x.createdAt) <= t && ms(x.createdAt) >= t - 61 * DAY).map((x) => local(x.createdAt)).sort();
    const overdue = c.tasks.filter((x) => x.doneAt === null && ms(x.dueAt) < t).map((x) => local(x.dueAt)).sort();
    const input: FlagInput = {
      client_since: today, // the client is created when the seed runs
      last_lead_on: leads.at(-1) ?? null,
      oldest_overdue_on: overdue[0] ?? null,
      last_sync_status: null,
      funding_stuck: 0, // the plan seeds no funding pipeline deal
      billing_status: c.billing?.status ?? null,
      term_ends_on: c.billing?.termEndsOn ?? null,
      started_on: c.billing?.startedOn ?? null,
      went_live_on: c.billing?.wentLiveOn ?? null,
    };
    return clientFlags(input, today);
  };

  test("the billing rows make the HQ flags show: one past due, one renewal in 20 days, one onboarding slow, the rest healthy", () => {
    const [northside, clearflow, summit, hartley, trifecta] = ["northside", "clearflow", "summit", "hartley", "trifecta"].map((key) => client(clients, key));
    expect(flagsOf(northside!)).toEqual([]);
    expect(flagsOf(clearflow!)).toEqual(["overdue_work", "payment_problem"]);
    expect(flagsOf(summit!)).toEqual(["renewal_due"]);
    expect(flagsOf(hartley!)).toEqual(["onboarding_slow"]);
    expect(flagsOf(trifecta!)).toEqual([]);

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
      expect(b.monthlyFeeCents).toBeGreaterThanOrEqual(49_700);
      expect(b.monthlyFeeCents).toBeLessThanOrEqual(299_700);
      expect(b.setupFeeCents).toBeGreaterThanOrEqual(150_000);
      expect(b.setupFeeCents).toBeLessThanOrEqual(500_000);
      expect(b.termEndsOn >= b.startedOn).toBe(true);
      if (b.wentLiveOn) expect(b.wentLiveOn >= b.startedOn).toBe(true);
    }
  });
});

describe("stage checklists", () => {
  test("Trifecta's first open deal at a stage with a checklist gets that checklist's tasks", () => {
    const trifecta = client(plan(NOWS[0]!), "trifecta");
    const items = trifecta.tasks.filter((x) => x.checklist);
    expect(items.length).toBeGreaterThan(5);
    const pack = packs.find((p) => p.key === "ai-agency")!;
    for (const x of items) {
      expect(pack.checklists?.[x.checklist!.pipeline]?.[x.checklist!.stage]?.[x.checklist!.item]?.title).toBe(x.title);
      expect(x.deal).not.toBeNull();
    }
    expect(new Set(items.map((x) => `${x.deal}/${x.checklist!.item}`)).size).toBe(items.length); // one task per deal and item
  });
});

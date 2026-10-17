import { expect, test } from "vitest";
import { type BranchWhen, branchWhenSchema, type Condition, type ConditionFacts, conditionLabel, describeWhen, loadInvoice, matchesWhen, opWords, readsLatestDeal, triggerValue } from "@/lib/automation/conditions";

// Sunday 2026-10-11 15:00 UTC (10:00 AM in Chicago)
const NOW = Date.parse("2026-10-11T15:00:00Z");
const DAY = 86_400_000;

type Over = { [K in "contact" | "deal" | "appointment" | "invoice" | "call"]?: Record<string, unknown> | null } & { run?: ConditionFacts["run"]; now?: number; zone?: string };

// A contact tagged vip, a deal at sales/won worth $5,000.00, a run started by the trigger t_form01.
function facts(over: Over = {}): ConditionFacts {
  const merge = (base: Record<string, unknown>, extra: Record<string, unknown> | null | undefined) => (extra === null ? null : { ...base, ...extra });
  return {
    now: over.now ?? NOW,
    zone: over.zone ?? "America/Chicago",
    contact: merge(
      { email: "ana@example.com", phone: "+13125550100", source: "web", tags: ["vip"], created_at: new Date(NOW - 40 * DAY).toISOString(), custom: {} },
      over.contact,
    ),
    deal: merge({ pipeline_key: "sales", stage_key: "won", stage_kind: "won", status: "won", value_cents: 500000, created_at: new Date(NOW - 2 * DAY).toISOString(), custom: {} }, over.deal),
    appointment: over.appointment ?? null,
    invoice: over.invoice ?? null,
    call: over.call ?? null,
    run: over.run ?? { trigger: "t_form01" },
  };
}

const when = (...sets: Condition[][]): BranchWhen => ({ any: sets.map((all) => ({ all })) });
const one = (condition: Condition) => when([condition]);
const bigDeal: Condition = { field: "deal.value_cents", op: "gte", value: 500000 };
const vip: Condition = { field: "contact.tags", op: "contains", value: "vip" };
const bigDealOrVip = when([bigDeal], [vip]);
const label = (field: string) => conditionLabel(field, []);

test("sets are OR and conditions inside a set are AND", () => {
  const small = { deal: { value_cents: 100 } };
  const plain = { contact: { tags: [] } };
  // either set is enough
  expect(matchesWhen(bigDealOrVip, facts())).toBe(true);
  expect(matchesWhen(bigDealOrVip, facts(small))).toBe(true);
  expect(matchesWhen(bigDealOrVip, facts(plain))).toBe(true);
  expect(matchesWhen(bigDealOrVip, facts({ ...small, ...plain }))).toBe(false);
  // inside a set, every condition must hold
  const both = when([bigDeal, vip]);
  expect(matchesWhen(both, facts())).toBe(true);
  expect(matchesWhen(both, facts(small))).toBe(false);
  expect(matchesWhen(both, facts(plain))).toBe(false);
  // a set with no conditions always matches
  expect(matchesWhen(when([]), facts({ deal: null, contact: null }))).toBe(true);
});

test("a v1 contact filter parses as one set of contact fields", () =>
  expect(branchWhenSchema.parse({ all: [{ field: "tags", op: "contains", value: "vip" }] })).toEqual({ any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] }));

test("a v1 filter's custom field and an empty v1 filter keep their meaning", () => {
  expect(branchWhenSchema.parse({ all: [{ field: "custom.budget", op: "gte", value: 10 }] })).toEqual({ any: [{ all: [{ field: "contact.custom.budget", op: "gte", value: 10 }] }] });
  expect(branchWhenSchema.parse({ all: [] })).toEqual({ any: [{ all: [] }] });
});

test("deal value at least $5,000 matches 500000 cents and not 499999", () => {
  const when = { any: [{ all: [{ field: "deal.value_cents", op: "gte" as const, value: 500000 }] }] };
  expect(matchesWhen(when, facts())).toBe(true);
  expect(matchesWhen(when, facts({ deal: { value_cents: 499999 } }))).toBe(false);
});

test("an empty or blank string is missing: only is_empty matches it (ruling 26)", () => {
  for (const email of ["", "   ", null, undefined]) {
    const f = facts({ contact: { email } });
    expect(matchesWhen(one({ field: "contact.email", op: "is_empty" }), f)).toBe(true);
    expect(matchesWhen(one({ field: "contact.email", op: "not_empty" }), f)).toBe(false);
    expect(matchesWhen(one({ field: "contact.email", op: "eq", value: "" }), f)).toBe(false);
    expect(matchesWhen(one({ field: "contact.email", op: "neq", value: "ana@example.com" }), f)).toBe(false);
  }
  // a custom value stored blank is missing too
  const blank = facts({ contact: { custom: { notes: "" } } });
  expect(matchesWhen(one({ field: "contact.custom.notes", op: "is_empty" }), blank)).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.notes", op: "neq", value: "gold" }), blank)).toBe(false);
  // a value that is there
  expect(matchesWhen(one({ field: "contact.email", op: "neq", value: "bo@example.com" }), facts())).toBe(true);
  expect(matchesWhen(one({ field: "contact.email", op: "is_empty" }), facts())).toBe(false);
});

test("a condition on a deal the run does not have is false, and is_empty is true", () => {
  const noDeal = facts({ deal: null });
  for (const condition of [bigDeal, { field: "deal.status", op: "neq", value: "won" }, { field: "deal.stage_key", op: "not_empty" }, { field: "deal.custom.size", op: "lte", value: 9 }] as Condition[])
    expect(matchesWhen(one(condition), noDeal)).toBe(false);
  expect(matchesWhen(one({ field: "deal.value_cents", op: "is_empty" }), noDeal)).toBe(true);
  expect(matchesWhen(one({ field: "deal.status", op: "eq", value: "won" }), facts())).toBe(true);
  expect(matchesWhen(one({ field: "deal.stage_kind", op: "neq", value: "lost" }), facts())).toBe(true);
});

test("run.trigger matches the trigger that started the run", () => {
  const is = (value: string) => one({ field: "run.trigger", op: "eq", value });
  const isNot = (value: string) => one({ field: "run.trigger", op: "neq", value });
  expect(matchesWhen(is("t_form01"), facts())).toBe(true);
  expect(matchesWhen(is("t_tag001"), facts())).toBe(false);
  expect(matchesWhen(isNot("t_tag001"), facts())).toBe(true);
  expect(matchesWhen(isNot("t_form01"), facts())).toBe(false);
  // a test run has no trigger: neither "is" nor "is not" holds
  const test = facts({ run: { trigger: null } });
  expect(matchesWhen(is("t_form01"), test)).toBe(false);
  expect(matchesWhen(isNot("t_form01"), test)).toBe(false);
  expect(matchesWhen(one({ field: "run.trigger", op: "is_empty" }), test)).toBe(true);
});

test("11 sets or 21 conditions in a set are refused", () => {
  const row: Condition = { field: "contact.tags", op: "contains", value: "vip" };
  const ok = (value: unknown) => branchWhenSchema.safeParse(value).success;
  expect(ok(when(...Array.from({ length: 10 }, () => [row])))).toBe(true);
  expect(ok(when(...Array.from({ length: 11 }, () => [row])))).toBe(false);
  expect(ok(when(Array.from({ length: 20 }, () => row)))).toBe(true);
  expect(ok(when(Array.from({ length: 21 }, () => row)))).toBe(false);
  expect(ok({ any: [] })).toBe(false);
});

test("the operator and value rules are the contact list's", () => {
  const ok = (condition: unknown) => branchWhenSchema.safeParse({ any: [{ all: [condition] }] }).success;
  expect(ok({ field: "contact.tags", op: "contains", value: "vip" })).toBe(true);
  expect(ok({ field: "contact.email", op: "contains", value: "@" })).toBe(false); // includes works on tags only
  expect(ok({ field: "deal.created_at", op: "older_than_days", value: 30 })).toBe(true);
  for (const days of [0, -1, 1.5, "30"]) expect(ok({ field: "deal.created_at", op: "older_than_days", value: days })).toBe(false);
  expect(ok({ field: "deal.value_cents", op: "gte" })).toBe(false); // a value is needed
  expect(ok({ field: "deal.value_cents", op: "is_empty" })).toBe(true);
  expect(ok({ field: "deal.value_cents", op: "between", value: 1 })).toBe(false);
  expect(ok({ field: "Deal.Value", op: "eq", value: 1 })).toBe(false);
  expect(ok({ field: "deal.value_cents", op: "eq", value: 1, extra: true })).toBe(false);
});

test("money compares in cents and numbers as numbers", () => {
  expect(matchesWhen(one({ field: "deal.value_cents", op: "lte", value: 500000 }), facts())).toBe(true);
  expect(matchesWhen(one({ field: "deal.value_cents", op: "eq", value: "500000" }), facts())).toBe(true);
  expect(matchesWhen(one({ field: "deal.value_cents", op: "neq", value: 500000 }), facts())).toBe(false);
  expect(matchesWhen(one({ field: "deal.value_cents", op: "gte", value: "a lot" }), facts())).toBe(false);
  // a custom number: 10 is more than 9 (never compared as text)
  expect(matchesWhen(one({ field: "contact.custom.budget", op: "gte", value: 9 }), facts({ contact: { custom: { budget: 10 } } }))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.budget", op: "eq", value: 0 }), facts({ contact: { custom: { budget: 0 } } }))).toBe(true);
});

test("days count back from today; a date field counts whole days in the client's zone", () => {
  const created = (days: number) => facts({ contact: { created_at: new Date(NOW - days * DAY).toISOString() } });
  const older = one({ field: "contact.created_at", op: "older_than_days", value: 30 });
  const newer = one({ field: "contact.created_at", op: "newer_than_days", value: 30 });
  expect([matchesWhen(older, created(31)), matchesWhen(older, created(29))]).toEqual([true, false]);
  expect([matchesWhen(newer, created(31)), matchesWhen(newer, created(29))]).toEqual([false, true]);
  // 03:00 UTC on Oct 11 is still Oct 10 in Chicago: a renewal on Oct 9 is one day back there, two days back in UTC
  const late = { now: Date.parse("2026-10-11T03:00:00Z"), contact: { custom: { renewal: "2026-10-09" } } };
  const renewedOver = one({ field: "contact.custom.renewal", op: "older_than_days", value: 1 });
  expect(matchesWhen(renewedOver, facts({ ...late, zone: "America/Chicago" }))).toBe(false);
  expect(matchesWhen(renewedOver, facts({ ...late, zone: "UTC" }))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.renewal", op: "gte", value: "2026-10-09" }), facts(late))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.renewal", op: "lte", value: "2026-10-08" }), facts(late))).toBe(false);
});

// EN70: a day is the client's. 10:00 AM in Chicago on Oct 11; 30 days back is Sep 11 there. A contact made at 11:59 PM Chicago time on
// Sep 10 (04:59 UTC on Sep 11) is more than 30 days old; one made a minute after midnight there is not, though both are over 30 x 24 hours.
test("the day a contact was made counts in the client's zone (EN70)", () => {
  const made = (iso: string) => facts({ contact: { created_at: iso } });
  const older = one({ field: "contact.created_at", op: "older_than_days", value: 30 });
  const newer = one({ field: "contact.created_at", op: "newer_than_days", value: 30 });
  expect([matchesWhen(older, made("2026-09-11T04:59:00Z")), matchesWhen(newer, made("2026-09-11T04:59:00Z"))]).toEqual([true, false]);
  expect([matchesWhen(older, made("2026-09-11T05:01:00Z")), matchesWhen(newer, made("2026-09-11T05:01:00Z"))]).toEqual([false, true]);
  // the same instants in a client on UTC both fall on Sep 11
  expect(matchesWhen(older, facts({ zone: "UTC", contact: { created_at: "2026-09-11T04:59:00Z" } }))).toBe(false);
});

test("tags, lists and yes or no fields", () => {
  expect(matchesWhen(one({ field: "contact.tags", op: "contains", value: "hot" }), facts())).toBe(false);
  expect(matchesWhen(one({ field: "contact.tags", op: "is_empty" }), facts({ contact: { tags: [] } }))).toBe(true);
  expect(matchesWhen(one({ field: "contact.tags", op: "not_empty" }), facts())).toBe(true);
  // "does not include": a contact without the tag, none at all included
  expect(opWords("neq", "tags")).toBe("does not include");
  expect(matchesWhen(one({ field: "contact.tags", op: "neq", value: "vip" }), facts())).toBe(false);
  expect(matchesWhen(one({ field: "contact.tags", op: "neq", value: "hot" }), facts())).toBe(true);
  expect(matchesWhen(one({ field: "contact.tags", op: "neq", value: "hot" }), facts({ contact: { tags: [] } }))).toBe(true);
  expect(describeWhen(one({ field: "contact.tags", op: "neq", value: "hot" }), label)).toBe('Tags do not include "hot"');
  // a list field holds the option (as the contact list reads it: one that lacks it, even an empty list, "is not" it)
  const colours = (value: unknown) => facts({ contact: { custom: { colours: value } } });
  expect(matchesWhen(one({ field: "contact.custom.colours", op: "eq", value: "red" }), colours(["red", "blue"]))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.colours", op: "neq", value: "red" }), colours(["blue"]))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.colours", op: "neq", value: "red" }), colours([]))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.colours", op: "is_empty" }), colours([]))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.colours", op: "neq", value: "red" }), colours(undefined))).toBe(false);
  const member = (value: unknown) => facts({ contact: { custom: { member: value } } });
  expect(matchesWhen(one({ field: "contact.custom.member", op: "eq", value: true }), member(true))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.member", op: "eq", value: "false" }), member(false))).toBe(true);
  expect(matchesWhen(one({ field: "contact.custom.member", op: "eq", value: true }), member(false))).toBe(false);
  expect(matchesWhen(one({ field: "contact.custom.member", op: "not_empty" }), member(false))).toBe(true);
});

test("describeWhen reads the conditions as one sentence with no codes", () =>
  expect(describeWhen(bigDealOrVip, label)).toBe('Deal value is at least $5,000.00, or tags include "vip"')); // Task 100c: a tag in quotes

// Task 92-10b fix round 1 (M3): a trigger's sentence, as a condition's value, is quoted and starts in lower case
test("a trigger's sentence in a condition is quoted and in lower case, never 'is A deal enters'", () => {
  expect(triggerValue("A deal enters the stage Quote sent in the Sales pipeline")).toBe("“a deal enters the stage Quote sent in the Sales pipeline”");
  expect(triggerValue('The tag "vip" is added to a contact')).toBe("“the tag \"vip\" is added to a contact”");
  const words = (field: string) => (field === "run.trigger" ? triggerValue("A new lead arrives") : undefined);
  expect(describeWhen(when([{ field: "run.trigger", op: "eq", value: "t_form01" }]), label, words)).toBe("Workflow trigger is “a new lead arrives”");
});

test("describeWhen words every operator, and names choices the way the owner sees them", () => {
  const words = (field: string, value: string) => (field === "run.trigger" && value === "t_form01" ? "New lead" : undefined);
  const sentence = describeWhen(
    when(
      [
        { field: "contact.created_at", op: "older_than_days", value: 30 },
        { field: "deal.created_at", op: "newer_than_days", value: 1 },
        { field: "contact.email", op: "is_empty" },
        { field: "deal.stage_kind", op: "eq", value: "won" },
      ],
      [{ field: "run.trigger", op: "neq", value: "t_form01" }, { field: "deal.value_cents", op: "lte", value: 12345 }, { field: "contact.tags", op: "not_empty" }],
      [],
    ),
    label,
    words,
  );
  expect(sentence).toBe(
    "Contact created more than 30 days ago and deal created within the last 1 day and email is empty and deal stage type is Won, or workflow trigger is not New lead and deal value is at most $123.45 and tags are not empty, or always",
  );
  expect(sentence).not.toMatch(/\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b/);
  // custom fields go by their labels; one that no longer exists says so
  const custom = (field: string) => conditionLabel(field, [{ object: "opportunity", key: "size", label: "Size" }]);
  expect(describeWhen(when([{ field: "deal.custom.size", op: "gte", value: 3 }, { field: "contact.custom.gone", op: "eq", value: "x" }]), custom)).toBe(
    "Deal size is at least 3 and a field this client does not have is x",
  );
});

// EN71 explains which deal a contact workflow's deal conditions read. A deal workflow reads its own deal, and a whole-business run has no
// contact, so there is no latest deal to explain (Task 74 re-review).
test("the line about the contact's latest deal shows only for a workflow that reads one", () => {
  const onDeal: BranchWhen = { any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }, { all: [{ field: "deal.status", op: "eq", value: "won" }] }] };
  const onContact: BranchWhen = { any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] };
  expect(readsLatestDeal("contact", onDeal)).toBe(true);
  for (const subject of ["invoice", "appointment"] as const) expect(readsLatestDeal(subject, onDeal), subject).toBe(true);
  expect(readsLatestDeal("opportunity", onDeal)).toBe(false);
  expect(readsLatestDeal("client", onDeal)).toBe(false);
  expect(readsLatestDeal("contact", onContact)).toBe(false);
  expect(readsLatestDeal("contact", { any: [] })).toBe(false);
});

// Task 30 fix round 2 (N2): "now" as a date's value is the moment the condition is read, so a template can ask whether a visit is ahead
test("a date compared with now reads the moment of the check", () => {
  const ahead = one({ field: "appointment.starts_at", op: "gte", value: "now" });
  expect(matchesWhen(ahead, facts({ appointment: { starts_at: new Date(NOW + 3_600_000).toISOString() } }))).toBe(true);
  expect(matchesWhen(ahead, facts({ appointment: { starts_at: new Date(NOW - 3_600_000).toISOString() } }))).toBe(false);
  expect(describeWhen(ahead, (f) => conditionLabel(f, []))).toBe("Appointment start is on or after now");
});

// Task 24 fix round 1 (M4): a contact's run takes the contact's most recent invoice that still waits for money, open or partly paid (as
// invoiceOpen and the due-date wait read it); an invoice's run reads its own invoice.
test("loadInvoice: a contact's most recent open or partly paid invoice, else the run's own", async () => {
  const calls: unknown[][] = [];
  const query: Record<string, unknown> = {};
  for (const name of ["eq", "in", "order", "limit"]) query[name] = (...args: unknown[]) => (calls.push([name, ...args]), query);
  query.maybeSingle = async () => ({ data: { id: 31, status: "partially_paid" }, error: null });
  const db = { select: (table: string, columns: string) => (calls.push(["select", table, columns.includes("due_on")]), query) };
  expect(await loadInvoice(db as never, { client_id: 7, contact_id: 4, subject_type: "contact", subject_id: 4 })).toMatchObject({ id: 31 });
  expect(calls).toContainEqual(["in", "status", ["open", "partially_paid"]]);
  expect(calls).toContainEqual(["eq", "contact_id", 4]);
  calls.length = 0;
  await loadInvoice(db as never, { client_id: 7, contact_id: 4, subject_type: "invoice", subject_id: 31 });
  expect(calls).toContainEqual(["eq", "id", 31]);
  expect(calls.some(([name]) => name === "in")).toBe(false);
});

// Task R4b-1 (F15 "Better"): a run a call started reads that call's length; any other run has no call, so only "is empty" holds
test("call.duration_seconds: the length of the call that started the run", () => {
  const long: Condition = { field: "call.duration_seconds", op: "gte", value: 60 };
  expect(matchesWhen(one(long), facts({ call: { duration_seconds: 185 } }))).toBe(true);
  expect(matchesWhen(one(long), facts({ call: { duration_seconds: 42 } }))).toBe(false);
  expect(matchesWhen(one({ field: "call.duration_seconds", op: "is_empty" }), facts({ call: { duration_seconds: null } }))).toBe(true);
  expect(matchesWhen(one(long), facts())).toBe(false);
  expect(matchesWhen(one({ field: "call.duration_seconds", op: "is_empty" }), facts())).toBe(true);
  expect(label("call.duration_seconds")).toBe("Call length, ringing included (seconds)");
  expect(branchWhenSchema.safeParse(one(long)).success).toBe(true);
});

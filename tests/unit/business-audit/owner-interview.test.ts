// Task AR-2 (ai-readiness-spec.md revision 2.1, §12, §16): the Owner interview card on the audit page. It shows only in Trifecta's own account
// or a demo agency's (hidden elsewhere: BA012), only while the audit is open; a health business gets BA009's words and no form; then its three
// states (not taken, a draft, finished). The form asks an hours field only under a ticked task, and conditional questions only when they apply.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { fake } from "../actions/fake-supabase";

vi.mock("@/lib/supabase/server", async () => ({ createServerSupabase: async () => (await import("../actions/fake-supabase")).fake.client() }));
const own = vi.hoisted(() => ({ account: false }));
vi.mock("@/lib/data/load", () => ({ getOwnAccount: async () => own.account }));
const { OwnerInterview } = await import("@/components/business-audit/owner-interview");
const { InterviewForm } = await import("@/components/business-audit/interview-form");
const { CODE_MESSAGES } = await import("@/lib/actions/common");
const { readAnswers } = await import("@/lib/business-audit/interview");

const client = { id: 7, pack_key: "ai-agency" };
const audit = { id: 41, status: "review", packKey: "hvac" } as const;
const render = async (props: Partial<Parameters<typeof OwnerInterview>[0]> = {}) => {
  const card = await OwnerInterview({ client, audit, zone: "America/New_York", ...props });
  return card === null ? null : renderToStaticMarkup(card);
};
const row = (over: Record<string, unknown> = {}) => ({
  status: "draft", business_type: null, how: "phone", owner_agreed_at: "2026-11-05T14:00:00Z", not_health_at: null, finished_at: null,
  updated_at: "2026-11-05T14:42:00Z", answers: { office_hours_week: 32, tasks: ["answering", "billing"], hours_answering: 6, hours_billing: 4.5, goal: "money" },
  ...over,
});

beforeEach(() => {
  fake.reset();
  own.account = false;
  fake.ok("clients.select", { agencies: { is_demo: true } });
  fake.ok("packs.select", [{ compliance_flags: [] }]);
  fake.ok("business_audit_interviews.select", null);
});

test("hidden outside Trifecta's own account or a demo agency's: no card at all, and no interview read", async () => {
  fake.ok("clients.select", { agencies: { is_demo: false } });
  expect(await render()).toBeNull();
  expect(fake.all("business_audit_interviews.select")).toEqual([]);
  fake.ok("clients.select", { agencies: [{ is_demo: false }] });
  expect(await render()).toBeNull();
  // Trifecta's own account takes it, demo or not
  own.account = true;
  expect(await render()).toContain("Take the owner interview");
});

test("a demo agency's account offers it: the not-taken state says what it gives", async () => {
  const html = (await render())!;
  expect(html).toContain('<h2 id="interview-title" class="section-title">Owner interview</h2>');
  expect(html).toContain("About 15 minutes on a call with the owner");
  expect(html).toContain("Take the owner interview");
  expect(fake.one("clients.select").filters).toEqual(expect.arrayContaining([["eq", "id", 7]]));
});

test("only while the audit is open: a reviewed or failed audit shows no card", async () => {
  for (const status of ["done", "failed"] as const) expect(await render({ audit: { ...audit, status } }), status).toBeNull();
});

test("a health business (any version of the audit's pack holds hipaa) gets BA009's words and no form", async () => {
  fake.ok("packs.select", [{ compliance_flags: [] }, { compliance_flags: ["before_after_media", "hipaa"] }]);
  const html = (await render({ audit: { ...audit, packKey: "med-spa" } }))!;
  expect(html).toContain(CODE_MESSAGES.BA009!.replace("'", "&#x27;"));
  expect(html).toContain("Not offered");
  expect(html).not.toContain("Take the owner interview");
  expect(html).not.toContain("<form");
  expect(fake.one("packs.select").filters).toEqual(expect.arrayContaining([["eq", "key", "med-spa"]]));
  // an audit with no industry has no pack to read
  fake.reset();
  fake.ok("clients.select", { agencies: { is_demo: true } });
  expect(await render({ audit: { ...audit, packKey: null } })).toContain("Take the owner interview");
  expect(fake.all("packs.select")).toEqual([]);
});

test("a draft: in progress, when it was saved, Continue and Clear", async () => {
  fake.ok("business_audit_interviews.select", row());
  const html = (await render())!;
  expect(html).toContain("In progress");
  expect(html).toContain("Saved Nov 5, 2026, 9:42 AM EST.");
  expect(html).toContain("Continue the interview");
  expect(html).toContain(">Clear<");
  expect(fake.one("business_audit_interviews.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "audit_id", 41]]));
});

test("finished: a summary of what the owner said, Edit and Clear", async () => {
  fake.ok("business_audit_interviews.select", row({ status: "done", finished_at: "2026-11-05T14:58:00Z" }));
  const html = (await render())!;
  // fix round 1 (N1): the chip says Finished; the line does not say it again
  expect(html).toContain("Finished</span>Nov 5, 2026, 9:58 AM EST, by phone.");
  expect(html).not.toContain("Finished Nov");
  expect(html).toContain("32 hours a week");
  expect(html).toContain("Answering calls and taking messages · 6 hours a week");
  expect(html).toContain("Sending invoices and chasing payments · 4.5 hours a week");
  expect(html).toContain("Make more money");
  expect(html).toContain("Edit the answers");
  expect(html).toContain(">Clear<");
  // a stored key no question asks is never shown (the row is read through AR-3a's read schema)
  fake.ok("business_audit_interviews.select", row({ status: "done", finished_at: "2026-11-05T14:58:00Z", answers: { goal: "money", owner_name: "sam" } }));
  expect(await render()).not.toContain("sam");
  // a stored value outside its question's choices (the definer's shape allows any token) is not trusted either
  fake.ok("business_audit_interviews.select", row({ status: "done", finished_at: "2026-11-05T14:58:00Z", answers: { goal: "fame" } }));
  expect(await render()).not.toContain("Matters most");
});

// fix round 1 (M2): one stored value the read schema refuses (a bound or choice tightened in the registry later, or the definer called
// directly) drops only itself; every valid answer is kept, so the summary and the form (and so a later Save draft) keep them
test("a stored row is read key by key: an invalid answer drops only itself", async () => {
  const stored = { office_hours_week: 32, wage: 0, tasks: ["answering"], hours_answering: 6, goal: "fame", kickoff: "yes", owner_name: "sam" };
  expect(readAnswers(stored)).toEqual({ office_hours_week: 32, tasks: ["answering"], hours_answering: 6, kickoff: "yes" });
  expect(readAnswers(JSON.parse('{"__proto__": {"x": 1}, "goal": "money"}'))).toEqual({ goal: "money" });
  for (const bad of [null, [], "x", 3]) expect(readAnswers(bad), JSON.stringify(bad)).toEqual({});
  fake.ok("business_audit_interviews.select", row({ status: "done", finished_at: "2026-11-05T14:58:00Z", answers: stored }));
  const html = (await render())!;
  expect(html).toContain("32 hours a week");
  expect(html).toContain("Answering calls and taking messages · 6 hours a week");
  expect(html).not.toContain("Matters most");
  const filled = form({ saved: { status: "done", businessType: null, how: "phone", ownerAgreed: true, notHealth: true, answers: readAnswers(stored) } });
  expect(filled).toMatch(/id="interview-office_hours_week"[^>]*value="32"/);
  expect(filled).toMatch(/id="interview-hours_answering"[^>]*value="6"/);
  expect(filled).toMatch(/id="interview-kickoff-yes"[^>]*checked=""/);
});

const form = (props: Partial<Parameters<typeof InterviewForm>[0]> = {}) =>
  renderToStaticMarkup(createElement(InterviewForm, {
    clientId: 7, auditId: 41, industry: true, industryType: "job_estimate", saved: null, onDone: () => {}, onCancel: () => {}, ...props,
  }));

test("the form: six fieldsets with legends, the task ticks first, Save draft and Save and finish at the end", () => {
  const html = form();
  expect([...html.matchAll(/<legend class="section-title[^"]*">([^<]+)<\/legend>/g)].map((m) => m[1])).toEqual([
    "Before we start", "Your team&#x27;s week", "Customer contact", "Your tools", "Your customer records", "Your team and goal",
  ]);
  expect(html.indexOf('name="tasks"')).toBeLessThan(html.indexOf('name="office_hours_week"'));
  expect(html).toMatch(/Save draft<\/button><button[^>]*type="submit"[^>]*>Save and finish<\/button>/);
  expect(html).toContain('method="post"');
});

test("an hours field only under a ticked task, its unit in the label, typed as a decimal", () => {
  const saved = { status: "draft" as const, businessType: null, how: null, ownerAgreed: false, notHealth: false, answers: { tasks: ["billing" as const], hours_billing: 4.5 } };
  const html = form({ saved });
  expect(html).toContain('id="interview-hours_billing"');
  expect(html).toMatch(/<label for="interview-hours_billing"[^>]*><span class="sr-only">Sending invoices and chasing payments: <\/span>About how many hours a week\?<\/label>/);
  expect(html).toMatch(/<input id="interview-hours_billing" type="text" inputMode="decimal"[^>]*name="hours_billing"/);
  expect(html).toContain('value="4.5"');
  for (const t of ["answering", "call_backs", "messages", "reviews", "admin"]) expect(html, t).not.toContain(`id="interview-hours_${t}"`);
  // no task ticked: no hours field at all
  expect(form()).not.toContain("interview-hours_");
});

test("conditional questions appear only when they apply, and tenants only for property management", () => {
  const ticked = (tasks: string[], type: "job_estimate" | "property" | null = "job_estimate") =>
    form({ industry: type !== null, industryType: type, saved: { status: "draft", businessType: null, how: null, ownerAgreed: false, notHealth: false, answers: { tasks } as never } });
  const plain = ticked([]);
  for (const key of ["card_payments", "accounting", "message_channels", "price_list", "review_link", "handover_person", "approver", "accountant", "marketing_consent"]) {
    expect(plain, key).not.toContain(`name="${key}"`);
  }
  for (const key of ["business_line", "customer_records", "list_export", "kickoff", "goal"]) expect(plain, key).toContain(`name="${key}"`);
  expect(ticked(["billing"])).toContain('name="card_payments"');
  expect(ticked(["bookkeeping"])).toContain('name="accounting"');
  expect(ticked(["messages"])).toContain('name="message_channels"');
  expect(ticked(["reviews"])).toContain('name="review_link"');
  expect(plain).not.toContain('value="residents"');
  expect(ticked([], "property")).toContain('value="residents"');
  // the business type is asked only when the audit has no industry
  expect(plain).not.toContain('name="business_type"');
  expect(ticked([], null)).toContain('name="business_type"');
});

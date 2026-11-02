// Task RXc-1 (spec rx-receptionist-spec.md §8.6, §15.5): the receptionist's knowledge as the server reaches it, against the local Supabase.
// The refresh claims the pages due across clients, reads each through the audit's reader (the site mock, behind AUDIT_SITE_BASE_URL), and
// saves each through its own client's scopedDb; loadKnowledge reads what the brain gets through the client's scopedDb. Rows are written as
// the superuser (C296): only definers write the table.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { siteReader } from "@/lib/business-audit/services";
import { loadKnowledge } from "@/lib/receptionist/knowledge";
import { refreshKnowledge } from "@/lib/receptionist/knowledge-refresh";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok, superuserExec, superuserQuery } from "./db";
import { type SiteMock, startSiteMock } from "./mocks/site";

const admin = localAdmin();
let fx: Fixture;
let site: SiteMock;
let clientId: number;
const host = `joes-${randomUUID().slice(0, 8)}.example`;

const sql = (text: string) => `'${text.replaceAll("'", "''")}'`;
// a page last tried `days` ago, as the superuser
function page(path: string, refresh: "weekly" | "monthly" | "never", days: number, status = "active"): number {
  superuserExec(`insert into public.receptionist_knowledge (client_id, kind, title, body, source_url, refresh, status, fetched_at, checked_at)
    values (${Number(clientId)}, 'page', 'Old', 'Old text.', ${sql(`https://${host}${path}`)}, '${refresh}', '${status}', now() - interval '${days} days', now() - interval '${days} days')`);
  return id(`https://${host}${path}`);
}
const id = (url: string) => Number((superuserQuery(`select id from public.receptionist_knowledge where source_url = ${sql(url)}`)[0] as { id: number }).id);
const row = async (pageId: number) =>
  ok(await admin.from("receptionist_knowledge").select("title, body, status, failure, failures, locked_until").eq("id", pageId).single(), "read the page");

beforeAll(async () => {
  site = await startSiteMock();
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Joe's Plumbing", timezone: "America/Chicago" }).select("id").single(), "make the client").id;
});
afterAll(async () => {
  await fx?.cleanup();
  await site?.close();
});
beforeEach(() => {
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  site.pages.clear();
  // pages other runs left due would take the claim: set them aside (local database only)
  superuserExec(`update public.receptionist_knowledge set locked_until = now() + interval '1 hour' where kind = 'page' and client_id <> ${Number(clientId)}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("the refresh reads the pages due and saves each through its client: a good read's kept text, a failed read's code; the rest untouched", { timeout: 30_000 }, async () => {
  const good = page("/services", "weekly", 8);
  const blocked = page("/private", "weekly", 8);
  const away = page("/moved", "monthly", 40);
  const fresh = page("/fresh", "weekly", 2);
  const never = page("/never", "never", 400);
  site.pages.set(`https://${host}/robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /private\n" });
  site.html(`https://${host}/services`, "<title>Services</title><nav>Home</nav><main><p>Drains cleared the same day. A visit is $89. Call 813-555-0142.</p></main>");
  site.pages.set(`https://${host}/moved`, { status: 301, headers: { location: "https://elsewhere.example/" } });
  site.html(`https://${host}/fresh`, "<main><p>New.</p></main>");

  expect(await refreshKnowledge({ admin, reader: siteReader(), notAfter: Date.now() + 20_000 })).toEqual({ read: 1, failed: 2 });
  expect(await row(good)).toMatchObject({ title: "Services", body: "Drains cleared the same day.", status: "active", failure: null, failures: 0, locked_until: null });
  expect(await row(blocked)).toMatchObject({ body: "Old text.", status: "active", failure: "ROBOTS_DISALLOWED", failures: 1, locked_until: null });
  expect(await row(away)).toMatchObject({ body: "Old text.", failure: "READER_REDIRECT_REFUSED", failures: 1 });
  expect(await row(fresh)).toMatchObject({ body: "Old text.", failures: 0 });
  expect(await row(never)).toMatchObject({ body: "Old text.", failures: 0 });
  // the reader never left the client's site, and never asked for a page that was not due
  expect(site.asked.map((a) => new URL(a.url).host).every((h) => h === host)).toBe(true);
  expect(site.asked.map((a) => new URL(a.url).pathname)).not.toContain("/fresh");
  expect(site.asked.every((a) => a.agent.startsWith("TrifectaAuditBot/1.0"))).toBe(true);

  // nothing more is due: a failed page is tried again a day later [A], the rest after their week or month
  expect(await refreshKnowledge({ admin, reader: siteReader(), notAfter: Date.now() + 20_000 })).toEqual({ read: 0, failed: 0 });
  superuserExec(`update public.receptionist_knowledge set checked_at = now() - interval '25 hours' where id = ${blocked}`);
  expect(await refreshKnowledge({ admin, reader: siteReader(), notAfter: Date.now() + 20_000 })).toEqual({ read: 0, failed: 1 });
  expect(await row(blocked)).toMatchObject({ status: "failed", failures: 2 }); // the second failure in a row takes it out
});

test("the service role reads the knowledge but never writes it", async () => {
  const db = scopedDb(admin, clientId);
  expect((await db.insert("receptionist_knowledge", { kind: "note", body: "Mine." })).error?.code).toBe("42501");
  expect((await db.update("receptionist_knowledge", { status: "off" })).error?.code).toBe("42501");
  expect((await db.select("receptionist_knowledge", "id")).error).toBeNull();
});

test("loadKnowledge: the facts read live and the entries that are on, checked again; never a price", { timeout: 30_000 }, async () => {
  superuserExec(`delete from public.receptionist_knowledge where client_id = ${Number(clientId)}`);
  superuserExec(`insert into public.client_business_hours (client_id, weekday, opens, closes) values (${Number(clientId)}, 1, '08:00', '17:00')`);
  superuserExec(`insert into public.services (client_id, name, duration_min, price_cents) values (${Number(clientId)}, 'Drain cleaning', 90, 18900)`);
  superuserExec(`insert into public.calendars (client_id, name, slug, type, location_kind) values (${Number(clientId)}, 'Service calls', 'service-calls', 'service_menu', 'customer_address')`);
  superuserExec(`insert into public.receptionist_knowledge (client_id, kind, question, body, status) values
    (${Number(clientId)}, 'faq', 'Do you serve Brandon?', 'Yes, all of Hillsborough County.', 'active'),
    (${Number(clientId)}, 'faq', 'Do you serve Ocala?', 'No.', 'off'),
    (${Number(clientId)}, 'faq', 'How much is a visit?', 'A visit is $89.', 'active')`);
  const text = await loadKnowledge(scopedDb(admin, clientId), { business: "Joe's Plumbing", timeZone: "America/Chicago" });
  expect(text).toContain("- Hours (America/Chicago): Monday 8:00 AM to 5:00 PM;");
  expect(text).toContain("- Services and how long each takes: Drain cleaning (1 hour 30 minutes).");
  expect(text).toContain("- Ways to book: Service calls (at the customer's address).");
  expect(text).toContain("Q: Do you serve Brandon?\nA: Yes, all of Hillsborough County.");
  expect(text).not.toContain("Ocala"); // off
  expect(text).not.toMatch(/\$|189|How much/); // a price saved around the app never reaches the model; the service's price is never read
});

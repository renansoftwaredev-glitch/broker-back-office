import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CONNECT_EVENTS, PLATFORM_EVENTS } from "@/lib/connectors/stripe/spec";

// Task 92-13: the lists docs/go-live.md section 11 prints come from the code, so the doc cannot drift again (C135: it listed 17 scheduled
// jobs while staging had 23; C136: the connected-accounts webhook's events lacked Release 3's five subscription events).
const doc = readFileSync("docs/go-live.md", "utf8");
const section = (from: string, to: string) => doc.slice(doc.indexOf(from), doc.indexOf(to));

// Every job the migrations leave scheduled: each cron.schedule in time-stamp order (the newest call for a name wins), less any
// cron.unschedule after it. A schedule that is not a plain string (engine-tick's, chosen by the pg_cron version) is null.
function scheduledJobs(): Map<string, string | null> {
  const jobs = new Map<string, string | null>();
  for (const file of readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
    for (const m of sql.matchAll(/cron\.(schedule|unschedule)\(\s*'([^']+)'(?:\s*,\s*(?:'([^']*)')?)?/g)) {
      if (m[1] === "unschedule") jobs.delete(m[2]!);
      else jobs.set(m[2]!, m[3] ?? null);
    }
  }
  return jobs;
}

test("go-live 11 (b) lists every scheduled job of the migrations, with its schedule", () => {
  const jobs = scheduledJobs();
  expect(jobs.size).toBeGreaterThanOrEqual(23); // a sanity check of the scan: 25 on 2026-10-17 (Task 92-11 added signing-written-sweep and vault-orphans); 27 with Audit Task 7's audit-worker
  const rows = [...section("### (b) The scheduled jobs", "### (c)").matchAll(/^\| `([a-z0-9-]+)` \| `([^`]+)` \|/gm)];
  expect(rows.map((r) => r[1]).sort()).toEqual([...jobs.keys()].sort());
  for (const [, name, schedule] of rows) if (jobs.get(name!) !== null) expect(schedule, name).toBe(jobs.get(name!));
});

test("the connected-accounts webhook's events: the brief's, EN168's and Release 3's five subscription events", () => {
  expect([...CONNECT_EVENTS].sort()).toEqual(
    [
      "account.application.deauthorized",
      "charge.dispute.closed",
      "charge.dispute.created",
      "charge.refunded",
      "checkout.session.async_payment_succeeded",
      "checkout.session.completed",
      "customer.subscription.created",
      "customer.subscription.deleted",
      "customer.subscription.paused",
      "customer.subscription.resumed",
      "customer.subscription.updated",
      "invoice.marked_uncollectible",
      "invoice.paid",
      "invoice.payment_failed",
      "invoice.voided",
      "payment_intent.payment_failed",
      "payment_intent.succeeded",
    ].sort(),
  );
});

test("go-live 11 (d) lists each Stripe webhook destination's events exactly", () => {
  const stripe = section("- **Stripe** (Trifecta's own account", "- **Twilio**");
  const events = (address: string) => {
    const line = stripe.split("\n").find((l) => l.includes(address));
    return [...(line ?? "").matchAll(/`([a-z_]+(?:\.[a-z_]+)+)`/g)].map((m) => m[1]).sort();
  };
  expect(events("/api/hooks/stripe/platform/")).toEqual([...PLATFORM_EVENTS].sort());
  expect(events("/api/hooks/stripe/connect/")).toEqual([...CONNECT_EVENTS].sort());
});

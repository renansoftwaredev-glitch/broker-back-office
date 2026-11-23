// Task SEC-2 (C595 m2): invoice_link_renew, invoice_issue_link and estimate_issue_link lock the record's row FOR NO KEY UPDATE. They still
// wait for each other (the lock conflicts with itself), so a link issued while a new link is being made is checked against the new key;
// and a foreign-key check on the row (FOR KEY SHARE: link_key's first insert of the record's key) no longer waits on them, which could
// deadlock with renew (40P01). Two sessions: one holds the lock (the function, then a sleep, in one transaction run by the Supabase CLI);
// the other runs while it sleeps. Against the local Supabase only.
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { tokenHash } from "@/lib/proposals/token";
import { Fixture, localAdmin, ok, superuserExec, superuserQuery } from "./db";

const admin = localAdmin();
let fx: Fixture;
let clientId: number;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `SEC-2 ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
});
afterAll(async () => {
  await fx?.cleanup();
});

// a sent invoice of the client, with no link and no key yet
const sentInvoice = async () =>
  ok(
    await admin
      .from("invoices")
      .insert({ client_id: clientId, provider: "manual", status: "open", kind: "invoice", total_cents: 1000, subtotal_cents: 1000, description: "Tune-up", sent_at: new Date().toISOString() })
      .select("id")
      .single(),
    "make an invoice",
  ).id;

// `sql` and then a sleep of `seconds` in one transaction, in its own session; resolves when that session ends
function hold(sql: string, seconds: number): { marker: string; done: Promise<void>; ended: () => boolean } {
  const marker = `${seconds}.${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`; // names this session in pg_stat_activity
  let over = false;
  const child: ChildProcess = spawn(
    process.execPath,
    ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", `do $hold$ begin ${sql}; perform pg_sleep(${marker}); end $hold$`],
    { stdio: "ignore" },
  );
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => {
      over = true;
      if (code === 0) resolve();
      else reject(new Error(`the holding session ended with ${code}`));
    });
  });
  return { marker, done, ended: () => over };
}

const sleeping = (marker: string) =>
  `(select count(*) from pg_stat_activity where state = 'active' and query like '%pg_sleep(${marker})%' and pid <> pg_backend_pid())::int`;

// until the holding session sleeps (so it holds the lock)
async function whenHolding(marker: string) {
  const until = Date.now() + 30_000;
  while ((superuserQuery(`select ${sleeping(marker)} as n`) as { n: number }[])[0]!.n === 0) {
    if (Date.now() > until) throw new Error("the holding session never started");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const keyOf = async (id: number) => {
  const { data, error } = await admin.rpc("link_key", { p_client_id: clientId, p_kind: "invoice", p_id: id });
  if (error) throw new Error(`link_key: ${error.code}`);
  return data as string;
};

test("SEC-2 (m2): a link issued while a new link is being made waits for it, and is refused with the old key", { timeout: 90_000 }, async () => {
  const id = await sentInvoice();
  const before = await keyOf(id);
  const renewing = hold(`perform public.invoice_link_renew(${clientId}, ${id})`, 6);
  await whenHolding(renewing.marker);
  try {
    const issued = await admin.rpc("invoice_issue_link", { p_client_id: clientId, p_invoice_id: id, p_token_hash: tokenHash(`old-${randomUUID()}`), p_key: before });
    // it waited for the renew to commit and then saw the new key (the app tries once more with it); without the wait its check would
    // have read the old key and stored the old key's link after the renew
    expect(issued.error?.code).toBe("40001");
  } finally {
    await renewing.done;
  }
  expect(await keyOf(id)).not.toBe(before);
});

test("SEC-2 (m2): the key's foreign-key check does not wait on an issue in progress", { timeout: 90_000 }, async () => {
  const id = await sentInvoice();
  const issuing = hold(`perform public.invoice_issue_link(${clientId}, ${id}, sha256(convert_to('sec-2 ${randomUUID()}', 'UTF8')), null)`, 15); // the check below starts its own CLI session
  await whenHolding(issuing.marker);
  // link_key's first insert of the key checks the invoice row FOR KEY SHARE, refused after 3 seconds of waiting (55P03): under FOR UPDATE
  // it waited until the issue committed
  try {
    expect(() => superuserExec(`do $$ begin set local lock_timeout = '3s'; perform public.link_key(${clientId}, 'invoice', ${id}); end $$`)).not.toThrow();
    expect(issuing.ended()).toBe(false);
  } finally {
    await issuing.done;
  }
  expect(await keyOf(id)).toMatch(/^[0-9a-f]{64}$/); // the key it made
});

test("SEC-2 (m2): a foreign-key check does not wait on a new link in progress, so link_key and renew cannot deadlock", { timeout: 90_000 }, async () => {
  const id = await sentInvoice();
  const renewing = hold(`perform public.invoice_link_renew(${clientId}, ${id})`, 15); // the check below starts its own CLI session
  await whenHolding(renewing.marker);
  // the lock a foreign-key check takes (link_key's insert of the key would also meet renew's own key row, so the check is asked directly),
  // refused after 3 seconds of waiting (55P03): under FOR UPDATE it waited for the renew to commit
  try {
    expect(() => superuserExec(`do $$ begin set local lock_timeout = '3s'; perform 1 from public.invoices where id = ${id} for key share; end $$`)).not.toThrow();
    expect(renewing.ended()).toBe(false);
  } finally {
    await renewing.done;
  }
});

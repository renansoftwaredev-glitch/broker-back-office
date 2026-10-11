// Task 26 (plan Review Focus 4; carry 3): Mark funded called several times at once, as a double click or two tabs would, makes one fee
// line and one commission; and the funded deal counts in the broker profile's "Funded in the last 30 days" (loadBroker, Task 22) at its
// dollars. An owner signed in with TOTP calls the function as the app does; the fixtures are written with the service role.
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadBroker } from "@/lib/data/lenders";
import type { Database } from "@/lib/database.types";
import { figureWords } from "@/lib/funding/lenders";
import type { MarkFundedSummary } from "@/lib/funding/money";
import { localDate } from "@/lib/time";
import { Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const ownerEmail = `money-owner-${stamp}@example.test`;
const CALLS = 5;
let fx: Fixture;
let clientId = 0;
let timeZone = "";
let owner: SupabaseClient<Database>;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Money Bakery ${stamp}`, { connect: false })).id;
  // made after the plans migration, so the launch backfill did not make it an own account: mark it as one (plans Task 8, PE1)
  ok(await admin.from("client_plans").upsert({ client_id: clientId, internal: true }, { onConflict: "client_id" }).select("client_id"), "mark an own account");
  // a funding client: Mark funded and the won-stage guard hold for the funding pack only (final review I1)
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  timeZone = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the time zone").timezone;

  const password = randomBytes(12).toString("hex");
  const { data, error } = await admin.auth.admin.createUser({ email: ownerEmail, password, email_confirm: true });
  if (error) throw new Error(`could not create the owner: ${error.code}`);
  ok(await admin.from("agency_members").insert({ agency_id: fx.agencyId, user_id: data.user.id, role: "owner" }).select("id"), "add the owner");
  owner = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await owner.auth.signInWithPassword({ email: ownerEmail, password });
  if (signIn.error) throw new Error(`could not sign in: ${signIn.error.code}`);
  const { data: factor, error: enrollError } = await owner.auth.mfa.enroll({ factorType: "totp" });
  if (enrollError) throw new Error(`could not enroll: ${enrollError.code}`);
  const verify = await owner.auth.mfa.challengeAndVerify({ factorId: factor.id, code: new TOTP({ secret: Secret.fromBase32(factor.totp.secret) }).generate() });
  if (verify.error) throw new Error(`could not verify: ${verify.error.code}`);
});

afterAll(async () => {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const user = data.users.find((u) => u.email === ownerEmail);
  if (user) await admin.auth.admin.deleteUser(user.id);
  await fx?.cleanup();
});

test("concurrent Mark funded calls create one fee line", async () => {
  // a Term loan deal at Closing, its submission accepted by a lender with a 3% commission rule, and the funding confirmation stored
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  const stages = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: clientId, pipeline_id: pipeline.id, key: "closing", name: "Closing", position: 1, kind: "open" },
        { client_id: clientId, pipeline_id: pipeline.id, key: "funded", name: "Funded", position: 2, kind: "won" },
      ])
      .select("id, key"),
    "make the stages",
  );
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin" }).select("id").single(), "make a contact");
  const deal = ok(
    await admin
      .from("opportunities")
      .insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stages.find((s) => s.key === "closing")!.id, contact_id: contact.id, name: "Robin's term loan", custom: { product: "Term loan" } })
      .select("id")
      .single(),
    "make a deal",
  );
  const lender = ok(await admin.from("lenders").insert({ client_id: clientId, name: "Example Capital (Demo)", class: "term", status: "active" }).select("id").single(), "add a lender");
  const agreement = ok(await admin.from("lender_agreements").insert({ client_id: clientId, lender_id: lender.id }).select("id").single(), "record the agreement");
  ok(
    await admin
      .from("lender_commission_rules")
      .insert({ client_id: clientId, agreement_id: agreement.id, product: "Term loan", rate_bp: 300, basis: "funded_amount", payout_days: 31 })
      .select("id"),
    "add the commission rule",
  );
  ok(
    await admin
      .from("submissions")
      .insert({ client_id: clientId, opportunity_id: deal.id, lender_id: lender.id, product: "Term loan", authorization_ids: [], status: "accepted", submitted_at: new Date().toISOString() })
      .select("id"),
    "record the accepted submission",
  );
  ok(
    await admin
      .from("vault_documents")
      .insert({
        client_id: clientId, opportunity_id: deal.id, class: "funding_confirmation", file_name: "funding-confirmation-1.pdf", mime: "application/pdf", size_bytes: 1,
        status: "stored", source: "staff", storage_path: `${clientId}/${randomUUID()}`,
      })
      .select("id"),
    "store the funding confirmation",
  );

  const today = localDate(new Date(), timeZone);
  const args = { p_opportunity_id: deal.id, p_lender_id: lender.id, p_funded_on: today, p_funded_cents: 5_000_000, p_net_disbursed_cents: 4_850_000 };
  const results = await Promise.all(Array.from({ length: CALLS }, () => owner.rpc("deal_mark_funded", args)));
  expect(results.map((r) => r.error)).toEqual(results.map(() => null));
  // one call made the rows; the others, run after it under the deal's lock, say they exist (fix round 1, m1)
  const summaries = results.map((r) => r.data as MarkFundedSummary);
  expect(summaries.filter((s) => s.fee === "created" && s.commission === "created")).toHaveLength(1);
  expect(summaries.filter((s) => s.fee === "exists" && s.commission === "exists")).toHaveLength(CALLS - 1);

  const fees = ok(await admin.from("deal_fees").select("base_cents, amount_cents, status").eq("opportunity_id", deal.id), "read the fee lines");
  expect(fees).toEqual([{ base_cents: 4_850_000, amount_cents: 485_000, status: "to_invoice" }]);
  const commissions = ok(await admin.from("commissions").select("expected_cents").eq("opportunity_id", deal.id), "read the commissions");
  expect(commissions).toEqual([{ expected_cents: 150_000 }]);
  const moves = ok(await admin.from("activities").select("id").match({ opportunity_id: deal.id, type: "stage_change" }), "read the timeline");
  expect(moves).toHaveLength(1);
  const late = ok(await admin.from("tasks").select("id").eq("opportunity_id", deal.id).like("title", "Check the commission%"), "read the tasks");
  expect(late).toHaveLength(1);

  // carry 3: the broker profile counts it, in dollars
  const { figures } = await loadBroker(admin, clientId, today);
  expect(figures.funded30dCents).toBe(5_000_000);
  expect(figureWords(figures)).toContain("Funded in the last 30 days $50,000 · in 90 days $50,000");
});

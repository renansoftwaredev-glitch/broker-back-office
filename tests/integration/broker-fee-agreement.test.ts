import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { localAdmin, ok, removeUser, signedInMember } from "./db";

// Broker P0 Task 12: only the service role (the setup script) publishes or reads the fee agreement through the API. The publish rules and
// the republish run in supabase/tests/broker_fee_agreement.test.sql, inside a rolled-back transaction: the agreement is the copy's one
// settings row, so a publish here would race the funding tests that read it.
const admin = localAdmin();
const anon = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const email = "int-broker-fee-agreement@example.com";
const CLAUSES = ["One.", "Two.", "Three.", "Four.", "Five.", "Six.", "Seven."];
const TERMS = { fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 };
let agencyId = 0;
let member: Awaited<ReturnType<typeof signedInMember>>;

describe("fee agreement API", () => {
  beforeAll(async () => {
    await removeUser(admin, email);
    agencyId = ok(await admin.from("agencies").insert({ name: "int-broker-fee-agreement" }).select("id").single(), "make the agency").id;
    member = await signedInMember(admin, agencyId, email);
  });
  afterAll(async () => {
    await removeUser(admin, email);
    if (agencyId) await admin.from("agencies").delete().eq("id", agencyId);
  });

  it("only the service role may publish", async () => {
    for (const client of [member.client, anon]) {
      const { error } = await client.rpc("fee_agreement_publish", { p_clauses: CLAUSES, p_terms: TERMS });
      expect(error?.code).toBe("42501");
    }
  });

  it("only the service role may read it through the API", async () => {
    for (const client of [member.client, anon]) expect((await client.rpc("fee_agreement_current")).error?.code).toBe("42501");
    const { data, error } = await admin.rpc("fee_agreement_current");
    expect(error).toBeNull();
    expect(data === null || (typeof data === "object" && "sha256" in (data as object))).toBe(true);
  });

  it("the service role's publish still checks the clauses (nothing is stored)", async () => {
    const before = (await admin.rpc("fee_agreement_current")).data;
    expect((await admin.rpc("fee_agreement_publish", { p_clauses: CLAUSES.slice(0, 6), p_terms: TERMS })).error?.code).toBe("22023");
    expect((await admin.rpc("fee_agreement_current")).data).toEqual(before);
  });
});

import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { localAdmin, ok, removeUser, signedInMember } from "./db";

// Broker P0 Task 9: one brand per copy, read by anyone (the sign-in page has no session), set by the platform only.
const admin = localAdmin();
const anon = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const email = "int-broker-brand@example.com";
let agencyId = 0;
let member: Awaited<ReturnType<typeof signedInMember>>;

const setBrand = (name: string | null, logo: string | null, supportEmail: string | null, phone: string | null) =>
  admin.rpc("platform_brand_set", { p_name: name, p_logo_url: logo, p_support_email: supportEmail, p_support_phone: phone } as never);

describe("platform brand", () => {
  beforeAll(async () => {
    await removeUser(admin, email);
    agencyId = ok(await admin.from("agencies").insert({ name: "int-broker-brand" }).select("id").single(), "make the agency").id;
    member = await signedInMember(admin, agencyId, email);
  });
  afterAll(async () => {
    await setBrand(null, null, null, null); // the other suites expect the fallback
    await removeUser(admin, email);
    if (agencyId) await admin.from("agencies").delete().eq("id", agencyId);
  });

  it("anyone can read the brand", async () => {
    expect((await setBrand("Acme Funding", "https://cdn.example.com/logo.png", "help@acme.example", "+15551234567")).error).toBeNull();
    const { data, error } = await anon.rpc("platform_brand" as never);
    expect(error).toBeNull();
    expect(data).toEqual([{ name: "Acme Funding", logo_url: "https://cdn.example.com/logo.png", support_email: "help@acme.example", support_phone: "+15551234567" }]);
  });

  it("members cannot set the brand", async () => {
    const { error } = await member.client.rpc("platform_brand_set", { p_name: "Mine", p_logo_url: null, p_support_email: null, p_support_phone: null } as never);
    expect(error?.code).toBe("42501");
    const { error: anonError } = await anon.rpc("platform_brand_set", { p_name: "Mine", p_logo_url: null, p_support_email: null, p_support_phone: null } as never);
    expect(anonError?.code).toBe("42501");
  });

  it("refuses a logo that is not https", async () => {
    expect((await setBrand("Acme", "http://x/logo.png", null, null)).error?.code).toBe("23514");
  });

  it("refuses a bad support phone", async () => {
    expect((await setBrand("Acme", null, null, "555-1234")).error?.code).toBe("23514");
    expect((await setBrand("Acme", null, null, "+15551234567")).error).toBeNull();
  });

  it("refuses an empty or overlong name and a bad support email", async () => {
    expect((await setBrand("", null, null, null)).error?.code).toBe("23514");
    expect((await setBrand("x".repeat(81), null, null, null)).error?.code).toBe("23514");
    expect((await setBrand("Acme", null, "not an email", null)).error?.code).toBe("23514");
  });

  it("a public brand bucket that API roles cannot write", async () => {
    const bucket = ok(await admin.storage.getBucket("brand"), "read the bucket");
    expect(bucket.public).toBe(true);
    for (const client of [anon, member.client]) {
      const upload = await client.storage.from("brand").upload("logo.png", new Blob(["x"]), { contentType: "image/png" });
      expect(upload.error).not.toBeNull();
    }
  });
});

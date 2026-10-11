// Task 25 fix round 1, M3: making the client's link is serialized per deal. Several members' calls at once on a deal with no open link,
// each with its own token (publishing an offer, asking for a stip), leave the deal with one open link, made by exactly one of the calls,
// and every request on it. An owner signed in with TOTP calls the functions as the app does; the fixtures are written with the service role.
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Database } from "@/lib/database.types";
import { newLinkToken } from "@/lib/proposals/token";
import { scopedDb } from "@/lib/sync/scoped-db";
import { linkView, resolveDocumentLink } from "@/lib/vault/link";
import { Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const ownerEmail = `offers-owner-${stamp}@example.test`;
const CALLS = 6;
let fx: Fixture;
let clientId = 0;
let owner: SupabaseClient<Database>;

// a deal of a new contact, with a submission at Offer to a lender of the client
async function deal(name: string) {
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: name }).select("id").single(), "make a contact");
  const pipeline = ok(await admin.from("pipelines").select("id").eq("client_id", clientId).maybeSingle(), "find the pipeline");
  const stage = ok(await admin.from("pipeline_stages").select("id").eq("pipeline_id", pipeline.id).limit(1).single(), "find a stage");
  const lender = ok(await admin.from("lenders").select("id").eq("client_id", clientId).limit(1).single(), "find the lender");
  const opportunity = ok(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contact.id, name }).select("id").single(),
    "make a deal",
  );
  const submission = ok(
    await admin
      .from("submissions")
      .insert({ client_id: clientId, opportunity_id: opportunity.id, lender_id: lender.id, product: "Term loan", authorization_ids: [], status: "offer", submitted_at: new Date().toISOString() })
      .select("id")
      .single(),
    "record a submission",
  );
  return { id: opportunity.id, submission: submission.id };
}

const openLinks = async (dealId: number) =>
  ok(await admin.from("document_links").select("id").eq("opportunity_id", dealId).is("revoked_at", null).gt("expires_at", new Date().toISOString()), "read the links");
const expires = () => new Date(Date.now() + 14 * 86_400_000).toISOString();

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Offer Bakery ${stamp}`, { connect: false })).id;
  // made after the plans migration, so the launch backfill did not make it an own account: mark it as one (plans Task 8, PE1)
  ok(await admin.from("client_plans").upsert({ client_id: clientId, internal: true }, { onConflict: "client_id" }).select("client_id"), "mark an own account");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "decisions_in", name: "Decisions In" }).select("id"), "make a stage");
  ok(await admin.from("lenders").insert({ client_id: clientId, name: "Example Capital (Demo)", class: "term", status: "active" }).select("id"), "add a lender");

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

test("offers published at once on a deal with no open link make one link, and every offer is on it", async () => {
  const { id, submission } = await deal("Robin");
  const offers = ok(
    await admin
      .from("offers")
      .insert(Array.from({ length: CALLS }, (_, i) => ({ client_id: clientId, submission_id: submission, opportunity_id: id, amount_cents: 1_000_000 + i })))
      .select("id"),
    "record the offers",
  );
  const results = await Promise.all(
    offers.map((offer) =>
      owner.rpc("offer_publish", {
        p_offer_id: offer.id,
        p_disclosure_document_id: null as unknown as number,
        p_no_disclosure_reason: "small_provider",
        p_token_hash: newLinkToken().hash,
        p_expires_at: expires(),
      }),
    ),
  );
  expect(results.map((r) => r.error)).toEqual(offers.map(() => null));
  expect(results.filter((r) => r.data === true)).toHaveLength(1); // exactly one call made the link
  const links = await openLinks(id);
  expect(links).toHaveLength(1);
  const requests = ok(await admin.from("document_requests").select("link_id, kind").eq("client_id", clientId).eq("kind", "offer").in("offer_id", offers.map((o) => o.id)), "read the requests");
  expect(requests.map((r) => r.link_id)).toEqual(offers.map(() => links[0]!.id));
});

test("stips asked at once on a deal with no open link make one link, with one reminder counting them all", async () => {
  const { id, submission } = await deal("Sam");
  const stips = ok(
    await admin
      .from("submission_stips")
      .insert(Array.from({ length: CALLS }, (_, i) => ({ client_id: clientId, submission_id: submission, title: `Condition ${i + 1}` })))
      .select("id"),
    "record the stips",
  );
  const due = expires();
  const results = await Promise.all(stips.map((stip) => owner.rpc("stip_ask_client", { p_stip_id: stip.id, p_token_hash: newLinkToken().hash, p_expires_at: expires(), p_due_at: due })));
  expect(results.map((r) => r.error)).toEqual(stips.map(() => null));
  expect(results.filter((r) => r.data === true)).toHaveLength(1);
  const links = await openLinks(id);
  expect(links).toHaveLength(1);
  const link = ok(await admin.from("document_links").select("reminder_task_id").eq("id", links[0]!.id).single(), "read the link");
  const reminder = ok(await admin.from("tasks").select("title").eq("id", link.reminder_task_id!).single(), "read the reminder");
  expect(reminder.title).toBe(`Documents still missing: ${CALLS} of ${CALLS}`);
});

// Final review M1: a link sees only its own contact's offers. Once the deal belongs to another contact, the old contact's link shows no
// offer (the page's read, through PostgREST) and chooses none, with the answer an offer that does not exist gets (no oracle).
test("a link shows and chooses no offer once its deal belongs to another contact", async () => {
  const { id, submission } = await deal("Kim");
  const offer = ok(
    await admin.from("offers").insert({ client_id: clientId, submission_id: submission, opportunity_id: id, amount_cents: 2_000_000 }).select("id").single(),
    "record the offer",
  );
  const { token, hash } = newLinkToken();
  const published = await owner.rpc("offer_publish", {
    p_offer_id: offer.id,
    p_disclosure_document_id: null as unknown as number,
    p_no_disclosure_reason: "small_provider",
    p_token_hash: hash,
    p_expires_at: expires(),
  });
  expect(published.error).toBeNull();
  const link = (await resolveDocumentLink(admin, token))!;
  expect((await linkView(scopedDb(admin, clientId), link)).offers.map((o) => o.id)).toEqual([offer.id]);

  const other = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Lee" }).select("id").single(), "make another contact");
  ok(await admin.from("opportunities").update({ contact_id: other.id }).eq("id", id).select("id"), "give the deal to another contact");
  expect((await linkView(scopedDb(admin, clientId), link)).offers).toEqual([]);
  const choose = (offerId: number) =>
    admin.rpc("link_offer_choice", { p_client_id: clientId, p_token_hash: hash, p_offer_id: offerId, p_choice: "accepted", p_user_agent: "Integration" });
  const [chosen, missing] = [await choose(offer.id), await choose(999_999_999)];
  expect([chosen.error?.code, chosen.error?.message]).toEqual(["22023", "offer not found"]);
  expect(chosen.error?.message).toBe(missing.error?.message);
  expect(ok(await admin.from("offers").select("client_choice").eq("id", offer.id).single(), "read the offer").client_choice).toBeNull();
});

// Ruling PL17: the link follows the client's lender hub. On Starter with no add-on the link lists no offer and the choice is refused with
// PL001; with the add-on the offer is back; as an own account (this file's setting, restored at the end) the client chooses it.
test("without the lender hub the link lists no offer and refuses the choice; the add-on or an own account brings it back", async () => {
  const { id, submission } = await deal("Pat");
  const offer = ok(
    await admin.from("offers").insert({ client_id: clientId, submission_id: submission, opportunity_id: id, amount_cents: 3_000_000 }).select("id").single(),
    "record the offer",
  );
  const { token, hash } = newLinkToken();
  const published = await owner.rpc("offer_publish", {
    p_offer_id: offer.id,
    p_disclosure_document_id: null as unknown as number,
    p_no_disclosure_reason: "small_provider",
    p_token_hash: hash,
    p_expires_at: expires(),
  });
  expect(published.error).toBeNull();
  const link = (await resolveDocumentLink(admin, token))!;
  const plan = async (row: { plan_key: "starter" | null; addons: string[]; internal: boolean }) =>
    ok(await admin.from("client_plans").upsert({ client_id: clientId, ...row }, { onConflict: "client_id" }).select("client_id"), "change the plan");
  const listed = async () => (await linkView(scopedDb(admin, clientId), link)).offers.map((o) => o.id);
  const choose = () => admin.rpc("link_offer_choice", { p_client_id: clientId, p_token_hash: hash, p_offer_id: offer.id, p_choice: "accepted", p_user_agent: "Integration" });
  try {
    await plan({ plan_key: "starter", addons: [], internal: false });
    expect(await listed()).toEqual([]);
    expect((await choose()).error?.code).toBe("PL001");
    expect(ok(await admin.from("offers").select("client_choice").eq("id", offer.id).single(), "read the offer").client_choice).toBeNull();
    await plan({ plan_key: "starter", addons: ["lender_hub"], internal: false });
    expect(await listed()).toEqual([offer.id]);
  } finally {
    await plan({ plan_key: null, addons: [], internal: true });
  }
  expect(await listed()).toEqual([offer.id]);
  expect((await choose()).error).toBeNull();
  expect(ok(await admin.from("offers").select("client_choice").eq("id", offer.id).single(), "read the offer").client_choice).toBe("accepted");
});

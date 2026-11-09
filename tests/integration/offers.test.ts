// Task 25 fix round 1, M3: making the client's link is serialized per deal. Several members' calls at once on a deal with no open link,
// each with its own token (publishing an offer, asking for a stip), leave the deal with one open link, made by exactly one of the calls,
// and every request on it. An owner signed in with TOTP calls the functions as the app does; the fixtures are written with the service role.
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Database } from "@/lib/database.types";
import { newLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAnonSupabase } from "@/lib/supabase/anon";
import { scopedDb } from "@/lib/sync/scoped-db";
import { issueDocumentLink, linkView, resolveDocumentLink } from "@/lib/vault/link";
import { Fixture, localAdmin, ok, removeUser, signedInMember, superuserExec } from "./db";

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
  await fx.ownAccount(clientId);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "decisions_in", name: "Decisions In" }).select("id"), "make a stage");
  ok(await admin.from("lenders").insert({ client_id: clientId, name: "Example Capital (Demo)", class: "term", status: "active" }).select("id"), "add a lender");

  owner = (await signedInMember(admin, fx.agencyId, ownerEmail)).client;
});

afterAll(async () => {
  await removeUser(admin, ownerEmail);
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
        p_no_disclosure_reason: null as unknown as string,
        p_expires_at: expires(),
      }),
    ),
  );
  expect(results.map((r) => r.error)).toEqual(offers.map(() => null));
  expect(results.filter((r) => r.data !== null)).toHaveLength(1); // exactly one call made the link (and got its id)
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
  const results = await Promise.all(stips.map((stip) => owner.rpc("stip_ask_client", { p_stip_id: stip.id, p_expires_at: expires(), p_due_at: due })));
  expect(results.map((r) => r.error)).toEqual(stips.map(() => null));
  expect(results.filter((r) => r.data !== null)).toHaveLength(1);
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
  const published = await owner.rpc("offer_publish", {
    p_offer_id: offer.id,
    p_disclosure_document_id: null as unknown as number,
    p_no_disclosure_reason: null as unknown as string,
    p_expires_at: expires(),
  });
  expect(published.error).toBeNull();
  const token = (await issueDocumentLink(scopedDb(admin, clientId), published.data!, expires()))!.slice(3); // the server issues it (EN153)
  const hash = tokenHash(token);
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

// C445 (Task F1-2f, funding spec §13.2, §13.5, §17.6 R5): the link's offer read carries F1-2b's figures as the lender states them, read from
// the offer's own columns (for F1-10's cards); the offer's basis amount and any commission never reach the link
test("C445: the link's offers carry the lender's stated figures: fees, payoff, the term as stated, factor, APR with its basis, holdback", async () => {
  const { id, submission } = await deal("Fay");
  const offer = ok(
    await admin
      .from("offers")
      .insert({
        client_id: clientId,
        submission_id: submission,
        opportunity_id: id,
        amount_cents: 2_000_000,
        basis_amount_cents: 2_345_600,
        lender_fees_cents: 150_000,
        payoff_cents: 900_000,
        term_text: "140 business days",
        factor_rate: 1.35,
        apr_bp: 4_550,
        apr_basis: "stated",
        holdback_bp: 1_250,
      })
      .select("id")
      .single(),
    "record the offer",
  );
  const published = await owner.rpc("offer_publish", {
    p_offer_id: offer.id,
    p_disclosure_document_id: null as unknown as number,
    p_no_disclosure_reason: null as unknown as string,
    p_expires_at: expires(),
  });
  expect(published.error).toBeNull();
  const token = (await issueDocumentLink(scopedDb(admin, clientId), published.data!, expires()))!.slice(3);
  const offers = (await linkView(scopedDb(admin, clientId), (await resolveDocumentLink(admin, token))!)).offers;
  expect(offers.map((o) => [o.id, o.stated])).toEqual([
    [offer.id, { lenderFeesCents: 150_000, payoffCents: 900_000, termText: "140 business days", factorRate: 1.35, aprBp: 4_550, aprBasis: "stated", holdbackBp: 1_250 }],
  ]);
  expect(JSON.stringify(offers)).not.toMatch(/2345600|23,456|basis_amount|commission/i);
});

// Ruling PL17: the link follows the client's lender hub. On Starter with no add-on the link lists no offer and the choice is refused with
// PL001; with the add-on the offer is back; as an own account (this file's setting, restored at the end) the client chooses it.
test("without the lender hub the link lists no offer and refuses the choice; the add-on or an own account brings it back", async () => {
  const { id, submission } = await deal("Pat");
  const offer = ok(
    await admin.from("offers").insert({ client_id: clientId, submission_id: submission, opportunity_id: id, amount_cents: 3_000_000 }).select("id").single(),
    "record the offer",
  );
  const published = await owner.rpc("offer_publish", {
    p_offer_id: offer.id,
    p_disclosure_document_id: null as unknown as number,
    p_no_disclosure_reason: null as unknown as string,
    p_expires_at: expires(),
  });
  expect(published.error).toBeNull();
  const token = (await issueDocumentLink(scopedDb(admin, clientId), published.data!, expires()))!.slice(3); // the server issues it (EN153)
  const hash = tokenHash(token);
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

// Task 84c (Ruling EN153): only the server issues a link's token. A member makes each kind of link with their own session, as the app does;
// no hash the member chooses is ever stored (through any function or the table), and the link resolves only once the service role issued it.
test("a document, offer or stip link resolves only with the token the server issued, never with one the member chose", async () => {
  const forOffer = await deal("Dana");
  const forStip = await deal("Drew");
  const offer = ok(
    await admin.from("offers").insert({ client_id: clientId, submission_id: forOffer.submission, opportunity_id: forOffer.id, amount_cents: 1_500_000 }).select("id").single(),
    "record the offer",
  );
  const stip = ok(await admin.from("submission_stips").insert({ client_id: clientId, submission_id: forStip.submission, title: "Voided check" }).select("id").single(), "record the stip");
  const contact = ok(await admin.from("opportunities").select("contact_id").eq("id", forOffer.id).single(), "read the contact").contact_id!;
  const made = [
    await owner.rpc("document_link_create", {
      p_client_id: clientId,
      p_contact_id: contact,
      p_opportunity_id: null as unknown as number,
      p_expires_at: expires(),
      p_items: [{ kind: "document", title: "Bank statements", class: "bank_statement" }],
      p_due_at: expires(),
    }),
    await owner.rpc("offer_publish", { p_offer_id: offer.id, p_disclosure_document_id: null as unknown as number, p_no_disclosure_reason: null as unknown as string, p_expires_at: expires() }),
    await owner.rpc("stip_ask_client", { p_stip_id: stip.id, p_expires_at: expires(), p_due_at: expires() }),
  ];
  expect(made.map((r) => r.error)).toEqual([null, null, null]);
  for (const { data } of made) {
    const linkId = data as number;
    expect(typeof linkId).toBe("number");
    const mine = newLinkToken();
    const issued = await owner.rpc("document_link_issue_token" as never, { p_client_id: clientId, p_link_id: linkId, p_token_hash: mine.hash, p_expires_at: expires() } as never);
    expect(issued.error?.code).toBe("42501");
    const written = await owner.from("document_links").update({ token_hash: mine.hash }).eq("id", linkId).select("id");
    expect(written.error?.code).toBe("42501");
    expect(await resolveDocumentLink(admin, mine.token)).toBeNull();

    const path = await issueDocumentLink(scopedDb(admin, clientId), linkId, expires());
    expect(path).toMatch(/^\/d\/[A-Za-z0-9_-]{43}$/);
    expect((await resolveDocumentLink(admin, path!.slice(3)))?.linkId).toBe(linkId);
  }
});

// EN154: a link the server has not issued is never the deal's open link (no later offer or stip lands on it), and a link whose token the
// server could not issue is turned off.
test("an unissued link is never reused, a failed issue turns the link off, and an issued link is the deal's open link", async () => {
  const { id, submission } = await deal("Eli");
  const offer = ok(await admin.from("offers").insert({ client_id: clientId, submission_id: submission, opportunity_id: id, amount_cents: 1_700_000 }).select("id").single(), "record the offer");
  const stips = ok(
    await admin.from("submission_stips").insert([1, 2].map((n) => ({ client_id: clientId, submission_id: submission, title: `Eli condition ${n}` }))).select("id"),
    "record the stips",
  );
  const published = await owner.rpc("offer_publish", { p_offer_id: offer.id, p_disclosure_document_id: null as unknown as number, p_no_disclosure_reason: null as unknown as string, p_expires_at: expires() });
  expect(published.error).toBeNull();
  const offerLink = published.data!;
  // its maker's minute is over (within it, calls at the same moment share the link: M3); the guard keeps created_at, so triggers off
  superuserExec(
    `do $$ begin set local session_replication_role = replica; update public.document_links set created_at = now() - interval '2 minutes' where id = ${offerLink}; end $$`,
  );

  const asked = await owner.rpc("stip_ask_client", { p_stip_id: stips[0]!.id, p_expires_at: expires(), p_due_at: expires() });
  expect(asked.error).toBeNull();
  expect(asked.data).not.toBeNull();
  expect(asked.data).not.toBe(offerLink); // the offer's link was never issued
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await issueDocumentLink(scopedDb(admin, clientId), asked.data!, new Date(Date.now() - 60_000).toISOString())).toBeNull(); // the issue fails
  const off = ok(await admin.from("document_links").select("revoked_at, issued_at").eq("id", asked.data!).single(), "read the link");
  expect([off.revoked_at !== null, off.issued_at]).toEqual([true, null]);

  expect(await issueDocumentLink(scopedDb(admin, clientId), offerLink, expires())).toMatch(/^\/d\//);
  const again = await owner.rpc("stip_ask_client", { p_stip_id: stips[1]!.id, p_expires_at: expires(), p_due_at: expires() });
  expect([again.error, again.data]).toEqual([null, null]);
  const request = ok(await admin.from("document_requests").select("link_id").eq("stip_id", stips[1]!.id).single(), "read the request");
  expect(request.link_id).toBe(offerLink);
});

// EN154: a proposal link (/p/) opens only with the token the server issued; a hash the owner writes is never one they know.
test("a proposal link resolves only with the token the server issued, never with one the owner chose", async () => {
  const { id } = await deal("Quinn");
  const proposal = ok(await admin.from("proposals").insert({ client_id: clientId, opportunity_id: id }).select("id").single(), "make a proposal");
  const validUntil = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const sent = await owner.rpc("proposal_send", { p_proposal_id: proposal.id, p_content: { mode: "proposal" }, p_valid_until: validUntil });
  expect(sent.error).toBeNull();
  expect(sent.data).toMatchObject({ new_link: true });
  const view = async (token: string) => (await createAnonSupabase().rpc("proposal_view", { p_token: token, p_record: false })).data;

  const mine = newLinkToken();
  expect((await owner.from("proposals").update({ link_token_hash: mine.hash }).eq("id", proposal.id).select("id")).error).toBeNull();
  const issued = await owner.rpc("proposal_issue_token" as never, { p_client_id: clientId, p_proposal_id: proposal.id, p_token_hash: mine.hash } as never);
  expect(issued.error?.code).toBe("42501");
  expect(await view(mine.token)).toBeNull();

  const server = newLinkToken();
  expect((await scopedDb(admin, clientId).rpc("proposal_issue_token", { p_proposal_id: proposal.id, p_token_hash: server.hash })).error).toBeNull();
  expect(await view(server.token)).not.toBeNull();
});

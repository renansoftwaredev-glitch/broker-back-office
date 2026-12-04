// Broker P1 Task 7 (spec 6.2 step 3): what a member reads of an agent's file, through their own session and row-level security. Funding
// HQ's "Sent by agents" lists the file with the agent and what it misses; the board card says "from <agent>".
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { type CardRow, toBoardCard } from "@/lib/pipelines/cards";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let owner: Member;
let clientId = 0;
let pipeline = 0;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `HQ Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  owner = await fx.owner();
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "HQ Funding", p_kind: "funding" }), "start the program");
  pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application", position: 0, kind: "open" }).select("id").single(), "a stage").id;
  const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: "Lakeshore", p_kind: "iso", p_person_name: "Lake Agent", p_email: `lake-${stamp}@example.test` }), "add") as { partner_id: number; user_id: number };
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Dana", last_name: "Copperline", email: `dana-${stamp}@example.test` }).select("id").single(), "a contact").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contact, name: "Copperline Bakery" }).select("id").single(), "a deal").id;
  ok(await admin.from("referrals").insert({ client_id: clientId, partner_id: made.partner_id, partner_user_id: made.user_id, source: "form", contact_id: contact, opportunity_id: deal,
    first_name: "Dana", last_name: "Copperline", business_name: "Copperline Bakery", purpose: "Equipment", outcome: "created", consent_version: "v2", consent_sha256: "a".repeat(64) }).select("id"), "a referral");
  ok(await admin.from("document_links").insert({ client_id: clientId, contact_id: contact, opportunity_id: deal, token_hash: `\\x${"b".repeat(64)}`, expires_at: new Date(Date.now() + 86_400_000).toISOString(), source: "partner" }).select("id").single(), "a link");
  const link = ok(await admin.from("document_links").select("id").eq("opportunity_id", deal).single(), "read the link").id;
  ok(await admin.from("document_requests").insert({ client_id: clientId, link_id: link, kind: "document", position: 1, title: "Business bank statements", class: "bank_statement" }).select("id"), "a request");
});

afterAll(async () => {
  await fx?.cleanup();
});

test("Sent by agents: the file, its agent and what it misses", async () => {
  const files = ok(await owner.client.rpc("agent_files_new", { p_client_id: clientId }), "read Sent by agents");
  expect(files).toEqual([expect.objectContaining({ deal_name: "Copperline Bakery", partner_name: "Lakeshore", missing: ["Business bank statements"] })]);
});

test("the board card says from the agent", async () => {
  const rows = ok(await owner.client.rpc("pipeline_board_cards", { p_client_id: clientId, p_pipeline_id: pipeline }), "read the board") as CardRow[];
  const card = toBoardCard(rows[0]!, new Map(), Date.now());
  expect(card.partner).toBe("Lakeshore");
});

// Task FX-0, C399 (funding inventory §5 item 11): Funding HQ reads every file of a busy client, the newest too. The read was one PostgREST
// call under its 1,000-row cap, ordered oldest first, so a client with 1,001 open files lost its newest one from every tile and the stuck
// list. An owner signed in with TOTP reads as the page does (fundingFiles); the 1,001 deals are written with the service role.
import { afterAll, beforeAll, expect, test } from "vitest";
import { fundingFiles } from "@/lib/data/lenders";
import { Fixture, localAdmin, ok, type Member } from "./db";

const admin = localAdmin();
const FILES = 1001;
let fx: Fixture;
let clientId = 0;
let owner: Member;
let newest = 0;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Busy Funding ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  const stage = ok(
    await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "docs_needed", name: "Docs Needed", position: 1, kind: "open" }).select("id").single(),
    "make a stage",
  );
  const deals = ok(
    await admin
      .from("opportunities")
      .insert(Array.from({ length: FILES }, (_, i) => ({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, name: `File ${i + 1}` })))
      .select("id"),
    "make the deals",
  );
  newest = Math.max(...deals.map((d) => d.id));
  owner = await fx.member("owner");
}, 120_000);

afterAll(async () => {
  await fx?.cleanup();
});

test("1,001 open files are all read, the newest among them", async () => {
  const files = await fundingFiles(owner.client, clientId, "2026-01-01", "2026-10-31");
  expect(files).toHaveLength(FILES);
  expect(new Set(files.map((f) => f.opportunity_id)).size).toBe(FILES); // pages never overlap: ordered by the deal's id
  expect(files.map((f) => f.opportunity_id)).toContain(newest);
});

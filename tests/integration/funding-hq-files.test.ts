// Task FX-0, C399 (funding inventory §5 item 11): Funding HQ reads every file of a busy client, the newest too. The read was one PostgREST
// call under its 1,000-row cap, ordered oldest first, so a client with 1,001 open files lost its newest one from every tile and the stuck
// list. An owner signed in with TOTP reads as the page does (fundingFiles); the deals are written with the service role.
// Fix round 1 (M4): the pages are read by the deal id after the last one read, so a file that enters or leaves the files between two pages
// makes no other file missed or counted twice (offset pages shift by one).
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { fundingFiles } from "@/lib/data/lenders";
import type { Database } from "@/lib/database.types";
import { Fixture, localAdmin, ok, type Member, superuserExec } from "./db";

const admin = localAdmin();
const FILES = 1001;
let fx: Fixture;
let clientId = 0;
let owner: Member;
let ids: number[] = [];
let closed = 0;
let stages = { open: 0, lost: 0 };

// The owner's client, with `sql` run as the superuser just before the second page is asked for.
function changingBetweenPages(client: SupabaseClient<Database>, sql: string): SupabaseClient<Database> {
  let pages = 0;
  const rpc = (client as unknown as { rpc: (...args: unknown[]) => unknown }).rpc.bind(client);
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== "rpc") return Reflect.get(target, prop, receiver);
      return (...args: unknown[]) => {
        if (pages++ === 1) superuserExec(sql);
        return rpc(...args);
      };
    },
  });
}
const moveTo = (stage: number, status: "open" | "lost", deal: number) =>
  `update public.opportunities set stage_id = ${stage}, status = '${status}', closed_at = ${status === "lost" ? "now()" : "null"} where id = ${deal} returning id`;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Busy Funding ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  const made = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: clientId, pipeline_id: pipeline.id, key: "docs_needed", name: "Docs Needed", position: 1, kind: "open" },
        { client_id: clientId, pipeline_id: pipeline.id, key: "lost", name: "Not funded", position: 2, kind: "lost" },
      ])
      .select("id, kind"),
    "make the stages",
  );
  stages = { open: made.find((s) => s.kind === "open")!.id, lost: made.find((s) => s.kind === "lost")!.id };
  // a closed deal older than every open file: no file of Funding HQ until it opens again
  closed = ok(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stages.lost, status: "lost", name: "Closed early" }).select("id").single(),
    "make the closed deal",
  ).id;
  const deals = ok(
    await admin
      .from("opportunities")
      .insert(Array.from({ length: FILES }, (_, i) => ({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stages.open, name: `File ${i + 1}` })))
      .select("id"),
    "make the deals",
  );
  ids = deals.map((d) => d.id).sort((a, b) => a - b);
  owner = await fx.member("owner");
}, 120_000);

afterAll(async () => {
  await fx?.cleanup();
});

test("1,001 open files are all read, the newest among them", async () => {
  const files = await fundingFiles(owner.client, clientId, "2026-01-01", "2026-10-31");
  expect(files).toHaveLength(FILES);
  expect(new Set(files.map((f) => f.opportunity_id)).size).toBe(FILES); // pages never overlap: ordered by the deal's id
  expect(files.map((f) => f.opportunity_id)).toContain(ids.at(-1));
});

test("fix round 1, M4: a file that leaves the files between two pages makes none of the others missed", async () => {
  const files = await fundingFiles(changingBetweenPages(owner.client, moveTo(stages.lost, "lost", ids[0]!)), clientId, "2026-01-01", "2026-10-31");
  superuserExec(moveTo(stages.open, "open", ids[0]!));
  expect(files.map((f) => f.opportunity_id)).toEqual(ids); // the first was read before it left; the newest is still read
});

test("fix round 1, M4: a file that joins the files between two pages makes none counted twice", async () => {
  const files = await fundingFiles(changingBetweenPages(owner.client, moveTo(stages.open, "open", closed)), clientId, "2026-01-01", "2026-10-31");
  superuserExec(moveTo(stages.lost, "lost", closed));
  const read = files.map((f) => f.opportunity_id);
  expect(new Set(read).size).toBe(read.length);
  expect(read).toEqual(expect.arrayContaining(ids));
});

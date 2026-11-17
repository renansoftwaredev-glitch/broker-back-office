// Grant writer Phase 4 Task 3 (spec §5.1, §6.3; contract §5, §9) against the local Supabase: npm run seed:grant-writer, run twice into a
// funding client of its own, leaves one current input per fixture application (each at strategy_approval on a test grant), and the refs
// the database walked from each stored packet are exactly refsOf of its fixture (private.grant_writer_refs_of against refs.ts).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import { clientArg, writerFixtures } from "../../../scripts/seed-grant-writer";
import { Fixture, localAdmin, ok, superuserQuery } from "../db";

const admin = localAdmin();
const fixtures = writerFixtures();
let fx: Fixture;
let clientId = 0;

const seed = () =>
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], {
    encoding: "utf8", stdio: "pipe", timeout: 240_000,
  });
// the canonical JSON of grant_json_canonical: keys sorted, no spaces
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
  : JSON.stringify(v);
// refsOf as the rows grant_writer_refs holds (the text cut to 4,000 characters for the source picker)
const expected = (input: Parameters<typeof refsOf>[0]) =>
  refsOf(input).map((r) => ({ ref_key: r.key, kind: r.kind, claim_type: r.claimType, label: r.label, text: Array.from(r.text).slice(0, 4000).join(""),
                               text_hash: r.textHash, usable_for: r.usableFor }));

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant writer seed ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
});
afterAll(async () => {
  await fx?.cleanup();
});

it("takes no argument or --client and a client id, nothing else", () => {
  expect(clientArg([])).toBeNull();
  expect(clientArg(["--client", "42"])).toBe(42);
  for (const args of [["42"], ["--client"], ["--client", "0"], ["--client", "4; drop table clients"], ["--client", "1", "--client", "2"]])
    expect(() => clientArg(args), args.join(" ")).toThrow("Usage");
});

it("seeding twice leaves one current input per fixture application, each at strategy_approval on a test grant", { timeout: 600_000 }, async () => {
  seed();
  seed();
  const apps = ok(await admin.from("grant_applications").select("id, stage, eligibility_decision, grant_opportunities!inner(source_id, data_origin, title)")
    .eq("client_id", clientId).order("id"), "read the applications");
  expect(apps.map((a) => a.grant_opportunities.source_id).sort()).toEqual(fixtures.map((f) => `fixture-writer-${f.name}`).sort());
  for (const a of apps) {
    expect(a).toMatchObject({ stage: "strategy_approval", eligibility_decision: "eligible", grant_opportunities: { data_origin: "fixture" } });
    expect(a.grant_opportunities.title.startsWith("TEST DATA: ")).toBe(true);
  }
  const inputs = ok(await admin.from("grant_writer_inputs").select("id, application_id, origin, data_origin, superseded_at, superseded_by")
    .eq("client_id", clientId).order("id"), "read the inputs");
  expect(inputs).toHaveLength(2 * fixtures.length);
  for (const a of apps) {
    const [first, second] = inputs.filter((i) => i.application_id === a.id);
    expect(first).toMatchObject({ origin: "fixture", data_origin: "fixture", superseded_by: second!.id });
    expect(first!.superseded_at).not.toBeNull();
    expect(second).toMatchObject({ origin: "fixture", data_origin: "fixture", superseded_at: null, superseded_by: null });
  }
});

it("every current input holds its fixture, hashed as canonical JSON, with exactly refsOf's refs", async () => {
  const apps = ok(await admin.from("grant_applications").select("id, grant_opportunities!inner(source_id)").eq("client_id", clientId), "read the applications");
  for (const { name, input } of fixtures) {
    const app = apps.find((a) => a.grant_opportunities.source_id === `fixture-writer-${name}`)!;
    const row = ok(await admin.from("grant_writer_inputs").select("id, packet, packet_hash, ai_scope, ai_rule, ai_rule_id").eq("application_id", app.id)
      .is("superseded_at", null).single(), `read ${name}'s input`);
    expect(row.packet, name).toEqual(input);
    expect(row.packet_hash, name).toBe(createHash("sha256").update(canonical(input), "utf8").digest("hex"));
    expect(row, name).toMatchObject({ ai_scope: input.packet.aiUse.scope, ai_rule: input.packet.aiUse.rule, ai_rule_id: input.packet.aiUse.ruleId });
    const refs = ok(await admin.from("grant_writer_refs").select("ref_key, kind, claim_type, label, text, text_hash, usable_for").eq("input_id", row.id).order("id"),
      `read ${name}'s refs`);
    expect(refs, name).toEqual(expected(input));
  }
});

it("the walk names every document kind as refsOf does", () => {
  const { input } = fixtures[0]!;
  const documents = GRANT_DOC_KINDS.map((kind, i) => ({ id: -900 - i, kind, pages: null, docDate: i % 2 ? "2026-01-01" : null, validUntil: null }));
  const withDocs = { ...input, packet: { ...input.packet, client: { ...input.packet.client, documents, ownPastApplications: [] } } };
  // a document ref reads only the document lists, so the walk is given those alone (the whole packet would pass the command-line limit)
  const walked = superuserQuery(`select ref_key, kind, claim_type, label, text, text_hash, usable_for
    from private.grant_writer_refs_of('${JSON.stringify({ packet: { client: { documents } } })}'::jsonb) where kind = 'document'`);
  expect(walked).toEqual(expected(withDocs).filter((r) => r.kind === "document"));
});

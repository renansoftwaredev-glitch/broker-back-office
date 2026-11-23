// Phase 3 Task 48a (gate-3d-review.md I-1, M-2): the platform owner's Watched pages form and its Stop watching and Watch again buttons on
// Sources. The database decides who may (GR030) and which page (GR042, and 22023 for a public grant); the actions say each refusal in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addWatchedPage, setWatchedPage } from "@/lib/actions/grants";
import { failure, fake } from "./fake-supabase";

const PAGE = { client_id: 7, source_key: "city_grants", url: "https://www.city.example.gov/grants/small-business", opportunity_id: 12 };
const RETIRED = "This program is retired, so its page is no longer watched.";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
});

test("addWatchedPage: a program's page names its grant; a list of programs names none", async () => {
  fake.ok("rpc.grant_watched_page_add", 4);
  expect(await addWatchedPage(PAGE)).toEqual({ ok: true, data: { id: 4 } });
  expect(fake.one("rpc.grant_watched_page_add").payload).toEqual({ p: { source_key: "city_grants", url: PAGE.url, opportunity_id: 12 } });
  fake.reset();
  fake.allModulesOn(7);
  fake.ok("rpc.grant_watched_page_add", 5);
  await addWatchedPage({ ...PAGE, opportunity_id: null });
  expect(fake.one("rpc.grant_watched_page_add").payload).toEqual({ p: { source_key: "city_grants", url: PAGE.url } });
});

test("addWatchedPage: an address that is not https and a program left out are field errors, before any call", async () => {
  expect(await addWatchedPage({ ...PAGE, url: "http://www.city.example.gov/x" })).toMatchObject({ ok: false, fieldErrors: { url: expect.stringContaining("https://") } });
  expect(await addWatchedPage({ ...PAGE, opportunity_id: 0 })).toMatchObject({ ok: false, fieldErrors: { opportunity_id: "Choose the program" } });
  expect(fake.all("rpc.grant_watched_page_add")).toEqual([]);
});

test("addWatchedPage: GR030, GR042 and a public grant (GR057) in their own words; a page watched already", async () => {
  fake.fail("rpc.grant_watched_page_add", failure("GR030", "raw"));
  expect(await addWatchedPage(PAGE)).toEqual({ ok: false, error: CODE_MESSAGES.GR030 });
  fake.fail("rpc.grant_watched_page_add", failure("GR042", "raw"));
  expect(await addWatchedPage(PAGE)).toEqual({ ok: false, error: CODE_MESSAGES.GR042 });
  // fix round 1 (m-3): read by its code, so rewording the database's sentence can never turn it into another refusal
  fake.fail("rpc.grant_watched_page_add", failure("GR057", "reworded"));
  expect(await addWatchedPage(PAGE)).toMatchObject({ ok: false, fieldErrors: { opportunity_id: CODE_MESSAGES.GR057 } });
  expect(CODE_MESSAGES.GR057).toBe("A public grant is checked by its own source's sync. Watch a program staff verified, or a list of programs.");
  fake.fail("rpc.grant_watched_page_add", failure("22023", "raw"));
  expect(await addWatchedPage({ ...PAGE, opportunity_id: null })).toMatchObject({ ok: false, fieldErrors: { url: expect.stringContaining("https://") } });
  // fix round 1 (m-2): a 22023 for a program is a retired program when its details say so (read back, never the message), else the address
  fake.ok("grant_program_details.select", { retired_at: "2026-11-20T10:00:00Z" });
  expect(await addWatchedPage(PAGE)).toMatchObject({ ok: false, fieldErrors: { opportunity_id: RETIRED } });
  expect(fake.all("grant_program_details.select").at(-1)!.filters).toContainEqual(["eq", "opportunity_id", 12]);
  fake.ok("grant_program_details.select", { retired_at: null });
  expect(await addWatchedPage(PAGE)).toMatchObject({ ok: false, fieldErrors: { url: expect.stringContaining("https://") } });
  fake.fail("rpc.grant_watched_page_add", failure("23505", "duplicate"));
  expect(await addWatchedPage(PAGE)).toMatchObject({ ok: false, fieldErrors: { url: "This page is watched already." } });
});

test("setWatchedPage: Stop watching and Watch again change only active; GR030 in its words", async () => {
  fake.ok("rpc.grant_watched_page_set", null);
  expect(await setWatchedPage({ client_id: 7, id: 4, active: false })).toEqual({ ok: true, data: { id: 4 } });
  expect(fake.one("rpc.grant_watched_page_set").payload).toEqual({ p_id: 4, p: { active: false } });
  fake.fail("rpc.grant_watched_page_set", failure("GR030", "raw"));
  expect(await setWatchedPage({ client_id: 7, id: 4, active: true })).toEqual({ ok: false, error: CODE_MESSAGES.GR030 });
  fake.fail("rpc.grant_watched_page_set", failure("22023", "raw")); // fix round 1 (m-2): its only 22023 for a valid change
  expect(await setWatchedPage({ client_id: 7, id: 4, active: true })).toEqual({ ok: false, error: RETIRED });
  fake.fail("rpc.grant_watched_page_set", failure("P0002", "raw"));
  expect(await setWatchedPage({ client_id: 7, id: 4, active: true })).toEqual({ ok: false, error: "This page was not found. Open Sources again." });
});

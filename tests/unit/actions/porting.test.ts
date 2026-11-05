// Task RXd-4 (spec rx-receptionist-spec.md §2 row F2): the porting checklist's actions. The member's own session, zod first, the number in
// E.164, the note trimmed (blank is none; the database masks it), database codes in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { setPortStep, startNumberPort } from "@/lib/actions/phone-numbers";
import { fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("starts a checklist for the number as people write it, stored in E.164", async () => {
  expect(await startNumberPort({ clientId: 7, number: " (813) 555-0142 " })).toEqual({ ok: true, data: { number: "+18135550142" } });
  expect(fake.one("rpc.number_port_start").payload).toEqual({ p_client_id: 7, p_number: "+18135550142" });
});

test("a missing or wrong number is refused on its field, before the database", async () => {
  const blank = await startNumberPort({ clientId: 7, number: "  " });
  const wrong = await startNumberPort({ clientId: 7, number: "PIN 4821" });
  expect(blank).toMatchObject({ ok: false, fieldErrors: { number: "Enter the number to bring." } });
  expect(wrong).toMatchObject({ ok: false, fieldErrors: { number: "Enter a phone number, like (813) 555-0142." } });
  expect(fake.all("rpc.number_port_start")).toHaveLength(0);
});

test("saves a step's note trimmed; an empty note clears it; a toggle sends no note, so the stored one stays (fix round 1, M2)", async () => {
  expect(await setPortStep({ clientId: 7, number: "+18135550142", step: "carrier", done: true, note: "  Acme Phone  " })).toEqual({ ok: true, data: { step: "carrier" } });
  await setPortStep({ clientId: 7, number: "+18135550142", step: "forwarding", done: false, note: "   " });
  await setPortStep({ clientId: 7, number: "+18135550142", step: "bill", done: true });
  // fix round 2, R3: a note saved with no done sends none, so the stored mark stays
  await setPortStep({ clientId: 7, number: "+18135550142", step: "pin", note: "Ana asks the carrier" });
  expect(fake.all("rpc.number_port_step_set").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_number: "+18135550142", p_step: "carrier", p_done: true, p_note: "Acme Phone" },
    { p_client_id: 7, p_number: "+18135550142", p_step: "forwarding", p_done: false, p_note: "" },
    { p_client_id: 7, p_number: "+18135550142", p_step: "bill", p_done: true, p_note: null },
    { p_client_id: 7, p_number: "+18135550142", p_step: "pin", p_done: null, p_note: "Ana asks the carrier" },
  ]);
});

test("a step that is not on the list, a number not in E.164 or a long note never reaches the database", async () => {
  expect(await setPortStep({ clientId: 7, number: "+18135550142", step: "porting" as "pin", done: true, note: "" })).toMatchObject({ ok: false });
  expect(await setPortStep({ clientId: 7, number: "8135550142", step: "pin", done: true, note: "" })).toMatchObject({ ok: false });
  expect(await setPortStep({ clientId: 7, number: "+18135550142", step: "pin", done: true, note: "a".repeat(301) })).toMatchObject({
    ok: false, fieldErrors: { note: "Use 300 characters or fewer" },
  });
  expect(fake.all("rpc.number_port_step_set")).toHaveLength(0);
});

test("the database's refusals in words: the cancel lock, packs, roles, a checklist not found", async () => {
  for (const code of ["PN001", "PN002", "PN003", "PN004", "CR007"]) {
    fake.failOnce("rpc.number_port_step_set", { code, message: "x" });
    expect(await setPortStep({ clientId: 7, number: "+18135550142", step: "cancel", done: true, note: "" })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  fake.failOnce("rpc.number_port_start", { code: "PN002", message: "x" });
  expect(await startNumberPort({ clientId: 7, number: "813-555-0142" })).toEqual({ ok: false, error: CODE_MESSAGES.PN002 });
});

import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { saveOffer, saveStip } from "@/lib/actions/offers";
import { lendersAwaitingConsent, packageSubmissions } from "@/lib/actions/submissions";
import { OFFER_WORDS } from "@/lib/funding/offers";
import { fake } from "./fake-supabase";

// Task F2-J (ruling EN941): the walk-through's friction, the actions' part. (1) a condition added once the client chose this lender's offer is
// needed before funding; (2) the press reads the lenders' consent first and never runs a check that will fail for it (so it makes no
// task); (3) recording an offer on a submission still at Submitted is the lender's answer too.
const funding = () => {
  fake.ok("clients.select", { pack_key: "funding" });
  fake.allModulesOn(7);
};

beforeEach(() => {
  fake.reset();
  vi.restoreAllMocks();
});

describe("(1) closing conditions", () => {
  test("a condition added on the lender whose offer the client chose is needed before funding", async () => {
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "offer" });
    funding();
    fake.ok("offers.select", [{ client_choice: "accepted" }]);
    fake.ok("submission_stips.insert", [{ id: 5 }]);
    expect(await saveStip({ submission_id: 61, title: "A voided business check", due_on: "" })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("submission_stips.insert").payload).toMatchObject({ phase: "funding" });
  });

  test("an accepted or funded submission is the chosen one too", async () => {
    for (const status of ["accepted", "funded"]) {
      fake.reset();
      fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status });
      funding();
      fake.ok("offers.select", []);
      fake.ok("submission_stips.insert", [{ id: 5 }]);
      await saveStip({ submission_id: 61, title: "A voided business check", due_on: "" });
      expect(fake.one("submission_stips.insert").payload, status).toMatchObject({ phase: "funding" });
    }
  });

  test("before the choice, on another lender, on a declined one, or an edit: today's behaviour (the database's default)", async () => {
    for (const [status, choice] of [["offer", null], ["stips_requested", null], ["declined", "accepted"]] as const) {
      fake.reset();
      fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status });
      funding();
      fake.ok("offers.select", choice ? [{ client_choice: choice }] : []);
      fake.ok("submission_stips.insert", [{ id: 5 }]);
      await saveStip({ submission_id: 61, title: "A voided business check", due_on: "" });
      expect(fake.one("submission_stips.insert").payload, `${status} ${choice}`).not.toHaveProperty("phase");
    }
    fake.reset();
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "accepted" });
    funding();
    fake.ok("submission_stips.update", [{ id: 5 }]);
    await saveStip({ submission_id: 61, id: 5, title: "A voided business check", due_on: "", status: "cleared" });
    expect(fake.one("submission_stips.update").payload).not.toHaveProperty("phase"); // an edit leaves the phase as it is
  });
});

describe("(2) the lenders' consent before the press", () => {
  const press = {
    opportunity_id: 21,
    product: "Term loan",
    stacking_ack: true,
    lenders: [
      { lender_id: 5, channel: "portal" as const, issuer: null },
      { lender_id: 6, channel: "email" as const, issuer: null },
    ],
  };

  test("lendersAwaitingConsent reads the lenders the client has not allowed yet, from the database's own rule", async () => {
    fake.ok("rpc.lender_consents_missing", [6]);
    expect(await lendersAwaitingConsent({ opportunity_id: 21, product: "Term loan", lender_ids: [5, 6] })).toEqual({ ok: true, data: { lender_ids: [6] } });
    expect(fake.one("rpc.lender_consents_missing").payload).toEqual({ p_opportunity_id: 21, p_product: "Term loan", p_lender_ids: [5, 6], p_issuer: null });
  });

  test("the press checks and packages only the lenders allowed; a lender still waiting for consent is said so, with no check (and no task)", async () => {
    fake.ok("rpc.lender_consents_missing", [6]);
    fake.ok("rpc.package_check", { ok: true, problems: [], authorization_ids: [] });
    fake.ok("rpc.submission_package", 61);
    expect(await packageSubmissions(press)).toEqual({
      ok: true,
      data: {
        results: [
          { lender_id: 5, id: 61, problems: [], why: null, consent: false },
          { lender_id: 6, id: null, problems: ["The client has not allowed us to send the application to this lender yet."], why: "consent", consent: true },
        ],
      },
    });
    expect(fake.all("rpc.package_check").map((c) => (c.payload as { p_lender_id: number }).p_lender_id)).toEqual([5]);
  });
});

describe("(3) an offer recorded on its row", () => {
  const blank = {
    submission_id: 61, amount: "60000", net_disbursed: "58800", total_repayment: "72000", term_months: "", payment: "", payment_every: "" as const, fees_text: "",
    prepayment_text: "", personal_guarantee: "" as const, collateral_text: "", holdback_text: "", rate_text: "", expires_on: "",
  };

  test("recording an offer on a submission still at Submitted records the lender's answer as Offer received", async () => {
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "submitted" });
    funding();
    fake.ok("offers.insert", [{ id: 9 }]);
    expect(await saveOffer(blank)).toEqual({ ok: true, data: { id: 9 } });
    expect(fake.one("rpc.submission_set_status").payload).toEqual({ p_submission_id: 61, p_status: "offer", p_decline_code: null });
  });

  // F2-J fix round 1 (ruling EN944, 3): every answer before an offer moves, as submission_set_status allows
  test("from Acknowledged, In underwriting and Conditions requested too", async () => {
    for (const status of ["acknowledged", "in_underwriting", "stips_requested"]) {
      fake.reset();
      fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status });
      funding();
      fake.ok("offers.insert", [{ id: 9 }]);
      expect(await saveOffer(blank), status).toEqual({ ok: true, data: { id: 9 } });
      expect(fake.one("rpc.submission_set_status").payload, status).toMatchObject({ p_status: "offer" });
    }
  });

  test("when only the answer's move fails, the offer stays saved and the note says so: no error, so nothing invites a second offer", async () => {
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "submitted" });
    funding();
    fake.ok("offers.insert", [{ id: 9 }]);
    fake.fail("rpc.submission_set_status", { code: "22023", message: "A submission cannot go from submitted to offer." });
    expect(await saveOffer(blank)).toEqual({ ok: true, data: { id: 9, note: OFFER_WORDS.answerNotMoved } });
    expect(fake.all("offers.insert")).toHaveLength(1);
  });

  test("an edit, or a submission already past Submitted, keeps its status", async () => {
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "offer" });
    funding();
    fake.ok("offers.insert", [{ id: 9 }]);
    await saveOffer(blank);
    fake.ok("offers.update", [{ id: 9 }]);
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "submitted" });
    await saveOffer({ ...blank, id: 9 });
    expect(fake.all("rpc.submission_set_status")).toEqual([]);
  });
});

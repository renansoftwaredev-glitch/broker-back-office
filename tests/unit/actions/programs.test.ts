import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
// The vault's open (Task 8) needs the KEK and Storage; here it answers as the database and the key would.
const openVaultItem = vi.fn();
vi.mock("@/lib/actions/vault", () => ({ openVaultItem: (input: unknown) => openVaultItem(input) }));

import { type ProgramCardData, ProgramRow } from "@/components/funding/program-card";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { type BrokerProfileInput, markProgramSubmitted, openLastFour, saveBrokerProfile, startProgram } from "@/lib/actions/programs";
import { claimProblems } from "@/lib/funding/claims";
import { FUNDED_30D_LABEL, figureItems, followUpWords, gatesWords, NOT_ON_FILE, PACK_FROM, packAnswers, PROGRAM_WORDS, PRODUCTS_HEADING, replyWords } from "@/lib/funding/lenders";
import { NO_REPLY_BUSINESS_DAYS } from "@/lib/funding/thresholds";
import { type BrokerFigures, DIRECTORY } from "@/lib/funding/programs";
import { fake, failure } from "./fake-supabase";

// The broker profile and the program hub (Funding Task 22, spec §5.2). "Adding the directory twice adds nothing the second time" is not
// repeated here: the hub's load button is Task 21's loadLenderDirectory, whose unit test ("an owner loads what is missing ..."), integration
// test (a second load keeps every edit) and e2e step ("0 added; 19 already loaded") cover it (carry 1).

beforeEach(() => {
  fake.reset();
  // made after the plans migration, so not an own account by the launch backfill: answer as one (plans Task 8, PE1)
  fake.allModulesOn(7);
  openVaultItem.mockReset();
  fake.ok("clients.select", { pack_key: "funding" });
});

// ---------------------------------------------------------------- markProgramSubmitted

describe("markProgramSubmitted", () => {
  test("Mark submitted at Greenbox makes the follow-up due in 1 business day", async () => {
    // program_mark_submitted (SQL) moves the tracker deal and works the date out: the lender's stated "1 business day", at 17:00 client-local
    fake.ok("rpc.program_mark_submitted", 42);
    fake.ok("tasks.select", { due_at: "2026-10-12T22:00:00+00:00" });
    expect(await markProgramSubmitted({ program_id: 3 })).toEqual({ ok: true, data: { task_id: 42, due_at: "2026-10-12T22:00:00+00:00" } });
    expect(fake.one("rpc.program_mark_submitted").payload).toEqual({ p_program_id: 3 });
    expect(fake.one("tasks.select").filters).toEqual(expect.arrayContaining([["eq", "id", 42]]));
    expect(fake.all("opportunities.update")).toEqual([]); // the deal moves in the database only
  });

  test("no tracker deal yet says to start the application; a refusal says no access, never the database's text", async () => {
    fake.fail("rpc.program_mark_submitted", failure("22023", "Start the application first."));
    expect(await markProgramSubmitted({ program_id: 3 })).toEqual({ ok: false, error: "Start the application first." });
    fake.fail("rpc.program_mark_submitted", failure("42501", "client not found"));
    expect(await markProgramSubmitted({ program_id: 3 })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
    expect(await markProgramSubmitted({ program_id: 0 })).toMatchObject({ ok: false, fieldErrors: { program_id: "Invalid id" } });
  });

  test("a deal already past Submitted says so (fix round 1, I1)", async () => {
    fake.fail("rpc.program_mark_submitted", failure("22023", "This application is already past Submitted."));
    expect(await markProgramSubmitted({ program_id: 3 })).toEqual({ ok: false, error: "This application is already past Submitted." });
  });

  test("the hint's day count is the one the database uses (fix round 1, M4)", () => {
    const dir = "supabase/migrations";
    const last = readdirSync(dir)
      .filter((f) => readFileSync(`${dir}/${f}`, "utf8").includes("function public.program_mark_submitted"))
      .sort()
      .at(-1)!;
    const sql = readFileSync(`${dir}/${last}`, "utf8");
    expect(sql).toContain(`else (private.add_business_days((now() at time zone v_tz)::date, ${NO_REPLY_BUSINESS_DAYS}) + time '17:00') at time zone v_tz`);
    expect(followUpWords(null, null)).toContain(`due in ${NO_REPLY_BUSINESS_DAYS} business days, at 5 pm`);
  });
});

// ---------------------------------------------------------------- startProgram

const program = { id: 3, client_id: 7, lender_id: 5, name: "Greenbox Capital ISO", opportunity_id: null, lenders: { status: "prospect" } };

describe("startProgram", () => {
  test("adds the tracker deal at Applying in Lender programs, named after the program, stores it, and moves the lender to applying", async () => {
    fake.ok("lender_programs.select", program);
    fake.ok("pipeline_stages.select", { id: 31, pipeline_id: 30 });
    fake.ok("opportunities.insert", [{ id: 77 }]);
    fake.ok("lender_programs.update", [{ id: 3 }]);
    fake.ok("rpc.lender_set_status", null);
    expect(await startProgram({ program_id: 3 })).toEqual({ ok: true, data: { opportunity_id: 77 } });
    expect(fake.one("pipeline_stages.select").filters).toEqual(
      expect.arrayContaining([["eq", "client_id", 7], ["eq", "key", "applying"], ["eq", "pipelines.key", "lender_programs"]]),
    );
    expect(fake.one("opportunities.insert").payload).toEqual({ client_id: 7, pipeline_id: 30, stage_id: 31, name: "Greenbox Capital ISO", owner_user_id: "user-1" });
    const link = fake.one("lender_programs.update");
    expect(link.payload).toEqual({ opportunity_id: 77 });
    expect(link.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 3], ["is", "opportunity_id", null]]));
    // the status changes through lender_set_status (Task 21), never directly
    expect(fake.one("rpc.lender_set_status").payload).toEqual({ p_lender_id: 5, p_status: "applying" });
    expect(fake.all("lenders.update")).toEqual([]);
  });

  test("a second start returns the existing deal and adds nothing; a lender past prospect keeps its status", async () => {
    fake.ok("lender_programs.select", { ...program, opportunity_id: 77, lenders: { status: "active" } });
    expect(await startProgram({ program_id: 3 })).toEqual({ ok: true, data: { opportunity_id: 77 } });
    expect(fake.all("opportunities.insert")).toEqual([]);
    expect(fake.all("lender_programs.update")).toEqual([]);
    expect(fake.all("rpc.lender_set_status")).toEqual([]);
  });

  test("two starts at once: the one that lost the race removes its own deal and returns the other's", async () => {
    fake.okOnce("lender_programs.select", program);
    fake.okOnce("lender_programs.select", { opportunity_id: 76 });
    fake.ok("pipeline_stages.select", { id: 31, pipeline_id: 30 });
    fake.ok("opportunities.insert", [{ id: 77 }]);
    fake.ok("lender_programs.update", []); // another start linked its deal first
    fake.ok("opportunities.delete", null);
    fake.ok("rpc.lender_set_status", null);
    expect(await startProgram({ program_id: 3 })).toEqual({ ok: true, data: { opportunity_id: 76 } });
    expect(fake.one("opportunities.delete").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 77]]));
  });

  test("a program the caller cannot see, a client on another pack, or no lender programs pipeline is refused in words", async () => {
    expect(await startProgram({ program_id: 3 })).toEqual({ ok: false, error: "Program not found." });
    fake.ok("lender_programs.select", program);
    fake.ok("clients.select", { pack_key: "credit-repair" });
    expect(await startProgram({ program_id: 3 })).toEqual({ ok: false, error: "Programs and the broker profile are for clients on the funding pack." });
    fake.ok("clients.select", { pack_key: "funding" });
    expect(await startProgram({ program_id: 3 })).toEqual({ ok: false, error: "This client has no Lender programs pipeline." });
    expect(fake.all("opportunities.insert")).toEqual([]);
  });
});

// ---------------------------------------------------------------- saveBrokerProfile

const profile: BrokerProfileInput = {
  client_id: 7,
  legal_name: " Example Funding LLC ",
  dba: "",
  entity_type: "LLC",
  formed_on: "2024-03-01",
  address: "1 Main St, Springfield",
  website: "https://example.com",
  privacy_policy_url: "https://example.com/privacy",
  phone: "(212) 555-1234",
  email: "hello@example.com",
  sales_staff: "3",
  states_served: "fl, ny NY",
  trade_references: "Sample Capital, Pat Lee, pat@example.com\n\n  Demo Funding, 555-0101  ",
  insurance_carrier: "Example Mutual",
  insurance_expires_on: "2027-06-30",
};

describe("saveBrokerProfile", () => {
  test("saves the one profile of the client: blanks to null, the phone as E.164, states in capitals, one reference per line", async () => {
    fake.ok("broker_profiles.upsert", [{ id: 9 }]);
    expect(await saveBrokerProfile(profile)).toEqual({ ok: true, data: { id: 9 } });
    const call = fake.one("broker_profiles.upsert");
    expect(call.payload).toEqual({
      client_id: 7,
      legal_name: "Example Funding LLC",
      dba: null,
      entity_type: "LLC",
      formed_on: "2024-03-01",
      address: "1 Main St, Springfield",
      website: "https://example.com",
      privacy_policy_url: "https://example.com/privacy",
      phone: "+12125551234",
      email: "hello@example.com",
      sales_staff: 3,
      states_served: ["FL", "NY"],
      trade_references: [{ text: "Sample Capital, Pat Lee, pat@example.com" }, { text: "Demo Funding, 555-0101" }],
      insurance_carrier: "Example Mutual",
      insurance_expires_on: "2027-06-30",
    });
    expect(call.options).toEqual({ onConflict: "client_id" });
  });

  test("an SSN in a reference or the address is refused on its field (CR020's words), and the database's CR020 says the same", async () => {
    const result = await saveBrokerProfile({ ...profile, trade_references: "Pat Lee, SSN 123-45-6789", address: "4111 1111 1111 1111" });
    expect(result).toMatchObject({ ok: false, fieldErrors: { trade_references: CODE_MESSAGES.CR020, address: CODE_MESSAGES.CR020 } });
    expect(fake.all("broker_profiles.upsert")).toEqual([]);
    fake.fail("broker_profiles.upsert", failure("CR020"));
    expect(await saveBrokerProfile(profile)).toEqual({ ok: false, error: CODE_MESSAGES.CR020 });
  });

  test("bad fields are named; a client on another pack is refused", async () => {
    const bad = { ...profile, website: "javascript:alert(1)", states_served: "Florida", sales_staff: "-1", formed_on: "2026-02-30", phone: "12", entity_type: "Trust" };
    expect(await saveBrokerProfile(bad)).toMatchObject({
      ok: false,
      fieldErrors: {
        website: "Use a web address that starts with https:// or http://",
        states_served: "Use two-letter state codes, such as FL, NY",
        sales_staff: "Enter a whole number from 0 to 100000",
        formed_on: "Use a date",
        phone: "Phone not valid",
        entity_type: "Choose an entity type from the list",
      },
    });
    fake.ok("clients.select", { pack_key: "hvac" });
    expect(await saveBrokerProfile(profile)).toEqual({ ok: false, error: "Programs and the broker profile are for clients on the funding pack." });
    expect(fake.all("broker_profiles.upsert")).toEqual([]);
  });
});

// ---------------------------------------------------------------- openLastFour

describe("openLastFour", () => {
  test("Kapitus asks for the last 4 digits: the SSN opens through the vault's own open (logged, reason submission) and only 4 digits leave", async () => {
    openVaultItem.mockResolvedValue({ ok: true, data: { value: "123456789" } });
    expect(await openLastFour({ id: 12, reason: "submission", reason_text: "" })).toEqual({ ok: true, data: { value: "6789" } });
    expect(openVaultItem).toHaveBeenCalledWith({ kind: "value", id: 12, reason: "submission", reason_text: "" });
  });

  test("a step-up or a refusal passes through unchanged", async () => {
    openVaultItem.mockResolvedValue({ ok: true, data: { stepUp: true } });
    expect(await openLastFour({ id: 12, reason: "submission", reason_text: "" })).toEqual({ ok: true, data: { stepUp: true } });
    openVaultItem.mockResolvedValue({ ok: false, error: "You cannot open this item." });
    expect(await openLastFour({ id: 12, reason: "submission", reason_text: "" })).toEqual({ ok: false, error: "You cannot open this item." });
  });
});

// ---------------------------------------------------------------- words and the application pack

const figures: BrokerFigures = { monthsInBusiness: 7, funded30dCents: 12_000_000, funded90dCents: 30_000_000, submissions30d: 4, lenderRelationships: 2, insured: true, secureSite: true };
const kapitus = DIRECTORY.find((p) => p.key === "kapitus_sales_partner")!;
const ameris = DIRECTORY.find((p) => p.key === "ameris_equipment_broker")!;
const facts = {
  figures,
  profile: { sales_staff: 3, trade_references: [{ text: "Sample Capital, Pat Lee" }, { text: "Demo Funding" }] },
  activeLenders: ["Example Capital", "Sample Funding"],
  values: [{ id: 12, kind: "ssn", last4: "6789" }],
};

describe("packAnswers", () => {
  test("each Kapitus question gets its answer and where it comes from; monthly volume is the total funded with every lender", () => {
    const answers = packAnswers(kapitus.questions, facts);
    const byKey = Object.fromEntries(answers.map((a) => [a.key, a]));
    expect(byKey.monthly_volume).toEqual({ kind: "text", key: "monthly_volume", label: "Monthly volume with MCA/short-term and Tier 1 lenders", from: FUNDED_30D_LABEL, text: "$120,000" });
    expect(FUNDED_30D_LABEL).toBe("Total funded in the last 30 days (all lenders)");
    expect(byKey.time_in_business).toMatchObject({ kind: "text", text: "7 months" });
    expect(byKey.sales_staff).toMatchObject({ kind: "text", text: "3" });
    expect(byKey.lender_relationships).toMatchObject({ kind: "text", text: "2: Example Capital, Sample Funding" });
    expect(byKey.anticipated_applications).toMatchObject({ kind: "text", text: "4", from: "Submissions in the last 30 days" });
    expect(byKey.references).toMatchObject({ kind: "text", text: "Sample Capital, Pat Lee; Demo Funding" });
    // the SSN question asks for 4 digits only: masked, and its reveal returns only those
    expect(byKey.owner_ssn_last4).toEqual({ kind: "vault", key: "owner_ssn_last4", label: "Last 4 digits of the owner's SSN", from: PACK_FROM.ssnLast4, valueId: 12, last4: "6789", lastFour: true });
    // nothing on file: said so, never a guess
    expect(byKey.owner_dob).toEqual({ kind: "missing", key: "owner_dob", label: "Owner date of birth" });
    expect(byKey.tax_id).toMatchObject({ kind: "missing" });
  });

  test("an empty profile and no formation date: not on file; a computed zero is a fact", () => {
    const answers = packAnswers(kapitus.questions, { ...facts, profile: null, figures: { ...figures, monthsInBusiness: null, funded30dCents: 0 }, activeLenders: [], values: [] });
    const byKey = Object.fromEntries(answers.map((a) => [a.key, a]));
    for (const key of ["time_in_business", "sales_staff", "references", "owner_ssn_last4"]) expect(byKey[key], key).toMatchObject({ kind: "missing" });
    expect(byKey.monthly_volume).toMatchObject({ kind: "text", text: "$0" });
    expect(byKey.lender_relationships).toMatchObject({ kind: "text", text: "0" });
  });

  test("the Ameris kit questions are kit documents", () => {
    expect(packAnswers(ameris.questions, facts).map((a) => a.kind)).toEqual(["kit", "kit", "kit"]);
  });

  // UI-1 (EN858): the figures as one compact summary row, each a label and its value
  test("figures as labels and values, and the reply time as stated or not stated", () => {
    expect(figureItems(figures)).toEqual([
      ["Months in business", "7"],
      ["Funded, last 30 days", "$120,000"],
      ["Funded, last 90 days", "$300,000"],
      ["Submissions, last 30 days", "4"],
      ["Lender relationships", "2"],
    ]);
    expect(figureItems({ ...figures, monthsInBusiness: null })[0]).toEqual(["Months in business", "Not on file"]);
    expect(replyWords(null, "1 business day")).toBe("1 business day");
    expect(replyWords(4, "4 hours")).toBe("4 hours");
    expect(replyWords(48, null)).toBe("48 hours");
    expect(replyWords(null, null)).toBe("not stated");
  });
});

// ---------------------------------------------------------------- the card in words

const card = (p: (typeof DIRECTORY)[number], extra: Partial<ProgramCardData> = {}): ProgramCardData => ({
  id: 3, key: p.key, name: p.name, lender: p.lender, lenderStatus: "prospect", hasActiveAgreement: false, url: p.url, verified_on: p.verified_on, products: p.products,
  reply_hours: p.reply_hours, reply_text: p.reply_text, reply_source: p.reply_source, method: p.method, gaps: [], answers: packAnswers(p.questions, facts), deal: null, ...extra,
});

describe("ProgramRow", () => {
  test("every word on a card passes the claims check, names no code, and lists the products as the research's, not the program page's", () => {
    const kit = [{ id: 40, file_name: "broker-kit-1.pdf" }, { id: 41, file_name: "broker-kit-2.pdf" }];
    // fix round 1, M5: before the application, and with its tracker deal at Applying (the Mark submitted line and its follow-up words)
    const deals = [null, { id: 1, stageKey: "applying", stageName: "Applying" }];
    for (const [p, deal] of DIRECTORY.flatMap((d) => deals.map((x) => [d, x] as const))) {
      const html = renderToStaticMarkup(createElement(ProgramRow, { clientId: 7, timeZone: "UTC", canOpen: true, kit, gates: gatesWords("not-yet", 1, 2), program: card(p, { gaps: ["needs 12 months in business; you have 7"], deal }) }));
      const text = html.replace(/<[^>]+>/g, " ");
      expect(text, p.key).toContain(deal ? PROGRAM_WORDS.markSubmitted : PROGRAM_WORDS.start);
      expect(text, p.key).not.toContain("as a deal in Lender programs"); // Task 98-3d: said once, at the top of the page, not on every card
      expect(claimProblems(text), p.key).toEqual([]);
      expect(text, p.key).not.toMatch(/vault:|funded_30d|submissions_30d|trade_references|months_in_business|prospect\b|_partner|\bnull\b|undefined/);
      expect(text, p.key).toContain(PRODUCTS_HEADING);
      expect(html, p.key).toContain(`id="program-${p.key}"`);
    }
    expect(PRODUCTS_HEADING).toBe("Products this lender offers (from the research)");
    for (const words of Object.values(PROGRAM_WORDS)) expect(claimProblems(words), words).toEqual([]);
    expect(claimProblems(NOT_ON_FILE)).toEqual([]);
  });

  test("Kapitus: masked SSN with Reveal, Copy beside each answer on file, and a link to the profile for what is missing", () => {
    const html = renderToStaticMarkup(createElement(ProgramRow, { clientId: 7, timeZone: "UTC", canOpen: true, kit: [], gates: PROGRAM_WORDS.notPublished, program: card(kapitus) }));
    expect(html).toContain("•••• 6789");
    expect(html).toContain("Reveal");
    expect(html).not.toContain("123456789");
    expect(html).toContain(`${NOT_ON_FILE.replace("broker profile", "")}`);
    expect(html).toContain('href="/clients/7/funding/profile"');
    expect(html).toContain(FUNDED_30D_LABEL);
    expect(html.match(/>Copy</g)?.length).toBe(6); // the six answers on file; none for the masked or missing ones
    // fix round 1, M7 (restored in Task 98-3 fix round 2): on the row, "see how to join" leads to its own How to apply line, which its
    // details hold (the link opens them in place)
    expect(html).toMatch(/<a [^>]*href="#program-kapitus_sales_partner-apply"[^>]*>see how to join<\/a>/);
    // Task 98-3 review m2: a row; its name opens its details in place, where How to apply is (closed until then)
    expect(html).toContain('id="program-kapitus_sales_partner-apply"');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-controls="program-kapitus_sales_partner-details"/);
    expect(html).toMatch(/id="program-kapitus_sales_partner-details" hidden=""/);
    expect(html).toContain("Requirements not published"); // UI-1 fix round 1 (EN860, M7): the words on screen
    // fix round 1, M8: the pack is named with its program, so two packs are two names
    expect(html).toContain('aria-labelledby="program-kapitus_sales_partner-name program-kapitus_sales_partner-pack"');
  });

  test("the reply time's source link names its program (fix round 1, M8)", () => {
    const greenbox = DIRECTORY.find((p) => p.key === "greenbox_capital_iso")!;
    const html = renderToStaticMarkup(createElement(ProgramRow, { clientId: 7, timeZone: "UTC", canOpen: true, kit: [], gates: PROGRAM_WORDS.notPublished, program: card(greenbox) }));
    expect(html).toContain('aria-label="Reply time source for Greenbox Capital ISO"');
  });

  test("Ameris: each kit file has its own download, and there is no zip", () => {
    const kit = [{ id: 40, file_name: "broker-kit-1.pdf" }, { id: 41, file_name: "broker-kit-2.pdf" }];
    const html = renderToStaticMarkup(createElement(ProgramRow, { clientId: 7, timeZone: "UTC", canOpen: true, kit, gates: gatesWords("not-yet", 1, 2), program: card(ameris) }));
    expect(html).toContain('aria-label="Download broker-kit-1.pdf"');
    expect(html).toContain('aria-label="Download broker-kit-2.pdf"');
    expect(html).toContain("Voided check, W-9, Driver&#x27;s license copy");
    expect(html).not.toMatch(/zip|download all/i);
  });
});

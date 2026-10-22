import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { ABROAD_E164, ABROAD_WORDS, callableE164, cellE164, dialE164, forwardRefusal, MY_CALLS_WORDS, missingWords, pickNumber, REFUSED_AREA_CODES, REFUSED_EXCHANGES, REFUSED_GLOBAL_CODES, spokenNumber } from "@/lib/calls/words";
import { claimProblems } from "@/lib/funding/claims";

// Task R4b-4 (Rulings EN344, EN345): the top bar's dialer reads a typed number (US and Canada only, never letters); every Call button and
// the dialer say what is missing in the same words; and the number a call or a new conversation goes from when nothing else picks one is
// the client's default.

test("a typed number in any common US way is one E.164 number", () => {
  for (const typed of ["(484) 555-0123", "484-555-0123", "484.555.0123", "4845550123", "484 555 0123", "+1 484 555 0123", "1 (484) 555-0123", "+14845550123", " 484-555-0123 "]) {
    expect(dialE164(typed), typed).toBe("+14845550123");
  }
});

test("letters, short or long numbers, other countries and impossible area codes are refused", () => {
  for (const typed of ["1-800-FLOWERS", "484-555-012a", "484555012", "48455501234", "+44 20 7946 0958", "(184) 555-0123", "(484) 155-0123", "", "   ", "+", "484 555 0123 ext 5", "2+4845550123"]) {
    expect(dialE164(typed), typed).toBeNull();
  }
});

test("a number is said as people write it", () => {
  expect(spokenNumber("+14845550123")).toBe("(484) 555-0123");
  expect(spokenNumber("+442079460958")).toBe("+442079460958");
});

test("what is missing, in the same words everywhere: the number (owners and admins get the link), the cell; nothing when ready", () => {
  const ready = { demo: false, ways: [] as ("browser" | "phone")[], abroad: false };
  expect(missingWords({ ...ready, missing: null }, true)).toBeNull();
  expect(missingWords({ ...ready, missing: "number" }, true)).toEqual({
    words: "Calls need a phone number on this business.",
    link: { slug: "phone-numbers", text: "Connect a phone number in Settings, Phone numbers" },
  });
  expect(missingWords({ ...ready, missing: "number" }, false)).toEqual({ words: "Calls need a phone number on this business. Ask an owner to connect a phone number.", link: null });
  for (const admin of [true, false]) {
    expect(missingWords({ ...ready, missing: "cell" }, admin)).toEqual({
      words: "To call by your phone, we ring your cell first.",
      link: { slug: "my-calls", text: "Add your cell in Settings, My calls" },
    });
  }
});

test("the number a call goes from: the one the contact last texted with, else the client's default, else the first", () => {
  const numbers = [
    { id: 1, e164: "+13125550101", is_default: false },
    { id: 2, e164: "+13125550102", is_default: true },
    { id: 3, e164: "+13125550103", is_default: false },
  ];
  expect(pickNumber(numbers, "+13125550103")?.id).toBe(3);
  expect(pickNumber(numbers, null)?.id).toBe(2);
  expect(pickNumber(numbers, "+19995550100")?.id).toBe(2); // a number no longer the client's
  expect(pickNumber(numbers.map((n) => ({ ...n, is_default: false })), null)?.id).toBe(1);
  expect(pickNumber([], null)).toBeNull();
});

// Fix round 1, I-1 (Ruling EN350): calls go to US and Canada geographic numbers only. One list of refused NANP area codes, checked
// 2026-10-19 against the NANP's Caribbean and Pacific members (nationalnanpa.com could not be reached from this machine; Wikipedia's "Area
// codes in the Caribbean" and the NANP country list were read instead).
test("the refused area codes: premium, N11, the NANP's other countries, and the non-geographic codes; the US territories are called (EN353)", () => {
  for (const code of ["900", "976", "211", "311", "411", "511", "611", "711", "811", "911"]) expect(REFUSED_AREA_CODES, code).toContain(code);
  // the Caribbean and Atlantic members, and the US territories in the Caribbean and the Pacific
  for (const code of ["242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721", "758", "767", "784", "809", "829", "849", "868", "869", "876"])
    expect(REFUSED_AREA_CODES, code).toContain(code);
  for (const code of ["340", "670", "671", "684", "787", "939"]) expect(REFUSED_AREA_CODES, code).not.toContain(code); // US customers (EN353)
  for (const code of ["500", "533", "544", "566", "577", "588", "700"]) expect(REFUSED_AREA_CODES, code).toContain(code);
  for (const code of ["312", "484", "416", "604", "800"]) expect(REFUSED_AREA_CODES, code).not.toContain(code);
  expect(new Set(REFUSED_AREA_CODES).size).toBe(REFUSED_AREA_CODES.length);
  expect(REFUSED_EXCHANGES).toEqual(["976"]); // the premium exchange inside ordinary area codes
});

test("the dialer refuses premium, N11, Caribbean and Pacific, and non-geographic numbers; it takes US and Canada ones", () => {
  for (const typed of ["(876) 555-0123", "+1 809 555 0123", "(900) 555-0199", "(976) 555-0199", "(911) 555-0123", "(500) 555-0123", "(312) 976-0123"]) {
    expect(dialE164(typed), typed).toBeNull();
  }
  expect(dialE164("(787) 555-0123")).toBe("+17875550123"); // Puerto Rico (EN353)
  expect(dialE164("(671) 555-0123")).toBe("+16715550123"); // Guam (EN353)
  expect(dialE164("(312) 555-0123")).toBe("+13125550123");
  expect(dialE164("(416) 555-0123")).toBe("+14165550123"); // Toronto
});

test("call_start refuses the same list: the SQL copy matches this one", () => {
  const file = readdirSync("supabase/migrations").find((f) => f.endsWith("_call_destinations.sql"));
  expect(file).toBeDefined();
  const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
  const codes = /array\[([^\]]*)\]\) -- refused_area_codes/.exec(sql)?.[1];
  expect(codes?.match(/\d{3}/g)).toEqual([...REFUSED_AREA_CODES]);
  expect(sql).toMatch(/substr\(p_e164, 6, 3\) = '976'/);
});

test("a funding or credit-repair client: calls are not set up, with no link (fix round 1, m4)", () => {
  for (const admin of [true, false]) {
    expect(missingWords({ demo: false, ways: [], missing: "pack", abroad: false }, admin)).toEqual({ words: "Calls are not set up for this business.", link: null });
  }
});

// Fix round 2, I-2 (b): the cell Twilio rings first is a call too (EN350): My calls refuses a cell the list refuses
test("My calls refuses a premium, foreign NANP or 976 cell; a US, Canada or US territory cell is kept", () => {
  for (const typed of ["(900) 555-0190", "(876) 555-0190", "(312) 976-0190", "(911) 555-0190"]) expect(cellE164(typed), typed).toBeNull();
  expect(cellE164("(312) 555-0190")).toBe("+13125550190");
  expect(cellE164("(416) 555-0190")).toBe("+14165550190");
  expect(cellE164("(787) 555-0190")).toBe("+17875550190"); // EN353
});

// Task C174 (C169, Ruling EN361): "Allow calls to other countries" (per client, owners only). On, a number outside the +1 area is called and
// kept as a forward number; every +1 number keeps the list (the Caribbean and Pacific codes are the toll-fraud ones), on or off.
// private.call_refused holds the same rule.
test("with calls to other countries on, a number outside the +1 area is callable; every +1 number keeps the list", () => {
  for (const e164 of ["+442079460958", "+5511987654321", "+61291234567"]) {
    expect(callableE164(e164, false), e164).toBe(false);
    expect(callableE164(e164, true), e164).toBe(true);
  }
  for (const e164 of ["+18765550123", "+18095550123", "+18295550123", "+12845550123", "+12685550123", "+19005550123", "+19765550123", "+13129765012", "+19115550123", "+15005550123", "+1312555012", "+441", "+0441234567"]) {
    expect(callableE164(e164, true), e164).toBe(false);
    expect(callableE164(e164, false), e164).toBe(false);
  }
  for (const e164 of ["+13125550123", "+14165550123", "+17875550123"]) expect([callableE164(e164, false), callableE164(e164, true)], e164).toEqual([true, true]);
});

test("a forward number refused says why: outside the US and Canada (an owner can allow it), or never called", () => {
  expect(forwardRefusal("+13125550123", false)).toBeNull();
  expect(forwardRefusal("+442079460958", true)).toBeNull();
  expect(forwardRefusal("+442079460958", false)).toBe("Calls go to US and Canada numbers only. An owner can allow calls to other countries on this page.");
  for (const abroad of [false, true]) {
    expect(forwardRefusal("+19005550123", abroad)).toBe("Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called.");
    expect(forwardRefusal("+18765550123", abroad)).toBe(ABROAD_WORDS.never); // EN361
  }
  expect(ABROAD_WORDS.help).toContain("Some +1 numbers outside the US and Canada stay blocked, because they are often used for call fraud.");
});

// the newest body of private.call_refused (fix round 1: 20261022173009_call_refused_global.sql) holds the same pattern and the same list
test("call_refused keeps the +1 list on or off, and lets through only a number outside the +1 area that is no global code", () => {
  const file = readdirSync("supabase/migrations").find((f) => f.endsWith("_call_refused_global.sql"));
  expect(file).toBeDefined();
  const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
  expect(sql).toContain(`when coalesce(p_abroad, false) and p_e164 ~ '${ABROAD_E164.source}'`);
  expect(/array\[([^\]]*)\]\) -- refused_global_codes/.exec(sql)?.[1]?.match(/\d{3}/g)?.sort()).toEqual([...REFUSED_GLOBAL_CODES].sort());
  expect(sql).toContain("else private.call_destination_refused(p_e164)");
});

// Task C174 fix round 1 (review I-1): the ITU's global codes are not countries; the switch never opens them, in the dialer, a contact's
// Call or a forward number, and the words say so
test.each([...REFUSED_GLOBAL_CODES])("with calls to other countries on, +%s is refused everywhere", (code) => {
  const e164 = `+${code}12345678`;
  expect(callableE164(e164, true)).toBe(false);
  expect(dialE164(`+${code} 1234 5678`, true)).toBeNull();
  expect(forwardRefusal(e164, true)).toBe(ABROAD_WORDS.never);
});
test("country codes that share their first digits with a global code are still called with the switch on", () => {
  for (const e164 of ["+97112345678", "+88612345678", "+8801712345678", "+99512345678"]) expect(callableE164(e164, true), e164).toBe(true);
  expect(ABROAD_WORDS.help).toContain("international premium-rate, satellite and network numbers, are never called");
  expect(ABROAD_WORDS.help).toContain("Premium numbers inside other countries are not blocked here.");
});

test("the words of the switch and of a refused call pass the claims check", () => {
  const words = [...Object.values(ABROAD_WORDS), CODE_MESSAGES.CL010!, CODE_MESSAGES.CL012!, CODE_MESSAGES.CL013!];
  expect(words.flatMap((w) => claimProblems(w))).toEqual([]);
});

// Task C174 (C169): the top bar's dialer follows the client's "Allow calls to other countries": on, a number typed with + and a code other
// than 1 is taken by call_start's rule; every +1 number keeps the list; a number with no + is still read as US or Canada. The person's own
// cell (My calls) stays US and Canada only, whatever any client's switch says.
test("the dialer takes a number outside the +1 area only with calls to other countries on; My calls' cell never does", () => {
  for (const typed of ["+44 20 7946 0958", "+44 (20) 7946-0958", "+442079460958"]) {
    expect(dialE164(typed, true), typed).toBe("+442079460958");
    expect(dialE164(typed, false), typed).toBeNull();
    expect(dialE164(typed), typed).toBeNull();
  }
  expect(dialE164("+55 11 98765 4321", true)).toBe("+5511987654321");
  for (const typed of ["+1 876 555 0123", "(876) 555-0123", "+1 900 555 0123", "+44", "44 20 7946 0958", "+44 20 7946 0958 ext 2", "+0 20 7946 0958"]) {
    expect(dialE164(typed, true), typed).toBeNull();
  }
  expect(dialE164("(312) 555-0123", true)).toBe("+13125550123");
  for (const typed of ["+44 20 7946 0958", "+55 11 98765 4321"]) expect(cellE164(typed), typed).toBeNull();
  expect(claimProblems(MY_CALLS_WORDS.dialInvalidAbroad)).toEqual([]);
});

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { clientCopyProblem, contentCheck, hasCardNumber, isStatusOnly, STATUS_ONLY_PACKS, twilioOff } from "@/lib/automation/content";
import { twilioCard } from "@/lib/connectors/twilio/spec";

const sms = { channel: "sms", purpose: "transactional", firstSms: false, businessName: "Northside" } as const;
const email = { ...sms, channel: "email" } as const;
const marketing = { ...sms, purpose: "marketing" } as const;
const internal = { ...sms, purpose: "internal" } as const;
const code = (text: string, opts: Parameters<typeof contentCheck>[1]) => {
  const result = contentCheck(text, opts);
  return result.ok ? null : result.code;
};

describe("first text: business name and opt-out", () => {
  test("a first SMS gets the business name and Reply STOP once", () => {
    expect(contentCheck("Hi Ana, we got your request.", { ...sms, firstSms: true })).toEqual({ ok: true, text: "Northside: Hi Ana, we got your request. Reply STOP to opt out." });
    expect(contentCheck("Northside here. Reply STOP to opt out.", { ...sms, firstSms: true })).toEqual({ ok: true, text: "Northside here. Reply STOP to opt out." });
  });
  test("each part is added only when it is missing, in any case", () => {
    expect(contentCheck("Hi Ana. Reply STOP to opt out.", { ...sms, firstSms: true })).toEqual({ ok: true, text: "Northside: Hi Ana. Reply STOP to opt out." });
    expect(contentCheck("NORTHSIDE: we got your request.", { ...sms, firstSms: true })).toEqual({ ok: true, text: "NORTHSIDE: we got your request. Reply STOP to opt out." });
    expect(contentCheck("Hi, northside here. reply   stop to end.", { ...sms, firstSms: true })).toEqual({ ok: true, text: "Hi, northside here. reply   stop to end." });
  });
  test("trailing spaces do not double up", () => {
    expect(contentCheck("We got it.  \n", { ...sms, firstSms: true })).toEqual({ ok: true, text: "Northside: We got it. Reply STOP to opt out." });
  });
  test("the business name is matched as a whole word, not inside another word", () => {
    expect(contentCheck("Your place is booked.", { ...sms, firstSms: true, businessName: "Ace" })).toEqual({ ok: true, text: "Ace: Your place is booked. Reply STOP to opt out." });
    expect(contentCheck("ACE here. Reply STOP to opt out.", { ...sms, firstSms: true, businessName: "Ace" })).toEqual({ ok: true, text: "ACE here. Reply STOP to opt out." });
    expect(contentCheck("Ace's team is on the way. Reply STOP to opt out.", { ...sms, firstSms: true, businessName: "Ace" })).toEqual({ ok: true, text: "Ace's team is on the way. Reply STOP to opt out." });
    expect(contentCheck("Cafeteria menu. Reply STOP to opt out.", { ...sms, firstSms: true, businessName: "Cafe" })).toEqual({ ok: true, text: "Cafe: Cafeteria menu. Reply STOP to opt out." });
    expect(contentCheck("Un caf\u00e9 vous attend. Reply STOP to opt out.", { ...sms, firstSms: true, businessName: "Caf\u00c9" })).toEqual({ ok: true, text: "Un caf\u00e9 vous attend. Reply STOP to opt out." });
  });
  test("a business name made of regex characters is matched as text", () => {
    const businessName = "A+B (Pty) Ltd.";
    expect(contentCheck("We got it.", { ...sms, firstSms: true, businessName })).toEqual({ ok: true, text: "A+B (Pty) Ltd.: We got it. Reply STOP to opt out." });
    expect(contentCheck("A+B (Pty) Ltd. here. Reply STOP to opt out.", { ...sms, firstSms: true, businessName })).toEqual({ ok: true, text: "A+B (Pty) Ltd. here. Reply STOP to opt out." });
    expect(contentCheck("AAB Pty here.", { ...sms, firstSms: true, businessName: "A+B" })).toEqual({ ok: true, text: "A+B: AAB Pty here. Reply STOP to opt out." });
  });
  test("a blank business name adds no prefix", () => {
    expect(contentCheck("We got it.", { ...sms, firstSms: true, businessName: "  " })).toEqual({ ok: true, text: "We got it. Reply STOP to opt out." });
  });
  test("only a first SMS is changed", () => {
    expect(contentCheck("Hi Ana.", sms)).toEqual({ ok: true, text: "Hi Ana." });
    expect(contentCheck("Hi Ana.", { ...email, firstSms: true })).toEqual({ ok: true, text: "Hi Ana." });
  });
  test("the business name is added after the checks, so it is never read as copy", () => {
    expect(contentCheck("We got it.", { ...sms, firstSms: true, businessName: "Guaranteed Leads Inc" })).toEqual({ ok: true, text: "Guaranteed Leads Inc: We got it. Reply STOP to opt out." });
  });
});

describe("card numbers and SSNs", () => {
  test.each(["4111 1111 1111 1111", "4111-1111-1111-1111", "4111111111111111", "123-45-6789"])("card number or SSN %s blocks", (number) => {
    expect(code(`My number is ${number} thanks`, sms)).toBe("CARD_NUMBER");
    expect(code(number, email)).toBe("CARD_NUMBER");
    expect(code(number, marketing)).toBe("CARD_NUMBER");
    expect(code(number, internal)).toBe("CARD_NUMBER");
  });
  test.each(["4111 1111 1111 1112", "+1 (212) 555-0123", "Invoice 1234567890123", "Call 212-555-0123 at 9:30"])("%s is not a card number", (text) => {
    expect(code(text, sms)).toBeNull();
    expect(hasCardNumber(text)).toBe(false);
  });
  // EN41: the same number written with look-alike characters still reaches the customer's phone as a number, so it is read folded.
  test.each([
    ["a card with en-dash separators", "4111\u20131111\u20131111\u20131111"],
    ["a card with em-dash separators", "4111\u20141111\u20141111\u20141111"],
    ["a card with a fullwidth digit", "\uff14111 1111 1111 1111"],
    ["a card written in fullwidth digits", "\uff14\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11"],
    ["a card with a zero-width space inside", "4111 11\u200b11 1111 1111"],
    ["a card with a zero-width space between groups", "4111\u200b 1111 1111 1111"],
    ["an SSN with en-dashes", "123\u201345\u20136789"],
    ["an SSN with a zero-width space", "123-4\u200b5-6789"],
  ])("%s is CARD_NUMBER", (_label, number) => {
    for (const opts of [sms, email, marketing, internal]) expect(code(`My number is ${number} thanks`, opts)).toBe("CARD_NUMBER");
    expect(hasCardNumber(number)).toBe(true);
  });
  test("folding does not make a harmless number a card", () => {
    expect(code("Call \uff0b1 (212) 555\u20130123", sms)).toBeNull();
    expect(code("4111\u20131111\u20131111\u20131112", sms)).toBeNull(); // fails Luhn
  });
  test("hasCardNumber is F's findSensitive", () => {
    expect(hasCardNumber("4111 1111 1111 1111")).toBe(true);
    expect(hasCardNumber("SSN 123456789")).toBe(true);
    expect(hasCardNumber("nothing here")).toBe(false);
  });
  test("a card number is reported before any other problem", () => {
    expect(code("We guarantee 20 more jobs. Only $99/mo. Card 4111 1111 1111 1111", marketing)).toBe("CARD_NUMBER");
  });
});

describe("Reg Z terms (marketing only)", () => {
  test.each([
    "Only $99/mo with 0 down payment",
    "Just $99 per month",
    "$1,299.50 a month, no hassle",
    "From $ 40 per mo",
    "Pay in 12 monthly payments",
    "36 equal payments",
    "No finance charge for 6 months",
    "Finance charges may apply",
    "36 months financing available",
    "Enjoy months of financing",
    "Only ＄99／mo", // fullwidth characters are folded first
    "Down​ payment",
  ])("%s blocks marketing and passes transactional and internal", (text) => {
    expect(code(text, marketing)).toBe("REG_Z_TERM");
    expect(code(text, sms)).toBeNull();
    expect(code(text, email)).toBeNull();
    expect(code(text, internal)).toBeNull();
  });
  test.each([
    "Spring special: 20% off any repair",
    "Pay $99 per visit",
    "We open at 9 in the morning for $5 a morning coffee",
    "Book 3 appointments this month",
    "Call 555-0123 for payments",
    "Your payment of $50 was received",
    "Make your 1st payment online",
    "Finance your project with the bank of your choice",
  ])("%s passes marketing", (text) => expect(code(text, marketing)).toBeNull());
});

describe("revenue promises (every purpose)", () => {
  test.each([
    "We guarantee 20 more jobs",
    "Guaranteed leads every week",
    "Enjoy guaranteed savings",
    "Sales guaranteed or your money back",
    "We guarantee you will get at least 20 more new leads this quarter",
    "We guarantee you more revenue",
    "Your revenue is guaranteed to grow",
    "Double your revenue in 30 days",
    "Double your bookings",
    "We will make you $10,000 richer",
    "We’ll make you rich",
    "We'll make you rich",
    "GUARANTEED JOBS",
    "We guarantee 2​0 more jobs",
    "We g​uarantee 20 more jobs",
  ])("%s blocks every purpose", (text) => {
    for (const opts of [sms, email, marketing, internal]) expect(code(text, opts)).toBe("REVENUE_PROMISE");
  });
  test.each([
    "Your satisfaction is guaranteed",
    "Backed by a 100% money-back guarantee",
    "We guarantee a reply within one business day.",
    "Our technicians are on time. We guarantee it. Jobs are scheduled Monday to Friday.",
    "We make you a priority",
    "Thanks for your leads form. We will make an appointment.",
    "We will call you tomorrow",
  ])("%s passes", (text) => {
    for (const opts of [sms, email, marketing, internal]) expect(code(text, opts)).toBeNull();
  });
  test("a Reg Z term is reported before a revenue promise", () => {
    expect(code("We guarantee 20 more jobs for $99/mo", marketing)).toBe("REG_Z_TERM");
  });
});

describe("a tool word in rendered text is not this gate's concern", () => {
  test("a contact named Claude still gets a message", () => {
    expect(contentCheck("Hi Claude, we got your request.", sms)).toEqual({ ok: true, text: "Hi Claude, we got your request." });
  });
});

describe("clientCopyProblem (the step's own text, EF7)", () => {
  test("a step whose own text names AI or the CRM is CLIENT_COPY_CLAIM; placeholders alone are not", () => {
    expect(clientCopyProblem("Our AI will call you about your file.")).toBe("CLIENT_COPY_CLAIM");
    expect(clientCopyProblem("Hi {{contact.first_name}}, {{business.name}} has an update on your file.")).toBeNull();
  });
  test("a contact called Claude never blocks: the authored text is clean, only the rendered text holds the name", () => {
    const authored = "Hi {{contact.first_name}}";
    expect(clientCopyProblem(authored)).toBeNull();
    const rendered = authored.replace("{{contact.first_name}}", "Claude");
    expect(clientCopyProblem(rendered)).toBe("CLIENT_COPY_CLAIM"); // why the caller must never pass rendered text
  });
  test.each([
    "We guarantee your approval",
    "You are pre-approved",
    "We can raise your credit score fast",
    "Use our CRM to track your file",
    "Powered by ChatGPT",
    "Our ＡＩ assistant is on it",
    "An A​I helper wrote this",
    "Your government program is ready",
  ])("authored claim or tool name: %s", (text) => expect(clientCopyProblem(text)).toBe("CLIENT_COPY_CLAIM"));
  test.each(["Your file has moved to review.", "Thanks for the documents. We will be in touch.", ""])("clean copy: %j", (text) => expect(clientCopyProblem(text)).toBeNull());
  test("a placeholder's key is not copy, a tool word beside it still is", () => {
    expect(clientCopyProblem("Update for {{event.crm_id}}: your file moved.")).toBeNull();
    expect(clientCopyProblem("{{draft.ai_reply}}")).toBeNull();
    expect(clientCopyProblem("Our AI says {{contact.first_name}}")).toBe("CLIENT_COPY_CLAIM");
  });
});

describe("status-only packs", () => {
  test("STATUS_ONLY_PACKS is exactly funding and credit-repair", () => expect([...STATUS_ONLY_PACKS].sort()).toEqual(["credit-repair", "funding"]));
  test("isStatusOnly", () => {
    expect(isStatusOnly("funding")).toBe(true);
    expect(isStatusOnly("credit-repair")).toBe(true);
    for (const other of ["home-services", "Funding", "funding ", "", null]) expect(isStatusOnly(other)).toBe(false);
  });
  // Ruling EN962 (F2-N): of the status-only packs only credit repair may not use Twilio, the Twilio card's one hidden pack; the SQL twin
  // private.twilio_off names funding the same way (funding_f2_n.test.sql)
  test("twilioOff: credit repair only, the Twilio card's hidden pack", () => {
    expect(STATUS_ONLY_PACKS.filter(twilioOff)).toEqual(["credit-repair"]);
    for (const other of ["funding", "home-services", "", null]) expect(twilioOff(other)).toBe(false);
    expect(twilioCard.hiddenForPacks).toEqual(STATUS_ONLY_PACKS.filter(twilioOff));
  });
  test("the TypeScript list is the one in the newest migration that defines private.status_only_sms", () => {
    const dir = "supabase/migrations";
    const defining = readdirSync(dir)
      .filter((file) => file.endsWith(".sql"))
      .sort()
      .map((file) => ({ file, sql: readFileSync(`${dir}/${file}`, "utf8") }))
      .filter(({ sql }) => /create\s+(?:or\s+replace\s+)?function\s+private\.status_only_sms\s*\(/i.test(sql));
    expect(defining.length).toBeGreaterThan(0);
    const { sql } = defining[defining.length - 1]!;
    const start = sql.search(/create\s+(?:or\s+replace\s+)?function\s+private\.status_only_sms\s*\(/i);
    const body = /\$\$[\s\S]*?\$\$/.exec(sql.slice(start))?.[0] ?? "";
    const list = /pack_key\s+in\s*\(([^)]*)\)/i.exec(body)?.[1];
    expect(list, "could not read the pack keys from the SQL body; update this test with the new shape").toBeDefined();
    const keys = [...list!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
    expect(keys).toEqual([...STATUS_ONLY_PACKS].sort());
  });
});

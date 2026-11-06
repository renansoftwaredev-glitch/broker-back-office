// A2P help (engine Task 29): the form's rules with each of Twilio's limits, the review before any fee (every failed rule in words with the
// carrier code it prevents), the content-class gate, the fees, the rejection codes in our words, and the prefill from what Trifecta holds.
// Facts from task-29-verify.md (read 2026-10-12) and Rulings EN123-EN126.
import { describe, expect, test } from "vitest";
import {
  A2P_CODES,
  A2P_FEES,
  A2P_STEP_MODES,
  a2pStatus,
  type A2pDraft,
  a2pFormSchema,
  codeInfo,
  CONTACT,
  feeLine,
  prefillFrom,
  reopenFields,
  reviewA2p,
  type Restricted,
  type SitePage,
} from "@/lib/connectors/twilio/a2p-checks";

const NOW = new Date("2026-10-13T12:00:00Z");
const PRIVACY =
  "Privacy policy. We use your phone number only to text you about your request. Mobile numbers and text messaging consent are not shared with third parties or affiliates for marketing purposes.";
const SITE: { home: SitePage; privacy: SitePage } = { home: "Acme Heating LLC, heating repair in Chicago. Call us.", privacy: PRIVACY };

// A form that passes every rule: a business with an EIN, Low Volume Standard.
const good = (): A2pDraft => ({
  has_ein: "yes",
  brand_type: "low_volume_standard",
  legal_name: "Acme Heating LLC",
  ein: "12-3456789",
  business_type: "Limited Liability Corporation",
  company_type: "private",
  industry: "Construction",
  street: "123 Main St",
  city: "Chicago",
  region: "IL",
  postal_code: "60601",
  country: "US",
  website: "https://acmeheating.example",
  privacy_url: "https://acmeheating.example/privacy",
  terms_url: "https://acmeheating.example/terms",
  rep_first_name: "Ana",
  rep_last_name: "Silva",
  rep_title: "Owner",
  rep_email: "ana@acmeheating.example",
  rep_phone: "+13125550100",
  direct_lending: "no",
  restricted: [],
  description: "Acme Heating LLC texts customers who asked for a repair visit: booking confirmations, reminders and replies to their questions.",
  message_flow:
    "Customers enter their number on the booking form at https://acmeheating.example/book and tick an unticked box: 'Acme Heating LLC may text me about my visit. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.'",
  samples: [
    "Acme Heating LLC: your repair visit is booked for [date] at [time]. Reply STOP to opt out.",
    "Acme Heating LLC: our technician [first name] is on the way and will arrive in about 30 minutes.",
  ],
  help_message: "Acme Heating LLC: for help, call +13125550100 or email help@acmeheating.example. Reply STOP to opt out.",
  stop_message: "Acme Heating LLC: you will not get any more texts from us. Reply START to get them again.",
  has_embedded_links: false,
  has_embedded_phone: false,
});
const review = (change: Partial<A2pDraft> = {}, site = SITE) => reviewA2p({ ...good(), ...change }, site, NOW);
const rules = (change: Partial<A2pDraft> = {}, site = SITE) => review(change, site).map((p) => p.rule);
const codes = (change: Partial<A2pDraft> = {}, site = SITE) => review(change, site).map((p) => p.code);
const failures = (change: Partial<A2pDraft> = {}, site = SITE) => review(change, site).filter((p) => !p.warning);

describe("the form", () => {
  test("a good form has no problem, and parses with the EIN written with its dash", () => {
    expect(review()).toEqual([]);
    const parsed = a2pFormSchema.safeParse({ ...good(), ein: "123456789" });
    expect(parsed.success && parsed.data.ein).toBe("12-3456789");
  });

  test.each([
    ["description", 39, 40, 4_096, 4_097],
    ["message_flow", 39, 40, 2_048, 2_049], // Twilio's two pages say 2,048 and 2,049: the safe one (carry 9)
    ["help_message", 19, 20, 320, 321],
    ["stop_message", 19, 20, 320, 321],
  ] as const)("%s: from %i+1 to %i characters", (field, under, low, high, over) => {
    const fill = (n: number) => `Acme Heating LLC ${"x".repeat(n - 17)}`; // names the business, so only the length counts
    const at = (n: number) => review({ [field]: fill(n) }).filter((p) => p.rule === "form" && p.fields.includes(field));
    expect(at(under)).toHaveLength(1);
    expect(at(low)).toEqual([]);
    expect(at(high)).toEqual([]);
    expect(at(over)).toHaveLength(1);
  });

  test("two to five sample messages, each 20 to 1,024 characters", () => {
    const sample = (n: number) => `Acme Heating LLC: ${"y".repeat(n - 18)}`;
    const about = (samples: string[]) => review({ samples }).filter((p) => p.rule === "form" && p.fields.includes("samples"));
    expect(about([good().samples![0]!])).toHaveLength(1);
    expect(about([...good().samples!, sample(30), sample(40), sample(50)])).toEqual([]);
    expect(about([...good().samples!, sample(30), sample(40), sample(50), sample(60)])).toHaveLength(1);
    expect(about([good().samples![0]!, sample(19)])).toHaveLength(1);
    expect(about([good().samples![0]!, sample(1_024)])).toEqual([]);
    expect(about([good().samples![0]!, sample(1_025)])).toHaveLength(1);
  });

  test("every field a path needs is asked for, in words", () => {
    const missing = review({ legal_name: "", rep_email: "", website: "", direct_lending: undefined }).filter((p) => p.rule === "form");
    expect(missing.map((p) => p.fields[0])).toEqual(expect.arrayContaining(["legal_name", "rep_email", "website", "direct_lending"]));
    for (const p of missing) expect(p.words).toMatch(/^[A-Z][^{}]*[.]$/);
    // a public company also gives a brand contact email and its stock (verify item 3)
    expect(review({ company_type: "public" }).filter((p) => p.rule === "form").map((p) => p.fields[0]).sort()).toEqual(["brand_contact_email", "stock_exchange", "stock_ticker"]);
  });

  test("a business with an EIN cannot pick the sole-proprietor path", () => {
    const problems = review({ brand_type: "sole_proprietor" });
    expect(problems).toContainEqual(expect.objectContaining({ code: "30915", fields: ["brand_type"], warning: false }));
    // and a business without one registers only as a sole proprietor, with its mobile for Twilio's code
    expect(review({ has_ein: "no", brand_type: "standard" })).toContainEqual(expect.objectContaining({ fields: ["brand_type"], warning: false }));
    const sole = review({ has_ein: "no", brand_type: "sole_proprietor", ein: "", business_type: undefined, company_type: undefined, mobile: "" });
    expect(sole.filter((p) => !p.warning).map((p) => p.fields[0])).toEqual(["mobile"]);
    expect(review({ has_ein: "no", brand_type: "sole_proprietor", ein: "", mobile: "+13125550111" })).toEqual([]);
    expect(review({ has_ein: "no", brand_type: "sole_proprietor", ein: "", mobile: "+447700900123" })).toContainEqual(expect.objectContaining({ fields: ["mobile"] }));
  });

  test("a DUNS number is refused", () => {
    for (const ein of ["12-345-6789", "DUNS 123456789"]) {
      const problem = review({ ein }).find((p) => p.fields.includes("ein"));
      expect(problem?.words, ein).toMatch(/D-U-N-S/);
      expect(problem?.warning).toBe(false);
    }
  });

  test("the EIN's shape: nine digits, with or without the dash", () => {
    expect(rules({ ein: "1234567" })).toContain("form");
    expect(review({ ein: "123456789" })).toEqual([]);
  });
});

describe("the review before any fee", () => {
  test("the pre-submit review lists every failed rule with its carrier code", () => {
    const problems = review(
      {
        rep_email: "ana.acme@gmail.com",
        message_flow: "Customers sign up on our website and we text them whenever we have news to share with them.",
        samples: ["Hi there, your visit is booked for tomorrow at 9.", "See the offer at http://bit.ly/acme-deal now please."],
        help_message: "Reply to this text if you need anything at all from us.",
        description: "Customers sign up on our website and we text them whenever we have news to share with them.",
        direct_lending: "yes",
      },
      { home: null, privacy: "We may share your phone number with third parties and marketing partners." },
    );
    const byCode = new Map(problems.map((p) => [p.code, p]));
    for (const code of ["30891", "30932", "30924", "30890", "30893", "30892", "30963", "30964", "30911", "30895", "30971"]) expect(byCode.has(code), code).toBe(true);
    for (const p of problems) {
      expect(p.words).toMatch(/^[A-Z]/);
      expect(p.words).not.toMatch(/\{\{|undefined|null/);
      expect(p.fields.length).toBeGreaterThan(0);
    }
    expect(byCode.get("30971")!.warning).toBe(true); // a free-mail address may pass when the site publishes it (EN126)
    expect(byCode.get("30891")!.warning).toBe(false);
  });

  test("a website that redirects says to use the final address", () => {
    const problem = review({}, { home: { movedTo: "https://www.acmeheating.example/" }, privacy: PRIVACY }).find((p) => p.fields.includes("website"));
    expect(problem).toMatchObject({ code: "30891", warning: false });
    expect(problem!.words).toContain("https://www.acmeheating.example/");
    expect(problem!.words).toMatch(/final address/);
    expect(review({}, { home: SITE.home, privacy: null }).find((p) => p.fields.includes("privacy_url"))).toMatchObject({ code: "30908", warning: false });
  });

  test("a privacy policy that allows sharing phone numbers, or never says it does not, fails 30932", () => {
    expect(codes({}, { home: SITE.home, privacy: "We share your phone number with third parties." })).toContain("30932");
    expect(codes({}, { home: SITE.home, privacy: "We respect your privacy and keep your data safe." })).toContain("30932");
    expect(codes()).not.toContain("30932");
  });

  test("an EIN issued in the last 15 days warns and does not block", () => {
    // EN126: Twilio says a new EIN takes 30 to 90 days to reach the tax databases; the warning covers that span, from the date given
    for (const day of ["2026-10-05", "2026-08-01"]) {
      const problems = review({ ein_issued_on: day });
      expect(problems, day).toHaveLength(1);
      expect(problems[0]).toMatchObject({ rule: "ein_new", warning: true });
      expect(problems[0]!.words).toMatch(/30 to 90 days/);
    }
    expect(review({ ein_issued_on: "2026-06-01" })).toEqual([]);
  });

  test("a free-mail business email fails 30971", () => {
    const problem = review({ rep_email: "owner@yahoo.com" }).find((p) => p.code === "30971");
    expect(problem).toMatchObject({ fields: ["rep_email"], warning: true });
    expect(review({ rep_email: "ana@acmeheating.example" }).find((p) => p.code === "30971")).toBeUndefined();
  });

  test("samples without the business name or opt-out text fail 30893", () => {
    expect(codes({ samples: ["Your visit is booked for [date] at [time]. Reply STOP to opt out.", "Acme Heating LLC: your technician is on the way now."] })).toContain("30893");
    expect(codes({ samples: ["Acme Heating LLC: your visit is booked for [date].", "Acme Heating LLC: your technician is on the way now."] })).toContain("30893");
    expect(codes({ samples: ["Acme Heating LLC: hi {{contact.first_name}}, your visit is booked.", good().samples![0]!] })).toContain("30893");
  });

  test("a shortened or http link fails 30892", () => {
    const short = review({ samples: [good().samples![0]!, "Acme Heating LLC: book again at https://bit.ly/acme1 any time."], has_embedded_links: true });
    expect(short.map((p) => p.code)).toEqual(expect.arrayContaining(["30892", "30963"]));
    const plain = review({ samples: [good().samples![0]!, "Acme Heating LLC: book again at http://acmeheating.example/book any time."], has_embedded_links: true });
    expect(plain.map((p) => p.code)).toEqual(expect.arrayContaining(["30892", "30964"]));
    expect(review({ samples: [good().samples![0]!, "Acme Heating LLC: book again at https://acmeheating.example/book any time."], has_embedded_links: true })).toEqual([]);
  });

  test("the link and phone boxes match the samples", () => {
    expect(failures({ samples: [good().samples![0]!, "Acme Heating LLC: book again at https://acmeheating.example/book any time."] }).map((p) => p.fields)).toContainEqual(["has_embedded_links"]);
    expect(codes({ has_embedded_phone: true })).toContain("30889");
  });

  test("description, opt-in flow and samples may not be copies of each other (30911)", () => {
    expect(codes({ description: good().message_flow })).toContain("30911");
    expect(codes({ samples: [good().samples![0]!, good().samples![0]!] })).toContain("30911");
  });

  test("the opt-in wording needs the frequency, the rates line and STOP (30924); the help reply names the business and a contact (30890)", () => {
    for (const cut of ["Message frequency varies. ", "Message and data rates may apply. ", "Reply STOP to opt out, "]) {
      expect(codes({ message_flow: good().message_flow!.replace(cut, "") }), cut).toContain("30924");
    }
    expect(codes({ help_message: "For help, call +13125550100. Reply STOP to opt out of these texts." })).toContain("30890");
    expect(codes({ help_message: "Acme Heating LLC: reply to this text for help. Reply STOP to opt out." })).toContain("30890");
  });

  test("a direct lender says so in the description (30895)", () => {
    expect(codes({ direct_lending: "yes" })).toContain("30895");
    expect(codes({ direct_lending: "yes", description: `${good().description!} Direct Lending: we make our own loans to customers.` })).not.toContain("30895");
  });
});

describe("the content-class gate", () => {
  test.each([
    ["credit repair", "credit_repair", "30950", "Acme helps customers repair your credit and raise scores fast."],
    ["loan marketing", "loan_marketing", "30942", "Acme sends payday loan offers to people who signed up on our site."],
    ["debt reduction", "debt_reduction", "30949", "Acme offers debt consolidation and debt relief plans to customers."],
    ["third-party debt collection", "debt_collection", "30943", "Acme is a collection agency collecting debts on behalf of lenders."],
    ["third-party lead generation", "lead_generation", "30951", "Acme collects leads and we sell the leads to partner companies."],
    ["SHAFT (tobacco)", "tobacco", "30958", "Acme Vape Shop texts customers about new vape flavors in stock."],
  ])("the content-class gate refuses a %s use case before any API call", (_name, declared, code, description) => {
    for (const change of [{ restricted: [declared as Restricted] }, { description }]) {
      const problem = review(change).find((p) => p.code === code);
      expect(problem, JSON.stringify(change)).toMatchObject({ rule: "content_class", warning: false });
      expect(problem!.words).toMatch(/never accept/);
      expect(A2P_CODES[code]!.resubmittable).toBe(false);
    }
  });

  test("first-party lead follow-up is not refused (EN126: only third-party lead generation)", () => {
    expect(codes({ description: `${good().description!} We follow up on leads from our own website.` })).not.toContain("30951");
  });
});

describe("fees, codes and steps", () => {
  test("the fees, checked 2026-10-12 (EN125)", () => {
    expect(A2P_FEES).toEqual({
      checkedOn: "2026-10-12",
      byType: {
        sole_proprietor: { oneTimeCents: 1950, monthlyCents: 200 },
        low_volume_standard: { oneTimeCents: 1950, monthlyCents: 150 },
        standard: { oneTimeCents: 6100, monthlyCents: 1000 },
      },
    });
    expect(feeLine("standard")).toBe("Twilio charges our Twilio account $61 once and $10 a month for this registration. A rejected registration still costs the $61.");
    expect(feeLine("low_volume_standard")).toBe("Twilio charges our Twilio account $19.50 once and $1.50 a month for this registration. A rejected registration still costs the $19.50.");
  });

  test("every resubmittable code in A2P_CODES names at least one field", () => {
    expect(Object.keys(A2P_CODES).length).toBeGreaterThanOrEqual(54);
    for (const [code, info] of Object.entries(A2P_CODES)) {
      if (info.resubmittable) expect(info.fields.length, code).toBeGreaterThan(0);
      expect(info.meaning, code).toMatch(/^[A-Z]/);
      expect(info.fix, code).toMatch(/^[A-Z]/);
    }
    for (let code = 30942; code <= 30962; code++) expect(A2P_CODES[String(code)]!.resubmittable, String(code)).toBe(false);
    expect(A2P_CODES["30915"]!.resubmittable).toBe(false);
    expect(A2P_CODES["30915"]!.fix).toMatch(/new brand/);
    for (const code of ["30914", "30918"]) expect(A2P_CODES[code]!.fix, code).toMatch(/new \$15/);
  });

  test("an unknown code shows Twilio's code and its page", () => {
    expect(codeInfo("30999")).toMatchObject({ meaning: "Twilio code 30999", link: "https://www.twilio.com/docs/api/errors/30999" });
    expect(codeInfo("30950")).toMatchObject({ resubmittable: false, link: "https://www.twilio.com/docs/api/errors/30950" });
  });

  test("Fix and resubmit reopens only the fields the codes name", () => {
    expect(reopenFields(["30893", "30890"]).sort()).toEqual(["help_message", "samples"]);
    expect(reopenFields(["30950"])).toEqual([]);
  });

  test("every step is guided: a client's own account files nothing by API (EN123)", () => {
    expect(A2P_STEP_MODES).toEqual({ profile: "console", brand: "console", service_link: "console", campaign: "console" });
  });
});

describe("prefill", () => {
  test("prefill takes the name, address and samples from the client and leaves no placeholder", () => {
    const form = prefillFrom({
      name: "Acme Heating LLC",
      address: "123 Main St, Chicago, IL 60601",
      phone: "+13125550100",
      email: "ana@acmeheating.example",
      bodies: [
        "Hi {{contact.first_name}}, your visit with {{business.name}} is on {{appointment.when}}.",
        "{{business.name}}: thanks for your visit! Leave us a review: {{review.link}}",
        "Hi {{contact.first_name}}, your visit with {{business.name}} is on {{appointment.when}}.", // a copy is taken once
      ],
    });
    expect(form).toMatchObject({ legal_name: "Acme Heating LLC", street: "123 Main St", city: "Chicago", region: "IL", postal_code: "60601", country: "US", rep_email: "ana@acmeheating.example" });
    expect(form.samples).toHaveLength(2);
    for (const text of [...form.samples!, form.description!, form.message_flow!, form.help_message!, form.stop_message!]) {
      expect(text).not.toMatch(/\{\{|\}\}/);
      expect(text).toContain("Acme Heating LLC");
    }
    for (const sample of form.samples!) expect(sample).toMatch(/STOP/);
    expect(form.samples![0]).toContain("[first name]");
    // no question is answered for the owner
    expect(form.has_ein).toBeUndefined();
    expect(form.direct_lending).toBeUndefined();
    // with no template, two plain samples still come
    expect(prefillFrom({ name: "Acme", address: "Somewhere", phone: null, email: null, bodies: [] }).samples).toHaveLength(2);
    expect(prefillFrom({ name: "Acme", address: "Somewhere", phone: null, email: null, bodies: [] }).street).toBe("Somewhere");
  });
});

describe("the status (EN124)", () => {
  const status = (brand: string | null, campaign: string | null, type: "sole_proprietor" | "standard" = "standard", identity: string | null = null) =>
    a2pStatus({ brand_type: type, brand_status: brand, brand_identity_status: identity, campaign_status: campaign });
  test("Twilio's values become gate 5's status", () => {
    expect(status(null, null)).toBe("not_started");
    for (const brand of ["PENDING", "IN_REVIEW", "DELETION_PENDING", "DELETION_FAILED"]) expect(status(brand, null), brand).toBe("submitted");
    expect(status("APPROVED", null)).toBe("submitted");
    expect(status("APPROVED", "IN_PROGRESS")).toBe("submitted");
    expect(status("APPROVED", "APPROVED")).toBe("submitted"); // a campaign is approved at VERIFIED, not APPROVED
    expect(status("APPROVED", "VERIFIED")).toBe("approved");
    expect(status("FAILED", null)).toBe("rejected");
    expect(status("APPROVED", "FAILED")).toBe("rejected");
    expect(status("SUSPENDED", "VERIFIED")).toBe("suspended");
    expect(status("APPROVED", "SUSPENDED")).toBe("suspended");
  });
  test("a sole proprietor's brand counts as approved only once its code was answered", () => {
    expect(status("APPROVED", "VERIFIED", "sole_proprietor", "UNVERIFIED")).toBe("submitted");
    expect(status("APPROVED", "VERIFIED", "sole_proprietor", "VERIFIED")).toBe("approved");
  });
});

describe("fix round 1 (review I1, M5, M6)", () => {
  test("Fix and resubmit never reopens the EIN question or the registration type; an unknown or missing code reopens the rejected step's own fields", () => {
    expect(reopenFields(["30915"], "brand")).toEqual([]);
    for (const step of ["brand", "campaign"] as const) {
      for (const codes of [[], ["30999"]]) {
        const fields = reopenFields(codes, step);
        expect(fields, `${step} ${codes}`).not.toContain("has_ein");
        expect(fields, `${step} ${codes}`).not.toContain("brand_type");
      }
    }
    expect(reopenFields([], "brand")).toEqual(expect.arrayContaining(["legal_name", "ein", "street", "rep_email"]));
    expect(reopenFields([], "brand")).not.toContain("samples");
    expect(reopenFields([], "campaign")).toEqual(expect.arrayContaining(["description", "message_flow", "samples", "privacy_url", "has_embedded_links"]));
    expect(reopenFields([], "campaign")).not.toContain("legal_name");
    expect(reopenFields(["30893", "30999"], "campaign")).toEqual(expect.arrayContaining(["samples", "description"]));
  });

  test("the prefilled opt-in is a marked placeholder the owner must replace, and the review blocks it until they do", () => {
    const form = prefillFrom({ name: "Acme Heating LLC", address: null, phone: "+13125550100", email: null, bodies: [] });
    expect(form.message_flow).toMatch(/^\[Describe /);
    const problem = reviewA2p({ ...good(), message_flow: form.message_flow }, SITE, NOW).find((p) => p.rule === "placeholder");
    expect(problem).toMatchObject({ fields: ["message_flow"], warning: false });
    expect(problem!.words).toMatch(/^Replace the part in brackets/);
    // brackets for the parts of a sample that change are not a placeholder
    expect(rules().includes("placeholder")).toBe(false);
  });

  test("a direct lender's \"loan offer\" sample and a restaurant's wine or beer sample are refused, with words to reword them (review M6, [A])", () => {
    const lender = review({ direct_lending: "yes", description: `${good().description!} Direct Lending: we make our own loans.`, samples: [good().samples![0]!, "Acme Heating LLC: your loan offer is ready to review. Reply STOP to opt out."] });
    expect(lender.find((p) => p.code === "30942")).toMatchObject({ rule: "content_class", warning: false });
    expect(lender.find((p) => p.code === "30942")!.words).toMatch(/change the wording/);
    for (const drink of ["wine", "beer"]) {
      const bar = review({ samples: [good().samples![0]!, `Acme Heating LLC: tonight's ${drink} special is on the menu at our bistro.`] });
      expect(bar.find((p) => p.code === "30955"), drink).toMatchObject({ rule: "content_class", warning: false });
      expect(bar.find((p) => p.code === "30955")!.words, drink).toMatch(/change the wording/);
    }
  });
});

// Flakes-2 round 2 (C386, EN610): the help reply's contact check (CONTACT, 30890) read its email shape once per character of an unbroken
// run (quadratic). Its email now starts only where a run starts; CONTACT is only ever tested, so its first match is all that counts.
describe("CONTACT is linear and finds what it found before", () => {
  const START = String.raw`(?<![^\s@])`;
  const OLD = new RegExp(CONTACT.source.replace(START, ""), CONTACT.flags); // the pattern before C386
  const first = (pattern: RegExp, text: string) => {
    const m = pattern.exec(text);
    return m && [m.index, m[0]];
  };
  const every = (pattern: RegExp, text: string) => [...text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))].map((m) => [m.index, m[0]]);

  test("checks a 200,000-character run with no space and no @ in well under a second", () => {
    const run = "y".repeat(200_000);
    const started = performance.now();
    expect(CONTACT.test(run)).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
  test("is the old pattern with its email started at a run's start, with the same flags", () => {
    expect(CONTACT.source.startsWith(START)).toBe(true);
    expect(OLD.source.startsWith(String.raw`[^\s@]+@[^\s@]+\.[^\s@]+|`)).toBe(true);
    expect(CONTACT.flags).toBe("i");
  });
  test.each([
    ["plain", "ana@acme.com"],
    ["dotted", "ana.b.cruz@acme.com"],
    ["plus-tagged", "ana+leads@acme.com"],
    ["subdomain", "ana@mail.acme.co.uk"],
    ["at the start of a line", "ana@acme.com for help"],
    ["in the middle of a line", "Acme: email ana@acme.com for help."],
    ["at the end of a line", "Acme: for help, email ana@acme.com"],
    ["inside <>", "Acme <help@acme.com>"],
    ["inside ()", "Acme (help@acme.com)"],
    ["after another @", "a@b@c.com"],
    ["two in one line", "ana@acme.com or bob@x.io"],
    ["glued to punctuation", "Email:ana@acme.com, thanks."],
    ["no top-level label", "user@host"],
    ["a one-letter top-level label", "ab@cd.e"],
    ["a long run, then a real email", `${"y".repeat(5_000)} help@acme.com`],
    ["a long run glued to a real email", `${"y".repeat(5_000)}help@acme.com`],
    ["two @ first", "@@ana@acme.com"],
    ["a phone, no email", "Acme: for help, call +13125550100."],
    ["a phone with brackets", "Acme: call (312) 555-0100 for help."],
    ["neither", "Acme Heating LLC: reply to this text for help."],
  ])("%s: the same first match and every match as the old pattern", (_shape, text) => {
    expect(first(CONTACT, text)).toEqual(first(OLD, text));
    expect(every(CONTACT, text)).toEqual(every(OLD, text));
  });
});

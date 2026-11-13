import { expect, test } from "vitest";
import { demoBand, GOAL_WORDS, type OfficeInput, officeInput, officeParts, packageWords, PART_KEYS, townOf } from "@/lib/demo/office-parts";
import { FINGERPRINTS } from "@/lib/business-audit/fingerprints";
import { TRADES } from "@/lib/demo/trades";
import { claimProblems, TOOL_WORDS, vendorProblem } from "@/lib/funding/claims";

// Task DS-5 (demo-sprint-spec.md §5 Flow C, §6, §8): the full office's nine parts, in the sales brief's P1b order, each showing the
// prospect's business; only the receptionist is live, the other eight are sample data; every fixed word passes §8's checks. Task DS-6
// (EN818): four more parts before Results, thirteen in all; no financing or lender word on any of them (funding-offer-policy).
const VALLEY: OfficeInput = {
  business: "Valley Heating & Air",
  trade: "hvac",
  town: "Allentown",
  services: ["Furnace repair", "AC tune-up"],
  fee: { cents: 8900, label: "diagnostic" },
  phone: "+16105550142",
};
// every shape the parts take: each trade, with and without a town, services, a fee and a phone
const INPUTS: OfficeInput[] = [
  VALLEY,
  ...TRADES.map((trade, i) => ({
    business: `Ridge ${trade} Co`,
    trade,
    town: i % 2 ? null : "Easton",
    services: i % 3 ? [] : ["Service call"],
    fee: i % 2 ? null : { cents: 4950, label: "trip" as const },
    phone: i % 2 ? null : "+14845550177",
  })),
];

// every string a part holds, however deep
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
// §8: no promised outcome ("more jobs", "never miss", a percentage gain) and no voice claim before voice ships
// EN823 (DS-6 review M4, M6): nor a drive "shortest" or "less time", nor a percentage
const PROMISE =
  /never miss|more (?:jobs|calls|leads|customers|revenue|sales|reviews|bookings)|guarantee|\bincreas|\bboost|\bdouble|\bvoice\b|\bspeaks?\b|\bshortest\b|less time|\d\s*%|percent/i;

test("thirteen parts in order: the P1b nine, then DS-6's four, with Results last", () => {
  expect(PART_KEYS).toEqual([
    "receptionist",
    "text-back",
    "speed-to-lead",
    "quote-follow-up",
    "reminders",
    "reviews",
    "invoices",
    "inbox-brief",
    "estimates",
    "dispatch",
    "payments",
    "marketing",
    "results",
  ]);
  expect(officeParts(VALLEY).map((p) => p.key)).toEqual([...PART_KEYS]);
  expect(officeParts(VALLEY).map((p) => p.ownerSays)).toEqual([
    "We miss calls, or nobody answers after hours",
    "Missed callers go to the next guy",
    "Web leads sit for hours",
    "Quotes go quiet",
    "No-shows and forgotten appointments",
    "Our reviews are thin, or bad",
    "Customers pay late",
    "I'm buried in the inbox",
    "Quotes take forever and people don't sign",
    "My techs' days are chaos",
    "Getting paid is a hassle, and big jobs stall",
    "Slow season, and old customers never come back",
    "I don't know what's working",
  ]);
  expect(officeParts(VALLEY).slice(8).map((p) => p.title)).toEqual(["Estimates and e-sign", "Dispatch and scheduling", "Payments and payment plans", "Marketing", "Results page"]);
});

test("only the receptionist is live; the other twelve are demo data with sample steps", () => {
  for (const input of INPUTS) {
    const parts = officeParts(input);
    expect(parts.filter((p) => !p.demo).map((p) => p.key)).toEqual(["receptionist"]);
    expect(parts[0]!.steps).toEqual([]);
    for (const part of parts.slice(1)) expect(part.steps.length, part.key).toBeGreaterThanOrEqual(3);
  }
});

test("every part shows the business: in its line, and on a screen of each sample part", () => {
  for (const input of INPUTS) {
    for (const part of officeParts(input)) {
      expect(part.line, part.key).toContain(input.business);
      if (part.demo) expect(part.steps.some((s) => strings(s).some((t) => t.includes(input.business))), part.key).toBe(true);
    }
  }
});

test("the town and the services show where a part uses them, and the trade's noun stands in for no services", () => {
  const valley = officeParts(VALLEY);
  const lead = strings(valley.find((p) => p.key === "speed-to-lead"));
  expect(lead.some((t) => t.includes("Allentown"))).toBe(true);
  expect(strings(valley.find((p) => p.key === "text-back")).some((t) => t.includes("Furnace repair"))).toBe(true);
  expect(strings(valley.find((p) => p.key === "inbox-brief")).some((t) => t.includes("AC tune-up"))).toBe(true);
  const bare = officeParts({ ...VALLEY, town: null, services: [] });
  expect(strings(bare.find((p) => p.key === "text-back")).some((t) => t.includes("Furnace repair"))).toBe(true); // "furnace", trades.ts
  expect(strings(bare).some((t) => /, $|, ·|undefined|null/.test(t))).toBe(false);
  expect(strings(officeParts({ ...VALLEY, trade: "other", services: [] })).some((t) => t.includes("Service visit"))).toBe(true);
});

test("the invoice uses the prospect's own fee, and its total adds up", () => {
  const rows = (input: OfficeInput) => {
    const screen = officeParts(input).find((p) => p.key === "invoices")!.steps[0]!.screen;
    const total = screen.find((b) => b.kind === "total");
    return total?.kind === "total" ? total.rows : [];
  };
  expect(rows(VALLEY)).toEqual([["Diagnostic fee", "$89.00"], ["Furnace repair, parts and labor", "$185.00"], ["Total due", "$274.00"]]);
  expect(rows({ ...VALLEY, fee: { cents: 4950, label: "trip" } })[0]).toEqual(["Trip fee", "$49.50"]);
  expect(rows({ ...VALLEY, fee: null })).toEqual([["Service visit", "$95.00"], ["Furnace repair, parts and labor", "$185.00"], ["Total due", "$280.00"]]);
});

test("each part names the package that includes it (§5 Flow C); the rest are Renan's call (§11 Q3)", () => {
  expect(Object.fromEntries(officeParts(VALLEY).map((p) => [p.key, p.package?.option ?? null]))).toEqual({
    receptionist: 1,
    "text-back": 1,
    "speed-to-lead": null,
    "quote-follow-up": 2,
    reminders: 3,
    reviews: 2,
    invoices: 3,
    "inbox-brief": null,
    estimates: null,
    dispatch: null,
    payments: null,
    marketing: null,
    results: null,
  });
  const [receptionist, , lead] = officeParts(VALLEY);
  expect(packageWords(receptionist!)).toBe("Included in Option 1, Every call answered.");
  expect(packageWords(lead!)).toBe("Ask us which package includes this.");
});

test("the band says it is demo data for this business (§5 Flow C)", () => {
  expect(demoBand("Valley Heating & Air")).toBe("Demo data: a sample of how this works for Valley Heating & Air. Not real customers or results.");
});

test("every fixed word passes §8: no tool or vendor name, no promise, no voice claim", () => {
  const words = [...new Set(INPUTS.flatMap((input) => [...strings(officeParts(input)), demoBand(input.business), ...officeParts(input).map(packageWords)])), ...Object.values(GOAL_WORDS)];
  expect(words.length).toBeGreaterThan(200);
  for (const text of words) {
    expect(claimProblems(text), text).toEqual([]);
    expect(vendorProblem(text), text).toBe(false);
    expect(PROMISE.test(text), text).toBe(false);
    for (const tool of TOOL_WORDS) if (tool !== "AI" && tool !== "A.I.") expect(text.toLowerCase().includes(tool.toLowerCase()), `${tool} in ${text}`).toBe(false);
  }
});

test("sample people and links are made up: 555-01xx numbers and example.com addresses only", () => {
  const words = INPUTS.flatMap((input) => strings(officeParts(input)));
  for (const text of words) {
    for (const [phone] of text.matchAll(/\(\d{3}\) \d{3}-\d{4}/g)) expect(phone, text).toMatch(/^\(\d{3}\) 555-01\d\d$/);
    for (const [host] of text.matchAll(/\b[\w.-]+\.[a-z]{2,}(?=\/|\b)/g)) if (!/^\d/.test(host)) expect(host, text).toMatch(/\.example\.com$/);
  }
  expect(words.some((t) => t.includes("(610) 555-0147"))).toBe(true); // the prospect's own area code
  expect(words.some((t) => t.includes("(484) 555-0147"))).toBe(true);
});

// funding-offer-policy: Trifecta's funding desk is never offered to a client's customers, so no part names financing, a loan, credit or a
// lender; the payments part shows the shop's own payment plan (EN818)
const LENDERS = ["Wisetack", "GreenSky", "Synchrony", "Affirm", "Klarna", "Afterpay", "Sunbit", "CareCredit", "Hearth", "EnerBank", "GoodLeap", "Mosaic", "Acima", "Sezzle", "Trifecta"];
// EN823 (DS-6 review M6): and the words that sell a plan as credit ("pay over time", "monthly payments", "no money down", "same as cash")
const FUNDING = /financ|\blend|\bloans?\b|credit|\bapr\b|interest|funding|borrow|over time|monthly|pay later|money down|same as cash|qualif|\bbnpl\b/i;
const LENDER_NAMES = [...LENDERS, ...FINGERPRINTS.filter((f) => f.kind === "financing").map((f) => f.name)].map((n) => n.toLowerCase());

test("no part names financing, a loan, credit or a lender; payments is the shop's own plan in up to four parts, and it adds up", () => {
  const words = INPUTS.flatMap((input) => strings(officeParts(input)));
  expect(LENDER_NAMES).toContain("sunbit");
  for (const text of words) {
    expect(FUNDING.test(text), text).toBe(false);
    for (const name of LENDER_NAMES) expect(text.toLowerCase().includes(name), `${name} in ${text}`).toBe(false);
  }
  const payments = officeParts(VALLEY).find((p) => p.key === "payments")!;
  expect(payments.title).toBe("Payments and payment plans");
  expect(strings(payments).some((t) => t.includes(`Plan set by ${VALLEY.business}`))).toBe(true);
  const dollars = (v: string) => Number(v.replace(/[$,]/g, ""));
  const plan = payments.steps.flatMap((s) => s.screen).find((b) => b.kind === "total" && b.rows.some(([k]) => k.startsWith("Part ")));
  expect(plan?.kind).toBe("total");
  if (plan?.kind !== "total") return;
  const rows = plan.rows.map(([, v]) => dollars(v));
  expect(rows.slice(0, -1).reduce((a, b) => a + b, 0)).toBe(rows.at(-1));
  // EN823 (Truth in Lending): never an open number of parts; at most four after the deposit, and the sample is the deposit plus two
  const said = strings(payments).join("\n");
  expect(payments.line).toContain("the rest in up to four parts you set");
  expect(said).not.toMatch(/how many parts|any number of|as many (?:parts|payments)/i);
  const counts = [...said.matchAll(/Part \d+ of (\d+)/g)].map((m) => Number(m[1]));
  expect(counts.length).toBeGreaterThan(0);
  for (const n of counts) expect(n).toBeLessThanOrEqual(4);
  expect(plan.rows.map(([k]) => k.split(",")[0])).toEqual(["Deposit", "Part 1 of 2", "Part 2 of 2", "Total"]);
});

test("the four new parts carry the flow the owner asked about", () => {
  const parts = Object.fromEntries(officeParts(VALLEY).map((p) => [p.key, p]));
  const kinds = (key: string) => parts[key]!.steps.flatMap((s) => s.screen.map((b) => b.kind));
  const words = (key: string) => strings(parts[key]).join("\n");
  // estimates: built from the services, signed online, the deposit asked, the deal moves to Won and the owner is told
  expect(kinds("estimates")).toContain("sign");
  expect(words("estimates")).toMatch(/Deposit/);
  expect(words("estimates")).toMatch(/Won/);
  expect(parts.estimates!.steps.at(-1)!.screen.some((b) => b.kind === "alert")).toBe(true);
  // dispatch: a board by tech, the "on the way" text with an arrival window, notes and photos, the job closed on the board
  const boards = parts.dispatch!.steps.flatMap((s) => s.screen).filter((b) => b.kind === "board");
  expect(boards.length).toBeGreaterThanOrEqual(2);
  for (const b of boards) if (b.kind === "board") expect(b.lanes.length).toBeGreaterThanOrEqual(2);
  expect(words("dispatch")).toMatch(/on the way[^\n]*between \d{1,2}:\d\d and \d{1,2}:\d\d (?:am|pm)/i);
  expect(kinds("dispatch")).toContain("photos");
  const closed = boards.at(-1)!;
  expect(closed.kind === "board" && closed.lanes.some((l) => l.jobs.some((j) => j.status === "Done" && j.text.includes("Dana Ortiz")))).toBe(true);
  // payments: a pay link, a card saved with the customer's OK, a deposit on a big estimate
  expect(words("payments")).toMatch(/\/pay\//);
  expect(words("payments")).toMatch(/saved, with [^\n]*OK/i);
  expect(words("payments")).toMatch(/Deposit/);
  // marketing: the email only to past customers who said yes to emails, the text only to those who said yes to offers by text, the rest
  // on a call list (EN823, DS-6 review I1: the send gate refuses marketing without that consent), a post for the owner's OK, sample results
  expect(kinds("marketing")).toEqual(expect.arrayContaining(["email", "out", "draft", "approve"]));
  expect(parts.marketing!.line).toContain("past customers who said yes to your emails");
  expect(parts.marketing!.line).toContain("said yes to offers by text");
  expect(words("marketing")).toContain("Past customers who said yes to your emails get a short note");
  expect(words("marketing")).toContain("The rest go on a call list for your team.");
  expect(words("marketing")).toContain("said yes to offers by text get a short text, during texting hours");
  expect(words("marketing")).not.toMatch(/agreed to texts|everyone/i);
  expect(words("marketing")).toMatch(/Reply STOP to opt out/);
  expect(words("marketing")).toContain(`Sample numbers, not ${VALLEY.business}'s results and not a forecast.`);
});

// EN819 (DS-5 review I1): every text waits for texting hours (9 am to 8 pm, Sundays from noon; the send gate's quiet hours, which no
// client can widen), so a text timed by what sets it off says so, and every sample text sits inside the window
const SOON = /at once|right after|in under|in about|\bwhen\b|as soon|on[- ]the[- ]way|hours before/i; // EN823 M1: on the way, 2 hours before
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

test("a text timed by what sets it off says it waits for texting hours, and every sample text sits inside them", () => {
  for (const input of INPUTS) {
    for (const part of officeParts(input)) {
      if (SOON.test(part.line) && /\btext|\breply/i.test(part.line)) expect(part.line, part.key).toContain("during texting hours");
      for (const step of part.steps) {
        const texts = step.screen.filter((b) => b.kind === "out" && b.meta.startsWith("Text"));
        if (texts.length && SOON.test(`${step.heading} ${step.line}`)) expect(strings(step).join(" "), `${part.key}: ${step.heading}`).toMatch(/texting hours/);
        for (const b of texts) {
          if (b.kind !== "out") continue;
          const m = /^Text · (?:(\w{3}) )?(\d{1,2}):(\d\d) (am|pm)/.exec(b.meta);
          expect(m, b.meta).not.toBeNull();
          const minutes = ((Number(m![2]) % 12) + (m![4] === "pm" ? 12 : 0)) * 60 + Number(m![3]);
          const day = m![1] ?? step.at.slice(0, 3); // EN823 M6: a label with no day takes its step's
          expect(minutes, b.meta).toBeGreaterThanOrEqual((day === "Sun" ? 12 : 9) * 60);
          expect(minutes, b.meta).toBeLessThanOrEqual(20 * 60);
        }
      }
    }
  }
  const [, textBack, lead] = officeParts(VALLEY);
  expect(textBack!.line).toContain("during texting hours");
  expect(lead!.line).toContain("during texting hours");
  for (const key of ["dispatch", "reminders"]) expect(officeParts(VALLEY).find((p) => p.key === key)!.line, key).toContain("during texting hours");
  expect(strings(textBack!.steps[1])).toContain("Texts go out from 9 am to 8 pm, Sundays from noon. A call missed later gets its text when texting hours begin.");
  expect(strings(officeParts(VALLEY).find((p) => p.key === "reminders"))).toContain("Texts go out from 9 am to 8 pm, Sundays from noon. One due earlier waits.");
});

// EN819 (DS-5 review M4): within a day a part's steps never go back in time (a later weekday may be the next week), and the invoice counts
// its reminder days from the day it was due
test("step times run forward, and the invoice's day 3 and day 7 count from its due day", () => {
  const clock = (at: string) => {
    const m = /^(\w{3}) (\d{1,2}):(\d\d) (am|pm)$/.exec(at);
    return m && DAYS.includes(m[1]!) ? { day: m[1]!, minutes: ((Number(m[2]) % 12) + (m[4] === "pm" ? 12 : 0)) * 60 + Number(m[3]) } : null;
  };
  for (const part of officeParts(VALLEY)) {
    const times = part.steps.map((s) => clock(s.at));
    for (let n = 1; n < times.length; n++) {
      const [a, b] = [times[n - 1], times[n]];
      if (a && b && a.day === b.day) expect(b.minutes, `${part.key} step ${n + 1} (${part.steps[n]!.at}) after ${part.steps[n - 1]!.at}`).toBeGreaterThanOrEqual(a.minutes);
    }
  }
  const invoices = officeParts(VALLEY).find((p) => p.key === "invoices")!;
  expect(invoices.steps[0]!.line).toBe("Dana's invoice was due on Monday.");
  const days = invoices.steps.map((s) => s.at.slice(0, 3));
  expect(days.slice(0, 3)).toEqual(["Tue", "Thu", "Mon"]); // due Monday: day 1, day 3, day 7
  expect(invoices.steps[1]!.heading).toContain("day 3");
  expect(invoices.steps[2]!.heading).toContain("Day 7");
});

// EN823 (DS-6 review M2 to M5)
test("nothing goes out before texting hours; the estimate claims no price of theirs; drive times add up; never \"a {Business}\"", () => {
  const clock = (at: string) => {
    const m = /^(\w{3}) (\d{1,2}):(\d\d) (am|pm)$/.exec(at);
    return m ? { day: m[1]!, minutes: ((Number(m[2]) % 12) + (m[4] === "pm" ? 12 : 0)) * 60 + Number(m[3]) } : null;
  };
  const parts = Object.fromEntries(officeParts(VALLEY).map((p) => [p.key, p]));
  // M2: a step timed outside texting hours shows nothing sent
  for (const part of officeParts(VALLEY)) {
    for (const step of part.steps) {
      const t = clock(step.at);
      if (!t || (t.minutes >= (t.day === "Sun" ? 12 : 9) * 60 && t.minutes <= 20 * 60)) continue;
      for (const b of step.screen) if (b.kind === "event") expect(`${b.text} ${b.meta}`, `${part.key}: ${step.at}`).not.toMatch(/\bsent\b/i);
    }
  }
  // M3: the sample estimate's lines are the trade's, so the note says how it works, not that these are the prospect's prices
  const estimates = strings(parts.estimates).join("\n");
  expect(estimates).not.toContain(`${VALLEY.business}'s own services and prices`);
  expect(estimates).toContain("In your office, every line comes from your own services and prices, so each estimate reads the same.");
  // M4: drive times are labelled as sample drive times, and Alex reaches Dana inside the window her text gives
  const dispatch = parts.dispatch!;
  const stops = dispatch.steps.flatMap((s) => s.screen).find((b) => b.kind === "kv" && b.rows.some(([k]) => k.startsWith("1 ·")));
  expect(stops?.kind).toBe("kv");
  if (stops?.kind !== "kv") return;
  for (const [, v] of stops.rows) expect(v).toMatch(/· \d+ min drive$/);
  expect(strings(dispatch).join("\n")).toContain("Sample drive times.");
  const drive = Number(/· (\d+) min drive$/.exec(stops.rows.find(([, v]) => v.startsWith("Dana Ortiz"))![1])![1]);
  const onTheWay = dispatch.steps.find((s) => s.heading.startsWith("On the way"))!;
  const text = onTheWay.screen.find((b) => b.kind === "out");
  const window = text?.kind === "out" ? /between (\d{1,2}):(\d\d) and (\d{1,2}):(\d\d) (am|pm)/.exec(text.text) : null;
  expect(window).not.toBeNull();
  const half = window![5] === "pm" ? 12 * 60 : 0;
  const [from, to] = [((Number(window![1]) % 12) * 60 + Number(window![2]) + half), ((Number(window![3]) % 12) * 60 + Number(window![4]) + half)];
  const arrives = clock(onTheWay.at)!.minutes + drive;
  expect(arrives).toBeGreaterThanOrEqual(from);
  expect(arrives).toBeLessThanOrEqual(to);
  // M5: "a" never stands before the business, so a name that starts with a vowel reads right
  for (const input of [...INPUTS, { ...VALLEY, business: "Ace Plumbing" }, { ...VALLEY, business: "A-1 Garage Door" }]) {
    const article = new RegExp(`(?<!\\p{L})[Aa] ${input.business.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");
    for (const t of strings(officeParts(input))) expect(article.test(t), t).toBe(false);
  }
});

test("the town is the area's first place name", () => {
  expect(townOf("Allentown, Bethlehem and Easton")).toBe("Allentown");
  expect(townOf("Bethlehem & Bath")).toBe("Bethlehem");
  expect(townOf("Lehigh Valley; Poconos")).toBe("Lehigh Valley");
  expect(townOf("  Easton  ")).toBe("Easton");
  expect(townOf("")).toBeNull();
  expect(townOf(null)).toBeNull();
});

test("officeInput reads the prospect row and the client's services", () => {
  const row = { business_name: "Valley Heating & Air", trade: "hvac", area: "Allentown, Easton", fee_cents: 8900, fee_label: "diagnostic", business_phone: "+16105550142" };
  expect(officeInput(row, ["Furnace repair"])).toEqual({ business: "Valley Heating & Air", trade: "hvac", town: "Allentown", services: ["Furnace repair"], fee: { cents: 8900, label: "diagnostic" }, phone: "+16105550142" });
  expect(officeInput({ ...row, fee_cents: null, fee_label: null, trade: "boats", area: null, business_phone: null }, []).fee).toBeNull();
  expect(officeInput({ ...row, trade: "boats" }, []).trade).toBe("other");
  expect(officeInput({ ...row, fee_label: "none" }, []).fee).toBeNull();
});

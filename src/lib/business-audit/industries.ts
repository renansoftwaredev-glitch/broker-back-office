import { z } from "zod";
import { httpsLink, uniqueKeys } from "@/lib/packs/schema";
import { isFindingKey } from "./checks";

// Each audit industry's own content (spec §5.12, §5.14, §6), keyed by pack key. It describes prospects, not client accounts, so it stays
// in TypeScript and out of pack JSON and its versions (Ruling EN367). Pure; parsed once at load, so a bad edit fails every test.
// The unit test checks every gain against its pack's ROI estimates (loadAllPacks).

const key = z.string().regex(/^[a-z0-9_]+$/);
const text = z.string().min(1);

export const AUDIT_OFFERS = ["prices", "financing", "membership"] as const;

// `words` are matched whole, after normalise, on the pages read; none found makes the signal a lack. `lack` is what is missing, as it reads
// in the site rules' fixed sentence ("We did not find {lack} on the 9 pages we read on …"). why_basis "V": `why` was read on its page,
// so `why_source` and `why_url` are shown as a citation; "assumption": no link.
const signalSchema = z.strictObject({
  key,
  // Task AU-1 (spec §9.2): the walk-through's item name and its stop (1 to 5): how to reach the business is 4, what a visitor weighs before
  // booking 5
  name: text,
  stop: z.literal([1, 2, 3, 4, 5]),
  words: z.array(text).min(1).max(20),
  lack: text,
  need: text,
  why: text.optional(),
  why_source: text.optional(),
  why_url: httpsLink.optional(),
  why_basis: z.enum(["V", "assumption"]),
  severity: z.number().int().min(1).max(5),
  // "booking": any booking the site shows (a booking tool or link) meets it too, so it never contradicts no_online_booking (review I3)
  met_by: z.literal("booking").optional(),
});

export const auditSchema = z
  .strictObject({
    // Google's text search for nearby places of the same kind (§5.10)
    search_term: text,
    // Task AU-1 (spec §9.1): what a visitor books at the walk-through's stop 5 ("They try to {book_what}")
    book_what: text,
    // the genuine question a tester asks when a person answers (§5.5)
    test_question: text,
    // the assistant-answer sample (§5.3); {city} is filled in
    questions: z.array(text).min(1).max(3),
    // which offers matter for this industry (§5.12); an offer not listed is never a lack
    offers: z.array(z.enum(AUDIT_OFFERS)).max(3),
    signals: uniqueKeys(signalSchema, "signal").max(6),
    // finding or signal key -> this industry's need, over the finding's default
    needs: z.record(key, text).optional(),
    // finding or signal key -> the ROI estimates it puts money at stake on (§6); never summed
    gains: z.array(z.strictObject({ finding: key, estimates: z.array(key).min(1).max(3) })),
  })
  .check((ctx) => {
    const { questions, signals, needs, gains } = ctx.value;
    const issue = (message: string, path: (string | number)[]) => ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    const signalKeys = new Set(signals.map((s) => s.key));
    const known = (k: string) => isFindingKey(k) || signalKeys.has(k);
    questions.forEach((q, i) => {
      if (!q.includes("{city}")) issue(`audit question "${q}" has no {city}`, ["questions", i]);
    });
    signals.forEach((s, i) => {
      if (isFindingKey(s.key)) issue(`audit signal "${s.key}" is a generic finding key`, ["signals", i, "key"]);
      if (s.why_basis === "V" && !(s.why_source && s.why_url)) issue(`audit signal "${s.key}" is V, so it needs why_source and why_url`, ["signals", i]);
      if (s.why_basis !== "V" && s.why_url) issue(`audit signal "${s.key}": only V evidence carries a link`, ["signals", i, "why_url"]);
    });
    for (const k of Object.keys(needs ?? {})) if (!known(k)) issue(`audit need "${k}" names no finding or signal`, ["needs", k]);
    gains.forEach((g, i) => {
      if (!known(g.finding)) issue(`audit gain "${g.finding}" names no finding or signal`, ["gains", i, "finding"]);
    });
  });

export type AuditBlock = z.infer<typeof auditSchema>;

// [A] spec §9.1: with no industry (the generic checks), stop 5 reads "book an appointment"
export const BOOK_WHAT_DEFAULT = "book an appointment";

const CALL_LACKS = ["call_not_answered", "no_callback", "after_hours_not_answered"] as const;
const callGains = (estimate: string) => CALL_LACKS.map((finding) => ({ finding, estimates: [estimate] }));

const AFTER_HOURS_WORDS = ["24/7", "24 hours", "24-hour", "24 hour", "after hours", "after-hours", "nights and weekends", "evenings and weekends"];
const EMERGENCY = {
  key: "no_emergency_service",
  name: "Emergency service",
  stop: 4 as const,
  words: [...AFTER_HOURS_WORDS, "emergency service", "emergency services", "emergency repair", "emergency repairs"],
  lack: "emergency or after-hours service",
  need: "Emergency and after-hours service, stated on the site with how to reach it",
  why_basis: "assumption",
  severity: 2,
};
const MAINTENANCE_PLAN = {
  key: "no_maintenance_plan",
  name: "Maintenance plan",
  stop: 5 as const,
  words: ["maintenance plan", "maintenance plans", "maintenance agreement", "maintenance program", "maintenance membership", "service plan", "service agreement",
    "comfort club", "comfort plan", "protection plan", "membership", "memberships"],
  lack: "a maintenance plan",
  need: "A maintenance plan explained on the site, with what it includes",
  why_basis: "assumption",
  severity: 2,
};

// No gain is given for a review finding: "Reviews are not given a dollar value" (docs/research/industries/appointment-based/_shared.md).
// The trades' plan is their own signal, so the generic membership offer is not checked twice.
export const INDUSTRY_AUDITS: Readonly<Record<string, AuditBlock>> = Object.freeze(
  z.record(z.string(), auditSchema).parse({
    "med-spa": {
      search_term: "med spa",
      book_what: "book a consult",
      test_question: "Do you have consult openings this week?",
      questions: [
        "Which med spas in {city} offer Botox consultations?",
        "Where can I get laser hair removal in {city}?",
        "Which med spas in {city} have openings for a facial this week?",
      ],
      offers: ["membership", "financing"],
      signals: [
        {
          key: "no_before_after_gallery",
          name: "Before-and-after gallery",
          stop: 5,
          words: ["before and after", "before & after", "before-and-after", "before/after", "results gallery", "gallery", "our results"],
          lack: "a before-and-after gallery",
          need: "A gallery of real results, with written photo consent", // MS §10: identifiable photos need the client's authorization
          why_basis: "assumption",
          severity: 2,
        },
        {
          key: "no_provider_credentials",
          name: "Provider names and credentials",
          stop: 5,
          // ponytail: "MD" also matches a Maryland address, so such a site may read as showing credentials (a missed lack, never a false one).
          // "DO" is left out: as a word it is everywhere. A reader of provider bios is the upgrade.
          words: ["registered nurse", "nurse practitioner", "nurse injector", "physician assistant", "medical director", "board-certified", "board certified",
            "rn", "bsn", "np", "aprn", "fnp-c", "pa-c", "md", "m.d.", "d.o."],
          lack: "the providers' names and credentials",
          need: "Each provider's name and credentials (RN, NP, PA, MD or DO) on the site",
          why_basis: "assumption",
          severity: 2,
        },
        {
          key: "no_consult_booking",
          name: "Book a consultation",
          stop: 5,
          words: ["book a consultation", "book a consult", "book your consultation", "book your consult", "book a free consultation", "schedule a consultation",
            "schedule a consult", "schedule your consultation", "request a consultation", "request a consult", "free consultation", "virtual consultation"],
          lack: "a way to book a consultation online",
          need: "A way to book a consult online, any hour",
          met_by: "booking",
          // Ruling EN374: the vendor survey behind this (MSP §1) has an address that names AI, so its link and its figure are dropped and the
          // reason is our assumption.
          why: "A client who cannot book a consult online at any hour may book with a spa that lets them",
          why_source: "Assumption",
          why_basis: "assumption",
          severity: 3,
        },
      ],
      needs: { no_online_booking: "A way to book a consult or treatment online, any hour" },
      gains: ["call_not_answered", "after_hours_not_answered", "no_online_booking", "no_consult_booking"].map((finding) => ({ finding, estimates: ["faster_lead_response"] })),
    },
    hvac: {
      search_term: "HVAC contractor",
      book_what: "book a visit",
      test_question: "Can someone come out this week to look at my air conditioning?",
      questions: [
        "Who does same-day air conditioning repair in {city}?",
        "Which HVAC companies in {city} offer a maintenance plan?",
        "Who is the best-rated furnace repair company in {city}?",
      ],
      offers: ["financing"],
      signals: [MAINTENANCE_PLAN, EMERGENCY],
      needs: { no_online_booking: "A way to book a visit online, including after hours" },
      gains: callGains("missed_calls_recovered"),
    },
    plumbing: {
      search_term: "plumber",
      book_what: "book a visit",
      test_question: "Can someone come out this week to look at a leak?",
      questions: [
        "Who is a good emergency plumber in {city}?",
        "Which plumbers in {city} can replace a water heater this week?",
        "What are the best-rated plumbers in {city}?",
      ],
      offers: ["financing"],
      signals: [EMERGENCY, MAINTENANCE_PLAN],
      needs: { no_online_booking: "A way to book a visit online, including after hours" },
      gains: callGains("missed_calls_recovered"),
    },
    roofing: {
      search_term: "roofing contractor",
      book_what: "book an inspection",
      test_question: "Can someone come out this week to look at my roof?",
      questions: [
        "Who are the best roofers in {city} for storm damage?",
        "Which roofing companies in {city} help with insurance claims?",
        "Who does roof replacement with financing in {city}?",
      ],
      offers: ["financing"],
      signals: [
        {
          key: "no_insurance_claim_help",
          name: "Storm and claim help",
          stop: 5,
          words: ["insurance claim", "insurance claims", "insurance company", "insurance adjuster", "adjuster", "storm damage", "hail damage", "wind damage",
            "claims process", "claim process"],
          lack: "help with storm damage and insurance claims",
          need: "A page on storm damage that explains how the inspection and the insurance claim work",
          why_basis: "assumption",
          severity: 2,
        },
      ],
      needs: { no_online_booking: "A way to request an inspection online, any hour" },
      gains: callGains("speed_to_lead"),
    },
    "law-firm": {
      search_term: "law firm",
      book_what: "book a consultation",
      test_question: "Can I set up a consultation about a new matter this week?",
      questions: [
        "Which law firms in {city} offer a free consultation?",
        "Who are the best-reviewed lawyers in {city}?",
        "Which lawyers in {city} can I talk to this week about a new case?",
      ],
      offers: [],
      signals: [
        {
          key: "no_free_consultation_path",
          name: "Request a consultation",
          stop: 5,
          words: ["free consultation", "free case evaluation", "free case review", "case evaluation", "schedule a consultation", "book a consultation",
            "request a consultation", "schedule your consultation", "contact us for a consultation"],
          lack: "a way to request a consultation",
          need: "A clear way to request a consultation from every page",
          why_basis: "assumption",
          severity: 2,
          met_by: "booking",
        },
        {
          key: "no_practice_areas",
          name: "Practice areas",
          stop: 5,
          words: ["practice areas", "practice area", "areas of practice", "areas of law", "cases we handle", "what we handle", "legal services"],
          lack: "a list of the firm's practice areas",
          need: "A page for each practice area the firm takes on",
          why_basis: "assumption",
          severity: 2,
        },
        {
          key: "no_after_hours_intake",
          name: "After-hours contact",
          stop: 4,
          words: [...AFTER_HOURS_WORDS, "available anytime", "call anytime", "day or night"],
          lack: "a way to reach the firm after hours",
          need: "New inquiries taken after hours, by phone or online",
          why_basis: "assumption",
          severity: 2,
        },
      ],
      needs: { no_online_booking: "A way to request a consultation online, any hour" },
      gains: [...callGains("missed_calls_recovered"), ...["no_web_form", "text_no_reply"].map((finding) => ({ finding, estimates: ["faster_form_and_chat_response"] }))],
    },
  }),
);

// Task AU-1 (spec §5.6, §13): the signals any booking the site shows meets (met_by "booking"), the twins of book online, in pack order. The
// SQL copy is private.business_audit_booking_twins(); both equal tests/fixtures/business-audit/booking-twins.json.
export const BOOKING_TWINS: readonly string[] = Object.freeze([
  ...new Set(Object.values(INDUSTRY_AUDITS).flatMap((b) => b.signals.filter((sig) => sig.met_by === "booking").map((sig) => sig.key))),
]);

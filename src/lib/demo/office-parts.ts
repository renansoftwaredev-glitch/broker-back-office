// Task DS-5 (demo-sprint-spec.md §5 Flow C, §6, §8): the full office, nine parts in the sales brief's P1b order, each named by what the owner
// says on a discovery call and shown as the prospect's own business. The receptionist is live (DS-3's Try it); the other eight are sample
// steps with made-up people (555-01xx numbers under the prospect's area code, example.com links, as docs/demo.md's conventions) under the
// "Demo data" band. Ported from the AI-staff demo page's ROLES data (Front Desk, Sales Assistant, Billing Clerk, Office Manager), with no
// voice claim and no tool name: every fixed word passes §8's checks (tests/unit/demo/office-parts.test.ts). Pure: pages and tests import it.
// Task DS-6 (EN818): four more parts before Results, thirteen in all: estimates and e-sign, dispatch and scheduling, payments and payment
// plans, and marketing. Payments shows the shop's own payment plan only: Trifecta's funding desk is never offered to a client's customers,
// so no part names financing, a loan, credit or a lender (funding-offer-policy).
import type { Prospect } from "@/lib/demo/prospect";
import { TRADE_FACTS, TRADES, type Trade } from "@/lib/demo/trades";
import { formatMoney } from "@/lib/money";

export const PART_KEYS = [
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
] as const;
export type PartKey = (typeof PART_KEYS)[number];

export type Tone = "ok" | "warn" | "info" | "wait" | "neutral";
export type Icon = "phone" | "message" | "calendar" | "check" | "bell" | "alert" | "stop" | "star" | "mail" | "file" | "user" | "clock" | "eye" | "truck";
// the app area each sample screen stands for; screen.tsx gives each its icon
export type Area =
  | "Conversations"
  | "Booking page"
  | "New lead"
  | "Lead lanes"
  | "Team alerts"
  | "Quotes"
  | "Approvals"
  | "Jobs"
  | "Reviews"
  | "Invoices"
  | "Inbox"
  | "Morning brief"
  | "Results"
  | "Estimates"
  | "Pipeline"
  | "Dispatch board"
  | "Payments"
  | "Campaigns"
  | "Social posts";
// one job on the dispatch board: its time, the customer and the work, and where it stands
export type Job = { at: string; text: string; status: string; tone: Tone };
export type Block =
  | { kind: "event"; icon: Icon; text: string; meta: string; tone: Tone }
  | { kind: "out" | "in" | "draft"; text: string; meta: string } // draft: a reply waiting for the owner's OK
  | { kind: "note"; text: string }
  | { kind: "slots"; day: string; times: string[]; pick: number }
  | { kind: "kv"; rows: [string, string][] }
  | { kind: "alert"; title: string; text: string }
  | { kind: "chips"; items: [Tone, string][] }
  | { kind: "total"; rows: [string, string][] }
  | { kind: "email"; from: string; subject: string; lines: string[] }
  | { kind: "approve"; text: string }
  | { kind: "bars"; rows: [string, number][] }
  | { kind: "sign"; name: string; meta: string } // a signature, as signed online
  | { kind: "board"; lanes: { who: string; jobs: Job[] }[] } // the day's jobs, one lane a tech
  | { kind: "photos"; items: string[] }; // the job's photos, by caption
export type Step = { at: string; heading: string; line: string; area: Area; who: string; screen: Block[] };
// the three goals every offer is framed by (Renan 2026-10-26), without figures
export type Goal = "time" | "money" | "savings";
export type Part = { key: PartKey; ownerSays: string; title: string; line: string; demo: boolean; goal: Goal; package: { option: 1 | 2 | 3; name: string } | null; steps: Step[] };
export type OfficeInput = { business: string; trade: Trade; town: string | null; services: readonly string[]; fee: { cents: number; label: "diagnostic" | "trip" } | null; phone: string | null };

export const GOAL_WORDS: Readonly<Record<Goal, string>> = { time: "Buys back your time", money: "Helps you make more money", savings: "Saves you money" };
// the sales plan's three options (renan-2-sales-plan §6); speed to lead, inbox and brief, and results wait for Renan (spec §11 Q3)
const PACKAGES = { 1: "Every call answered", 2: "Front office", 3: "Full front office" } as const;
const pkg = (option: 1 | 2 | 3) => ({ option, name: PACKAGES[option] });

export const demoBand = (business: string) => `Demo data: a sample of how this works for ${business}. Not real customers or results.`;
export const packageWords = (part: Part) => (part.package ? `Included in Option ${part.package.option}, ${part.package.name}.` : "Ask us which package includes this.");

/** The area's first place name: "Allentown, Bethlehem and Easton" is "Allentown"; null when there is none. */
export function townOf(area: string | null): string | null {
  return (area ?? "").split(/,|;|&|\/|\band\b/i)[0]!.trim() || null;
}

/** The parts' input from the prospect row and the client's active services, in their order. A trade the list does not know is "other". */
export function officeInput(row: Pick<Prospect, "business_name" | "trade" | "area" | "fee_cents" | "fee_label" | "business_phone">, services: readonly string[]): OfficeInput {
  const label = row.fee_label === "diagnostic" || row.fee_label === "trip" ? row.fee_label : null;
  return {
    business: row.business_name,
    trade: (TRADES as readonly string[]).includes(row.trade) ? (row.trade as Trade) : "other",
    town: townOf(row.area),
    services,
    fee: row.fee_cents !== null && label ? { cents: row.fee_cents, label } : null,
    phone: row.business_phone,
  };
}

// what the seasonal campaign offers, by trade
const SEASONAL: Readonly<Record<Trade, string>> = {
  hvac: "furnace tune-up",
  plumbing: "water heater flush",
  roofing: "roof check",
  electrical: "home safety check",
  garage_door: "garage door tune-up",
  other: "seasonal check-up",
};
// the big job's sums (estimates and payments): the quote's total, its deposit, and the plan's two equal parts after it
const BIG = 505000;
const DEPOSIT = 125000;
const PART = (BIG - DEPOSIT) / 2;

// what the sample quote is for, by trade
const QUOTE: Readonly<Record<Trade, string>> = {
  hvac: "New high-efficiency furnace, installed",
  plumbing: "New 50-gallon water heater, installed",
  roofing: "Roof section replaced, flashing and shingles",
  electrical: "Panel upgrade to 200 amps",
  garage_door: "New springs and opener, installed",
  other: "The work, as quoted on site",
};

const ev = (icon: Icon, text: string, meta: string, tone: Tone = "neutral"): Block => ({ kind: "event", icon, text, meta, tone });
const out = (text: string, meta: string): Block => ({ kind: "out", text, meta });
const inn = (text: string, meta: string): Block => ({ kind: "in", text, meta });
const draft = (text: string): Block => ({ kind: "draft", text, meta: "Draft reply · waiting for you" });
const note = (text: string): Block => ({ kind: "note", text });

/** The thirteen parts for this business: the P1b nine, with DS-6's four before Results. */
export function officeParts(p: OfficeInput): Part[] {
  const B = p.business;
  const code = /^\+1(\d{3})/.exec(p.phone ?? "")?.[1] ?? "610";
  const tel = (last: string) => `(${code}) 555-${last}`;
  const site = `${B.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) || "yourbusiness"}.example.com`;
  const at = (street: string) => (p.town ? `${street}, ${p.town}` : street);
  const noun = TRADE_FACTS[p.trade].nouns[0]!;
  const job = p.services[0] ?? (p.trade === "other" ? "Service visit" : `${noun[0]!.toUpperCase()}${noun.slice(1)} repair`);
  const second = p.services[1] ?? job;
  const DANA = `Dana Ortiz · ${tel("0147")}`;
  const visit: [string, string] = p.fee ? [`${p.fee.label === "trip" ? "Trip" : "Diagnostic"} fee`, formatMoney(p.fee.cents)] : ["Service visit", formatMoney(9500)];
  const due = formatMoney((p.fee?.cents ?? 9500) + 18500);
  const tune = SEASONAL[p.trade];
  const bigJob: [string, string][] = [[QUOTE[p.trade], formatMoney(BIG - 20000)], ["Permit and haul-away", formatMoney(20000)], ["Total", formatMoney(BIG)]];
  // Wednesday's board, by tech: before the day starts, and at 12:10 pm with Dana's visit closed
  const day = (late: boolean): Block => {
    const slot = (at: string, text: string, done: [string, Tone]): Job => {
      const [status, tone]: [string, Tone] = late ? done : ["Scheduled", "neutral"];
      return { at, text, status, tone };
    };
    return { kind: "board", lanes: [
      { who: "Alex R.", jobs: [slot("9:30 am", `Sam Patel · ${job}`, ["Done", "ok"]), slot("11:00 am", `Dana Ortiz · ${second}`, ["Done", "ok"]), slot("2:00 pm", `Chris Moreno · ${job}`, ["Scheduled", "neutral"])] },
      { who: "Jordan M.", jobs: [slot("9:00 am", `J. Rivera · ${second}`, ["Done", "ok"]), slot("12:00 pm", `Ana Silva · ${job}`, ["On site", "wait"])] },
      { who: "Taylor S.", jobs: [slot("10:00 am", `Pat Kim · ${job}`, ["Done", "ok"]), slot("12:30 pm", `Tom Becker · ${second}`, ["On the way", "info"])] },
    ] };
  };

  return [
    {
      key: "receptionist",
      ownerSays: "We miss calls, or nobody answers after hours",
      title: "The receptionist",
      line: `Answers live as ${B}: books visits, hands urgent calls to your on-call phone and writes up each call.`,
      demo: false,
      goal: "money",
      package: pkg(1),
      steps: [],
    },
    {
      key: "text-back",
      ownerSays: "Missed callers go to the next guy",
      title: "Missed-call text-back",
      line: `When a call to ${B} goes unanswered, the caller gets a text with a booking link in under a minute, during texting hours.`,
      demo: true,
      goal: "money",
      package: pkg(1),
      steps: [
        { at: "Tue 7:41 pm", heading: "A call is missed", line: "Dana calls after closing, and nobody picks up.", area: "Conversations", who: DANA, screen: [
          ev("phone", "Missed call", "Tue 7:41 pm · after closing", "warn"),
          note("Your team has gone home. The missed call starts the text-back."),
        ] },
        { at: "Tue 7:41 pm", heading: "A text goes back at once", line: `Dana gets a text from ${B}, and the office gets a task to call her back.`, area: "Conversations", who: DANA, screen: [
          ev("phone", "Missed call", "Tue 7:41 pm", "warn"),
          out(`Sorry we missed your call at ${B}. How can we help? Book online: ${site}/book. Reply STOP to opt out.`, "Text · 7:41 pm · missed-call text-back"),
          ev("check", "Task for the office: call Dana back", "Due Wed 9:00 am", "info"),
          note("Texts go out from 9 am to 8 pm, Sundays from noon. A call missed later gets its text when texting hours begin."),
        ] },
        { at: "Tue 7:45 pm", heading: "Dana picks a time", line: "She opens your booking page and picks Thursday at 2 pm.", area: "Booking page", who: `Book a visit with ${B}`, screen: [
          { kind: "slots", day: "Thursday", times: ["9:00 am", "11:00 am", "2:00 pm", "4:00 pm"], pick: 2 },
          { kind: "kv", rows: [["Visit for", job], ["Address", at("118 Orchard Ln")]] },
        ] },
        { at: "Tue 7:46 pm", heading: "Booked, and on your calendar", line: "She gets a confirmation with a link to change or cancel. The visit lands on your calendar.", area: "Conversations", who: DANA, screen: [
          out(`You're booked with ${B}: Thursday at 2:00 pm. Change or cancel: ${site}/b/7Q2`, "Text · 7:46 pm · booking confirmation"),
          ev("calendar", "On the calendar: Thu 2:00 pm", `${job} · Dana Ortiz`, "ok"),
        ] },
      ],
    },
    {
      key: "speed-to-lead",
      ownerSays: "Web leads sit for hours",
      title: "Speed to lead",
      line: `A form on ${B}'s website gets a reply in about 2 minutes during texting hours, in your words, and lands as a deal with an alert to you.`,
      demo: true,
      goal: "money",
      package: null,
      steps: [
        { at: "Mon 4:12 pm", heading: "A web form comes in", line: "Sam fills in the form on your website while your team is out on jobs.", area: "New lead", who: "Website form · Sam Patel", screen: [
          { kind: "kv", rows: [["Name", "Sam Patel"], ["Phone", tel("0118")], ["Needs", `${job}, this week if possible`], ["Address", at("42 Ridge Rd")]] },
          { kind: "chips", items: [["info", "Source: website form"], ["ok", "Agreed to texts"]] },
        ] },
        { at: "Mon 4:14 pm", heading: "A reply in about 2 minutes", line: "Sam gets a text in your words, with a link to book, during texting hours.", area: "Conversations", who: `Sam Patel · ${tel("0118")}`, screen: [
          out(`Hi Sam, thanks for reaching out to ${B}. We can help with that. Pick a time that suits you: ${site}/book, or reply here with any questions.`, "Text · 4:14 pm · new-lead reply"),
        ] },
        { at: "Mon 4:14 pm", heading: "Sorted into a lane", line: "Each lead is sorted as hot, normal or not a fit. A hot lead alerts you at once.", area: "Lead lanes", who: "Today's web leads", screen: [
          ev("alert", "Hot: Sam Patel", "Wants a visit this week · alert sent to you", "warn"),
          ev("message", "Normal: J. Rivera", "Asked a general question · reply sent", "info"),
          ev("stop", "Not a fit: a sales pitch", "No reply sent · filed away"),
        ] },
        { at: "Mon 4:15 pm", heading: "A deal is made, and you're told", line: "The lead lands in your pipeline as a new deal, and you get an alert with the details.", area: "Team alerts", who: "To: the owner", screen: [
          { kind: "alert", title: "New hot lead: Sam Patel", text: `${job} · ${at("42 Ridge Rd")} · deal added to New leads` },
          { kind: "chips", items: [["info", "In the app"], ["info", "By email"]] },
        ] },
      ],
    },
    {
      key: "quote-follow-up",
      ownerSays: "Quotes go quiet",
      title: "Quote follow-up",
      line: `Every quote ${B} sends gets friendly nudges on day 2, 5 and 10, and they stop the moment the customer replies.`,
      demo: true,
      goal: "money",
      package: pkg(2),
      steps: [
        { at: "Thu 4:10 pm", heading: "A quote goes out", line: "After the visit, Dana gets a quote she can accept online.", area: "Quotes", who: "Quote #Q-3307 · Dana Ortiz", screen: [
          { kind: "total", rows: [[QUOTE[p.trade], "$4,850.00"], ["Permit and haul-away", "$200.00"], ["Total", "$5,050.00"]] },
          { kind: "chips", items: [["info", "Sent by email and text"], ["wait", "Waiting for Dana"]] },
        ] },
        { at: "Sat 4:10 pm", heading: "A nudge on day 2", line: "A short text in your words, with the link to her quote.", area: "Conversations", who: DANA, screen: [
          out(`Hi Dana, it's ${B}. Any questions on your quote? Happy to walk you through it: ${site}/q/3307`, "Text · Sat 4:10 pm · day 2"),
          note("Next: day 5 by email, day 10 by text."),
        ] },
        { at: "Tue 10:00 am", heading: "A nudge on day 5", line: "A friendly email with the quote attached.", area: "Conversations", who: `Dana Ortiz · email`, screen: [
          { kind: "email", from: B, subject: "Your quote, whenever you're ready", lines: ["Hi Dana, just checking in on your quote. You can accept it online in a minute, or reply with any questions."] },
        ] },
        { at: "Tue 11:37 am", heading: "Dana replies, and the nudges stop", line: "She asks about the price. The day-10 nudge is cancelled, and you get an alert.", area: "Conversations", who: DANA, screen: [
          inn("Is there any wiggle room on the price?", "Text · Tue 11:37 am"),
          ev("stop", "Day-10 nudge cancelled", "Dana replied", "ok"),
          ev("bell", "Alert to you: Dana replied", "Tue 11:37 am", "info"),
        ] },
        { at: "Tue 11:45 am", heading: "You approve any discount", line: "A reply with $250 off waits for your OK. Nothing about price goes out without you.", area: "Approvals", who: "Reply to Dana Ortiz", screen: [
          draft("Hi Dana, we can take $250 off if you book this month, for a total of $4,800.00."),
          { kind: "approve", text: "Send this reply to Dana?" },
        ] },
      ],
    },
    {
      key: "reminders",
      ownerSays: "No-shows and forgotten appointments",
      title: "Reminders and no-show rebook",
      line: `Every visit with ${B} gets a confirmation, a reminder the day before and 2 hours before, and a rebook text after a no-show, all during texting hours.`,
      demo: true,
      goal: "savings",
      package: pkg(3),
      steps: [
        { at: "Mon 10:02 am", heading: "Booked: a confirmation goes out", line: "Dana books a visit and gets a confirmation with a link to change it.", area: "Conversations", who: DANA, screen: [
          out(`You're booked with ${B}: Wednesday at 11:00 am, ${job}. Change or cancel: ${site}/b/4K8`, "Text · Mon 10:02 am · confirmation"),
          ev("calendar", "On the calendar: Wed 11:00 am", `${job} · Dana Ortiz`, "ok"),
        ] },
        { at: "Tue 11:00 am", heading: "A reminder the day before", line: "One short text, with the link to change the time.", area: "Conversations", who: DANA, screen: [
          out(`Reminder: ${B} visits tomorrow, Wed at 11:00 am. Need a new time? ${site}/b/4K8`, "Text · Tue 11:00 am · 1 day before"),
          inn("Thanks, see you then", "Text · Tue 11:06 am"),
        ] },
        { at: "Wed 9:00 am", heading: "A reminder 2 hours before", line: "A last reminder on the day, during texting hours.", area: "Conversations", who: DANA, screen: [
          out(`Reminder: ${B} is with you today at 11:00 am. Need a new time? ${site}/b/4K8`, "Text · Wed 9:00 am · 2 hours before"),
          note("Texts go out from 9 am to 8 pm, Sundays from noon. One due earlier waits."),
        ] },
        { at: "Wed 2:00 pm", heading: "Nobody home: a rebook text", line: "Another visit is marked no-show. An hour later, the customer gets a text to pick a new time.", area: "Conversations", who: `Chris Moreno · ${tel("0131")}`, screen: [
          ev("stop", "Marked no-show", "Wed 1:00 pm visit", "warn"),
          out(`Sorry we missed you today. Pick a new time with ${B} that works for you: ${site}/book`, "Text · Wed 2:00 pm · no-show rebook"),
          ev("check", "Task for the office: call Chris", "Due Thu 9:00 am", "info"),
        ] },
      ],
    },
    {
      key: "reviews",
      ownerSays: "Our reviews are thin, or bad",
      title: "Review requests and replies",
      line: `After each job, ${B}'s customers choose: a review on Google, or a private note to you. Every reply waits for your OK.`,
      demo: true,
      goal: "time",
      package: pkg(2),
      steps: [
        { at: "Thu 3:40 pm", heading: "The job is done", line: "The visit is marked done. The review request goes out the next morning.", area: "Jobs", who: `Job 2291 · ${job} · Dana Ortiz`, screen: [
          ev("check", "Job marked done", "Thu 3:40 pm", "ok"),
          ev("clock", "Review request planned", "Fri 10:00 am, by text", "info"),
        ] },
        { at: "Fri 10:00 am", heading: "Two doors, for every customer", line: "Dana gets one text with both choices. Every customer sees both, whatever they thought of the job.", area: "Conversations", who: DANA, screen: [
          out(`Hi Dana, thanks for choosing ${B}. How did we do? Leave a review on Google: ${site}/r/g, or tell the owner privately: ${site}/r/p`, "Text · Fri 10:00 am · review request"),
          note("Nobody is steered away from Google. Both doors go to everyone."),
        ] },
        { at: "Fri 6:12 pm", heading: "A reply drafted for you", line: "Dana leaves a review. A reply is drafted, and it posts only when you approve it.", area: "Approvals", who: "Google review · Dana Ortiz", screen: [
          inn("Showed up on time and explained everything. Thank you!", "5 stars · Fri 6:12 pm"),
          draft(`Thanks so much, Dana. We're glad we could help, and we're here whenever you need us. The ${B} team`),
          { kind: "approve", text: "Post this reply on Google?" },
        ] },
        { at: "Sat 9:20 am", heading: "A low rating comes to you first", line: "A 2-star review sends you an alert, with a calm reply drafted for you to edit.", area: "Team alerts", who: "To: the owner", screen: [
          { kind: "alert", title: "A 2-star review from J. Rivera", text: "Draft reply ready for you to edit" },
          note("You decide what to say. Nothing posts without your OK."),
        ] },
      ],
    },
    {
      key: "invoices",
      ownerSays: "Customers pay late",
      title: "Invoice reminders",
      line: `When an invoice from ${B} goes past due, it is checked for a payment first, then friendly reminders go out on day 3 and day 7. Large amounts wait for you.`,
      demo: true,
      goal: "time",
      package: pkg(3),
      steps: [
        { at: "Tue 9:00 am", heading: "An invoice is past due", line: "Dana's invoice was due on Monday.", area: "Invoices", who: "Invoice #1048 · Dana Ortiz", screen: [
          { kind: "total", rows: [visit, [`${job}, parts and labor`, formatMoney(18500)], ["Total due", due]] },
          { kind: "chips", items: [["warn", "Past due"], ["wait", "Unpaid"]] },
        ] },
        { at: "Thu 9:00 am", heading: "Checked first, then a reminder on day 3", line: "Before any reminder, the invoice is checked for a payment, so nobody who paid gets chased.", area: "Invoices", who: "Invoice #1048 · Dana Ortiz", screen: [
          ev("check", "No payment found for #1048", "Checked Thu 8:59 am", "info"),
          { kind: "email", from: B, subject: "A reminder about invoice #1048", lines: [`Hi Dana, a friendly reminder that ${due} is now due. You can pay online in a minute.`] },
        ] },
        { at: "Mon 10:00 am", heading: "Day 7: a friendly text", line: "A short text with the pay link.", area: "Conversations", who: DANA, screen: [
          out(`Hi Dana, it's ${B}. Invoice #1048 for ${due} is still open. Pay online: ${site}/pay/1048, or reply with any questions.`, "Text · Mon 10:00 am · day 7"),
        ] },
        { at: "Mon 12:40 pm", heading: "Paid, and the reminders stop", line: "Dana pays on the secure page. She gets a receipt, and the invoice closes.", area: "Invoices", who: "Invoice #1048 · Dana Ortiz", screen: [
          { kind: "chips", items: [["ok", "Paid Mon 12:40 pm"]] },
          { kind: "email", from: B, subject: "Receipt for invoice #1048", lines: [`Thanks, Dana. We received ${due}.`] },
        ] },
        { at: "Mon 1:00 pm", heading: "A large amount waits for you", line: "A large invoice past due is not chased on its own. You decide the next step.", area: "Approvals", who: "Invoice #1052 · Pat Kim", screen: [
          { kind: "alert", title: "Large invoice past due: $6,400.00", text: "Pat Kim · 7 days past due" },
          { kind: "approve", text: "Send Pat a friendly reminder?" },
        ] },
      ],
    },
    {
      key: "inbox-brief",
      ownerSays: "I'm buried in the inbox",
      title: "Inbox and morning brief",
      line: `${B}'s messages are sorted for you: simple ones answered from your own policies, tricky ones drafted for your OK, and a brief at 7 am.`,
      demo: true,
      goal: "time",
      package: null,
      steps: [
        { at: "Tue 6:40 am", heading: "Overnight messages, sorted", line: "Each message gets a label, so you see what needs you first.", area: "Inbox", who: `${B} · 4 new`, screen: [
          ev("message", `Do you do ${second}?`, "J. Rivera · simple question · answer planned for 9:00 am", "ok"),
          ev("calendar", "Can I move my visit to Friday?", "Dana Ortiz · booking · change link planned for 9:00 am", "ok"),
          ev("alert", "Your quote is higher than the other one I got", "Pat Kim · tricky · draft waiting for you", "warn"),
          ev("file", "Question about my invoice", "Sam Patel · billing · draft waiting for you", "warn"),
        ] },
        { at: "Tue 6:42 am", heading: "A tricky one, drafted for you", line: "Price talk is never answered on its own. A reply waits for your OK.", area: "Approvals", who: `Pat Kim · ${tel("0139")}`, screen: [
          inn("Your quote is higher than the other one I got. Can you match it?", "Text · Mon 8:05 pm"),
          draft("Thanks for letting us know, Pat. I'd like to go over the quote with you before you decide. Can I call you today?"),
          { kind: "approve", text: "Send this reply to Pat?" },
        ] },
        { at: "Tue 7:00 am", heading: "Your 7 am brief", line: "One email with calls, bookings, quotes, money and what needs you today.", area: "Morning brief", who: "To: the owner · Tuesday", screen: [
          { kind: "kv", rows: [
            ["Calls", "11 yesterday · 2 missed, both texted back"],
            ["Bookings", "4 today · first at 9:00 am"],
            ["Quotes", "2 waiting on a reply"],
            ["Money", "$1,280.00 paid yesterday · 1 invoice past due"],
            ["Needs you", "2 replies to approve · 1 large invoice"],
          ] },
          note(`Sent to the owner of ${B} each morning at 7 am.`),
        ] },
        { at: "Tue 9:00 am", heading: "A simple one, answered from your policy", line: "The answer comes from your own services list, sent once texting hours begin.", area: "Conversations", who: `J. Rivera · ${tel("0126")}`, screen: [
          inn(`Do you do ${second}?`, "Text · Mon 9:12 pm"),
          out(`Hi, thanks for asking. Yes, ${B} does ${second}. Pick a time that suits you: ${site}/book`, "Text · Tue 9:00 am · from your services list"),
        ] },
      ],
    },
    {
      key: "estimates",
      ownerSays: "Quotes take forever and people don't sign",
      title: "Estimates and e-sign",
      line: `Estimates built from ${B}'s own services, signed online, with the deposit asked and the deal moved to Won.`,
      demo: true,
      goal: "time",
      package: null,
      steps: [
        { at: "Mon 3:20 pm", heading: "Built from your own services", line: "Pick the lines from your services and prices. The estimate adds itself up.", area: "Estimates", who: "Estimate #E-2041 · Dana Ortiz", screen: [
          { kind: "total", rows: bigJob },
          note("In your office, every line comes from your own services and prices, so each estimate reads the same."),
        ] },
        { at: "Mon 3:24 pm", heading: "Sent by text and email", line: "Dana gets a link to see the estimate and sign it on her phone.", area: "Conversations", who: DANA, screen: [
          out(`Hi Dana, here's your estimate from ${B}. See it and sign online: ${site}/e/2041`, "Text · Mon 3:24 pm · estimate"),
          { kind: "chips", items: [["info", "Also sent by email"], ["wait", "Waiting for Dana"]] },
        ] },
        { at: "Mon 7:02 pm", heading: "Dana opens it", line: "You see the moment an estimate is opened, so you know when to follow up.", area: "Estimates", who: "Estimate #E-2041 · Dana Ortiz", screen: [
          ev("mail", "Sent", "Mon 3:24 pm · by text and email"),
          ev("eye", "Opened by Dana", "Mon 7:02 pm · on her phone", "info"),
        ] },
        { at: "Mon 7:18 pm", heading: "Signed online", line: "Dana signs with her finger. She and you each get a signed copy by email.", area: "Estimates", who: "Estimate #E-2041 · Dana Ortiz", screen: [
          { kind: "sign", name: "Dana Ortiz", meta: `Signed online Mon 7:18 pm · Estimate #E-2041 · ${formatMoney(BIG)}` },
          { kind: "chips", items: [["ok", "Signed"], ["info", "Copy emailed to both of you"]] },
        ] },
        { at: "Mon 7:18 pm", heading: "The deposit is asked", line: "Right after she signs, the page asks for the deposit that holds her install date, and a text follows during texting hours.", area: "Conversations", who: DANA, screen: [
          out(`Thanks for signing, Dana. A deposit of ${formatMoney(DEPOSIT)} holds your install date with ${B}. Pay online: ${site}/pay/2041`, "Text · Mon 7:18 pm · deposit"),
          { kind: "total", rows: [["Estimate total", formatMoney(BIG)], ["Deposit due now", formatMoney(DEPOSIT)]] },
        ] },
        { at: "Mon 7:31 pm", heading: "Won, and you're told", line: "The deposit is paid, the deal moves to Won and you get an alert. Next, the install goes on the board.", area: "Pipeline", who: "Deal · Dana Ortiz", screen: [
          ev("check", "Deal moved to Won", `From Estimate sent · ${formatMoney(BIG)}`, "ok"),
          { kind: "alert", title: "Estimate signed: Dana Ortiz", text: `${formatMoney(BIG)} · deposit of ${formatMoney(DEPOSIT)} paid Mon 7:31 pm` },
        ] },
      ],
    },
    {
      key: "dispatch",
      ownerSays: "My techs' days are chaos",
      title: "Dispatch and scheduling",
      line: `The day's ${B} jobs on one board by tech, in drive order, with an on-the-way text to each customer during texting hours, and the job closed from the field.`,
      demo: true,
      goal: "time",
      package: null,
      steps: [
        { at: "Wed 7:30 am", heading: "Today's jobs, by tech", line: "Every job for the day on one board, one lane a tech, with the customer and the work booked.", area: "Dispatch board", who: `${B} · Wednesday`, screen: [
          day(false),
          note("Each job comes from your calendar: what was booked, for whom and where."),
        ] },
        { at: "Wed 7:30 am", heading: "Stops in drive order", line: "Alex's stops in order, with the drive time to each.", area: "Dispatch board", who: "Alex R. · 3 stops", screen: [
          { kind: "kv", rows: [
            ["1 · 9:30 am", `Sam Patel · ${at("42 Ridge Rd")} · 14 min drive`],
            ["2 · 11:00 am", `Dana Ortiz · ${at("118 Orchard Ln")} · 9 min drive`],
            ["3 · 2:00 pm", `Chris Moreno · ${at("7 Mill St")} · 12 min drive`],
          ] },
          note("Sample drive times. They show where a new job can fit."),
        ] },
        { at: "Wed 10:55 am", heading: "On the way, with the arrival window", line: "When Alex leaves his last job, Dana gets a text with the window he will arrive in, during texting hours.", area: "Conversations", who: DANA, screen: [
          ev("truck", "Alex is on the way to Dana", "Left the last job · 10:55 am", "info"),
          out(`Hi Dana, it's ${B}. Alex is on the way and will arrive between 11:00 and 11:30 am. Reply here if anything changes.`, "Text · 10:55 am · on the way"),
        ] },
        { at: "Wed 12:05 pm", heading: "Notes and photos from the job", line: "Alex adds what he did and a few photos from his phone. They stay on Dana's job, for the office and the next visit.", area: "Jobs", who: `Job 2304 · ${second} · Dana Ortiz`, screen: [
          { kind: "kv", rows: [["Work done", `${second}, tested and running`], ["Parts used", "1, from the van"], ["Time on site", "1 h 05 min"]] },
          { kind: "photos", items: ["Before", "Part replaced", "After"] },
        ] },
        { at: "Wed 12:10 pm", heading: "Closed on the board", line: "Alex closes the job from the field. The board updates, and the invoice goes to Dana.", area: "Dispatch board", who: `${B} · Wednesday`, screen: [
          day(true),
          ev("check", "Job 2304 closed by Alex", "Invoice sent to Dana · next stop 2:00 pm", "ok"),
        ] },
      ],
    },
    {
      key: "payments",
      ownerSays: "Getting paid is a hassle, and big jobs stall",
      title: "Payments and payment plans",
      line: `${B}'s customers pay by link, keep a card on file with their OK, put a deposit on big jobs and pay the rest in up to four parts you set.`,
      demo: true,
      goal: "money",
      package: null,
      steps: [
        { at: "Wed 12:10 pm", heading: "Pay by link, right after the job", line: "When the job closes, Dana gets the invoice by email, and by text during texting hours, with a link to pay on her phone.", area: "Payments", who: "Invoice #1061 · Dana Ortiz", screen: [
          { kind: "total", rows: [visit, [`${second}, parts and labor`, formatMoney(18500)], ["Total", due]] },
          out(`Thanks for choosing ${B}, Dana. Your total today is ${due}. Pay online: ${site}/pay/1061`, "Text · 12:10 pm · invoice"),
        ] },
        { at: "Wed 12:14 pm", heading: "Paid, and her card on file", line: "Dana pays on her phone. Her card is saved, with her OK, for her next visit.", area: "Payments", who: "Invoice #1061 · Dana Ortiz", screen: [
          { kind: "chips", items: [["ok", `Paid ${due}`]] },
          { kind: "kv", rows: [["Card", "Ending 1881"], ["Saved", "With Dana's OK, on the pay page"], ["Used", "Only for her own visits, when she agrees"]] },
          note("You never see the full card number. Dana can remove the card at any time."),
        ] },
        { at: "Thu 4:30 pm", heading: "A deposit on a big job", line: "Pat signs a big estimate and pays a deposit, so the job is booked and the parts can be ordered.", area: "Payments", who: "Estimate #E-2057 · Pat Kim", screen: [
          { kind: "total", rows: bigJob },
          { kind: "chips", items: [["ok", `Deposit paid: ${formatMoney(DEPOSIT)}`], ["info", "Install booked"]] },
        ] },
        { at: "Thu 4:30 pm", heading: "The rest in parts you set", line: "Pat pays the rest in two parts, on a plan you set. Pat agrees to it online when signing.", area: "Payments", who: "Payment plan · Pat Kim", screen: [
          { kind: "total", rows: [["Deposit, paid today", formatMoney(DEPOSIT)], ["Part 1 of 2, due in 30 days", formatMoney(PART)], ["Part 2 of 2, due in 60 days", formatMoney(PART)], ["Total", formatMoney(BIG)]] },
          { kind: "chips", items: [["ok", "Agreed by Pat online"]] },
          note(`Plan set by ${B}: up to four parts after the deposit, on dates you choose. Pat gets a reminder and a pay link 3 days before each one.`),
        ] },
        { at: "30 days later", heading: "Each part paid, and you see it", line: "Part 1 comes in through Pat's link. The plan shows what is paid and what is next.", area: "Payments", who: "Payment plan · Pat Kim", screen: [
          ev("check", `Part 1 of 2 paid · ${formatMoney(PART)}`, "Paid online · receipt sent to Pat", "ok"),
          { kind: "kv", rows: [["Paid so far", `${formatMoney(DEPOSIT + PART)} of ${formatMoney(BIG)}`], ["Next", `Part 2 of 2, ${formatMoney(PART)}, due in 30 days`]] },
        ] },
      ],
    },
    {
      key: "marketing",
      ownerSays: "Slow season, and old customers never come back",
      title: "Marketing",
      line: `A seasonal email from ${B} to past customers who said yes to your emails, a text to those who said yes to offers by text, and a post drafted for your OK.`,
      demo: true,
      goal: "money",
      package: null,
      steps: [
        { at: "Tue 10:00 am", heading: "A seasonal email to past customers", line: "Past customers who said yes to your emails get a short note, in your words. The rest go on a call list for your team.", area: "Campaigns", who: "Seasonal campaign · 412 past customers who said yes to emails", screen: [
          { kind: "email", from: B, subject: `Time for your ${tune}`, lines: [
            `Hi Dana, it's ${B}. Colder weather is on the way. Book your ${tune} while there are times open this month: ${site}/book`,
            `Don't want these emails? Unsubscribe in one click: ${site}/u`,
          ] },
        ] },
        { at: "Tue 10:00 am", heading: "Texts only to those who said yes", line: "Those who also said yes to offers by text get a short text, during texting hours. The rest get the email only.", area: "Conversations", who: DANA, screen: [
          out(`Hi Dana, it's ${B}. ${tune[0]!.toUpperCase()}${tune.slice(1)} times are open this month. Book: ${site}/book. Reply STOP to opt out.`, "Text · Tue 10:00 am · seasonal"),
          { kind: "chips", items: [["ok", "Texted: 138 said yes to offers by text"], ["neutral", "Email only: 274"]] },
        ] },
        { at: "Tue 10:15 am", heading: "A post drafted for your OK", line: "A matching post for your business pages waits for you. Nothing posts until you approve it.", area: "Social posts", who: `${B} · business pages`, screen: [
          { kind: "draft", text: `Colder weather is coming. ${B} has ${tune} times open${p.town ? ` in ${p.town}` : ""} this month. Book online: ${site}/book`, meta: "Draft post · waiting for you" },
          { kind: "approve", text: "Post this on your business pages?" },
        ] },
        { at: "Tue to Fri", heading: "Bookings from it", line: "Each booking is marked with the campaign it came from, and lands on your calendar.", area: "Campaigns", who: "Seasonal campaign · bookings", screen: [
          ev("calendar", `Dana Ortiz booked a ${tune}`, "Thu 9:00 am · from the text", "ok"),
          ev("calendar", `Sam Patel booked a ${tune}`, "Fri 11:00 am · from the email", "ok"),
          ev("calendar", `J. Rivera booked a ${tune}`, "Mon 2:00 pm · from the post", "ok"),
        ] },
        { at: "After 2 weeks", heading: "Simple results", line: "What went out, what was opened and what was booked, in one place.", area: "Results", who: "Seasonal campaign · 2 weeks", screen: [
          { kind: "kv", rows: [["Emails sent", "412"], ["Emails opened", "196"], ["Texts sent", "138"], ["Visits booked", "17"]] },
          note(`Sample numbers, not ${B}'s results and not a forecast.`),
        ] },
      ],
    },
    {
      key: "results",
      ownerSays: "I don't know what's working",
      title: "Results page",
      line: `One page for ${B}: calls answered, how fast leads got a reply, jobs booked, reviews and money collected.`,
      demo: true,
      goal: "savings",
      package: null,
      steps: [
        { at: "This month", heading: "Calls and leads", line: "How many calls were answered, and how fast each web lead got a reply.", area: "Results", who: `${B} · this month`, screen: [
          { kind: "kv", rows: [["Calls answered", "142 of 146"], ["Missed calls texted back", "4 of 4"], ["Average reply to a web lead", "2 minutes"]] },
          note(`Sample numbers, not ${B}'s results and not a forecast.`),
        ] },
        { at: "This month", heading: "Booked jobs, by where they came from", line: "Each booking is counted once, under the way the customer reached you.", area: "Results", who: `${B} · this month`, screen: [
          { kind: "bars", rows: [["Calls", 31], ["Web forms", 12], ["Missed-call texts", 4], ["Repeat customers", 9]] },
          note(`Sample numbers, not ${B}'s results and not a forecast.`),
        ] },
        { at: "This month", heading: "Reviews and money collected", line: "New reviews, and what was invoiced, paid and still open.", area: "Results", who: `${B} · this month`, screen: [
          { kind: "kv", rows: [["New reviews", "9"], ["Average rating", "4.8 of 5"]] },
          { kind: "total", rows: [["Invoiced", "$48,200.00"], ["Still open", "$3,250.00"], ["Collected", "$44,950.00"]] },
          note(`Sample numbers, not ${B}'s results and not a forecast.`),
        ] },
      ],
    },
  ];
}

// Task DS-5 (demo-sprint-spec.md §5 Flow C, §6, §8): the full office, nine parts in the sales brief's P1b order, each named by what the owner
// says on a discovery call and shown as the prospect's own business. The receptionist is live (DS-3's Try it); the other eight are sample
// steps with made-up people (555-01xx numbers under the prospect's area code, example.com links, as docs/demo.md's conventions) under the
// "Demo data" band. Ported from the AI-staff demo page's ROLES data (Front Desk, Sales Assistant, Billing Clerk, Office Manager), with no
// voice claim and no tool name: every fixed word passes §8's checks (tests/unit/demo/office-parts.test.ts). Pure: pages and tests import it.
import type { Prospect } from "@/lib/demo/prospect";
import { TRADE_FACTS, TRADES, type Trade } from "@/lib/demo/trades";
import { formatMoney } from "@/lib/money";

export const PART_KEYS = ["receptionist", "text-back", "speed-to-lead", "quote-follow-up", "reminders", "reviews", "invoices", "inbox-brief", "results"] as const;
export type PartKey = (typeof PART_KEYS)[number];

export type Tone = "ok" | "warn" | "info" | "wait" | "neutral";
export type Icon = "phone" | "message" | "calendar" | "check" | "bell" | "alert" | "stop" | "star" | "mail" | "file" | "user" | "clock";
// the app area each sample screen stands for; screen.tsx gives each its icon
export type Area = "Conversations" | "Booking page" | "New lead" | "Lead lanes" | "Team alerts" | "Quotes" | "Approvals" | "Jobs" | "Reviews" | "Invoices" | "Inbox" | "Morning brief" | "Results";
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
  | { kind: "bars"; rows: [string, number][] };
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

/** The nine parts for this business, in the P1b order. */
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
      line: `Every visit with ${B} gets a confirmation, a reminder the day before and 2 hours before, and a rebook text after a no-show.`,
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
        { at: "Wed 9:00 am", heading: "A reminder 2 hours before", line: "A last reminder on the day.", area: "Conversations", who: DANA, screen: [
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
      line: `When a ${B} invoice goes past due, it is checked for a payment first, then friendly reminders go out on day 3 and day 7. Large amounts wait for you.`,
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
          ev("calendar", "Can I move my visit to Friday?", "Dana Ortiz · booking · change link sent", "ok"),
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

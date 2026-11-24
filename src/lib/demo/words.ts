// Task DS-3 (demo-sprint-spec.md §2 D-g, §8; EN812 M6): every fixed word the Try it screen, its cards and the after-chat panel show, the
// line limit and the missed-call text. Pure and import-free, so the client components load it without the brain's server-only checks
// (context.ts re-exports it for the server side).
/** EN812 M6: a typed line, at most this long (the session's turns and brain state are each at most 60,000 characters). */
export const LINE_MAX = 500;

/** D-g: the missed-call text-back, from the pack's own text (packs/shared/workflows.json, n_sorry001), plus the booking page when there is
 *  one. Shown on screen, never sent. */
export const textBack = (business: string, bookingUrl: string | null) =>
  `Sorry we missed your call at ${business}. How can we help?${bookingUrl ? ` Book online: ${bookingUrl}` : ""} Reply STOP to opt out.`;

/** Every fixed word the Try it page, its cards and the after-chat panel show (§8: no tool or vendor name, no promised result). */
export const DEMO_WORDS = {
  title: "Try it",
  intro: (business: string) => `Type what a caller would say. Answers come live from ${business}'s receptionist.`,
  shownNotSent: "Typed demo: nothing on this page calls or texts anyone.",
  firstName: "Caller's first name (optional)",
  firstNameHelp: "Letters only. Leave it blank for Demo caller.",
  start: "Start chat",
  starting: "Starting",
  newChat: "New chat",
  line: "What the caller says",
  send: "Send",
  sending: "Sending",
  end: "End chat",
  ending: "Ending",
  log: "The chat",
  you: "Caller",
  receptionist: "Receptionist",
  saidTwice: "Said twice on a call.",
  missedCall: "Missed call",
  missedCallHelp: "What a caller who hangs up before an answer gets.",
  missedCallButton: "Show the missed-call text",
  textBackTitle: "Missed-call text",
  textBackTag: "Shown, not sent",
  textBackTo: "As the caller's phone would show it after a missed call.",
  hideMissedCall: "Hide the missed-call text",
  cards: {
    // EN822 I1 (§8): no phone behaviour is claimed before voice ships; the cards say what happened here
    on_call: { title: "Handed to on-call", tag: "Typed demo: no call placed", body: (last4: string | null) => (last4 ? `On-call number on file: ending ${last4}. You got an in-app alert.` : "You got an in-app alert.") },
    team: { title: "Handed to the team", tag: "Typed demo: no call placed", body: () => "No call was placed." },
    gas: { title: "Gas safety alert", tag: "Typed demo: no one was called", body: () => "The caller was told to leave the building and call 911 or the gas company from outside. You got an in-app alert." },
    message: { title: "Message taken", tag: "Typed demo: nothing sent", body: (name: string) => `A task to call back ${name} is on the contact. You got an in-app alert.` },
  },
  after: {
    title: "Chat ended",
    saved: "Saved in the client's records",
    call: "The call, as a typed demo, with its transcript",
    visit: (when: string) => `The visit: ${when}`,
    task: (title: string) => `The task: ${title}`,
    open: "Open the contact page",
    noSummary: "Summary not available for this chat.",
    writing: "Writing the summary.",
    retry: "Try again",
  },
  alerts: {
    on_call: (business: string) => `Typed demo for ${business}: an urgent call was handed to on-call. No call was placed.`,
    gas: (business: string) => `Typed demo for ${business}: a gas safety call. The caller was told to leave and call 911.`,
    message: (business: string) => `Typed demo for ${business}: a caller left a message. A call-back task is on the contact.`,
  },
  // the action's refusals, in plain words (EN812 concern 4, M6; §7)
  unavailable: "This demo is not available.",
  ended: "This chat has ended. Start a new chat.",
  tooLong: `Type at most ${LINE_MAX} characters a line.`,
  empty: "Type what the caller says.",
  badName: "Use letters only for the first name, at most 50.",
  aiCap: "This demo's AI limit for the month is reached.",
  aiKey: "This demo's AI isn't set up yet. The urgent, gas, price and person questions still work.",
  aiOff: "This demo's AI is off for this business.",
  // DS-7 (C534): the brain's trouble line asks for a message after the tone; a typed chat has no tone, so the driver says this instead
  trouble: (business: string) => `Sorry, I'm having trouble right now. Someone from ${business} will call you back.`,
  // DS-7 (C537): a demo client's contact page, in place of Call and Send a message
  noLive: "Typed demo: no calls or messages",
  // DS-9 (C541): the server's refusal of a call or a send on a demo client, for every member (the send gate's DEMO_CLIENT in the same words)
  refused: "This is a typed demo client, so no calls or messages go out.",
} as const;

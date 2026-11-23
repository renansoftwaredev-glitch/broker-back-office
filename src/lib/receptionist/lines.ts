// Task RXa-2 (spec rx-receptionist-spec.md §16.2, §7.5, §7.6, §8.3, §8.4, §10.1; EN514 Q2, Q4): every line the receptionist says that code,
// not the model, chooses. Each passes the receptionist's word checks (checks.ts wordProblem; tests/unit/receptionist/lines.test.ts) and none
// can be edited by an owner. No line says a price or an amount (EN514 Q2), except the fee line (Task DS-1, EN808: said only when the demo
// driver sets Context.fee; lines.test.ts names it as the one exception). Pure.
import { formatMoney, formatMoneyShort } from "@/lib/money";

/** DS-1 (demo spec §2 D-h): the visit fee the demo prospect's row holds; only the demo driver sets it (risk 5). Fix round 2 (EN815 Minor 4):
 *  the labels in one list, which withoutFee's pattern is built from, so a label added later (C522) never lets its amount reach the model. */
export const FEE_LABELS = ["diagnostic", "trip"] as const;
export type Fee = { cents: number; label: (typeof FEE_LABELS)[number] };

// times read aloud as one list: "A", "A or B", "A, B, or C"
const either = (spoken: string[]) => (spoken.length === 1 ? spoken[0] : `${spoken.slice(0, -1).join(", ")}${spoken.length > 2 ? "," : ""} or ${spoken.at(-1)}`);

export const LINES = {
  // the notice (RXa-3a's TwiML plays it in the phone line's own voice, before any recording or stream; NC1)
  notice: (business: string, p: { record: boolean; emergencies: boolean; lawFirm: boolean }) =>
    [
      `Thanks for calling ${business}.`,
      p.record ? "This call is recorded and written down." : "This call is written down.",
      `I'm ${business}'s automated assistant, not a person.`,
      ...(p.lawFirm ? ["I'm not a lawyer and can't give legal advice."] : []),
      "You can ask for a person at any time.",
      ...(p.emergencies ? ["If this is an emergency, press 1."] : []),
    ].join(" "),
  opener: (firstName: string | null) => (firstName ? `Hi ${firstName}, how can I help?` : "How can I help?"),
  // EN514 Q4: "Are you a real person?" gets No; "Is this AI?" gets Yes, both naming the business, never a vendor
  person: (business: string) => `No, I'm ${business}'s automated assistant, not a person. I can get you a person if you'd like.`,
  // DS-1 (demo spec §4.2): a person offered, as the person line does; a yes hands over
  ai: (business: string) => `Yes, I'm ${business}'s automated assistant, not a person. I can get you a person if you'd like.`,
  // DS-1 (EN808): "or the gas company"
  gas: "If you smell gas or a carbon monoxide alarm is going off, hang up now, leave the building, and call 911 or the gas company from outside.",
  gasPressAgain: "If this is not about gas or carbon monoxide, press 1 again for our on-call team.",
  // DS-1 (demo spec §4.2; rx spec §9.4 kind 2): urgent words heard; a yes puts the caller through to the on-call team
  urgentOffer: "That sounds urgent. I can put you through to our on-call team now. Should I?",
  danger: "If someone is hurt or in danger, please hang up and call 911 now.",
  transfer: "Connecting you now.",
  transferOnCall: "Connecting you to our on-call team now.",
  transferFailed: "I couldn't reach anyone just now. I'll pass your message to the team.",
  message: "I'll pass your message to the team.",
  // m7 (EN528, NI3): a text is offered only when one may go to this caller; otherwise the team follows up (code takes a message)
  price: (canText: boolean) =>
    canText ? "I can't give prices on the phone. I can text you our booking page, which shows them." : "I can't give prices on the phone. I'll pass your question to the team, and they'll follow up.",
  // DS-1 (EN808): the one line with an amount, from Context.fee only ("$89", "$89.50"); the model's AMOUNT check is unchanged
  feeQuote: (fee: Fee) =>
    `Our ${fee.label} fee is ${fee.cents % 100 === 0 ? formatMoneyShort(fee.cents) : formatMoney(fee.cents)}. The technician prices the repair once they've seen it. Want me to find a time?`,
  fee: "There is a fee for this visit.",
  deposit: (canText: boolean) =>
    canText ? "That visit is booked on our booking page. I can text you the link." : "That visit is booked on our booking page. I'll pass your request to the team, and they'll follow up.",
  card: (payLinks: boolean) =>
    payLinks ? "Please don't read card numbers on this call. I can text you a secure payment link instead." : "Please don't read card numbers on this call. The team will help you with payment.",
  textConsent: "Can I text that to the number you're calling from? Message and data rates may apply.",
  textSent: "Done. I've sent it.",
  textHeld: "I can't text that right now. I'll pass your message to the team.",
  keypad: "Please type your phone number on the keypad, then press pound.",
  address: "What's the address for the visit?",
  thanks: "Thanks.",
  spanish: "Para español, deje su nombre y número después del tono.",
  stillThere: "Are you still there?",
  // EN559 R2: the caller is looking the address up
  takeYourTime: "Sure, take your time.",
  silenceGoodbye: "I'll let you go now. Please call back any time.",
  wrapUp: "I need to wrap up soon. Would you like me to take a message or connect you to the team?",
  reconnect: "Sorry, I lost you for a second. Where were we?",
  trouble: "Sorry, I'm having trouble right now. Please leave a message after the tone.",
  goodbye: (business: string) => `Thanks for calling ${business}. Goodbye.`,
  // §7.6: no model token within 3 seconds
  oneMoment: "One moment.",
  // §8.3: a model sentence that fails a check is never spoken; a message is taken instead
  getSomeone: "Let me get someone to help with that.",
  gap: "I don't have that answer. I'll pass your question to the team.",
  // §8.4: times, the read-back and the booking are read by code, never the model
  times: (spoken: string[]) => `I have ${either(spoken)}.`,
  // DS-10 (C554): the typed demo's answer to the first no to a read-back: the other times code read, once
  otherTimes: (spoken: string[]) => `No problem. I also have ${either(spoken)}. Would ${spoken.length === 1 ? "that" : "one of those"} work?`,
  // fix round 5 (EN569): with the address the booking carries, so the caller's yes confirms it; C542: "for your" and the service's name as
  // the owner typed it ("for your Diagnostic visit"), never "your" twice (EN846 M5: "for Your first visit")
  readBack: (when: string, service: string, address?: string) =>
    `That's ${when} for ${/^your\s/i.test(service) ? "" : "your "}${service}${address ? `, at ${address}` : ""}. Should I book it?`,
  booked: (when: string) => `You're booked for ${when}.`,
} as const;

// DS-1 fix round 1 (EN813 I2; rx spec §8.2: no amount in the model's input): the turns as the model reads them hold the fee line without its
// amount ("There is a diagnostic fee for the visit. The technician..."), so the model can never say the fee in its own words; the stored
// turns keep the line as said. Any part of the line from its amount on stays as it was.
const FEE_SAID = new RegExp(`\\bOur (${FEE_LABELS.join("|")}) fee is \\$[\\d,]*(?:\\.\\d+)?`, "g");
export const withoutFee = (text: string) => text.replace(FEE_SAID, "There is a $1 fee for the visit");

/** "Tuesday at 9 AM", "Tuesday, November 10 at 2:30 PM" (a week or more ahead), in the business's zone: how code reads a time aloud. */
export function spokenTime(iso: string, zone: string, now: Date): string {
  const at = new Date(iso);
  // ICU puts a narrow no-break space before AM and PM; a plain one reads the same
  const parts = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: zone, ...o }).format(at).replace(/ /g, " ");
  const weekday = parts({ weekday: "long" });
  const day = Date.parse(iso) - now.getTime() >= 6 * 86_400_000 ? `${weekday}, ${parts({ month: "long", day: "numeric" })}` : weekday;
  const minute = parts({ minute: "2-digit" }).padStart(2, "0");
  const time = parts({ hour: "numeric", ...(minute === "00" ? {} : { minute: "2-digit" }) });
  return `${day} at ${time}`;
}

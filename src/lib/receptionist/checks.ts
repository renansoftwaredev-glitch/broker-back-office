// Task RXa-2 (spec rx-receptionist-spec.md §8.3, §8.5, §9.4, §10.1, §10.8; NI7, NI8, M1, M12; EN514 Q2, Q4): the receptionist's word checks.
// Every model sentence passes sentenceProblem before it becomes audio (a failed one is never spoken); every fixed line passes wordProblem
// (lines.ts). What a caller says is read here before the model: life-safety phrases, "are you a person?", a request for a person, money.
// Auto-pilot (RXc-4) and chat (RXd-3a/3b) import these checks and keep their own reply paths.
import { hasAmount } from "@/lib/ai/amounts";
import { linkLike } from "@/lib/ai/link-like";
import { cardShaped, DIGIT_RUN, fillerless, maskVoice, type NumberRun, readNumbers, saidDigits, spokenDigits } from "./numbers";
import { moneyTerms, PERSON_PHRASES, replyProblem, touchesTopic, withoutName } from "@/lib/conversations/autopilot-rules";
import { claimProblems, vendorProblem } from "@/lib/funding/claims";
import { findSensitive } from "@/lib/funding/sensitive";
import { addDays, localDate } from "@/lib/time";

// ---------------------------------------------------------------- what the receptionist may say

// §7.3: the speech vendors, named only in the adapter files, the env checklist and agency-only Settings; never to a caller
export const RECEPTIONIST_VENDORS = ["Deepgram", "Twilio", "Retell", "Polly"] as const;
const SPEECH_VENDOR = new RegExp(`(?<![\\p{L}\\p{N}])(?:${RECEPTIONIST_VENDORS.join("|")})(?![\\p{L}\\p{N}])`, "iu");
// the receptionist's own words, not TOOL_WORDS ("chatbot" only), which client copy shares
const BOT = /(?<![\p{L}\p{N}])(?:ro)?bots?(?![\p{L}\p{N}])/iu;
// M1: an amount said in words: number words next to a money word ("fifty dollars", "two grand", "ninety-nine cents"); digits before "cents"
// or "grand" too (hasAmount has the rest: "$40", "40 bucks", "50k")
const NUMBER_WORD =
  "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|few|couple|several|half)";
const SPOKEN_AMOUNT = new RegExp(`\\b${NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${NUMBER_WORD})*[\\s-]+(?:dollars?|bucks|cents?|grand)\\b|\\d[\\d,.]*\\s*(?:cents?|grand)\\b`, "i");

export type WordProblem = "claims" | "vendor" | "bot" | "amount" | "link" | "money";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first word check a line fails, or null: a promise or a tool word (claimProblems, TOOL_WORDS), a vendor, "bot" or "robot", an amount
 *  in digits or words, a link, email or phone number; with `money` (what the knowledge keeps, Ruling EN584 C1), then a money or offer term
 *  (moneyTerms, the test every check shares). The business's own name is not checked (as Auto-pilot: "Gemini Hair Studio"). C600 fix 2b:
 *  `funding`, whether the client is on funding: there a bare figure ("50k") is an amount too, elsewhere only one with a money mark; a caller
 *  that does not know the client's pack leaves it out (true, fail closed). */
export function wordProblem(text: string, business = "", money = false, funding = true): WordProblem | null {
  const own = withoutName(text, business);
  if (claimProblems(own).length > 0) return "claims";
  if (vendorProblem(own) || SPEECH_VENDOR.test(own)) return "vendor";
  if (BOT.test(own)) return "bot";
  if (hasAmount(own, { funding }) || SPOKEN_AMOUNT.test(own)) return "amount";
  if (linkLike(own) !== null) return "link";
  if (money && moneyTerms(own)) return "money";
  return null;
}

/** §8.5 (I1): the voice topic test: Auto-pilot's touchesTopic once the words of the client's own active service names are taken out, so "I
 *  need a roof estimate" and "the free consultation" book normally where those are services. Fix round 2 (Ruling EN588 R1): `business`, the
 *  client's own name, is never a money term (touchesTopic). Ruling EN591: only words of 3 or more letters are taken out, so a short word of
 *  a service name ("up" in "tune-up", "on", "no") never hides a money phrase ("up to 60 months", "on special", "no interest"). */
export function voiceTopic(serviceNames: readonly string[], business = ""): (text: string) => boolean {
  const own = new Set(serviceNames.flatMap((name) => name.toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => w.length > 2));
  return (text) => touchesTopic(text.replace(/\p{L}+/gu, (word) => (own.has(word.toLowerCase()) ? " " : word)), business);
}

// m4: what is never spoken: markup, a masked "[number]", a tag, a tool written out as text ("find_times"), which thinking turned off can leak
const MARKUP = /[[\]<>{}_*]/;

/** §8.3: the first problem of one model sentence, or null: markup (m4), the word checks, then replyProblem with the voice topic test (no day
 *  or time the call, the hours or a tool result do not hold; VISIT and C178's phrases feed only its hours rule, NI8). */
export function sentenceProblem(
  sentence: string,
  p: { business: string; thread: string; hours: string; services: readonly string[]; funding?: boolean },
): WordProblem | "markup" | "unsure" | "topic" | null {
  if (MARKUP.test(sentence)) return "markup";
  return wordProblem(sentence, p.business, false, p.funding ?? true) ?? replyProblem(sentence, p.thread, p.hours, voiceTopic(p.services, p.business));
}

// ---------------------------------------------------------------- what the caller says (code reads it first, never the model)

const VOICE_PERSON = new RegExp(`\\b(?:${PERSON_PHRASES.filter((phrase) => phrase !== "agent" && phrase !== "call me").join("|")})\\b`, "i");
/** §8.5 (M12): a request for a person, by voice: "my insurance agent said" and "call me back tomorrow" are not. */
export const asksForPersonVoice = (text: string) => VOICE_PERSON.test(text);

// I5: the asking words, then what the caller may be talking to, and nothing more of the clause ("Are you able to send someone?", "Is it a
// real emergency?" and "Is that a computer controlled thermostat?" are ordinary questions)
const AI_IS = "a\\.i\\.?|ai|artificial intelligence|robot|bot|machine|computer|recording|automated";
// m-r1: a short tail may follow the word ("…a real person right now?", "a human being", "an automated system"); "are you real?" asks too
const TAIL = "(?:\\s+(?:right now|being|system|voice|thing|or not|or something))?";
const WHO = new RegExp(
  `(?<![\\p{L}])(?:(?:are you|is this|is that|is it|was that|am i (?:talking|speaking) (?:to|with))\\s+(?:an?\\s+)?(?:real\\s+|live\\s+|actual\\s+)?` +
    `(?:person|human|someone real|somebody real|${AI_IS})|are you real)${TAIL}(?=\\s*(?:[?.!,]|$)|\\s+or\\b)`,
  "iu",
);
const AI_WORDS = new RegExp(`(?<![\\p{L}])(?:${AI_IS})(?![\\p{L}])`, "iu");
/** §10.1 (EN514 Q4): "Is this AI?" (or a robot, a recording) is "ai"; "Are you a real person?" is "person"; else null. A question about both
 *  ("a real person or a robot?") is "ai". */
export function identityQuestion(text: string): "ai" | "person" | null {
  const asked = WHO.exec(text);
  if (!asked) return null;
  return AI_WORDS.test(text.slice(asked.index)) ? "ai" : "person";
}

const FUNDING = /\b(?:financing|finance|finances|loan|loans|credit|funding|fund|funds|lender|lenders)\b/i;
const PRICE = /\$|\bhow much\b|\b(?:price|prices|pricing|cost|costs|fee|fees|charge|charges|rate|rates|expensive|inexpensive|cheap|cheaper|cheapest|afford|affordable)\b/i;
/** §8.5: a caller's money question: "price" gets the price line (EN514 Q2: no price is ever spoken; not a handover); "topic" (funding, credit,
 *  loans, payments, refunds and the rest) hands over; null when the voice topic test passes (`business`: the client's own name, EN588 R1). */
export function moneyQuestion(text: string, serviceNames: readonly string[], business = ""): "price" | "topic" | null {
  if (!voiceTopic(serviceNames, business)(text)) return null;
  if (FUNDING.test(text)) return "topic";
  return PRICE.test(text) ? "price" : "topic";
}

// §9.4 (NI7) [A]: life-safety phrases, never single words. End-call phrases only on templates with the gas script (HVAC, plumbing); danger
// phrases on every template. "gas water heater", "gas furnace tune-up", "smoke detector keeps chirping", "fireplace" and "I was fired" are
// ordinary calls. RXd-1's templates may add phrases; these are the spec's, plus three ways of saying a gas smell [A].
// I6: how callers say it too: a leak in other words, a carbon-monoxide detector going off; "caught fire" plays the 911 line
export const END_CALL_PHRASES = ["smell gas", "smells like gas", "smell of gas", "smelling gas", "gas smell", "gas leak", "gas leaking", "leaking gas", "gas is leaking",
  "carbon monoxide alarm", "monoxide alarm", "co alarm", "co detector going off", "co detector is going off", "carbon monoxide detector going off",
  "carbon monoxide detector is going off", "furnace is on fire", "smoke coming from"] as const;
export const DANGER_PHRASES = ["on fire", "caught fire", "can't breathe", "cannot breathe", "not breathing", "someone is hurt", "someone's hurt", "bleeding"] as const;

// lower case, apostrophes dropped ("can't", "cant" and "can’t" are one), anything else that is not a letter or digit a space
const plain = (text: string) => ` ${text.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const holds = (text: string, phrases: readonly string[]) => phrases.some((phrase) => text.includes(plain(phrase)));
/** DS-1 (demo spec §3, §4.2): whether the caller said one of `phrases`, matched as the life-safety phrases are (whole words, case and
 *  apostrophes aside; never a single word inside another): the template's urgent words. Fix round 1 (EN813 Minor 1): inside one clause,
 *  never across a comma or a stop ("No, AC tune-up please" says no "no ac"). */
export const saysAny = (text: string, phrases: readonly string[]) => text.split(/[,.;:!?]+/).some((clause) => holds(plain(clause), phrases));

/** "end_call" (a gas or carbon-monoxide caller on a gas template: the safety line twice, then the call ends, no transfer by any route),
 *  "danger" (the 911 line once, the call goes on) or null. */
export function lifeSafety(text: string, p: { gas: boolean; endCall: readonly string[]; danger: readonly string[] }): "end_call" | "danger" | null {
  const said = plain(text);
  if (p.gas && holds(said, p.endCall)) return "end_call";
  return holds(said, p.danger) ? "danger" : null;
}

// §10.10 [A] (RXb-3; EN541 I1): the caller says the record caller ID found is not theirs, or the name it holds denied ("I'm not Ana", "this
// isn't Ana"). A false match only stops the writes, the text offer and the name: the safe side. "Not me" counts only at the start of the
// turn (a reply to "Hi Ana": "Not me, my wife will call"); later in a sentence it is about something else ("my son broke it, not me").
// "I'm not her" counts only as the end of a clause ("I'm not her husband" is not a denial).
// n1 (EN543): a caller naming themselves by relation counts ("I'm her son", "That's my wife", "Ana's my wife"), never a relation's thing
// ("it's her husband's car"). Not caught: a bare other name ("No, this is Mike"): only the first turn after the greeting could tell it.
const REL = "husband|wife|son|daughter|mom|mother|dad|father|partner|spouse|boyfriend|girlfriend|brother|sister|grandson|granddaughter|grandma|grandpa|grandmother|grandfather|niece|nephew|aunt|uncle|roommate|assistant|caregiver|friend|neighbou?r";
const END = "(?=\\s*(?:[.,!?;:]|$))"; // the end of a clause
const NOT_ME = new RegExp(
  [
    "\\b(?:that|this|it)(?:'s|s|\\s+is)\\s+not\\s+me\\b", // that's not me, that is not me, thats not me
    "\\b(?:that|this|it)\\s+(?:isn't|isnt|ain't|aint)\\s+me\\b", // that isn't me, this isn't me
    "^[\\s\\W]*(?:(?:no|nope|oh|sorry|um|uh|well|yeah|yes|nah|hmm?|ah|actually|ok|okay|hi|hello|hey)\\b[\\s\\W]*)*not\\s+me\\b", // an opening "Not me", "Yeah no, not me"
    "\\bwrong\\s+(?:person|name|number|guy|lady|woman|gal)\\b",
    "\\b(?:not|isn't|isnt)\\s+my\\s+(?:name|number|phone|account)\\b", // that's not my name, this isn't my phone
    `\\b(?:i'm|im|i\\s+am)\\s+not\\s+(?:her|him|them|that\\s+person)${END}`, // I'm not her. I'm not him, I'm his son
    `\\b(?:that|this|it)(?:(?:'s|s|\\s+is)\\s+not|\\s+(?:isn't|isnt))\\s+(?:her|him)${END}`, // no, it's not her. (never "this is her": "speaking")
    `\\b(?:this\\s+is|it's|its|it\\s+is|i'm|im|i\\s+am|you're\\s+(?:talking|speaking)\\s+(?:to|with))\\s+(?:actually\\s+)?(?:her|his|their)\\s+(?:${REL})\\b(?!')`, // I'm her son
    `\\b(?:that's|thats|that\\s+is|she's|shes|she\\s+is|he's|hes|he\\s+is)\\s+my\\s+(?:${REL})\\b(?!')`, // that's my wife
    `\\bmy\\s+(?:${REL})(?:'s|s)\\s+(?:phone|number|cell|line)\\b`, // it's my wife's phone
  ].join("|"),
  "i",
);
export function notMe(text: string, firstName: string | null): boolean {
  const said = text.replace(/[’]/g, "'");
  if (NOT_ME.test(said)) return true;
  if (firstName === null || firstName.trim() === "") return false;
  const name = escape(firstName.trim());
  // "not Ana", "Ana's my wife", "Ana is my wife", "I'm Ana's husband"
  return new RegExp(`\\b(?:not|isn't|isnt)\\s+${name}(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])${name}(?:(?:'s|s|\\s+is)\\s+my|'s)\\s+(?:${REL})\\b(?!')`, "iu").test(said);
}

// §10.8 [A]: a yes judged by code: a yes word and no negation ("yes", "sure, go ahead"; never "no", "not yet", "yes, but wait")
const YES = /\b(?:yes|yeah|yep|yup|sure|okay|ok|correct|please do|go ahead|do it|book it|send it|that works|sounds good|absolutely|of course)\b/i;
const NO = /\b(?:no|not|nope|don't|dont|do not|never|wait|cancel|stop|hold on)\b/i;
export const saidYes = (text: string) => YES.test(text) && !NO.test(text.replace(/[’]/g, "'"));
// DS-1 fix round 1 (EN813 I1): a plain yes to code's own offer (a person, the on-call team): a yes, no question, and every word a yes or
// consent word, so "Ok cool, can you book me for tomorrow?" and "Sure, but first how much is it?" go on as any turn does. Fix round 2
// (EN815 R1): no word count ("Yes, please put me through."), and the words of a hurry ("Yes please hurry", "Yes, right away")
const CONSENT = new Set(("yes yeah yep yup yea sure thing okay ok alright please go ahead do it that works sounds good great fine absolutely of " +
  "course correct definitely right put me through connect transfer now thanks thank you cool hurry asap quickly away").split(" "));
export function plainYes(text: string): boolean {
  const words = text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return saidYes(text) && !text.includes("?") && words.every((word) => CONSENT.has(word));
}
// fix round 2 (EN815 R2): a real yes word, which the person offered needs (a statement, so "Okay" or "Ok cool" there means "noted")
const REAL_YES = /\b(?:yes|yeah|yep|yup|yea|sure|please|go ahead|put me through|connect|transfer)\b/i;
export const realYes = (text: string) => REAL_YES.test(text);
// fix round 2 (EN815 Minor 1): a sentence naming the demo fee's figure ("89", "89.50", "1,250"). The model never reads the fee (withoutFee),
// but a caller can say it ("So 89 then?"). shortcut: the fee's own dollars only; any other bare amount is carry C517
export const namesFee = (text: string, cents: number) =>
  (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).some((n) => Math.floor(Number(n.replace(/,/g, ""))) === Math.floor(cents / 100));
// Carry C345, fix rounds 1 and 2 (EN556 M1, EN559 R1) [A]: how the caller's answer to "What's the address for the visit?" reads.
// - Stall phrases: the caller is looking it up. They are set aside before anything else is read, so their numbers and no words count for
//   nothing. A looking-up phrase ("let me check", "one sec", "give me 2 minutes", "in 5 minutes") keeps the turn a stall whatever no word
//   follows ("Let me check, I'm not at home"); a bare "hold on" or "wait" is a stall unless a refusal follows it (fix round 4, EN568)
const LOOKUP = /\b(?:one sec(?:ond)?|just a sec(?:ond)?|one moment|just a moment|give me a (?:sec|second|minute|moment)|let me (?:check|look|find|see))\b|(?:\bin\s+)?\b(?:\d+|a|an|one|two|three|four|five|ten|fifteen|twenty|thirty)\s*(?:secs?|seconds?|mins?|minutes?|moments?|hours?)\b/gi;
const HOLD = /\b(?:hold on|hang on|wait)\b/gi;
const REFUSAL = /\b(?:no|nope|never|cancel|stop|don't have one|do not have one)\b/i;
// - C357 item 2 (re-check 4 N-a, N-b): a refusal said outright is a no anywhere in the turn, after a looking-up phrase too ("One sec, I'd
//   rather not", "Wait, don't book it"); "don't know", "remember" or "have it handy" stay a stall (EN568 Minor 1). Fix round 1 (EN600 I1):
//   only a refusal that ends its sentence or the turn, alone or with a short object ("I don't want to give it"), so a caller looking the
//   address up whose words go on is never cut to a message (bar (b): "don't book it till I find it", "...my old one", "don't book it yet";
//   a comma is no end: "One sec, don't book it, I'm getting the address"). Fix round 2 (EN605 R1-2): a refusal is a statement, so a question
//   is no end either ("Let me check, what happens if I don't book it?")
const STRONG = /\b(?:(?:rather not|(?:don'?t|do not) want(?:\s+to)?)(?:\s+(?:say|share|give|tell)(?:\s+(?:it|that|you))?)?|(?:don'?t|do not) book(?:\s+(?:it|that|anything))?)\s*(?=[.!;]|$)/i;
// - C357 item 6 (re-check 6 N-h): an address the caller calls wrong is never read back ("No, 12 Main Street is wrong"): asked once more
const WRONG = /\b(?:wrong|incorrect)\b/i;
/** C384 item 3: the turn without the address it calls wrong (clauses end at a comma or a sentence's end): what follows the last clause
 *  holding "wrong" when that is an address (fix round 1, EN613 M3: "12 Main Street, sorry that's wrong, 14 Main Street" is 14 Main Street),
 *  else what comes before the first ("12 Main Street, the GPS gets it wrong"); the turn itself when no clause says it. Fix round 2 (EN614
 *  R4): what follows counts only when it names a road; a unit alone joins what comes before ("14 Main Street, the 12 is wrong, apartment
 *  4"), and anything else, a phone number among them, is never read back as the address. */
export function withoutWrong(text: string): string {
  const clauses = text.split(/(?<=[,.;!?])/);
  const first = clauses.findIndex((clause) => WRONG.test(clause));
  if (first < 0) return text;
  const tidy = (part: string[]) => part.join("").replace(/[\s,;.!?]+$/, "").trim();
  const after = tidy(clauses.slice(clauses.findLastIndex((clause) => WRONG.test(clause)) + 1));
  const before = tidy(clauses.slice(0, first));
  if (ROAD.test(after.replace(SAINT, " ")) && addressTurn(after) === "address") return after;
  return unitOnly(after) && before !== "" ? `${before}, ${after}` : before;
}
// - A number: a digit, or a number in words (§8.7: caller turns hold them, "one twenty three Oak Drive", "one oh five"): a run of two or more
//   words, "and" between them too ("a hundred and five"; fix round 3, EN566: "I don't have one", "No one is home", "Which one?" hold no house
//   number); C357 item 1 (re-check 3 Nit 5): one number word counts only with a street word ("twelve Main Street"; "maybe two", "I'm at Four
//   Seasons" are none)
const DIGIT_WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)";
const NUMBER_RUN = `\\b${DIGIT_WORD}(?:[\\s-]+(?:and[\\s-]+)?(?:oh|${DIGIT_WORD}))+\\b`;
const NUMBER = new RegExp(`\\d|${NUMBER_RUN}`, "i");
const LONE = new RegExp(`\\b(?!one\\b)${DIGIT_WORD}\\b`, "i");
// - C357 item 1 (re-check 3 Nit 5, re-check 6 N-f): a time is no house number: set aside with the stall phrases, its number counting for nothing
//   ("after five", "Saturday at ten", "2 PM works", "5:30"); "at" and an hour only at the end of a clause, so "at 12 Oak Drive" keeps its number
const HOUR = `(?:\\d{1,2}(?::\\d{2})?|${DIGIT_WORD}(?:[\\s-]+${DIGIT_WORD})?)`;
// C384 N1 (review N1): a range of hours that ends its clause too ("I'm home from 9 to 5")
const TIME = new RegExp(`\\b${HOUR}\\s*(?:[ap]\\.?m\\b\\.?|o'?clock\\b)|\\b\\d{1,2}:\\d{2}\\b|\\b(?:at|after|before|until|till|by|around)\\s+${HOUR}(?=\\s*(?:[.,!?;]|$))` +
  `|\\bfrom\\s+${HOUR}\\s+(?:to|till|until)\\s+${HOUR}(?=\\s*(?:[.,!?;]|$))`, "gi");
// - C357 item 8 (re-check 7 N-j): numbers alone hold no street, and may be the first part of a card read in parts ("4242 4242"): no address
const NUMBER_WORDS = new RegExp(`\\b(?:${DIGIT_WORD}|oh|and)\\b`, "gi");
export const numbersOnly = (text: string) => !/\p{L}/u.test(text.replace(/[’]/g, "'").replace(LEAD, "").replace(NUMBER_WORDS, ""));
// fix round 2 (EN605 R1-3): a turn that ends on a phone number (3-3-4, 1-3-3-4, 10 or 11 straight) or a ZIP code (5, 5-4); a card's first part
// is read in 4-digit groups (or 4-6), so the address turn carries no such run into the next ("my cell is 415 555 1234", then "105 Main Street")
const PHONE_OR_ZIP_END = /(?:\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]\d{4}|\b1?\d{10}|\b\d{5}(?:-\d{4})?)\s*[.!?]*\s*$/;
export const endsOnPhoneOrZip = (text: string) => PHONE_OR_ZIP_END.test(text);
// - A street word. ponytail: a short list (no "way", "drive", "court" or "place": "no way", "I'll drive", "in court", "my place"), so a street
//   with none of them and no number is asked for again once; "St." before a name is a saint, a city ("St. Louis"), not a street
const ROADS = "street|st|road|rd|avenue|ave|lane|ln|boulevard|blvd|route|rte|highway|hwy|parkway|pkwy|circle|terrace|trail|farm|ranch";
const STREET = new RegExp(`\\b(?:${ROADS}|apartment|apt|suite)\\b`, "i");
// fix round 1 (EN600 I4): a lone number word is a house number before a road word with at most one word between ("twelve Oak Drive", "Seven
// Oaks Drive", "Nine Elms Way"); after a number, drive, way, court and place count too. No capitals needed. C384 fix round 1 (EN613 C1):
// their short forms and the other common road words too
const ROAD_AFTER = `${ROADS}|drive|dr|way|court|ct|place|pl|loop|path|square|sq|plaza|walk|cir|ter|trl|pike|turnpike|alley|expressway|freeway|crescent|crossing`;
// C384 fix round 1 (EN613 C1): the road words a unit turn names ("apartment 4 at 14 Oak Drive" is a new address, not a unit)
const ROAD = new RegExp(`\\b(?:${ROAD_AFTER})\\b`, "i");
const LONE_HOUSE = new RegExp(`\\b(?!one\\b)${DIGIT_WORD}\\s+(?:[\\p{L}']+\\s+)?(?:${ROAD_AFTER})\\b`, "iu");
const SAINT = /\b[Ss][Tt]\.?\s+(?=[A-Z])/g;
// - A call back asked for: a message, whatever else the turn holds (fix round 3, EN566: "Can you call me back in 5 minutes?"); one that also
//   holds an address carries it (fix round 4, EN568 Nit 3: "call me back at 123 Main Street"). C357 item 3 (re-check 4 N-c): "call back"
//   before a street word is a street's name ("Call Back Lane")
const CALL_BACK = new RegExp(`\\bcall\\s+(?:me\\s+|us\\s+)?back\\b(?!\\s+(?:${ROADS})\\b)`, "gi");
export type AddressTurn = "address" | "stall" | "no" | "unclear" | "call_back" | "call_back_address";
/** The caller's answer to the address question: a call back asked for (with an address in it, or not), an address (a number, or a street
 *  word with no no word), a stall (a looking-up phrase; or a bare "hold on" or "wait" with no refusal after it), a no (a refusal said
 *  outright; a refusal after a bare "hold on" or "wait"; or a no word with no street and no number), or unclear (anything else, a refusal
 *  that names a street or an address called wrong among them: asked once more). Times, and numbers alone, are no address. */
export function addressTurn(text: string): AddressTurn {
  const plain = text.replace(/[’]/g, "'");
  // C384 N2 (review N2): "St." before a name is a saint or a city, never the road that makes "call back" a street's name ("call me back St.
  // Louis" is a call back)
  const saintless = plain.replace(SAINT, " ");
  const back = saintless.replace(CALL_BACK, " ");
  if (back !== saintless) return addressTurn(back) === "address" ? "call_back_address" : "call_back";
  const looking = plain.replace(LOOKUP, " ");
  const bare = looking.replace(HOLD, " ");
  const rest = bare.replace(TIME, " ");
  // C384 item 3 (review M3): the address called wrong is dropped, and the rest is read ("No, 12 Main Street is wrong, it's 14 Main Street");
  // with no address left, it is asked once more (a stall while looking it up), never a no
  if (WRONG.test(rest)) return addressTurn(withoutWrong(plain)) === "address" ? "address" : looking !== plain ? "stall" : "unclear";
  const street = STREET.test(rest.replace(SAINT, " "));
  const lone = LONE.test(rest);
  if ((NUMBER.test(rest) || (lone && street) || LONE_HOUSE.test(rest)) && !numbersOnly(rest)) return "address";
  const no = NO.test(rest);
  if (street && !no) return "address";
  if (STRONG.test(rest)) return street ? "unclear" : "no";
  if (looking !== plain) return "stall";
  // fix rounds 3 and 4 (EN566 Nit 2, EN568 Minor 1): a refusal after a bare "hold on" or "wait" is a no ("Hold on, no, I don't want to")
  // fix round 5 (EN569 B1): a refusal that names a street is asked once more, never a no ("Wait, no, it's Elm Street")
  if (bare !== looking) return REFUSAL.test(rest) && !street ? "no" : street ? "unclear" : "stall";
  // C357 item 1: a lone number word is asked once more, never a no ("I'm not sure, maybe two")
  return no && !street && !lone ? "no" : "unclear";
}
// fix round 6 (EN571 BL2) [A]: a word that disputes the address just read back ("Sounds good, but that's the wrong address", "yes, actually...")
// C392 fix round 1 (EN626 I2): a move said with the yes too ("Yes, I moved, that's later than I hoped but fine", "it's my new place now");
// fix round 2 (EN629 R3): an old address, a relocation, or living somewhere else ("Yes, that's my old address", "we relocated")
const CORRECTION = /\b(?:actually|but|wrong|not|no|change|changed|instead|different|moved|relocated|elsewhere|somewhere\s+else|(?:new|old)\s+(?:address|place|house|home))\b/i;
// C357 item 5 (re-check 6 N-d): a "but" that opens a request to text or email the caller ("Yes, but can you text me the link too?")
// disputes nothing; "Yes, but I moved" still does. Fix round 1 (EN600 I2): only such a request that ends the turn, and "send" only as "send
// me" or "send us", so "...send the tech to my office?", "...text me and move it to Wednesday?" and "...text me first, I need to check"
// still ask for the address
const REQUEST_BUT = /\bbut\s+(?:can|could|would|will)\s+you\s+(?:also\s+|please\s+)?(?:text|email|send)\s+(?:me|us)\b(?:\s+(?:the|a)\s+(?:link|details|confirmation|info(?:rmation)?))?(?:\s+(?:too|as well|please))?\s*[.?!]*\s*$/i;
// fix round 3 (EN617 S3): the time read back said to be later or earlier than the caller hoped is no change ("than I expected")
const THAN_HOPED = "than\\s+(?:i|we)(?:'d)?\\s+(?:hoped|expected|thought|wanted|planned)";
// C392 (EN625 K9): a "but" that then accepts that time disputes nothing ("Yes, that's later than I hoped but fine"); only when it ends the
// turn, so "...but fine, I moved" and "Yes, but it's 14 Elm" still ask for the address
const BUT_FINE = new RegExp(`\\b(?:later|earlier|sooner)\\s+${THAN_HOPED}\\s*,?\\s*but\\s+(?:that's\\s+|it's\\s+)?(?:fine|ok|okay|good|great|alright)\\s*[.!]*\\s*$`, "i");
export const correctsAddress = (text: string) => CORRECTION.test(text.replace(/[’]/g, "'").replace(REQUEST_BUT, "").replace(BUT_FINE, ""));
// fix round 1 (EN600 I3): the numbers in a yes to a read-back, a time aside, that the address read back does not hold ("Yes, 14", "Yeah,
// it's one forty", a card's second half): a correction, so the address is asked for again and the number is never read back
const NUMBERS = new RegExp(`\\d+|${NUMBER_RUN}`, "gi");
const numbersIn = (text: string) => (text.replace(/[’]/g, "'").replace(TIME, " ").match(NUMBERS) ?? []).map((n) => n.toLowerCase().replace(/[\s-]+/g, " "));
export function numberBeyond(text: string, address: string): boolean {
  const held = new Set(numbersIn(address));
  return numbersIn(text).some((n) => !held.has(n));
}
// C384 item 1 (review M5; §10.8: "yes, but wait" is no yes) [A]: a yes to a read-back that asks for a change is no yes, and the model answers
// it: it says move, reschedule, push or change, asks for another day or time, or names a day or time the read-back did not say ("Yes, can you
// move it to Wednesday?", "Yes, 2 PM works", "...make it the afternoon?"). Nit N1: the read-back's own day and time are set aside before the
// address checks read the yes ("Yes, Tuesday at 9 is fine", "Yes, 9 works"). ponytail: the read-back names a weekday, so "today", "tomorrow"
// and "tonight" always go to the model (it can read the booking back again); a bare number is a time only with AM, PM, o'clock, "at" ending
// its clause or an "it works" phrase after it, so "Yes, 14" stays a house number (EN600 I3).
// Fix round 1 (EN613 M1, M2, nits): the time-change words send a yes to the model too (later, earlier, sooner, next week, instead, "make it
// 10", how about, half past...), and so does a number left in a yes to a read-back with no address in it ("Yes, but could it be 10?"); the
// read-back's own date is its own ("Yes, the 14th", "Yes, Saturday, November 14 at 9 AM"); an "it works" phrase is set aside with its time
const DAYS = "monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight";
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december";
// Fix round 2 (EN614 R2, R3): the week, month and lunch words too ("the following week", "this weekend", "after lunch", "in two weeks", "the
// next day", "the end of the week"); later, earlier and sooner never after "you" or before "than" or "the better" ("see you later", "the
// sooner the better"); "make it", "how about", "rather" and "prefer" only before a time (MENTION's lead-ins, below: "I can make it at 9"
// to a 9 AM read-back is a yes); "unless" is no change ("unless something comes up")
const CHANGE = new RegExp(
  "\\b(?:move|reschedule|push|change|instead|following|week after|day after|next (?:day|week|month|year)|" +
    "end of (?:the|this|next) (?:week|month)|(?:days?|weeks?|months?) from|in (?:a|an|one|two|three|four|five|six|a couple of|a few|\\d+) (?:days?|weeks?|months?)|" +
    "half past|quarter (?:past|to|after|till)|(?:another|different|other)\\s+(?:day|time|date|week|month))\\b" +
    // fix round 3 (EN617 S3): "than" only as "than I expected" and the like ("later than that?" is a change); C392 (EN625 S5): never after
    // "ya" either ("see ya later"); fix round 1 (EN626 m3): after "you" or "ya" only where the clause ends or "if", "when" or "then" follows,
    // so "can I see ya later in the week?" is a change
    `|(?:(?<!\\b(?:you|ya)\\s)\\b(?:later|earlier|sooner)\\b|\\b(?:later|earlier|sooner)\\b(?!\\s*(?:[.,!;]|$)|\\s+(?:if|when|then)\\b))` +
    `(?!\\s+(?:${THAN_HOPED}|the\\s+better)\\b)`,
  "i",
);
const MERIDIEM = "\\s*(?:[ap]\\.?m\\b\\.?|o'?clock\\b)";
const ACCEPT = "works?(?:\\s+for\\s+(?:me|us))?|is\\s+(?:fine|good|great|perfect|ok|okay|better)|sounds\\s+good|would\\s+(?:be\\s+)?(?:work|fine|good|great|better|perfect)";
const AT = "(?:at|after|before|until|till|by|around)\\s+";
// fix round 2 (EN614 R3): a time after "make it", "how about", "could it be", "rather", "prefer" or "do" is a time named ("Yes, make it
// 10", "Yes, I can make it at 9"); noon and midday are 12 PM, midnight 12 AM (R2)
const LEAD_IN = "(?:make it|how about|what about|(?:can|could) (?:we|you) do|(?:can|could|would) it be|rather|prefer|try|do)\\s+(?:at\\s+|for\\s+)?";
// C392 (EN625 S5; fix round 2, EN629 R1): a weekend or lunch word asks for a change, as on 8a7536ee (the model answers: "Yes, I'll be home
// after lunch", "I'm at work until noon"), except in a goodbye that ends its clause ("have a nice weekend", "enjoy your weekend"); noon is
// a time named (MENTION); a clause-end "see you later" or "see ya later" is CHANGE's own
const GOODBYE = /\b(?:have\s+a\s+(?:nice|good|great|lovely|wonderful)|enjoy\s+(?:your|the))\s+weekend\b(?=\s*(?:[.,!;]|$))/gi;
const DAY_WORD = /\b(?:weekends?|lunch(?:time)?)\b/i;
const MENTION = new RegExp(
  `(?:\\b${LEAD_IN}(?!one\\b)${HOUR}(?:${MERIDIEM})?\\b|\\b(?:${AT})?(?:noon|midday|midnight)\\b|\\b(?:${MONTHS})\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\b|\\b(?:on\\s+)?the\\s+\\d{1,2}(?:st|nd|rd|th)\\b` +
    `|\\b(?:${DAYS})\\b(?:\\s+at\\s+${HOUR}(?:${MERIDIEM})?)?|\\b(?:mornings?|afternoons?|evenings?)\\b|\\b\\d{1,2}:\\d{2}\\b(?:${MERIDIEM})?` +
    `|\\b(?:${AT})?${HOUR}${MERIDIEM}|\\b(?:${AT})?(?!one\\b)${HOUR}(?=\\s+(?:${ACCEPT})\\b)|\\b${AT}${HOUR}(?=\\s*(?:[.,!?;]|$)))` +
    `(?:\\s+(?:${ACCEPT})\\b)?`,
  "gi",
);
const DATE_SAID = new RegExp(`\\b(?:(${MONTHS})\\s+(?:the\\s+)?|the\\s+)(\\d{1,2})`);
const DAY_SAID = new RegExp(`\\b(?:${DAYS})\\b`);
const CLOCK = new RegExp(`(\\d{1,2})(?::(\\d{2}))?|\\b(${DIGIT_WORD})(?:[\\s-]+(${DIGIT_WORD}))?\\b`);
const VALUES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS: Readonly<Record<string, number>> = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const valueOf = (word = "zero") => (VALUES.includes(word) ? VALUES.indexOf(word) : (TENS[word] ?? -1));
type ReadBackTime = { weekday: string; month: string; day: number; hour: number; minute: number; half: string };
/** The slot's weekday, date and time where the caller is, as the read-back says them (spokenTime). */
function readBackTime(start: string, zone: string): ReadBackTime {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })
    .formatToParts(new Date(start));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value.toLowerCase() ?? "";
  return { weekday: part("weekday"), month: part("month"), day: Number(part("day")), hour: Number(part("hour")), minute: Number(part("minute")), half: part("dayPeriod").charAt(0) };
}
function readBackOwn(mention: string, when: ReadBackTime): boolean {
  const said = mention.toLowerCase();
  const date = DATE_SAID.exec(said);
  if (date !== null) return (date[1] === undefined || date[1] === when.month) && Number(date[2]) === when.day;
  const named = DAY_SAID.exec(said)?.[0];
  if (named !== undefined && named !== when.weekday) return false;
  const part = /\b(morning|afternoon|evening)s?\b/.exec(said)?.[1];
  if (part !== undefined && (part === "morning") !== (when.half === "a")) return false;
  const noon = /\b(noon|midday|midnight)\b/.exec(said)?.[1];
  if (noon !== undefined) return when.hour === 12 && when.minute === 0 && when.half === (noon === "midnight" ? "a" : "p");
  const clock = CLOCK.exec(said);
  if (clock === null) return true;
  const saidHalf = /\b([ap])\.?m\b/.exec(said)?.[1];
  return Number(clock[1] ?? valueOf(clock[3])) === when.hour && Number(clock[2] ?? valueOf(clock[4])) === when.minute &&
    (saidHalf === undefined || saidHalf === when.half);
}
/** C384 item 1 and N1: `change` when a yes to the read-back of the slot starting at `start` asks for a change (`address`: the address read
 *  back, if any); `rest`: the yes without the read-back's own date and time, which the address checks read. */
export function yesTo(text: string, start: string, zone: string, address: string | null): { change: boolean; rest: string } {
  const plain = text.replace(/[’]/g, "'");
  const when = readBackTime(start, zone);
  const rest = plain.replace(MENTION, " ");
  const change = CHANGE.test(plain) || DAY_WORD.test(plain.replace(GOODBYE, " ")) ||
    (plain.match(MENTION) ?? []).some((mention) => !readBackOwn(mention, when)) ||
    (address === null && /\b\d{1,2}\b/.test(rest) && !namesPlace(rest));
  return { change, rest };
}
// DS-8 round 3 (EN832 C1): the yes that books a read-back is a plain one: a yes word, no no word, no question, and every word left, once
// the read-back's own day and time (yesTo's `rest`) and the closings earlier rounds ruled a yes (C392 S5; EN614 R3, EN617 S3: "see you
// later", "have a nice weekend", "the sooner the better", "earlier than I expected") are set aside, a consent word, a word of the address
// read back, or one a booking's yes takes ("Yes, book it", "Yes, I'd prefer that", "Yes, I can make it"). "Ok, what else do you have?",
// "ok so what other options are there" and "Yes, but can you text me the link too?" are no yes: the line goes on as any turn does
const CLOSINGS = new RegExp(`${GOODBYE.source}|\\bbut\\s+(?:that's\\s+|it's\\s+)?(?:fine|ok|okay|good|great|alright)\\s*[.!]*\\s*$|\\b(?:see\\s+(?:you|ya)|talk\\s+to\\s+you)\\s+later\\b|\\bi'?ll\\s+call\\s+you\\s+later\\s+if\\s+anything\\s+changes\\b|` +
  `\\bthe\\s+sooner\\s+the\\s+better\\b|\\bhow\\s+about\\s+that\\b|\\bunless\\s+something\\s+comes\\s+up\\b|\\b(?:that's\\s+)?(?:earlier|later|sooner)\\s+${THAN_HOPED}\\b`, "gi");
// round 4 (EN835 I1): the closings a caller types or says with the yes ("Yes, thank you so much", "Yes, see you then", "Yes thanks, bye", "yes
// sir", "Yeah go for it", "Yes, I'll be home"): none makes the line a no or a question, and the "?" and no-word rules still hold
const BOOK_YES = new Set(("book it me in that thats its is perfect works good i ill id can make work on time thanks prefer rather apartment apt unit suite " +
  "so much bye sir maam see then there home go for awesome would be to and").split(" "));
const wordsOf = (text: string) => text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
/** DS-8 round 4 (EN835 I1): a yes word to a read-back: saidYes, with perfect, great, alright and awesome as yes words too ("Perfect", "Great,
 *  thanks"); for the read-back only (a text link's yes is unchanged). */
export const bookYesWord = (text: string) => saidYes(text.replace(/\b(?:perfect|great|alright|awesome)\b/gi, "yes"));
export function bookingYes(text: string, rest: string, address: string | null): boolean {
  const own = new Set(wordsOf(address ?? ""));
  const words = wordsOf(rest.replace(/[’]/g, "'").replace(CLOSINGS, " "));
  return bookYesWord(text) && !text.includes("?") && words.every((word) => CONSENT.has(word) || BOOK_YES.has(word) || own.has(word));
}
// DS-10 (C554): a plain no to a read-back: a no word, no question, and only no and polite words ("No", "No, not now, thanks", "Nope, that
// doesn't work for me"), so "No, do you have anything on Wednesday?" or "No, Tuesday instead" go on as any turn does. Fix round 1 (review
// M3): no "works", so "No, that works for me" is no no
const NO_WORDS = new Set(["no", "nope", "nah", "not", "doesnt", "dont", "wont"]);
const DECLINE = new Set([...NO_WORDS, ..."now thanks thank you sorry that thats it work for me".split(" ")]);
export function plainNo(text: string): boolean {
  const words = wordsOf(text);
  return !text.includes("?") && words.some((word) => NO_WORDS.has(word)) && words.every((word) => DECLINE.has(word));
}
// DS-8 round 2 (EN829): a place in the order read, with "one" ("the first one", "last option"), or as the whole line ("second", "The
// second, please"), so "First, how much?", "give me a second" and "my first time calling" name none
const ORDINAL_ONE = /\b(first|second|third|last)\s+(?:one|option|slot|choice)\b/gi;
const ORDINAL_ALONE = /^\s*(?:(?:yes|yeah|ok|okay|sure)[\s,]+)?(?:the\s+)?(first|second|third|last)(?:\s+(?:time|please))?[\s,]*(?:please)?[\s.!]*$/i;
// round 3 (EN831): "the first time" too, when it takes it ("The first time works for me"), never "the last time you came out"
const ORDINAL_TIME = /\bthe\s+(first|second|third|last)\s+time\b(?=\s+(?:works?|is|sounds|would|please|for)\b|\s*(?:[.,!;]|$))/gi;
const PLACES = ["first", "second", "third"];
// DS-8 round 3 (EN832 C1): the words a pick line may hold besides its time, its place in the order read and its address: yes and filler
// words. The call's bookable service names are allowed too ("Yes, a diagnostic visit Monday at 9 AM please")
const PICK_WORDS = new Set(("yes yeah yep yup sure ok okay please lets let do go with take i ill id like want book it that this one the a an for " +
  "me us works fine good great perfect then and thanks thank you im at in is time slot option appointment visit").split(" "));
/** DS-8 round 2 (EN829), round 3 (EN832 C1, I1): the one time on offer the caller's line names, by its number (1 to 3), else null: its
 *  weekday and hour ("Monday at 9", "9 AM Monday", "monday 9am", "Monday at nine", "Monday at noon") or its place in the order read ("the
 *  first one", "second", "the last one"). Never a guess, and an allow-list, not a blocklist: a line with a "?", a time "after" or "before"
 *  another, a word that is neither a yes or filler word nor one of `services`' (the bookable services' names) once the time, the place and
 *  the address are set aside ("Monday at 9 is bad", "I cant do Monday at 9", "call me back Monday at 9", "next Monday at 9"), or naming none
 *  or more than one, or a day or time that time is not, names none, and the model answers it.
 *  Round 3 (EN831): an hour alone names the one offered time at that hour ("9 works", "the 9 o'clock"), and "tomorrow" the one offered
 *  time on the business's next day by date (`now`), with or without its hour. Round 4 (EN835 M1): these three, and "the first time works",
 *  only with `loose` (the typed demo, Context.codeTimes); voice keeps round 2's forms (a weekday and an hour) until it is checked. */
export function pickedSlot(text: string, starts: readonly string[], zone: string, services: readonly string[], now: Date, loose = false): number | null {
  const plain = text.replace(/[’]/g, "'");
  if (plain.includes("?")) return null;
  const said = (plain.match(MENTION) ?? []).map((mention) => mention.toLowerCase());
  if (said.some((m) => /\b(?:after|before|until|till|by|around)\b/.test(m))) return null;
  const tomorrow = loose && said.some((m) => /\btomorrow\b/.test(m)) ? addDays(localDate(now, zone), 1) : null;
  const mentions = loose ? said.map((m) => m.replace(/\btomorrow\b/, " ")) : said;
  const places = new Set([...plain.matchAll(ORDINAL_ONE), ...(loose ? plain.matchAll(ORDINAL_TIME) : []), ...[ORDINAL_ALONE.exec(plain)].filter((m) => m !== null)]
    .map((m) => m[1]!.toLowerCase()));
  const address = lineAddress(plain);
  let rest = (address ? plain.replace(address, " ") : plain).replace(MENTION, " ").replace(ORDINAL_ONE, " ");
  if (loose) rest = rest.replace(ORDINAL_TIME, " ");
  if (places.size > 0) rest = rest.replace(/\b(?:first|second|third|last)\b/gi, " ");
  const allowed = new Set([...PICK_WORDS, ...services.flatMap(wordsOf)]);
  if (!wordsOf(rest).every((word) => allowed.has(word))) return null;
  const clocked = mentions.some((m) => CLOCK.test(m) || /\b(?:noon|midday|midnight)\b/.test(m));
  // voice: an hour counts only with a weekday, and that weekday must be the time's (round 2)
  const timed = clocked && (loose || mentions.some((m) => DAY_SAID.test(m)));
  if (!timed && places.size === 0 && tomorrow === null) return null;
  const named = starts.flatMap((start, i) => {
    const when = readBackTime(start, zone);
    const own = mentions.every((m) => readBackOwn(m, when)) && (tomorrow === null || localDate(new Date(start), zone) === tomorrow) &&
      (loose || !timed || mentions.some((m) => DAY_SAID.exec(m)?.[0] === when.weekday));
    const placed = places.size === 0 || [...places].every((p) => p === PLACES[i] || (p === "last" && i === starts.length - 1));
    return own && placed ? [i + 1] : [];
  });
  return named.length === 1 ? named[0]! : null;
}
/** DS-8 round 2 (EN829): a street address said in a pick line ("Monday at 9 works. I'm at 12 Orchard Lane in Alburtis."): in one sentence,
 *  its times set aside, from its house number on, naming a road or a unit, that addressTurn reads as an address; else null (code asks for
 *  the address, as before). ponytail: only a house number in digits; one in words ("twelve Oak Drive") is asked for.
 *  Round 3 (EN832 I2, M3): nothing from a line holding a card, an SSN or a card word (addressProblem on the whole line, as the asked path
 *  reads its whole turn); no house number with digits right before it (a card's, phone's or SSN's last group); a sentence ends at . ! ? or ;
 *  before a space or the end, never after a road or unit short form ("12 Main St. Apt 4") or inside an email. */
export function lineAddress(text: string, funding = true): string | null {
  const plain = text.replace(/[’]/g, "'");
  if (addressProblem(plain, "", funding) === "sensitive") return null;
  for (const sentence of plain.split(/(?<!\b(?:st|rd|ave|ln|dr|blvd|ct|pl|apt|ste))[.!?;]+(?=\s|$)/i)) {
    const rest = sentence.replace(MENTION, " ");
    const at = rest.search(/(?<!\d[\s.-]*)\b\d{1,6}[a-z]?\s+\p{L}/iu);
    const held = at === -1 ? "" : rest.slice(at).replace(/[\s,.]+$/, "").trim();
    if (held && namesPlace(held) && addressTurn(held) === "address" && addressProblem(held, "", funding) === null) return held;
  }
  return null;
}
// DS-8 round 3 (EN831): a line asking for a visit, which the typed demo's code answers with find_times itself: a booking word or someone to
// come ("book", "schedule a", "an appointment", "can someone come out", "come look", "set up a visit"), or a visit, next week or a day
// named outside a question about hours or prices; never with a no, a cancel or move, or an appointment the caller already has
const VISIT_ASK = /\b(?:book|booking|appointment|appt|schedule\s+(?:a|an|me|us|someone|somebody|something|it|service)|come\s+(?:out|by|over|look|take\s+a\s+look|check)|send\s+(?:someone|somebody|a\s+tech(?:nician)?)|(?:someone|somebody|a\s+tech(?:nician)?)\s+(?:to\s+)?(?:come|look|check|stop\s+by)|set\s+up\s+a\s+visit)\b/i;
// round 4 (EN835 I2): a day name counts only next to possible, available or work(s) ("Does Monday work?", "Is Tuesday available?"), so "My
// tech came Monday", "I'm busy Monday" and "Tomorrow I have a meeting" are none; and a no without its apostrophe ("I dont want an
// appointment"), any cancel word, an appointment the caller has ("I have a visit booked for Monday", "confirm my Monday visit") and a
// working-hours question ("Are you guys working Saturday?") never count
const VISIT_DAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow";
const VISIT_WORD = new RegExp(`\\b(?:visit|next\\s+week)\\b|\\b(?:${VISIT_DAY})\\b.*\\b(?:possible|available|availability|works?)\\b|\\b(?:possible|available|availability)\\b.*\\b(?:${VISIT_DAY})\\b`, "i");
const NOT_VISIT = new RegExp("\\b(?:not|never|reschedule|move|change|already|dont|didnt|doesnt|wont|cant|cannot|nah|nope|cancel\\w*|call\\s+off|postpone\\w*)\\b|n't\\b|" +
  "\\bno\\s+(?:need|thanks)\\b|\\b(?:my|our|the|existing)\\s+(?:appointment|appt|booking|visit)\\b|\\b(?:have|had|got)\\s+(?:an?\\s+|my\\s+)?(?:appointment|appt|visit|booking)\\b|" +
  "\\b(?:appointment|appt|visit|booking)\\s+(?:booked|scheduled|set)\\b|\\bconfirm\\s+(?:my|our|the)\\b", "i");
const ASKS_ABOUT = /\b(?:open|opening|close|closed|closing|hours|working|schedule|how\s+much|price|prices|cost|costs|fee|fees|charge|rates?)\b/i;
export function asksForVisit(text: string): boolean {
  const plain = text.replace(/[’]/g, "'");
  return !NOT_VISIT.test(plain) && (VISIT_ASK.test(plain) || (VISIT_WORD.test(plain) && !ASKS_ABOUT.test(plain)));
}
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** DS-8 round 3 (EN831): the day a visit line asks for, as find_times' from_day, from `today` (YYYY-MM-DD in the business's zone): tomorrow;
 *  a weekday, the soonest from today, or in the coming week after "next" ("next Friday", "Tuesday next week"); the coming Monday for "next
 *  week" alone (tomorrow on a Sunday); of several days, the soonest; else null (find_times starts today). */
export function visitDay(text: string, today: string): string | null {
  const plain = text.toLowerCase();
  if (/\btomorrow\b/.test(plain)) return addDays(today, 1);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = addDays(today, (8 - (weekday || 7)) % 7 || 7);
  const next = /\bnext\s+(?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(plain);
  const days = [...plain.matchAll(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g)].map((m) => WEEKDAYS.indexOf(m[1]!));
  const dates = days.map((d) => (next ? addDays(monday, (d + 6) % 7) : addDays(today, (d - weekday + 7) % 7))).sort();
  return dates[0] ?? (next ? monday : null);
}
// C357 item 5 (re-check 6 N-e): a unit with no road ("the apartment is 4B", "unit 2"), which joins the address already held
const UNIT = /\b(?:apartment|apt|suite|unit)\b/i;
// C384 R1-4 (re-check 1): a bare unit mark ("4B", "#12C") is a unit too, so "Yes, 4B" joins the held address; a yes naming the unit the
// address already holds repeats it ("Yes, apartment 4" to "12 Main Street, Apt 4"), so it is a plain yes, never "Apt 4, apartment 4"
const UNIT_MARK = /^#?\d{1,5}[a-z]\.?$/i;
const UNIT_NAMED = /\b(?:apartment|apt|suite|unit)\b\.?\s*(?:is\s+|number\s+)?#?\s*([\p{L}\p{N}-]+)/iu;
// fix round 1 (EN613 C1): a repeat only when the yes's words are the unit alone, so "Yes, apartment 4 at 14 Oak Drive" is a new address
const UNIT_ALONE = /^(?:the\s+)?(?:apartment|apt|suite|unit)\b\.?\s*(?:is\s+|number\s+)?#?\s*[\p{L}\p{N}-]+\.?$/iu;
const unitIn = (text: string) => (UNIT_NAMED.exec(text)?.[1] ?? (UNIT_MARK.test(text.trim()) ? text.trim().replace(/^#|\.$/g, "") : "")).toLowerCase();
export const unitOnly = (text: string) => (UNIT.test(text) && !ROAD.test(text.replace(SAINT, " "))) || UNIT_MARK.test(text.trim());
export const sameUnit = (said: string, address: string) =>
  (UNIT_ALONE.test(said.trim()) || UNIT_MARK.test(said.trim())) && unitIn(said) !== "" && unitIn(said) === unitIn(address);
// fix round 1 (EN613 M1): a place named (a road or a unit word, or a bare unit mark): a yes's words with none ("could it be 10?") are never
// read back as an address
export const namesPlace = (text: string) => ROAD.test(text.replace(SAINT, " ")) || UNIT.test(text) || /\b\d{1,5}[a-z]\b/i.test(text);
// C357 item 4 (re-check 6 N-c): the same address, case, punctuation and spaces aside
const addressKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
export const sameAddress = (a: string, b: string) => addressKey(a) === addressKey(b);
// C357 item 7 (re-check 7 N-i, bar (c)): an SSN or card number in what the caller said: the platform's own detector (findSensitive: an SSN
// joined to a house number, "12 123-45-6789"; "SSN 123456789"), and nine digits a few words after an SSN label, which its label rule (FR8:
// the digits right after the label) misses ("my social security number is 123456789")
// C384 (review M4, N5): read with its spoken digits as digits (spokenDigits: "my social is one two three ..."); a street named Social is no
// label ("123 Social Street"). Fix round 1 (EN613 I1, I2): nine digits are refused only after a label (FR8's rule: "my number is 123456789";
// "Chicago 606011234", a ZIP+4, is read back), and in any grouping of digits, words or both ("123 456 789", "1-2-3-4-5-6-7-8-9", "oh seven
// eight ..."), never run on into a tenth (a phone number). Fix round 2 (EN614 R1, K1): only an SSN's own label (ssn, social, soc sec, itin)
// reaches its digits across a few words; the generic ones (number, id, no., #) take only the digits right after them, as FR8's label rule
// does, so "unit number C, 60601-1234" and "#B, Chicago, IL 60601-1234" are read back; and the label rule reads "dash" said as a word and
// teens and tens words (numbers.ts saidDigits: "one twenty three dash forty five dash sixty seven eighty nine")
const SSN_LABEL = "(?:\\b(?:ssn|social(?:\\s+security)?|soc\\.?\\s?sec\\.?|itin)\\b|\\bss#)";
// fix round 3 (EN617 S2): no bare "id" (the state, "Boise, ID 83702-1234"): "my id", "member id" and the like, or "id" before "is",
// "number" or "#"
const ID_LABEL =
  "(?:\\b(?:number|num|(?:my|your|the|tax|member|customer|account|patient)\\s+id|id(?=\\s+(?:is|number)\\b|\\s*#))\\b|\\bno\\.|#)(?:'s|\\s+is)?[\\s:#.=-]{0,3}";
const NINE_DIGITS = "(?:\\d{3}[\\s.-]?\\d{2}[\\s.-]?\\d{4}(?!\\d)|(?:\\d[\\s.,-]*){8}\\d(?![.-]?\\s?\\d))";
// after a generic label a comma parts two numbers ("suite number 1234, 60601"), unless the groups are an SSN's 3-2-4
const ID_DIGITS = "(?:\\d{3}[\\s.,-]{0,2}\\d{2}[\\s.,-]{0,2}\\d{4}(?!\\d)|(?:\\d[\\s.-]*){8}\\d(?![.-]?\\s?\\d))";
// the nine digits are captured (group 1 or 2) so maskTurn masks only them
const SSN_SAID = new RegExp(`${SSN_LABEL}(?!\\s+(?:${ROAD_AFTER})\\b)\\D{0,30}?(${NINE_DIGITS})|${ID_LABEL}(${ID_DIGITS})`, "di");
// fix round 3 (EN617 S1): the platform's own rule reads the turn as saidDigits reads it too, so an unlabelled SSN said with dashes ("123 dash
// 45 dash 6789", in digits or words) is its 3-2-4 shape. C392 fix round 1 (EN626 C1): read with an "oh" or O next to a digit as a zero and
// without, and refused when either reading is sensitive ("my social is O 7 8 0 ...", and the filler in "my social is 123456789, oh").
// Fix round 1b (EN627 I3): a third reading with a stand-alone "oh" filler as no digit (numbers.ts fillerless: "my social is one two ...
// nine, oh"), where only an SSN's own label and the platform's rule count, never the generic labels ("my number is three one two five five
// five one two three, oh" is a phone number with a pause). Fix round 2 (EN629 R2): a fourth, the fillers dropped and an "oh" or O next to
// a digit as a zero ("my social is O 7 8 0 5 1 1 2 0, oh")
const READINGS = [{ oh: true, filler: false }, { oh: false, filler: false }, { oh: false, filler: true }, { oh: true, filler: true }] as const;
/** The place of the nine digits after an SSN label in a reading (the generic labels' too unless `filler`). */
function ssnLabel(read: string, filler: boolean): [number, number] | undefined {
  const at = SSN_SAID.exec(read)?.indices;
  return at?.[1] ?? (filler ? undefined : at?.[2]);
}
export function sensitiveSaid(said: string): boolean {
  return findSensitive(spokenDigits(said)) !== null || READINGS.some(({ oh, filler }) => {
    const read = saidDigits(filler ? fillerless(said) : said, oh);
    return findSensitive(read) !== null || ssnLabel(read, filler) !== undefined;
  });
}
/** The runs of numbers an SSN covers in one reading of the turn: the nine digits after its label, or a run the platform's rule calls an
 *  SSN. The filler readings keep every place in the turn (spaces for the filler). */
function ssnRuns(said: string, oh: boolean, filler: boolean): NumberRun[] {
  const { read, runs } = readNumbers(filler ? fillerless(said) : said, oh);
  const [start, end] = ssnLabel(read, filler) ?? [-1, -1];
  return runs.filter((run) => (run.readFrom < end && run.readTo > start) || findSensitive(read.slice(run.readFrom, run.readTo)) === "ssn");
}
/** Fix round 2b (EN615, K1 under bar (c)): a caller's turn as the model reads it and as it is stored: maskVoice, after the SSN in it, read
 *  as saidDigits reads it (teens, tens and a spoken dash too), is "[number]", so no digit or number word of it is left ("social one twenty
 *  three forty five ..." is "social [number]"). Fix round 3 (EN617 S4): only the runs of numbers the SSN covers, the nine digits after its
 *  label or an unlabelled SSN's own 3-2-4, so a time said in the same turn reaches the model ("..., and Tuesday at nine thirty works").
 *  Any other turn, phone numbers and ZIP+4 in words among them, is masked as before. C392 fix round 1 (EN626 C1): the runs either reading
 *  finds (sensitiveSaid's readings; fix round 1b, EN627 I3: each run of the turn that a found run overlaps, as the filler reading's runs
 *  stop short of the filler). */
export function maskTurn(said: string): string {
  const covered = READINGS.flatMap(({ oh, filler }) => ssnRuns(said, oh, filler));
  const ssn = readNumbers(said).runs.filter((run) => covered.some((found) => found.from < run.to && found.to > run.from));
  return maskVoice(ssn.reduceRight((text, run) => `${text.slice(0, run.from)}[number]${text.slice(run.to)}`, said));
}
// fix round 1 (EN600 M1): half a card is never read back: a card word with a digit ("my card is 4242 4242"), or two 4-digit groups in a row
// (the way a card is read). ponytail: an unspaced "42424242" still reads back, as a phone number would. Fix round 2 (EN605 R1-1): a card
// word only before its digits, with no road word between ("100 Credit Union Way, Apt 5" is a street); two 4-digit groups not before a road
// word ("1234 1500 Road" is a house and a road number)
const CARD_WORD = new RegExp(`\\b(?:card|visa|mastercard|amex|credit|debit)\\b(?:(?!\\b(?:${ROAD_AFTER})\\b)\\D){0,20}\\d`, "i");
const FOUR_FOUR = new RegExp(`\\b\\d{4}[\\s.-]+\\d{4}\\b(?!\\s*(?:${ROAD_AFTER})\\b)`, "i");
/** Fix round 6b (EN574 point 1): the word checks an address passes before code speaks it back: wordProblem without its phone rule (a house
 *  and street number, "12345 67th Ave", reads as 7 digits). Amounts, links, emails, domains and vendor names still fail; a card is S1's
 *  (cardScan, before this). linkLike gives "phone" only when the text holds no link, email or domain. C357 item 7: first, no SSN or card
 *  number (sensitiveSaid), and no part of a card (M1). */
export function addressProblem(text: string, business = "", funding = true): WordProblem | "sensitive" | null {
  if (sensitiveSaid(text) || CARD_WORD.test(text) || FOUR_FOUR.test(text)) return "sensitive";
  const problem = wordProblem(text, business, false, funding);
  return problem === "link" && linkLike(text) === "phone" && phoneRuns(text) ? null : problem;
}
// fix round 7 (EN576 point 2): the phone exemption holds only for runs a phone number can be: no joined run (spaces, dashes, dots) of more than
// 11 digits, and none in a social security number's 3-2-4 shape ("123-45-6789"). C357 item 9 (re-check 7 N-k): a longer run whose groups
// make whole ZIP codes (5 digits) and phone numbers (10, or 11 with a leading 1) is those numbers ("60601 312 555 0100"), unless a stretch of
// its groups has a card's length and first digits (Luhn aside: a card that passes it is S1's, before this; fix round 1, EN600 M2: any
// stretch of whole groups, "60601 3782 822463 10006", not only the whole run)
const SSN = /^\p{Nd}{3}[\s.-]+\p{Nd}{2}[\s.-]+\p{Nd}{4}$/u;
const PIECE = /^(?:\d{5}|1?\d{10})$/;
const pieces = (groups: string[]): boolean =>
  groups.length === 0 || groups.some((_, i) => PIECE.test(groups.slice(0, i + 1).join("")) && pieces(groups.slice(i + 1)));
const stretches = (groups: string[]) => groups.flatMap((_, i) => groups.slice(i).map((__, k) => groups.slice(i, i + k + 1).join("")));
function phoneRun(run: string): boolean {
  if (SSN.test(run)) return false;
  if (run.replace(/\P{Nd}/gu, "").length <= 11) return true;
  const groups = run.split(/[\s.-]+/);
  return !stretches(groups).some(cardShaped) && pieces(groups);
}
const phoneRuns = (text: string) => (text.match(DIGIT_RUN) ?? []).every(phoneRun);
// fix round 6b (EN574 point 2): the words before an address that are not part of it ("Yes, actually it's 14 Main Street"). DS-10 fix round 2
// (EN855): and the usual ways of saying where ("I'm at", "I am at", "we're at", "my address is", "at")
const LEAD = /^(?:\s*(?:yes|yeah|yep|actually|no|but|it's|it is|that's|that is|the address is|my address is|i'?m at|i am at|we're at|at)\b[\s,.!]*)+/i;
/** The address as held and read back: the caller's turn without its leading yes, correction or filler words, or a clause calling it wrong. */
export const addressWords = (text: string) => withoutWrong(text.replace(/[’]/g, "'")).replace(LEAD, "").replace(/[\s,;]+$/, "").trim();
/** DS-10 fix round 2 (EN855): the answer to "What's the address for the visit?" as held and read back: of a line that also names a time
 *  ("Monday at 12 works, I'm at 14 Oak Drive"), only its address part (lineAddress); else the turn as typed, without its lead-in words. */
export function askedAddress(text: string): string {
  const plain = text.replace(/[’]/g, "'");
  return (plain.replace(MENTION, " ") !== plain ? lineAddress(plain) : null) ?? addressWords(plain);
}

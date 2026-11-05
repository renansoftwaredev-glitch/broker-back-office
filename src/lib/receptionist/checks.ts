// Task RXa-2 (spec rx-receptionist-spec.md §8.3, §8.5, §9.4, §10.1, §10.8; NI7, NI8, M1, M12; EN514 Q2, Q4): the receptionist's word checks.
// Every model sentence passes sentenceProblem before it becomes audio (a failed one is never spoken); every fixed line passes wordProblem
// (lines.ts). What a caller says is read here before the model: life-safety phrases, "are you a person?", a request for a person, money.
// Auto-pilot (RXc-4) and chat (RXd-3a/3b) import these checks and keep their own reply paths.
import { AMOUNT } from "@/lib/ai/step";
import { linkLike } from "@/lib/ai/link-like";
import { DIGIT_RUN } from "./numbers";
import { moneyTerms, PERSON_PHRASES, replyProblem, touchesTopic, withoutName } from "@/lib/conversations/autopilot-rules";
import { claimProblems, vendorProblem } from "@/lib/funding/claims";

// ---------------------------------------------------------------- what the receptionist may say

// §7.3: the speech vendors, named only in the adapter files, the env checklist and agency-only Settings; never to a caller
export const RECEPTIONIST_VENDORS = ["Deepgram", "Twilio", "Retell", "Polly"] as const;
const SPEECH_VENDOR = new RegExp(`(?<![\\p{L}\\p{N}])(?:${RECEPTIONIST_VENDORS.join("|")})(?![\\p{L}\\p{N}])`, "iu");
// the receptionist's own words, not TOOL_WORDS ("chatbot" only), which client copy shares
const BOT = /(?<![\p{L}\p{N}])(?:ro)?bots?(?![\p{L}\p{N}])/iu;
// M1: an amount said in words: number words next to a money word ("fifty dollars", "two grand", "ninety-nine cents"); digits before "cents"
// or "grand" too (AMOUNT has the rest: "$40", "40 bucks")
const NUMBER_WORD =
  "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|few|couple|several|half)";
const SPOKEN_AMOUNT = new RegExp(`\\b${NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${NUMBER_WORD})*[\\s-]+(?:dollars?|bucks|cents?|grand)\\b|\\d[\\d,.]*\\s*(?:cents?|grand)\\b`, "i");

export type WordProblem = "claims" | "vendor" | "bot" | "amount" | "link" | "money";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first word check a line fails, or null: a promise or a tool word (claimProblems, TOOL_WORDS), a vendor, "bot" or "robot", an amount
 *  in digits or words, a link, email or phone number; with `money` (what the knowledge keeps, Ruling EN584 C1), then a money or offer term
 *  (moneyTerms, the test every check shares). The business's own name is not checked (as Auto-pilot: "Gemini Hair Studio"). */
export function wordProblem(text: string, business = "", money = false): WordProblem | null {
  const own = withoutName(text, business);
  if (claimProblems(own).length > 0) return "claims";
  if (vendorProblem(own) || SPEECH_VENDOR.test(own)) return "vendor";
  if (BOT.test(own)) return "bot";
  if (AMOUNT.test(own) || SPOKEN_AMOUNT.test(own)) return "amount";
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
export function sentenceProblem(sentence: string, p: { business: string; thread: string; hours: string; services: readonly string[] }): WordProblem | "markup" | "unsure" | "topic" | null {
  if (MARKUP.test(sentence)) return "markup";
  return wordProblem(sentence, p.business) ?? replyProblem(sentence, p.thread, p.hours, voiceTopic(p.services, p.business));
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
// Carry C345, fix rounds 1 and 2 (EN556 M1, EN559 R1) [A]: how the caller's answer to "What's the address for the visit?" reads.
// - Stall phrases: the caller is looking it up. They are set aside before anything else is read, so their numbers and no words count for
//   nothing. A looking-up phrase ("let me check", "one sec", "give me 2 minutes", "in 5 minutes") keeps the turn a stall whatever no word
//   follows ("Let me check, I'm not at home"); a bare "hold on" or "wait" is a stall unless a refusal follows it (fix round 4, EN568)
const LOOKUP = /\b(?:one sec(?:ond)?|just a sec(?:ond)?|one moment|just a moment|give me a (?:sec|second|minute|moment)|let me (?:check|look|find|see))\b|(?:\bin\s+)?\b(?:\d+|a|an|one|two|three|four|five|ten|fifteen|twenty|thirty)\s*(?:secs?|seconds?|mins?|minutes?|moments?|hours?)\b/gi;
const HOLD = /\b(?:hold on|hang on|wait)\b/gi;
const REFUSAL = /\b(?:no|nope|never|cancel|stop|rather not|don't want|do not want|don't have one|do not have one)\b/i;
// - A number: a digit, or a number in words (§8.7: caller turns hold them, "one twenty three Oak Drive", "one oh five"): a run of two or more
//   words, or one word other than "one" (fix round 3, EN566: "I don't have one", "No one is home", "Which one?" hold no house number)
const DIGIT_WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)";
const NUMBER = new RegExp(`\\d|\\b${DIGIT_WORD}(?:[\\s-]+(?:oh|${DIGIT_WORD}))+\\b|\\b(?!one\\b)${DIGIT_WORD}\\b`, "i");
// - A call back asked for: a message, whatever else the turn holds (fix round 3, EN566: "Can you call me back in 5 minutes?"); one that also
//   holds an address carries it (fix round 4, EN568 Nit 3: "call me back at 123 Main Street")
const CALL_BACK = /\bcall\s+(?:me\s+|us\s+)?back\b/gi;
// - A street word. ponytail: a short list (no "way", "drive", "court" or "place": "no way", "I'll drive", "in court", "my place"), so a street
//   with none of them and no number is asked for again once; "St." before a name is a saint, a city ("St. Louis"), not a street
const STREET = /\b(?:street|st|road|rd|avenue|ave|lane|ln|boulevard|blvd|route|rte|highway|hwy|parkway|pkwy|circle|terrace|trail|apartment|apt|suite|farm|ranch)\b/i;
const SAINT = /\b[Ss][Tt]\.?\s+(?=[A-Z])/g;
export type AddressTurn = "address" | "stall" | "no" | "unclear" | "call_back" | "call_back_address";
/** The caller's answer to the address question: a call back asked for (with an address in it, or not), an address (a number, or a street
 *  word with no no word), a stall (a looking-up phrase; or a bare "hold on" or "wait" with no refusal after it), a no (a refusal after a bare
 *  "hold on" or "wait"; or a no word with no street and no number), or unclear (anything else, a refusal that names a street among them:
 *  asked once more). */
export function addressTurn(text: string): AddressTurn {
  const plain = text.replace(/[’]/g, "'");
  const back = plain.replace(CALL_BACK, " ");
  if (back !== plain) return addressTurn(back) === "address" ? "call_back_address" : "call_back";
  const looking = plain.replace(LOOKUP, " ");
  const rest = looking.replace(HOLD, " ");
  if (NUMBER.test(rest)) return "address";
  const street = STREET.test(rest.replace(SAINT, " "));
  const no = NO.test(rest);
  if (street && !no) return "address";
  if (looking !== plain) return "stall";
  // fix rounds 3 and 4 (EN566 Nit 2, EN568 Minor 1): a refusal after a bare "hold on" or "wait" is a no ("Hold on, no, I don't want to")
  // fix round 5 (EN569 B1): a refusal that names a street is asked once more, never a no ("Wait, no, it's Elm Street")
  if (rest !== looking) return REFUSAL.test(rest) && !street ? "no" : street ? "unclear" : "stall";
  return no && !street ? "no" : "unclear";
}
// fix round 6 (EN571 BL2) [A]: a word that disputes the address just read back ("Sounds good, but that's the wrong address", "yes, actually...")
const CORRECTION = /\b(?:actually|but|wrong|not|no|change|changed|instead|different)\b/i;
export const correctsAddress = (text: string) => CORRECTION.test(text.replace(/[’]/g, "'"));
/** Fix round 6b (EN574 point 1): the word checks an address passes before code speaks it back: wordProblem without its phone rule (a house
 *  and street number, "12345 67th Ave", reads as 7 digits). Amounts, links, emails, domains and vendor names still fail; a card is S1's
 *  (cardScan, before this). linkLike gives "phone" only when the text holds no link, email or domain. */
export function addressProblem(text: string, business = ""): WordProblem | null {
  const problem = wordProblem(text, business);
  return problem === "link" && linkLike(text) === "phone" && phoneRuns(text) ? null : problem;
}
// fix round 7 (EN576 point 2): the phone exemption holds only for runs a phone number can be: no joined run (spaces, dashes, dots) of more than
// 11 digits, and none in a social security number's 3-2-4 shape ("123-45-6789")
const SSN = /^\p{Nd}{3}[\s.-]+\p{Nd}{2}[\s.-]+\p{Nd}{4}$/u;
const phoneRuns = (text: string) => (text.match(DIGIT_RUN) ?? []).every((run) => run.replace(/\P{Nd}/gu, "").length <= 11 && !SSN.test(run));
// fix round 6b (EN574 point 2): the words before an address that are not part of it ("Yes, actually it's 14 Main Street")
const LEAD = /^(?:\s*(?:yes|yeah|yep|actually|no|but|it's|it is|that's|that is|the address is)\b[\s,.!]*)+/i;
/** The address as held and read back: the caller's turn without its leading yes, correction or filler words. */
export const addressWords = (text: string) => text.replace(/[’]/g, "'").replace(LEAD, "").trim();

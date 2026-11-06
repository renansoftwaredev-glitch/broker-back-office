// Task RXa-2 (spec rx-receptionist-spec.md §8.7, NI4): numbers in what a caller says. Pure.
// - maskVoice: before the model reads a caller's turn and before it is stored, every run of 3 or more digits (spaces, dashes or dots between
//   them) and every run of 3 or more number words becomes "[number]". Times such as "2:30" and "10:30" stay readable (a colon is not a
//   separator). It sits beside the transcripts' own `mask` (src/lib/calls/transcript-text.ts), which keeps runs of up to 7. Every script's
//   decimal digits are digits (C119; RXc-2 fix round 1, EN542 I1: the gap writer masks texts with it too).
// - cardScan: a card candidate is one run of digits, spoken in one turn or in back-to-back caller turns with nothing but digits between the
//   groups; any other word ends the run. The run is judged when it ends (at that word, or at the end of the turn); it holds a card when any
//   13- to 19-digit stretch of it fits a card's length and first digits (15 digits starting 34 or 37; 16 starting 4, 51-55, 2221-2720, 6011
//   or 65; 13 or 19 starting 4), and then Luhn, checked last, passes (RXb-2 fix round 7, EN576: so a card read straight on into more digits,
//   "4242 4242 4242 4242 12 27", is caught). The run lives in memory only (the brain's state), never in a stored turn. Keypad digits never
//   enter a run; the turn `collect(address)` takes carries its own run on, and takes the run carried into it only when it is numbers alone
//   (C357 item 8, EN578 N-j, fix round 1 EN600 I5: a card read in parts across the address answer, "4242 4242" then "4242 4242 12 27", is
//   caught; a phone number said before "105 Main Street" never joins it).
// ponytail: two numbers read as one run with no word between (two phone numbers, a phone and a zip) can, rarely, hold a stretch that fits a
// card and passes Luhn: the card line is said and the recording is hidden, the safe side. A run of up to 19 digits is judged as before.
import { luhn } from "@/lib/funding/sensitive";

const WORD_DIGITS: Readonly<Record<string, string>> = {
  zero: "0", oh: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
};
const WORD = `(?:${Object.keys(WORD_DIGITS).join("|")})`;
const SPOKEN_RUN = new RegExp(`\\b${WORD}(?:[\\s,.-]+${WORD}){2,}\\b`, "gi");
export const DIGIT_RUN = /\p{Nd}(?:[\s.-]*\p{Nd}){2,}/gu;

/** A caller's turn as the model reads it and as it is stored: runs of 3 or more digits or number words are "[number]". */
export const maskVoice = (text: string) => text.replace(SPOKEN_RUN, "[number]").replace(DIGIT_RUN, "[number]");

// C384 item 2 (review M4): each run of digit words as one number, for the sensitive checks ("my social is one two three four five six seven
// eight nine" reads "my social is 123456789"). Fix round 1 (EN613 I2): "oh" may start a run when another digit word follows it ("oh seven
// eight ...", a leading zero); cardScan keeps m6
const DIGIT_WORDS = new RegExp(`\\b(?:(?!oh\\b)${WORD}|oh(?=[\\s,.-]+${WORD}\\b))(?:[\\s,.-]+${WORD})*\\b`, "gi");
/** A caller's turn with its spoken digits as digits. */
export const spokenDigits = (text: string) =>
  text.replace(DIGIT_WORDS, (run) => run.toLowerCase().split(/[\s,.-]+/).map((word) => WORD_DIGITS[word]).join(""));

// fix round 2 (EN614 K1), for the labelled SSN check only: teens and tens words are digits too ("one twenty three forty five" reads
// "12345"; a tens word takes the ones word after it), and "dash" or "hyphen" said between spoken digits is a dash ("one two three dash four
// five" reads "123-45")
const TEENS: Readonly<Record<string, string>> = {
  ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19",
};
const TENS: Readonly<Record<string, string>> = { twenty: "2", thirty: "3", forty: "4", fifty: "5", sixty: "6", seventy: "7", eighty: "8", ninety: "9" };
const SAID = `(?:${[...Object.keys(WORD_DIGITS), ...Object.keys(TEENS), ...Object.keys(TENS)].join("|")})`;
const SAID_RUN = new RegExp(`\\b(?:(?!oh\\b)${SAID}|oh(?=[\\s,.-]+${SAID}\\b))(?:(?:\\s+(?:dash|hyphen)\\s+|[\\s,.-]+)${SAID})*\\b`, "gi");
function saidGroup(group: string): string {
  const words = group.split(/[\s,.-]+/);
  let digits = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const ones = WORD_DIGITS[words[i + 1] ?? ""];
    if (TENS[word] !== undefined && ones !== undefined && ones !== "0") {
      digits += TENS[word] + ones;
      i++;
    } else digits += TENS[word] !== undefined ? `${TENS[word]}0` : (TEENS[word] ?? WORD_DIGITS[word] ?? "");
  }
  return digits;
}
// fix round 2c (EN616): a "dash" or "hyphen" said next to a group in digits is a dash too ("123 dash 45 dash 6789", "one two three dash 45");
// between two groups in words SAID_RUN reads it
const DIGIT_DASH = new RegExp(`(?<=\\p{Nd})\\s+(?:dash|hyphen)\\s+(?=\\p{Nd}|${SAID}\\b)|(?<=\\b${SAID})\\s+(?:dash|hyphen)\\s+(?=\\p{Nd})`, "giu");
// C392 (EN625 K2): "oh" or the letter O next to a digit is a zero too, joined to the digits it is said with: right before a digit, at the
// start of a run or inside one ("my social is O 7 8 0 ...", "oh 78-05-1120", "7 8 0 oh 5 1 1 2 0", "O78051120"), or "oh" right after one
// ("078 05 112 oh"); next to a number word SAID_RUN reads it. "oh okay" and "O'Hare" stay as said
const OH_BEFORE = /\b(?:oh[\s,.-]+|o[\s,.-]*)(?=\p{Nd})/giu;
const OH_AFTER = /(?<=\p{Nd})[\s,.-]+oh\b/giu;
/** A caller's turn with its spoken numbers as digits, teens, tens and a spoken "dash" read too; `oh` false: an "oh" or O next to a digit is
 *  left as said (C392 fix round 1, EN626 C1: "oh" may be a filler, "my social is 123456789, oh", so checks.ts reads the turn both ways). */
// C392 fix round 1b (EN627 I3): a stand-alone "oh", between punctuation or a turn's edges ("..., oh", ", oh,", ". Oh,"), is a filler, so
// "my social is one two ... nine, oh" holds nine digits. Fix round 2 (EN629 R2): so is an "oh" before punctuation that follows no number
// ("my social is oh, one two ..."; "...one one two oh, oh" keeps its zero), and a filler becomes spaces (the same length), so a number
// reads across it ("123, oh, 45 6789")
const FILLER_OH = new RegExp(`(^|[,.;!?]\\s*)oh(?=\\s*(?:[,.;!?]|$))|(?<!(?:\\b${SAID}|\\p{Nd})[\\s,.-]*)\\boh(?=\\s*[,.;!?])`, "giu");
/** A caller's turn with each "oh" filler blanked out. */
export const fillerless = (text: string) => text.replace(FILLER_OH, (_, edge = "") => `${edge}  `);
export function saidDigits(text: string, oh = true): string {
  const read = text.replace(DIGIT_DASH, "-").replace(SAID_RUN, (run) => run.toLowerCase().split(/\s+(?:dash|hyphen)\s+/).map(saidGroup).join("-"));
  return oh ? read.replace(OH_BEFORE, "0").replace(OH_AFTER, "0") : read;
}
// fix round 3 (EN617 S4): each run of numbers in a turn (digits and number words, with spaces, commas, dots, dashes or a spoken dash between),
// read as saidDigits reads it, and where it sits in the turn and in that reading, so checks.ts maskTurn masks only the runs an SSN covers;
// C392 (K2): the letter O starts or joins a run too, so an SSN said with it is masked whole
const NUMBER_PART = `(?:(?:\\bo)?\\p{Nd}+|\\b(?:${SAID}|o)\\b)`;
const NUMBER_RUN = new RegExp(`${NUMBER_PART}(?:(?:\\s+(?:dash|hyphen)\\s+|[\\s,.-]+)${NUMBER_PART})*`, "giu");
export type NumberRun = { from: number; to: number; readFrom: number; readTo: number };
/** The turn as saidDigits reads it (`read`, with `oh` passed on), and each run of numbers: its place in the turn (from, to) and in `read`. */
export function readNumbers(text: string, oh = true): { read: string; runs: NumberRun[] } {
  let read = "";
  let last = 0;
  const runs: NumberRun[] = [];
  for (const found of text.matchAll(NUMBER_RUN)) {
    read += text.slice(last, found.index);
    const digits = saidDigits(found[0], oh);
    runs.push({ from: found.index, to: found.index + found[0].length, readFrom: read.length, readTo: read.length + digits.length });
    read += digits;
    last = found.index + found[0].length;
  }
  return { read: read + text.slice(last), runs };
}

const CARD_SHAPE: Readonly<Record<number, RegExp>> = {
  13: /^4/,
  15: /^3[47]/,
  16: /^(?:4|5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720|6011|65)/,
  19: /^4/,
};

/** Whether a run of digits has a card's length and first digits, Luhn aside (C357: what an address read back never holds). */
export const cardShaped = (digits: string) => CARD_SHAPE[digits.length]?.test(digits) === true;
/** Whether one whole run of digits is a card number: its length and first digits fit a card, then Luhn. */
export const isCardRun = (digits: string) => cardShaped(digits) && luhn(digits);

/** Whether a run of digits holds a card number: any 13- to 19-digit stretch of it that isCardRun accepts (RXb-2 fix round 7, EN576). */
export function holdsCard(digits: string): boolean {
  for (let length = 13; length <= 19; length++)
    for (let start = 0; start + length <= digits.length; start++) if (isCardRun(digits.slice(start, start + length))) return true;
  return false;
}

/**
 * One caller turn read for a card: `run` is the digits carried from the caller's last turn (it ended on digits), "" otherwise. Answers whether
 * a run that ended in this turn was a card, and the run to carry into the next turn (empty unless this turn ends on digits).
 */
export function cardScan(run: string, turn: string): { card: boolean; run: string } {
  let current = run;
  let card = false;
  for (const token of turn.toLowerCase().match(/\d+|\p{L}+(?:['’]\p{L}+)*/gu) ?? []) {
    // m6: "oh" is a zero only after another digit ("four oh two"); "Oh, 4242..." starts no run
    const digits = /^\d+$/.test(token) ? token : token === "oh" && current === "" ? undefined : WORD_DIGITS[token];
    if (digits !== undefined) {
      current += digits;
      continue;
    }
    if (holdsCard(current)) card = true;
    current = "";
  }
  if (holdsCard(current)) return { card: true, run: "" };
  return { card, run: card ? "" : current };
}

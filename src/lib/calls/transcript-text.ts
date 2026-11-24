// Task R4b-3: a call's transcript as it is stored, from Twilio's Transcript Sentences (https://www.twilio.com/docs/conversational-intelligence/api/transcript-sentence-subresource,
// read 2026-10-18: sentence_index, media_channel, transcript). Who spoke: a <Dial> recording is two channels, "the parent call will always be in
// the first channel and the child call will always be in the second" (https://www.twilio.com/docs/voice/twiml/dial, read 2026-10-18). The parent
// leg of a call in is the caller; of a call out it is the person who placed it (ring-my-phone's cell, or the browser). A voicemail is one
// channel: the caller. Card numbers and SSNs are removed here, before anything is stored or sent to the AI (stripSensitive); fix round 1
// (review I-2) then any other run of 8 or more digits (a bank account, a routing number) and of 8 or more number words, which neither
// stripSensitive nor Twilio's redaction (no bank entity) catches. Long order numbers are lost too; phone numbers Twilio redacts already. Pure.
import { asciiDigits, stripSensitive } from "@/lib/funding/sensitive";

export type Sentence = { sentence_index: number; media_channel: number; transcript: string };
export const TRANSCRIPT_MAX = 60_000; // the table's ceiling: about an hour and a half of talk [A]
const CUT = "[The rest of the call is not shown.]";
const WORD = "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)";
// 8 or more number words, with spaces, commas, dots or dashes between them
const SPOKEN = new RegExp(`\\b${WORD}(?:[\\s,.-]+${WORD}){7,}\\b`, "gi");
// 8 or more digits, with single spaces, dashes or dots between them (CARD_PATTERN's joining)
const DIGITS = /\d(?:[ .-]?\d){7,}/g;
// Task F2-P fix round 1 (review I1), fix round 2 (re-review R2, m1): what a number is written with never hides it: NFKC (fullwidth digits),
// every default-ignorable character dropped (zero-width, soft hyphen, marks, isolates, variation selectors), every dash, the minus sign and the
// hyphen bullet read as "-", other scripts' digits read as 0-9 (F's asciiDigits), and only an SSN or EIN shape written with spaces or tabs
// (around its dashes or dots, or as three groups) joined, so no other client's number changes: a sentence-end number, a range or a phone stays.
const HIDDEN = /\p{Default_Ignorable_Code_Point}/gu;
const DASHES = /[\p{Pd}−⁃]/gu;
const ID_SHAPE = /(?<!\d)\d{2,3}[ \t]*[-.][ \t]*(?:\d{2}[ \t]*[-.][ \t]*\d{4}|\d{7})(?!\d)|(?<!\d)\d{3}[ \t]+\d{2}[ \t]+\d{4}(?!\d)/g;
export const foldNumbers = (text: string): string => {
  const folded = text.normalize("NFKC").replace(HIDDEN, "").replace(DASHES, "-");
  return (asciiDigits(folded)?.text ?? folded).replace(ID_SHAPE, (shape) => shape.replace(/[ \t]/g, ""));
};
/** mask, but each long digit run `keep(run, at, text)` says yes to stays as written (the grant strip's dates and award numbers, ruling FR-aw). */
export const maskKeeping = (line: string, keep: (run: string, at: number, text: string) => boolean) =>
  stripSensitive(foldNumbers(line)).text.replace(SPOKEN, "[removed]").replace(DIGITS, (run: string, at: number, text: string) => (keep(run, at, text) ? run : "[removed]"));
/** A line with card numbers, SSNs and any other long run of digits or number words removed (also used by Suggest reply, Task R4c-1), read
 *  folded (foldNumbers). */
export const mask = (line: string) => maskKeeping(line, () => false);

export function transcriptText(sentences: readonly Sentence[], direction: "in" | "out"): string {
  const spoken = sentences.filter((s) => s.transcript.trim() !== "").toSorted((a, b) => a.sentence_index - b.sentence_index);
  // the parent leg is channel 1, or 0 when Twilio numbers from 0 (review M-3: never the lowest that spoke; a silent caller stays the caller).
  // ponytail: go-live check 1(c) confirms the numbering, then this can be one constant
  const first = sentences.some((s) => s.media_channel === 0) ? 0 : 1;
  const who = (channel: number) => ((channel === first) === (direction === "in") ? "Contact" : "Team");
  const lines: string[] = [];
  let last: string | null = null;
  for (const s of spoken) {
    const speaker = who(s.media_channel);
    const words = s.transcript.replace(/\s+/g, " ").trim();
    if (speaker === last) lines[lines.length - 1] += ` ${words}`;
    else lines.push(`${speaker}: ${words}`);
    last = speaker;
  }
  const masked = lines.map(mask);
  let text = masked.join("\n");
  if (text.length <= TRANSCRIPT_MAX) return text;
  text = "";
  for (const line of masked) {
    if (text.length + line.length + CUT.length + 2 > TRANSCRIPT_MAX) break;
    text += `${line}\n`;
  }
  return text + CUT;
}

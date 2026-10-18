// Task R4b-3: a call's transcript as it is stored, from Twilio's Transcript Sentences (https://www.twilio.com/docs/conversational-intelligence/api/transcript-sentence-subresource,
// read 2026-10-18: sentence_index, media_channel, transcript). Who spoke: a <Dial> recording is two channels, "the parent call will always be in
// the first channel and the child call will always be in the second" (https://www.twilio.com/docs/voice/twiml/dial, read 2026-10-18). The parent
// leg of a call in is the caller; of a call out it is the person who placed it (ring-my-phone's cell, or the browser). A voicemail is one
// channel: the caller. Card numbers and SSNs are removed here, before anything is stored or sent to the AI (stripSensitive). Pure.
import { stripSensitive } from "@/lib/funding/sensitive";

export type Sentence = { sentence_index: number; media_channel: number; transcript: string };
export const TRANSCRIPT_MAX = 60_000; // the table's ceiling: about an hour and a half of talk [A]
const CUT = "[The rest of the call is not shown.]";

export function transcriptText(sentences: readonly Sentence[], direction: "in" | "out"): string {
  const spoken = sentences.filter((s) => s.transcript.trim() !== "").toSorted((a, b) => a.sentence_index - b.sentence_index);
  // ponytail: the lowest channel number is the parent leg (Twilio numbers them 1 and 2, or 0 and 1); one channel is a voicemail
  const first = Math.min(...spoken.map((s) => s.media_channel));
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
  const masked = lines.map((line) => stripSensitive(line).text);
  let text = masked.join("\n");
  if (text.length <= TRANSCRIPT_MAX) return text;
  text = "";
  for (const line of masked) {
    if (text.length + line.length + CUT.length + 2 > TRANSCRIPT_MAX) break;
    text += `${line}\n`;
  }
  return text + CUT;
}

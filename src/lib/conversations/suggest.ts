// Task R4c-1: "Suggest reply" in the composer (docs/superpowers/specs/2026-10-16-conversations-design.md, "R4c"). What the AI reads (the
// reply's whitelisted keys, REPLY_INPUT_KEYS): the thread's newest 20 messages [A], oldest first, as "Contact:" or "Team:" lines masked as
// call transcripts are; the contact's first name; the open deal's stage name (never an amount); the business's name. Never notes, calls,
// transcripts, other contacts, email headers, phone numbers or addresses. When the button shows (replyBlocked): the AI guards R4b-3's
// summary uses, read from ai_step_facts. And the proof a suggestion carries back to Send, so a sent message records `suggested` (as
// written) or `edited` only for words this member was really given for this contact and channel; the words themselves are never stored.
import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { fundingSafe } from "@/lib/ai/funding-input";
import { EMAIL, PHONE } from "@/lib/ai/link-like";
import { type AiFacts, aiBlocked } from "@/lib/ai/step";
import type { REPLY_INPUT_KEYS } from "@/lib/automation/catalog";
import { mask } from "@/lib/calls/transcript-text";
export { SUGGEST_WORDS } from "./compose";

export const THREAD_MESSAGES = 20; // [A] the newest messages the AI reads
const LINE_MAX = 1_000; // [A] each message's words, so one long email never crowds out the rest
const THREAD_MAX = 4_000; // the AI step's per-value limit (step.ts INPUT_MAX): the newest lines that fit
const NAME_MAX = 100;
// Fix round 1 (review I1): an email address, and a phone-like number, written in a message never reach the AI (the shapes are link-like.ts's,
// the one detector). Applied after the transcript mask (cards, SSNs, long digit runs); times, dates and short numbers stay.
// the mask leaves the "+" of a long international number before its "[removed]"
const hide = (text: string) => mask(text).replace(EMAIL, "[removed]").replace(PHONE, "[removed]").replace(/\+\s?\[removed\]/g, "[removed]");

type ReplyInput = Partial<Record<(typeof REPLY_INPUT_KEYS)[number], string>>;

type ThreadMessage = { id?: number; direction: "in" | "out"; body: string | null };

// The lines the AI reads, newest first: the newest messages with words that fit, and their ids. F2-P fix round 2 (re-review R1): a funding
// client's message is stripped (fundingSafe) before the mask every client gets, so a statement pasted into it is caught whole, before the
// mask's digit runs can join an amount to the next row's date
function kept(messages: ThreadMessage[], funding = false): { lines: string[]; ids: number[] } {
  const lines: string[] = [];
  const ids: number[] = [];
  let size = 0;
  for (const m of messages) {
    if (lines.length === THREAD_MESSAGES) break;
    const collapsed = m.body?.replace(/\s+/g, " ").trim() ?? "";
    const words = hide(funding ? fundingSafe(collapsed) : collapsed).slice(0, LINE_MAX).trim();
    if (!words) continue;
    const line = `${m.direction === "in" ? "Contact" : "Team"}: ${words}`;
    if (size + line.length + (lines.length ? 1 : 0) > THREAD_MAX) break;
    size += line.length + (lines.length ? 1 : 0);
    lines.push(line);
    if (m.id !== undefined) ids.push(m.id);
  }
  return { lines, ids };
}

/** Task R4c-2 review m1: the ids of the messages replyInput keeps (newest first), so "What it used" names only what the AI read. */
export const threadIds = (messages: ThreadMessage[], funding = false): number[] => kept(messages, funding).ids;

/** The AI's input for a suggestion. `messages` newest first (as read); the thread comes out oldest first, the newest lines that fit.
 *  `funding`: the client is on funding (each message stripped first, F2-P fix round 2). */
export function replyInput(p: { messages: ThreadMessage[]; firstName: string | null; stage: string | null; business: string; hours?: string; funding?: boolean }): ReplyInput {
  const { lines } = kept(p.messages, p.funding === true);
  const name = (value: string | null) => value?.trim().slice(0, NAME_MAX) || undefined;
  const input: ReplyInput = { "thread.messages": lines.reverse().join("\n"), "contact.first_name": name(p.firstName), "stage.name": name(p.stage), "business.name": name(p.business), "business.hours": p.hours };
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as ReplyInput;
}

/** Whether Suggest reply may run for this client: null yes; "used_up" past the month's AI (the button shows and says so); "off" never (a
 *  funding or credit client, a healthcare pack, no AI). The plan's count of written replies is taken when one is asked for (usage_take). */
export function replyBlocked(statusOnly: boolean, facts: AiFacts | null): "off" | "used_up" | null {
  const blocked = aiBlocked(statusOnly, facts, "suggest");
  return blocked === null ? null : blocked === "AI_CAP_REACHED" ? "used_up" : "off";
}

// ---------------------------------------------------------------- the proof

type Who = { userId: string; contactId: number; channel: "sms" | "email" };
export type Assist = { assist: "suggested" | "edited"; nonce: string };
// LINK_TOKEN_SECRET (32 bytes or more, as links.ts), with its own label so a proof is never a link token. Without it nothing is recorded.
const key = () => {
  const secret = process.env.LINK_TOKEN_SECRET;
  return secret !== undefined && Buffer.byteLength(secret, "utf8") >= 32 ? secret : null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tag = (secret: string, who: Who, nonce: string, text: string) =>
  createHmac("sha256", secret).update(JSON.stringify(["reply-suggestion", who.userId, who.contactId, who.channel, nonce, text.trim()])).digest("base64url");

/** The proof that `text` was suggested to this member for this contact and channel: "<nonce>.<mac>"; null without a secret. Task R4c-2
 *  (EN339): the nonce is the suggestion's own (a waiting auto-suggestion's), else a new one; the sent message stores it under a unique
 *  index, so one suggestion marks at most one message. */
export function suggestionProof(p: Who & { text: string; nonce?: string }): string | null {
  const secret = key();
  const nonce = p.nonce ?? randomUUID();
  return secret ? `${nonce}.${tag(secret, p, nonce, p.text)}` : null;
}

/** How a sent message came from a suggestion: `suggested` (the words as given) or `edited`, with the suggestion's nonce; or null (no
 *  suggestion, or a proof that does not hold for this member, contact, channel, nonce and words). */
export function assistOf(p: Who & { suggestion: { text: string; proof: string } | null | undefined; body: string }): Assist | null {
  const secret = key();
  if (!secret || !p.suggestion) return null;
  const [nonce, mac] = p.suggestion.proof.split(".");
  if (!nonce || !mac || !UUID.test(nonce)) return null;
  const expected = Buffer.from(tag(secret, p, nonce, p.suggestion.text));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { assist: p.body.trim() === p.suggestion.text.trim() ? "suggested" : "edited", nonce };
}

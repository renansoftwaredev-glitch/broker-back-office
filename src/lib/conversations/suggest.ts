// Task R4c-1: "Suggest reply" in the composer (docs/superpowers/specs/2026-10-16-conversations-design.md, "R4c"). What the AI reads (the
// reply's whitelisted keys, REPLY_INPUT_KEYS): the thread's newest 20 messages [A], oldest first, as "Contact:" or "Team:" lines masked as
// call transcripts are; the contact's first name; the open deal's stage name (never an amount); the business's name. Never notes, calls,
// transcripts, other contacts, email headers, phone numbers or addresses. When the button shows (replyBlocked): the AI guards R4b-3's
// summary uses, read from ai_step_facts. And the proof a suggestion carries back to Send, so a sent message records `suggested` (as
// written) or `edited` only for words this member was really given for this contact and channel; the words themselves are never stored.
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { type AiFacts, aiBlocked } from "@/lib/ai/step";
import type { REPLY_INPUT_KEYS } from "@/lib/automation/catalog";
import { mask } from "@/lib/calls/transcript-text";
export { SUGGEST_WORDS } from "./compose";

export const THREAD_MESSAGES = 20; // [A] the newest messages the AI reads
const LINE_MAX = 1_000; // [A] each message's words, so one long email never crowds out the rest
const THREAD_MAX = 4_000; // the AI step's per-value limit (step.ts INPUT_MAX): the newest lines that fit
const NAME_MAX = 100;
// Fix round 1 (review I1): an email address, and a phone-like number (7 or more digits with + ( ) . - or single spaces between them), written
// in a message never reach the AI. Applied after the transcript mask (cards, SSNs, long digit runs); times, dates and short numbers stay.
const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
// separators include the dash family (U+2010–U+2015) that Word, Outlook and pasted signatures write (re-review f1)
const PHONE = /\+?\(?\d(?:[().+\-‐-―]*\s?[().+\-‐-―]*\d){6,}\)?/g;
// the mask leaves the "+" of a long international number before its "[removed]"
const hide = (text: string) => mask(text).replace(EMAIL, "[removed]").replace(PHONE, "[removed]").replace(/\+\s?\[removed\]/g, "[removed]");

type ReplyInput = Partial<Record<(typeof REPLY_INPUT_KEYS)[number], string>>;

/** The AI's input for a suggestion. `messages` newest first (as read); the thread comes out oldest first, the newest lines that fit. */
export function replyInput(p: { messages: { direction: "in" | "out"; body: string | null }[]; firstName: string | null; stage: string | null; business: string }): ReplyInput {
  const lines: string[] = [];
  let size = 0;
  for (const m of p.messages) {
    if (lines.length === THREAD_MESSAGES) break;
    const words = hide(m.body?.replace(/\s+/g, " ").trim() ?? "").slice(0, LINE_MAX).trim();
    if (!words) continue;
    const line = `${m.direction === "in" ? "Contact" : "Team"}: ${words}`;
    if (size + line.length + (lines.length ? 1 : 0) > THREAD_MAX) break;
    size += line.length + (lines.length ? 1 : 0);
    lines.push(line);
  }
  const name = (value: string | null) => value?.trim().slice(0, NAME_MAX) || undefined;
  const input: ReplyInput = { "thread.messages": lines.reverse().join("\n"), "contact.first_name": name(p.firstName), "stage.name": name(p.stage), "business.name": name(p.business) };
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as ReplyInput;
}

/** Whether Suggest reply may run for this client: null yes; "used_up" past the month's AI (the button shows and says so); "off" never (a
 *  funding or credit client, a healthcare pack, no AI). The plan's count of written replies is taken when one is asked for (usage_take). */
export function replyBlocked(statusOnly: boolean, facts: AiFacts | null): "off" | "used_up" | null {
  const blocked = aiBlocked(statusOnly, facts);
  return blocked === null ? null : blocked === "AI_CAP_REACHED" ? "used_up" : "off";
}

// ---------------------------------------------------------------- the proof

type Who = { userId: string; contactId: number; channel: "sms" | "email" };
// LINK_TOKEN_SECRET (32 bytes or more, as links.ts), with its own label so a proof is never a link token. Without it nothing is recorded.
const key = () => {
  const secret = process.env.LINK_TOKEN_SECRET;
  return secret !== undefined && Buffer.byteLength(secret, "utf8") >= 32 ? secret : null;
};
const tag = (secret: string, who: Who, text: string) =>
  createHmac("sha256", secret).update(JSON.stringify(["reply-suggestion", who.userId, who.contactId, who.channel, text.trim()])).digest("base64url");

/** The proof that `text` was suggested to this member for this contact and channel; null without a secret. */
export function suggestionProof(p: Who & { text: string }): string | null {
  const secret = key();
  return secret ? tag(secret, p, p.text) : null;
}

/** How a sent message came from a suggestion: `suggested` (the words as given), `edited`, or null (no suggestion, or a proof that does
 *  not hold for this member, contact, channel and words). */
export function assistOf(p: Who & { suggestion: { text: string; proof: string } | null | undefined; body: string }): "suggested" | "edited" | null {
  const secret = key();
  if (!secret || !p.suggestion) return null;
  const expected = Buffer.from(tag(secret, p, p.suggestion.text));
  const given = Buffer.from(p.suggestion.proof);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return p.body.trim() === p.suggestion.text.trim() ? "suggested" : "edited";
}

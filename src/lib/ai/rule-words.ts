// Task AIO-1 Part B (B2): a client's standing rules for its AI, the words and checks. A rule is one line of at most 200 characters, at most
// 30 a client (public.ai_rules holds the same limits). Before it is saved, and again whenever the rules are read for a prompt
// (src/lib/ai/rules.ts), a rule passes the claim-word and tool-word checks every client-facing line passes (wordProblem: a promise, AI or a
// tool, a vendor, "bot", an amount, a link). When staff edit a suggested reply before sending it, draftRule offers one line from the edit,
// which the person can change. Pure: the composer and the settings page import it.
import { HIDDEN_CHARS } from "@/lib/ai/amounts";
import { wordProblem } from "@/lib/receptionist/checks";

export const RULE_MAX = 200;
export const RULES_MAX = 30;
// fix round 2 (security F3): controls, format characters, line and paragraph separators, every variation selector and the amount check's
// invisible characters (one list, HIDDEN_CHARS)
const INVISIBLE = new RegExp(String.raw`[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{FE00}-\u{FE0F}${HIDDEN_CHARS}]`, "u");

const PROBLEM_WORDS = {
  claims: "A rule cannot name AI or a tool, or promise a result. Reword it.",
  vendor: "A rule cannot name a software vendor. Reword it.",
  bot: "A rule cannot name AI or a tool, or promise a result. Reword it.",
  amount: "A rule cannot hold an amount of money. Reword it.",
  link: "A rule cannot hold a link, an email address or a phone number.",
  money: "A rule cannot hold an amount of money. Reword it.",
} as const;

/** What is wrong with a rule, in words for the person writing it, or null. `business`: the client's own name, never a tool word. */
export function ruleProblem(text: string, business = ""): string | null {
  if (/[\r\n]/.test(text.trim())) return "Keep the rule on one line.";
  const rule = text.trim();
  if (!rule) return "Write the rule.";
  if (rule.length > RULE_MAX) return `Use ${RULE_MAX} characters or fewer.`;
  // fix round 1 (security M2): no control, format (zero-width, bidi, tag) or line and paragraph separator character, as sending.ts; the
  // owner confirms what they see, so nothing may hide in a rule or split a tool word past the checks
  if (INVISIBLE.test(rule)) return "Keep the rule on one line, with no hidden characters.";
  const problem = wordProblem(rule, business, false, true);
  return problem ? PROBLEM_WORDS[problem] : null;
}

/** Words cut to `room` characters at a word, with "..." when cut. */
function clip(text: string, room: number): string {
  if (text.length <= room) return text;
  const cut = text.slice(0, Math.max(0, room - 3));
  const at = cut.lastIndexOf(" ");
  return `${(at > room / 2 ? cut.slice(0, at) : cut).trimEnd()}...`;
}

/** At most this many words changed on each side for an edit to be drafted as a rule; more is a rewrite of one customer's reply. */
const DRAFT_WORDS_MAX = 6;

/** One line from a person's edit of a suggested reply: what they put in place of what, what they added, or what they took out; null
 *  when the words did not change. Double quote marks in the words become single ones, so the rule's own quotes read clearly. Fix round 1
 *  (correctness I2): a rule is read in every reply to every customer, so only a small change (DRAFT_WORDS_MAX words or fewer on each side)
 *  with no word of the contact's `name` is drafted; anything else is "" (an empty box with a hint), never a copy of one customer's details. */
export function draftRule(suggested: string, sent: string, name = ""): string | null {
  const words = (text: string) => text.replace(/"/g, "'").trim().split(/\s+/).filter(Boolean);
  const a = words(suggested);
  const b = words(sent);
  if (a.join(" ") === b.join(" ")) return null;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const changed = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const plain = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const named = new Set(name.split(/\s+/).map(plain).filter((word) => word.length > 1));
  if (changed.some((side) => side.length > DRAFT_WORDS_MAX || side.some((word) => named.has(plain(word))))) return "";
  const [removed, added] = changed.map((side) => side.join(" ")) as [string, string];
  if (removed && added) {
    const room = Math.floor((RULE_MAX - 'Write "" instead of ""'.length) / 2);
    return `Write "${clip(added, room)}" instead of "${clip(removed, room)}"`;
  }
  if (added) return `Also say "${clip(added, RULE_MAX - 'Also say ""'.length)}"`;
  return `Do not say "${clip(removed, RULE_MAX - 'Do not say ""'.length)}"`;
}

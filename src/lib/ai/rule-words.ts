// Task AIO-1 Part B (B2): a client's standing rules for its AI, the words and checks. A rule is one line of at most 200 characters, at most
// 30 a client (public.ai_rules holds the same limits). Before it is saved, and again whenever the rules are read for a prompt
// (src/lib/ai/rules.ts), a rule passes the claim-word and tool-word checks every client-facing line passes (wordProblem: a promise, AI or a
// tool, a vendor, "bot", an amount, a link). When staff edit a suggested reply before sending it, draftRule offers one line from the edit,
// which the person can change. Pure: the composer and the settings page import it.
import { wordProblem } from "@/lib/receptionist/checks";

export const RULE_MAX = 200;
export const RULES_MAX = 30;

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
  if (/[\u0000-\u001f\u007f]/.test(rule)) return "Keep the rule on one line.";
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

/** One line from a person's edit of a suggested reply: what they put in place of what, what they added, or what they took out; null
 *  when the words did not change. Double quote marks in the words become single ones, so the rule's own quotes read clearly. */
export function draftRule(suggested: string, sent: string): string | null {
  const words = (text: string) => text.replace(/"/g, "'").trim().split(/\s+/).filter(Boolean);
  const a = words(suggested);
  const b = words(sent);
  if (a.join(" ") === b.join(" ")) return null;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const removed = a.slice(start, a.length - end).join(" ");
  const added = b.slice(start, b.length - end).join(" ");
  if (removed && added) {
    const room = Math.floor((RULE_MAX - 'Write "" instead of ""'.length) / 2);
    return `Write "${clip(added, room)}" instead of "${clip(removed, room)}"`;
  }
  if (added) return `Also say "${clip(added, RULE_MAX - 'Also say ""'.length)}"`;
  return `Do not say "${clip(removed, RULE_MAX - 'Do not say ""'.length)}"`;
}

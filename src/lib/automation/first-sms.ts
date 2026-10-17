// A contact's first text (Twilio, CH 2): the business name in front when the text lacks it, and the opt-out line at the end when it lacks
// "reply stop". Pure and alone, so the send path (contentCheck) and the composer's counter (Task R4a-2 fix round 1) use the same rule.

// The name as a whole word or phrase, in any case: "Ace" is in "ACE here" but not in "Your place".
const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
const hasWord = (text: string, name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, "iu").test(text);

export function firstSmsText(text: string, businessName: string): string {
  const name = businessName.trim();
  const result = name === "" || hasWord(text, name) ? text : `${name}: ${text}`;
  return /reply\s+stop/i.test(result) ? result : `${result.trimEnd()} Reply STOP to opt out.`;
}

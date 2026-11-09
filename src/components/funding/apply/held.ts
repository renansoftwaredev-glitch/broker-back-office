// The boxes held from step 1, as the portal's footer and step 2 use them (Task F1-4, C419, EN673 (4)). Apart from steps.ts, which reads the
// application's words from intake.ts: the link page's browser code reaches no module holding the claims check's word lists
// (tests/unit/vault/link.test.ts), and the footer needs only these.

/** A box ticked on step 1 and held until step 2 (C419): step 1's marketing box holds the email and the voice rows, the texts box the sms one. */
export type HeldGroup = { key: "marketing" | "texts"; words: string; since: string };

/**
 * What the preferences save sends (link_preferences_set takes both answers): a held box says yes while ticked and no once unticked, so the
 * no is on record before step 2 confirms the rest (C419); a question with no held box keeps `other` (the form's answer, or what is on record).
 */
export function preferencesToSave(
  held: readonly HeldGroup[],
  ticked: ReadonlySet<HeldGroup["key"]>,
  other: { emailMarketing: boolean; texts: boolean },
): { emailMarketing: boolean; texts: boolean } {
  const answer = (key: HeldGroup["key"], otherwise: boolean) => (held.some((g) => g.key === key) ? ticked.has(key) : otherwise);
  return { emailMarketing: answer("marketing", other.emailMarketing), texts: answer("texts", other.texts) };
}


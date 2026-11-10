// The boxes held from step 1, as the portal's footer and step 2 use them (Task F1-4, C419, EN673 (4)). Apart from steps.ts, which reads the
// application's words from intake.ts: the link page's browser code reaches no module holding the claims check's word lists
// (tests/unit/vault/link.test.ts), and the footer needs only these. Fix round 1 (EN707, review I1 and M3): what is on record moves with
// each save the page makes, so no save states an answer from page load again, and a box a save has written leaves the held list.

/**
 * A box ticked on step 1 and held until step 2 (C419): step 1's marketing box holds the email and the voice rows, the texts box the sms one.
 * `channels`: the rows of it still held.
 */
export type HeldGroup = { key: "marketing" | "texts"; words: string; since: string; channels: ("email" | "voice" | "sms")[] };

/** What is on record for the two choices the preferences save: the newest consent row of each, null when there is none. */
export type OnRecordChoices = { emailMarketing: "granted" | "revoked" | null; texts: "granted" | "revoked" | null };
// null: leave it as it is (C452, Task F1-2f: link_preferences_set writes nothing for a question sent as null)
type Answers = { emailMarketing: boolean | null; texts: boolean | null };

/**
 * What the preferences save sends: a held box says yes while ticked and no once unticked, so the no is on record before step 2 confirms the
 * rest (C419); a question with no held box keeps `other` (the footer form's answer).
 */
export function preferencesToSave(held: readonly HeldGroup[], ticked: ReadonlySet<HeldGroup["key"]>, other: Answers): Answers {
  const answer = (key: HeldGroup["key"], otherwise: boolean | null) => (held.some((g) => g.key === key) ? ticked.has(key) : otherwise);
  return { emailMarketing: answer("marketing", other.emailMarketing), texts: answer("texts", other.texts) };
}

/**
 * Step 2's save (C452): it asks only the held boxes, so a question with no held box goes as null and what is on record stands, an opt-out
 * made elsewhere while the page was open (an unsubscribe link, staff on the consent card) included; never an answer from page load.
 */
export const step2Preferences = (held: readonly HeldGroup[], ticked: ReadonlySet<HeldGroup["key"]>): Answers =>
  preferencesToSave(held, ticked, { emailMarketing: null, texts: null });

/** What is on record once a preferences save went through: link_preferences_set leaves each answered choice's newest row as sent, and a null as it was. */
export const recordAfterSave = (sent: Answers, record: OnRecordChoices): OnRecordChoices => ({
  emailMarketing: sent.emailMarketing === null ? record.emailMarketing : sent.emailMarketing ? "granted" : "revoked",
  texts: sent.texts === null ? record.texts : sent.texts ? "granted" : "revoked",
});

/** What is on record once step 2 confirmed the boxes still held: each written as a grant (EN665); the rest as they were. */
export function recordAfterConfirm(record: OnRecordChoices, confirmed: readonly HeldGroup[]): OnRecordChoices {
  return {
    emailMarketing: confirmed.some((g) => g.key === "marketing" && g.channels.includes("email")) ? "granted" : record.emailMarketing,
    texts: confirmed.some((g) => g.key === "texts") ? "granted" : record.texts,
  };
}

/**
 * The boxes still held once a preferences save went through: it writes the texts row and the marketing box's email row either way, and the
 * voice row only with a no (EN684), so what is left is a ticked marketing box's voice row, which step 2 confirms.
 */
export function heldAfterSave(held: readonly HeldGroup[], ticked: ReadonlySet<HeldGroup["key"]>): HeldGroup[] {
  return held.flatMap((g) => (g.key === "marketing" && ticked.has("marketing") && g.channels.includes("voice") ? [{ ...g, channels: ["voice" as const] }] : []));
}

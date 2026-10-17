// Internal notes in a conversation (Task R4a-3; GHL-PARITY E10). Pure, with no server imports: the composer (a client component), the
// thread, the note action and the tests read the same rules.

/** A note can be edited or deleted by its author for this long [A]; conversation_note_edit and _delete hold the same 15 minutes. */
export const NOTE_EDIT_MS = 15 * 60_000;

export const noteLocked = (note: { created_at: string; deleted_at: string | null }, now: Date) =>
  note.deleted_at !== null || now.getTime() - Date.parse(note.created_at) > NOTE_EDIT_MS;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The team members a note mentions: "@" and their email address, at the start of a word, ended by a space, punctuation or the end (a
 * full stop counts as the sentence's, so "@jo@example.com." mentions jo@example.com). Each person once, in the team's order. The database
 * keeps only those who reach the client, and never the author.
 */
export function mentionsIn(body: string, team: { userId: string; email: string }[]): string[] {
  return team
    .filter((m) => m.email && new RegExp(`(?:^|[^\\w.+@-])@${escape(m.email)}(?=$|[\\s,;:!?)\\]'"]|\\.(?:$|\\s))`, "i").test(body))
    .map((m) => m.userId);
}

/** The "@word" that ends at the caret, at the start of a word: where it starts and what follows the "@" (the picker's filter). */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)@(\S*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[2]!.length - 1, query: match[2]! } : null;
}

// The notes' fixed words, one place for the claims check
export const NOTE_WORDS = {
  tab: "Note",
  label: "Note for your team",
  hint: "Only your team sees notes. Type @ to mention someone; they get an alert.",
  noTeam: "Only your team sees notes.",
  add: "Add note",
  added: "Note added.",
  internal: "Internal note",
  deleted: "Note deleted",
  edited: "edited",
  people: "Team members",
  nobody: "No team member matches",
} as const;

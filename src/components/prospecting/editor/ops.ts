// Task R6b-4 (lead engine spec rev 8 "The structured editor"): what the structured editor does to a draft's structure, pure. A row is a
// library phrase with its slots or words bound to facts; there is no free text. Editing a fact row's words keeps its bound facts; binding
// toggles one fact; a phrase row takes another phrase in its place; rows are added, removed and moved. Index -1 is the subject. Each
// returns a new structure and leaves the one given alone.
export type Slot = { name: string; value: string };
export type PhraseRow = { phrase: string; slots: Slot[] };
export type FactRow = { text: string; facts: string[] };
export type Row = PhraseRow | FactRow;
/** A draft's structure (src/lib/outreach/structure.ts); a LinkedIn note has no subject. */
export type Structure = { subject?: Row; sentences: Row[] };

const isFact = (row: Row | undefined): row is FactRow => row !== undefined && "text" in row;
const rowAt = (s: Structure, i: number): Row | undefined => (i === -1 ? s.subject : s.sentences[i]);
function withRow(s: Structure, i: number, row: Row): Structure {
  if (i === -1) return { ...s, subject: row };
  return { ...s, sentences: s.sentences.map((r, at) => (at === i ? row : r)) };
}

/** A fact row's (or the subject line's) words; its bound facts stay. A phrase row has no words to change. */
export function setText(s: Structure, i: number, text: string): Structure {
  const row = rowAt(s, i);
  return isFact(row) ? withRow(s, i, { text, facts: [...row.facts] }) : s;
}

/** Binds a fact to a fact row (or the subject line), or unbinds it. */
export function toggleFact(s: Structure, i: number, id: string): Structure {
  const row = rowAt(s, i);
  if (!isFact(row)) return s;
  return withRow(s, i, { text: row.text, facts: row.facts.includes(id) ? row.facts.filter((f) => f !== id) : [...row.facts, id] });
}

/** A phrase row takes another phrase (of the choices the server offers, with their slots) in its place. */
export function swapPhrase(s: Structure, i: number, choice: PhraseRow): Structure {
  const row = rowAt(s, i);
  return row && !isFact(row) ? withRow(s, i, { phrase: choice.phrase, slots: choice.slots.map((slot) => ({ ...slot })) }) : s;
}

/** The subject as a library line or one line tied to facts. */
export const setSubject = (s: Structure, subject: Row): Structure => ({ ...s, subject });

// Fix round 1 (EN467, B5): the list operations, shared by the rows and their stable keys, so a key follows its row
export const insertAt = <T>(list: T[], item: T, at = list.length): T[] => [...list.slice(0, at), item, ...list.slice(at)];
export const removeAt = <T>(list: T[], i: number): T[] => list.filter((_, at) => at !== i);
/** Moves an item up (-1) or down (1); one at either end stays. */
export function moveAt<T>(list: T[], i: number, by: -1 | 1): T[] {
  const to = i + by;
  if (i < 0 || i >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[i], next[to]] = [next[to]!, next[i]!];
  return next;
}

/** Adds a row at `at` (the end when not given). */
export const addRow = (s: Structure, row: Row, at = s.sentences.length): Structure => ({ ...s, sentences: insertAt(s.sentences, row, at) });
export const removeRow = (s: Structure, i: number): Structure => ({ ...s, sentences: removeAt(s.sentences, i) });
/** Moves a row up (-1) or down (1); a row at either end stays. */
export function moveRow(s: Structure, i: number, by: -1 | 1): Structure {
  const sentences = moveAt(s.sentences, i, by);
  return sentences === s.sentences ? s : { ...s, sentences };
}

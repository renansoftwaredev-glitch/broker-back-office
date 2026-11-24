import { type FieldKind, fieldName, FILLED_KINDS, initialsOf } from "./fields";

// The signer page's layer (Task ES-2b, item 1), pure, so the page's script and its tests share it: what is still left to do before signing,
// in the order "Next" takes the signer through it, and what the Finish dialog lists. The form under it is unchanged and signs without it.

export type LayerField = { id: number; kind: FieldKind; page: number; y: number; x: number; label: string | null; required: boolean; prefill: string | null };
/** A box the signer places their signature in with a press of its own (never silently): signatures and initials. */
export const PRESSED_KINDS: readonly FieldKind[] = ["signature", "initials"];
export type Values = Record<number, string | boolean>; // the signer's entries by field id: text, or whether a box is ticked
export type FormState = { values: Values; placed: ReadonlySet<number>; consent: boolean; name: string; method: "typed" | "drawn"; drawn: boolean };
export type Todo = { key: string; words: string; field?: number };

const own = (fields: readonly LayerField[]) =>
  fields.filter((f) => !f.prefill).sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
const empty = (value: string | boolean | undefined) => value === undefined || value === false || (typeof value === "string" && value.trim() === "");

/** Whether the signer has a signature to place: a typed name, or, drawing, a drawing. */
export const hasSignature = (s: Pick<FormState, "name" | "method" | "drawn">): boolean => !!s.name.trim() && (s.method === "typed" || s.drawn);

/**
 * What is left before the signer can sign, in order: their fields in page order (a required one still empty; a signature or initials box
 * not yet pressed, preceded by their name when they have none yet to place), then the consent, the name and the drawing. Fix round 1
 * (correctness 1): `press` false while the pages are not drawn (slow, or they could not be shown): no box asks a press, since the signature
 * goes in each box when they sign (the server fills every box), so signing never waits on the pages.
 */
export function leftToDo(fields: readonly LayerField[], s: FormState, { press = true }: { press?: boolean } = {}): Todo[] {
  const out: Todo[] = [];
  const signature = hasSignature(s);
  for (const f of own(fields)) {
    if (FILLED_KINDS.includes(f.kind) && f.required && empty(s.values[f.id])) out.push({ key: `field-${f.id}`, words: `Fill in ${fieldName(f)}`, field: f.id });
    if (press && PRESSED_KINDS.includes(f.kind) && !s.placed.has(f.id)) {
      if (!signature && !out.some((t) => t.key === "name")) out.push({ key: "name", words: s.method === "drawn" && s.name.trim() ? "Draw your signature" : "Type your name" });
      out.push({ key: `place-${f.id}`, words: `Sign here: ${fieldName(f)}`, field: f.id });
    }
  }
  if (!s.consent) out.push({ key: "consent", words: "Tick the box to agree to sign electronically" });
  if (!s.name.trim() && !out.some((t) => t.key === "name")) out.push({ key: "name", words: "Type your name" });
  if (s.method === "drawn" && !s.drawn && !out.some((t) => t.key === "name")) out.push({ key: "drawing", words: "Draw your signature" });
  return out;
}

/** "3 left", "1 left", or "Ready to sign". */
export const leftWords = (n: number): string => (n === 0 ? "Ready to sign" : `${n} left`);

/** What the Finish dialog lists before anything is sent: the signer's own fields in page order with what each will hold, and how they sign. */
export function finishLines(fields: readonly LayerField[], s: Pick<FormState, "values" | "name" | "method">, options: { date: string }): string[] {
  const name = s.name.trim();
  const signature = s.method === "drawn" ? "your drawn signature, with your typed name beside it" : `${name}, your typed name`;
  const lines = own(fields).map((f) => {
    const value = s.values[f.id];
    const shown =
      f.kind === "signature" ? signature
      : f.kind === "initials" ? initialsOf(name) || "your initials"
      : f.kind === "name" ? name
      : f.kind === "date_signed" ? options.date
      : f.kind === "checkbox" ? (value === true ? "ticked" : "not ticked")
      : empty(value) ? "left empty"
      : String(value).trim();
    return `${fieldName(f)}: ${shown}`;
  });
  return [`You sign as ${name}, with ${s.method === "drawn" ? "a drawn signature" : "your typed name"}.`, ...lines];
}

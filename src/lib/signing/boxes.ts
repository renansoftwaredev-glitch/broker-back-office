import "server-only";
import { createAdminSupabase } from "@/lib/supabase/admin";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { CHOICE_KINDS, type FieldKind, fieldName, tooNarrowToPrint, tooNarrowWords, tooSmallToPrint, tooSmallWords } from "./fields";
import { measureFaces, unprintable } from "./fonts";
import { fits, pageSizes } from "./pdf";
import { readSealed } from "./store";

/** A box as the send checks it: a field of a one-off send or a template's row (its kind a FieldKind, its options a list of strings). */
export type CheckedBox = { kind: string; page: number; w: number | string; h: number | string; label?: string | null; options?: unknown };

/**
 * What stops a send whose boxes would not print (ES-2a fix round 1, item 6 and 1b; fix round 2, I2, N3 and the options), in plain words, else
 * null: a box too short for a line or too narrow for its value at 6 pt (the floors in fields.ts), a dropdown or radio option no embedded font
 * prints, or one too long for its box. The one-off send and template save (dryRun), every template send (sendFromTemplate, a bulk send,
 * a partner's document) and the workflow step run it, so no new request starts below the floors; one already out never refuses for them.
 */
export async function boxProblem(bytes: Uint8Array, boxes: readonly CheckedBox[]): Promise<string | null> {
  if (boxes.length === 0) return null;
  const sizes = await pageSizes(bytes);
  const fields = boxes.map((b) => ({ ...b, kind: b.kind as FieldKind, w: Number(b.w), h: Number(b.h), options: Array.isArray(b.options) ? b.options.map(String) : null }));
  const small = fields.find((f) => sizes[f.page - 1] && tooSmallToPrint(f.kind, f.h * sizes[f.page - 1]!.down));
  if (small) return tooSmallWords(small);
  const narrow = fields.find((f) => sizes[f.page - 1] && tooNarrowToPrint(f.kind, f.w * sizes[f.page - 1]!.across));
  if (narrow) return tooNarrowWords(narrow);
  // Task ES-2a (item 10): every option of a dropdown or a radio group prints in its box at 6 pt or more (the signer cannot shorten one);
  // fix round 2: and in the copy's fonts (the sign post would refuse a chosen one as GLYPH, and a required list of them could not be signed)
  const choices = fields.filter((f) => CHOICE_KINDS.includes(f.kind));
  for (const f of choices) {
    if ((await unprintable((f.options ?? []).join(" "))).length > 0) {
      return `An option of "${fieldName(f)}" has a character the document cannot print, such as an emoji or Hebrew or Arabic letters. Change the option.`;
    }
  }
  if (choices.length === 0) return null;
  const faces = await measureFaces(choices.flatMap((f) => f.options ?? []).join(""));
  const long = choices.find((f) => sizes[f.page - 1] && (f.options ?? []).some((value) => !fits(faces, sizes[f.page - 1]!, { kind: f.kind, w: f.w, h: f.h, value })));
  return long ? `An option of "${fieldName(long)}" is too long to print in its box. Make the box bigger or the option shorter.` : null;
}

/**
 * The workflow step's check of its template (fix round 2, N3): the template's file read from the vault (the service role, its own client),
 * then boxProblem. A file no longer there throws SG002, as readSealed does.
 */
export async function templateBoxProblem(db: ScopedDb, documentId: number, boxes: readonly CheckedBox[]): Promise<string | null> {
  return boxProblem(await readSealed(db, createAdminSupabase(), documentId, null), boxes);
}

/** The words a send from a template below the floors gets: the box's own, and the template to open and save again. */
export const resaveWords = (problem: string, template: string) => `${problem} Open the template "${template}" and save it again.`;

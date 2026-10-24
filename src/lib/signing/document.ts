import { z } from "zod";
import { MAX_FIELDS, PREFILL_KEYS } from "./fields";
import { MAX_SIGNERS } from "./signers";

// A document written in the app (Task 88, EN176). Pure, so the editor, the actions and the tests share it. It is structured blocks, never
// HTML: headings, paragraphs and lists made of lines of runs (plain, bold or italic text, or a value from the record), signing boxes for a
// signer, and page breaks. The server renders it to a Letter PDF (composePdf in pdf.ts); each signing box and value becomes a field.

export const WRITE_FIELD_KINDS = ["signature", "initials", "date_signed", "text"] as const;
export const TEXT_BLOCKS = ["heading", "subheading", "paragraph", "bullets", "numbers"] as const;
export type TextBlockType = (typeof TEXT_BLOCKS)[number];
export const MAX_TEXT = 50_000; // [A] as a typed document's body
export const MAX_BLOCKS = 500; // [A]
export const MAX_LOGO_BYTES = 200 * 1024; // [A] the logo, a PNG made in the browser

const CONTROL = /\p{Cc}/u;
const NO_CONTROL = "Leave out special characters";
const TOO_LONG = "Keep the document to 50,000 characters or fewer";

const textRun = z.strictObject({
  // one run may be as long as the whole document (fix round 1, Minor 2: a long pasted clause is one run); the total is capped below
  text: z.string().min(1).max(MAX_TEXT, TOO_LONG).refine((t) => !CONTROL.test(t), NO_CONTROL),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
});
// only the record values a field may be filled with (PREFILL_KEYS): never a vault value, an SSN, an EIN or a card
const mergeRun = z.strictObject({ merge: z.enum(PREFILL_KEYS, "Choose a value from the list") });
const run = z.union([textRun, mergeRun]);
export type Run = z.infer<typeof run>;

const textBlock = z.strictObject({
  type: z.enum(TEXT_BLOCKS),
  lines: z
    .array(z.array(run).max(500, "Use fewer changes of style and fewer values on one line (500 at most)"))
    .min(1)
    .max(1_000, "Use 1,000 lines or fewer in one paragraph or list"),
});
const fieldBlock = z.strictObject({
  type: z.literal("field"),
  kind: z.enum(WRITE_FIELD_KINDS, "Choose a kind of signing box"),
  signer: z.int("Choose who fills it").min(1, "Choose who fills it").max(MAX_SIGNERS, "Choose who fills it"),
  label: z.string().trim().max(80, "Use 80 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL).nullish(),
  required: z.boolean().default(true),
});
const breakBlock = z.strictObject({ type: z.literal("page_break") });
// picked by its type, so a block's own limit is the message: zod 4.6.7 (GHSA-mrhx-c7xc-m3w5) stops an over-long array before its items,
// and a plain union with every option stopped says only "Invalid input"
const block = z.discriminatedUnion("type", [textBlock, fieldBlock, breakBlock]);
export type WrittenBlock = z.infer<typeof block>;

export const writtenSchema = z
  .strictObject({ blocks: z.array(block).min(1, "Write something first").max(MAX_BLOCKS, `Use ${MAX_BLOCKS} blocks or fewer`) })
  .superRefine((doc, ctx) => {
    let text = 0;
    let fields = 0;
    for (const b of doc.blocks) {
      if (b.type === "field") fields += 1;
      if (!("lines" in b)) continue;
      for (const line of b.lines) for (const r of line) {
        if ("text" in r) text += r.text.length;
        else fields += 1;
      }
    }
    if (text > MAX_TEXT) ctx.addIssue({ code: "custom", message: TOO_LONG });
    if (fields > MAX_FIELDS) ctx.addIssue({ code: "custom", message: `Use at most ${MAX_FIELDS} signing boxes and values` });
  });
export type WrittenDocument = z.output<typeof writtenSchema>;

// ---------------------------------------------------------------- text the standard fonts can print (moved from pdf.ts)

// Windows-1252's characters between 0x80 and 0x9F.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
// Spaces of other widths (Intl puts U+202F before "PM") print as a plain space.
const SPACES = /[ -   　]/g;

/** The text with every character the standard fonts cannot encode replaced by "?" (I7); line breaks and controls too. */
export function winAnsi(text: string): string {
  return Array.from(text.replace(SPACES, " "), (c) => {
    const n = c.codePointAt(0)!;
    return (n >= 0x20 && n <= 0x7e) || (n >= 0xa0 && n <= 0xff) || WIN_ANSI_EXTRA.has(c) ? c : "?";
  }).join("");
}

/** The characters of the document's text that will print as "?" (fix round 1, Minor 1), each once, in the order they first appear. */
export function unprintable(text: string): string[] {
  const out = new Set<string>();
  for (const c of Array.from(text)) if (c !== "?" && !/\s/.test(c) && winAnsi(c) === "?") out.add(c);
  return [...out];
}

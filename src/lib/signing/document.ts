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

const textRun = z.strictObject({
  text: z.string().min(1).max(5_000).refine((t) => !CONTROL.test(t), NO_CONTROL),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
});
// only the record values a field may be filled with (PREFILL_KEYS): never a vault value, an SSN, an EIN or a card
const mergeRun = z.strictObject({ merge: z.enum(PREFILL_KEYS, "Choose a value from the list") });
const run = z.union([textRun, mergeRun]);
export type Run = z.infer<typeof run>;

const textBlock = z.strictObject({ type: z.enum(TEXT_BLOCKS), lines: z.array(z.array(run).max(500)).min(1).max(1_000) });
const fieldBlock = z.strictObject({
  type: z.literal("field"),
  kind: z.enum(WRITE_FIELD_KINDS, "Choose a kind of signing box"),
  signer: z.int("Choose who fills it").min(1, "Choose who fills it").max(MAX_SIGNERS, "Choose who fills it"),
  label: z.string().trim().max(80, "Use 80 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL).nullish(),
  required: z.boolean().default(true),
});
const breakBlock = z.strictObject({ type: z.literal("page_break") });
const block = z.union([textBlock, fieldBlock, breakBlock]);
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
    if (text > MAX_TEXT) ctx.addIssue({ code: "custom", message: "Keep the document to 50,000 characters or fewer" });
    if (fields > MAX_FIELDS) ctx.addIssue({ code: "custom", message: `Use at most ${MAX_FIELDS} signing boxes and values` });
  });
export type WrittenDocument = z.output<typeof writtenSchema>;

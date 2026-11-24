"use client";

import { ArrowDown, ArrowUp, Bold, Braces, Eye, Image as ImageIcon, Italic, List, ListOrdered, PenLine, SeparatorHorizontal, Signature, Trash } from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, type MouseEvent, type RefObject, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { PdfPages } from "@/components/pdf-pages";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { previewWrittenDocument } from "@/lib/actions/signing";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";
import { MAX_LOGO_BYTES, type Run, type TextBlockType, unprintable, WRITE_FIELD_KINDS, type WrittenBlock, type WrittenDocument, writtenSchema } from "@/lib/signing/document";
import { FIELD_WORDS, PREFILL_KEYS, type PrefillKey } from "@/lib/signing/fields";
import { sniffType } from "@/lib/vault/files";

// Write your own document (engine Task 88, EN176). The text is edited in place by the browser (contenteditable sections between the
// signing boxes and page breaks), but what is kept is structured: on save or preview each section is read back into blocks of runs by a
// walk that keeps only words, bold, italic, line breaks, lists, headings and the value chips; anything else (pasted HTML, styles, links)
// is dropped and nothing is ever set as HTML. The server renders the PDF from those blocks. Signing boxes and page breaks are React items
// between the sections, each with its own controls; adding one splits the section at the paragraph the cursor is in. The toolbar is one
// tab stop (arrow keys move inside it). Adding, moving and removing are said in a live region.

type Signer = { key: number; role: string };
type FieldKind = (typeof WRITE_FIELD_KINDS)[number];
type Item =
  | { key: number; type: "text"; blocks: WrittenBlock[] }
  | { key: number; type: "field"; kind: FieldKind; signer: number; label: string; required: boolean }
  | { key: number; type: "break" };
export type WriterApi = { read: () => { content: WrittenDocument; logo: string | null } | { error: string }; goToBoxes: () => void };

const COLOURS = ["#2563eb", "#b45309", "#047857", "#7c3aed", "#be123c", "#0e7490", "#4d7c0f", "#a21caf", "#c2410c", "#334155"]; // as the field editor
const KIND_WORDS: Record<FieldKind, string> = { signature: "Signature", initials: "Initials", date_signed: "Date signed", text: "Text they fill in" };
const STYLES: [TextBlockType | "paragraph", string, string][] = [
  ["paragraph", "Text", "p"],
  ["heading", "Heading", "h3"],
  ["subheading", "Small heading", "h4"],
];
const GROUPS: [string, PrefillKey[]][] = [
  ["The contact", ["contact.first_name", "contact.last_name", "contact.email"]],
  ["The deal", ["opportunity.name", "opportunity.value"]],
  ["Your business", ["business.name", "business.address", "business.phone"]],
];
const SHORT: Record<PrefillKey, string> = {
  "contact.first_name": "First name",
  "contact.last_name": "Last name",
  "contact.email": "Email",
  "opportunity.name": "Deal name",
  "opportunity.value": "Deal value",
  "business.name": "Business name",
  "business.address": "Business address",
  "business.phone": "Business phone",
};
// fix round 1 (I2): inline, not inline-block, whose own line box stopped End right after a value at a line's start
const CHIP = "mx-px inline whitespace-nowrap rounded border border-brand/40 bg-brand-soft px-1 text-[0.8125rem] font-medium leading-5 text-brand-strong";
const LOGO_EDGE: [number, number] = [1200, 400];

// ---------------------------------------------------------------- reading and drawing a section

const CONTROL = /[\p{Cc}]/gu;
const isKey = (key: string | undefined): key is PrefillKey => !!key && (PREFILL_KEYS as readonly string[]).includes(key);

// a chip's words for screen readers only; never copied (copyWords) and never stored (readLines takes data-merge before any text)
const HIDDEN = " (filled in from the record)";
// as a selection gives a chip: its label, then the hidden words (the browser may drop the space before them); the same words typed
// anywhere else are kept (C142 m)
// ponytail: text matching; typing exactly "<chip label> (filled in from the record)" still loses the words, and a selection starting
// partway into a chip keeps them. Exact upgrade: read the cleaned copy's text from an off-screen element.
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const HIDDEN_COPIED = new RegExp(`(${PREFILL_KEYS.map((key) => escaped(PLACEHOLDERS[key]?.label ?? key)).join("|")})\\s?${escaped(HIDDEN.trim())}`, "g");

function chip(key: PrefillKey): HTMLElement {
  const span = document.createElement("span");
  span.contentEditable = "false";
  span.dataset.merge = key;
  span.className = CHIP;
  span.textContent = PLACEHOLDERS[key]?.label ?? key;
  // read aloud as a value (fix round 1, Minor 3); readLines takes data-merge before any text, so this never reaches the document
  span.append(Object.assign(document.createElement("span"), { className: "sr-only", textContent: HIDDEN }));
  return span;
}

/** A section's blocks drawn as DOM (text only through textContent; never HTML). */
function draw(root: HTMLElement, blocks: WrittenBlock[]) {
  root.replaceChildren();
  const runs = (parent: HTMLElement, line: Run[]) => {
    for (const [i, r] of line.entries()) {
      if ("merge" in r) {
        parent.append(chip(r.merge));
        continue;
      }
      // fix round 1 (M1): spaces after a value at the line's end, no-break: a plain one collapses there, and Firefox's Home stops working
      const text = i === line.length - 1 && i > 0 && "merge" in line[i - 1]! && !r.text.trim() ? r.text.replace(/ /g, "\u00a0") : r.text;
      let node: Node = document.createTextNode(text);
      if (r.italic) node = Object.assign(document.createElement("em"), { textContent: text });
      if (r.bold) {
        const strong = document.createElement("strong");
        strong.append(node);
        node = strong;
      }
      parent.append(node);
    }
    if (line.length === 0) parent.append(document.createElement("br"));
  };
  for (const block of blocks) {
    if (!("lines" in block)) continue;
    if (block.type === "bullets" || block.type === "numbers") {
      const list = document.createElement(block.type === "bullets" ? "ul" : "ol");
      for (const line of block.lines) {
        const li = document.createElement("li");
        runs(li, line);
        list.append(li);
      }
      root.append(list);
      continue;
    }
    const el = document.createElement(block.type === "heading" ? "h3" : block.type === "subheading" ? "h4" : "p");
    block.lines.forEach((line, i) => {
      if (i > 0) el.append(document.createElement("br"));
      runs(el, line);
    });
    root.append(el);
  }
  if (!root.firstChild) {
    const empty = document.createElement("p");
    empty.append(document.createElement("br"));
    root.append(empty);
  }
}

type Marks = { bold: boolean; italic: boolean };
const BLOCK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "UL", "OL", "BLOCKQUOTE", "PRE"]);

// The lines of runs inside an element: words, bold, italic, line breaks and value chips, nothing else.
function readLines(node: Node, marks: Marks, lines: Run[][]) {
  const line = () => lines[lines.length - 1]!;
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.textContent ?? "").replace(/ /g, " ").replace(/[\t\r\n]+/g, " ").replace(CONTROL, "");
      if (text) line().push({ text, ...(marks.bold && { bold: true }), ...(marks.italic && { italic: true }) });
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "BR") {
      lines.push([]);
      continue;
    }
    if (child.dataset.merge !== undefined) {
      if (isKey(child.dataset.merge)) line().push({ merge: child.dataset.merge });
      continue;
    }
    const weight = child.style.fontWeight;
    const next: Marks = {
      bold: child.tagName === "B" || child.tagName === "STRONG" || weight === "bold" || Number(weight) >= 600 ? true : weight === "normal" || (Number(weight) > 0 && Number(weight) < 600) ? false : marks.bold,
      italic: child.tagName === "I" || child.tagName === "EM" || child.style.fontStyle === "italic" ? true : child.style.fontStyle === "normal" ? false : marks.italic,
    };
    if (BLOCK_TAGS.has(child.tagName) && line().length > 0) lines.push([]);
    readLines(child, next, lines);
  }
}

// Runs of the same marks joined; a trailing empty line (the browser's closing <br>) dropped.
function tidy(lines: Run[][]): Run[][] {
  const out = lines.map((line) =>
    line.reduce<Run[]>((joined, r) => {
      const last = joined[joined.length - 1];
      if (last && "text" in last && "text" in r && !!last.bold === !!r.bold && !!last.italic === !!r.italic) joined[joined.length - 1] = { ...last, text: last.text + r.text };
      else joined.push(r);
      return joined;
    }, []),
  );
  while (out.length > 1 && out[out.length - 1]!.length === 0) out.pop();
  return out;
}

/** A section read back into blocks. A section with no words and no values gives none. */
function read(root: HTMLElement): WrittenBlock[] {
  const blocks = walk(root);
  const said = blocks.some((b) => "lines" in b && b.lines.some((line) => line.some((r) => "merge" in r || r.text.trim())));
  return said ? blocks : [];
}

function walk(root: Node): WrittenBlock[] {
  const blocks: WrittenBlock[] = [];
  let loose: Run[][] | null = null; // text typed straight into the section, outside any paragraph
  const close = () => {
    if (loose) blocks.push({ type: "paragraph", lines: tidy(loose) });
    loose = null;
  };
  for (const child of Array.from(root.childNodes)) {
    const tag = child instanceof HTMLElement ? child.tagName : "";
    // fix round 3 (N2): a block with nothing in it is no line. A split after a list the browser nested as its paragraph's last child copies
    // that paragraph empty; a line the person left empty holds a <br>, and draw never makes an empty block.
    if (BLOCK_TAGS.has(tag) && !child.hasChildNodes()) {
      close(); // fix round 4 (T3): it still ends the loose words before it
      continue;
    }
    if (tag === "UL" || tag === "OL") {
      close();
      const lines: Run[][] = [];
      for (const li of Array.from((child as HTMLElement).querySelectorAll("li"))) {
        const own: Run[][] = [[]];
        readLines(li, { bold: false, italic: false }, own);
        lines.push(own.flat());
      }
      if (lines.length > 0) blocks.push({ type: tag === "UL" ? "bullets" : "numbers", lines });
    } else if (BLOCK_TAGS.has(tag) && Array.from((child as HTMLElement).children).some((c) => BLOCK_TAGS.has(c.tagName))) {
      // QF-5: Chromium and WebKit's list commands leave the list inside the paragraph (<p><ul>…</ul></p>); read as its parts, the lists stay lists
      close();
      blocks.push(...walk(child));
    } else if (BLOCK_TAGS.has(tag)) {
      close();
      const lines: Run[][] = [[]];
      readLines(child, { bold: false, italic: false }, lines);
      blocks.push({ type: /^H[1-3]$/.test(tag) ? "heading" : /^H[4-6]$/.test(tag) ? "subheading" : "paragraph", lines: tidy(lines) });
    } else if (tag === "BR") {
      loose ??= [[]];
      loose.push([]);
    } else {
      loose ??= [[]];
      const holder = document.createElement("span");
      holder.append(child.cloneNode(true));
      readLines(holder, { bold: false, italic: false }, loose);
    }
  }
  close();
  return blocks;
}

/** The list, else the block, that holds `node` inside `root`, innermost first (QF-5 fix round 2, R1). Chromium and WebKit's list commands
 *  nest the list, and every line typed after it, in the paragraph it was made in (<p><ul>…</ul><p>…</p></p>), and their undo needs that
 *  nesting left as it is; so a box, a page break and the style menu look for the caret's own list or line, not the section's top level. */
function blockAt(node: Node, root: HTMLElement): Element | null {
  const at = node instanceof Element ? node : node.parentElement;
  const found = at?.closest("ul, ol") ?? at?.closest("p, h1, h2, h3, h4, h5, h6, div, blockquote, pre");
  return found && found !== root && root.contains(found) ? found : null;
}

/** The first or last place in a part where a caret can type (QF-5): inside its first or last line, before the line's closing <br>. */
export function edgeOf(root: Node, start: boolean): [Node, number] {
  let node = root;
  for (let next = start ? node.firstChild : node.lastChild; next && next.nodeName !== "BR" && !(next instanceof HTMLElement && next.dataset.merge); next = start ? node.firstChild : node.lastChild) node = next;
  if (node instanceof Text) return [node, start ? 0 : node.length];
  return [node, start ? 0 : node.childNodes.length - (node.lastChild?.nodeName === "BR" ? 1 : 0)];
}

/** Where a caret inside a value goes instead (QF-5): before the value from its very start, else after it; null outside any value. Browsers
 *  put it in the value's own text (a click on the value, Home or End beside it), where the value refuses every key. */
export function outOfValue(node: Node, offset: number): [Node, number] | null {
  const value = (node instanceof Element ? node : node.parentElement)?.closest("[data-merge]");
  const parent = value?.parentNode;
  if (!value || !parent) return null;
  const head = document.createRange();
  head.setStart(value, 0);
  head.setEnd(node, offset);
  const before = head.toString() === "";
  const near = before ? value.previousSibling : value.nextSibling;
  if (near instanceof Text) return [near, before ? near.length : 0];
  const at = Array.prototype.indexOf.call(parent.childNodes, value);
  return [parent, before ? at : at + 1];
}

// ---------------------------------------------------------------- the logo

/** A logo chosen in the browser, redrawn as a PNG of at most 1200 x 400 pixels and 200 KB, in base64; or what went wrong. */
async function logoPng(file: File): Promise<{ png: string } | { error: string }> {
  const type = sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (type !== "image/png" && type !== "image/jpeg") return { error: "Choose a PNG or JPG logo" };
  if (file.size > 10 * 1024 * 1024) return { error: "Choose a logo of 10 MB or less" };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    for (const shrink of [1, 0.5, 0.25]) {
      const scale = Math.min(1, LOGO_EDGE[0] / bitmap.width, LOGO_EDGE[1] / bitmap.height) * shrink;
      const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
      if (blob && blob.size <= MAX_LOGO_BYTES) {
        bitmap.close();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (const b of bytes) binary += String.fromCharCode(b);
        return { png: btoa(binary) };
      }
    }
    bitmap.close();
    return { error: "This logo is too detailed to keep under 200 KB. Choose a simpler one." };
  } catch {
    return { error: "This logo could not be read. Choose another PNG or JPG." };
  }
}

// Task 92-11 (C75): what is copied or cut leaves out a chip's hidden words, so a chip copied and pasted back gives its label only (the paste
// takes plain text); the HTML copy keeps the formatting for other programs.
function copyWords(event: ClipboardEvent<HTMLDivElement>) {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
  const html = document.createElement("div");
  html.append(selection.getRangeAt(0).cloneContents());
  html.querySelectorAll("[data-merge] .sr-only").forEach((hidden) => hidden.remove());
  event.preventDefault();
  event.clipboardData.setData("text/plain", selection.toString().replace(HIDDEN_COPIED, "$1"));
  event.clipboardData.setData("text/html", html.innerHTML);
  if (event.type === "cut") document.execCommand("delete");
}

// QF-5: a click on a value puts the caret beside it, on the side clicked, before any key: browsers put it inside the value, where keys are
// lost, and the selectionchange that moves it out can come after the first key
function besideValue(event: MouseEvent<HTMLDivElement>) {
  const value = event.target instanceof Element ? event.target.closest("[data-merge]") : null;
  // fix round 1 (I3): a left click only: a right-click keeps the selection, so Copy has something to copy
  if (!value || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
  const box = value.getBoundingClientRect();
  const at = outOfValue(value, event.clientX < box.left + box.width / 2 ? 0 : value.childNodes.length);
  const selection = document.getSelection();
  if (!at || !selection) return;
  // and Shift+click grows the selection to the side of the value clicked (each browser did its own thing, or nothing)
  if (event.shiftKey && selection.rangeCount > 0) selection.extend(at[0], at[1]);
  else selection.collapse(at[0], at[1]);
}

// QF-5: before a key acts, a caret left inside a value (Home, End or an arrow put it there) moves out of it, so the key types beside it
function leaveValue() {
  const selection = document.getSelection();
  const out = selection?.isCollapsed && selection.anchorNode ? outOfValue(selection.anchorNode, selection.anchorOffset) : null;
  if (out) selection!.collapse(out[0], out[1]);
}

// One section of text: drawn from its blocks once, when it mounts; from then on the browser edits it and React never touches its children.
function Section({
  id,
  blocks,
  roots,
  label,
  onFocus,
  onPaste,
  onInput,
  last,
}: {
  last: boolean;
  id: number;
  blocks: WrittenBlock[];
  roots: RefObject<Map<number, HTMLElement>>;
  label: string;
  onFocus: () => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  onInput: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [first] = useState(blocks);
  useLayoutEffect(() => {
    const root = element.current!;
    draw(root, first);
    const map = roots.current;
    map.set(id, root);
    return () => {
      map.delete(id);
    };
  }, [first, id, roots]);
  return (
    <div
      ref={element}
      contentEditable
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      onFocus={onFocus}
      onMouseDown={besideValue}
      onKeyDown={leaveValue}
      onPaste={onPaste}
      onCopy={copyWords}
      onCut={copyWords}
      onInput={onInput}
      onDrop={(event) => event.preventDefault()}
      className={`${last ? "flex-1 " : ""}-mx-[11.7647cqw] min-h-8 px-[11.7647cqw] outline-none focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring/60 [&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-2xl [&_h3]:leading-8 [&_h3]:font-bold [&_h4]:mt-3 [&_h4]:mb-1.5 [&_h4]:text-lg [&_h4]:font-bold [&_li]:mb-1 [&_ol]:mb-3 [&_ol]:ml-6 [&_ol]:list-decimal [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:ml-6 [&_ul]:list-disc`}
    />
  );
}

const currentMarks = () => ({
  bold: document.queryCommandState("bold"),
  italic: document.queryCommandState("italic"),
  bullets: document.queryCommandState("insertUnorderedList"),
  numbers: document.queryCommandState("insertOrderedList"),
});

// ---------------------------------------------------------------- the editor

export function DocumentWriter({
  clientId,
  initial,
  initialLogo,
  signers,
  title,
  api,
  hidden = false,
  onEdit,
}: {
  hidden?: boolean;
  clientId: number;
  initial: { blocks: WrittenBlock[] } | null;
  initialLogo: string | null;
  signers: Signer[];
  title: () => string;
  api: RefObject<WriterApi | null>;
  /** ES-2b fix round 1 (correctness 3): a block or the logo changed (moving, adding or removing a block fires no input event) */
  onEdit?: () => void;
}) {
  // the initial items take keys 0 to n (at most two per block, and one more); new ones count on from there
  const nextKey = useRef(2 * (initial?.blocks.length ?? 0) + 2);
  const key = () => nextKey.current++;
  const [items, setItems] = useState<Item[]>(() => {
    let n = 0;
    const key = () => n++;
    const out: Item[] = [];
    let text: WrittenBlock[] = [];
    const flush = () => {
      out.push({ key: key(), type: "text", blocks: text });
      text = [];
    };
    for (const b of initial?.blocks ?? []) {
      if ("lines" in b) {
        text.push(b);
        continue;
      }
      flush();
      if (b.type === "page_break") out.push({ key: key(), type: "break" });
      else out.push({ key: key(), type: "field", kind: b.kind, signer: signers[b.signer - 1]?.key ?? -1, label: b.label ?? "", required: b.required });
    }
    flush();
    return out;
  });
  const roots = useRef(new Map<number, HTMLElement>());
  const saved = useRef<{ section: number; range: Range } | null>(null);
  const [logo, setLogo] = useState<string | null>(initialLogo);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [menu, setMenu] = useState<"value" | "box" | null>(null);
  const [boxKind, setBoxKind] = useState<FieldKind>("signature");
  const [boxSigner, setBoxSigner] = useState(signers[0]?.key ?? 0);
  const [boxLabel, setBoxLabel] = useState("");
  const [style, setStyle] = useState("paragraph");
  const [marks, setMarks] = useState({ bold: false, italic: false, bullets: false, numbers: false });
  const [odd, setOdd] = useState<string[]>([]); // characters the PDF cannot print (fix round 1, Minor 1)
  const [listNote, setListNote] = useState(""); // fix round 3 (N1): why a list command was undone
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [preview, setPreview] = useState<{ pdf: Uint8Array; fields: { signer_position: number; kind: string; page: number; x: number; y: number; w: number; h: number; prefill: string | null; label: string | null }[] } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<number[]>([]); // the signing boxes showing their settings
  const [announce, setSaid] = useState("");
  // the same words twice in a row are said twice (fix round 1, Minor 3): the region is emptied, then filled
  const setAnnounce = (words: string) => {
    setSaid("");
    setTimeout(() => setSaid(words), 60);
  };
  const toolbar = useRef<HTMLDivElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const menuId = useId();
  // a block or the logo changed since the last look: said to the editor (a render that changed nothing says nothing, nor does opening)
  const edited = useRef(onEdit);
  const seen = useRef({ items, logo });
  useEffect(() => {
    edited.current = onEdit;
  });
  useEffect(() => {
    if (seen.current.items === items && seen.current.logo === logo) return;
    seen.current = { items, logo };
    edited.current?.();
  }, [items, logo]);

  const position = (signerKey: number) => signers.findIndex((s) => s.key === signerKey) + 1;
  const signerWords = (signerKey: number) => {
    const at = position(signerKey);
    return at > 0 ? `signer ${at} (${signers[at - 1]!.role.trim() || "no role yet"})` : "a removed signer";
  };
  const boxWords = (item: Extract<Item, { type: "field" }>) => `${KIND_WORDS[item.kind]} box for ${signerWords(item.signer)}`;
  // the words printed under a box with no label (as composePdf prints them)
  const defaultCaption = (item: Extract<Item, { type: "field" }>) => {
    const role = signers[position(item.signer) - 1]?.role.trim() || `Signer ${position(item.signer)}`;
    return item.kind === "text" ? role : `${FIELD_WORDS[item.kind]}: ${role}`;
  };

  // where the cursor is, kept while the toolbar has focus
  useEffect(() => {
    let moved: [Node, number] | null = null; // the last place a caret was moved to out of a value (never twice in a row: no loop)
    const onSelection = () => {
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      for (const [section, root] of roots.current) {
        if (!root.contains(range.startContainer)) continue;
        const out = selection.isCollapsed ? outOfValue(range.startContainer, range.startOffset) : null;
        const again = out && moved && out[0] === moved[0] && out[1] === moved[1];
        moved = out;
        if (out && !again) return selection.collapse(out[0], out[1]); // selectionchange comes again, from there
        saved.current = { section, range: range.cloneRange() };
        // fix round 2 (R1): the style of the caret's own line, the innermost block (a line after a list sits inside the list's paragraph)
        const line = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest("h1, h2, h3, h4, h5, h6, p, li, div");
        const tag = line && line !== root && root.contains(line) ? line.tagName : "P";
        setStyle(tag === "H3" ? "heading" : tag === "H4" ? "subheading" : "paragraph");
        setMarks(currentMarks());
      }
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, []);

  // back into the section where the cursor was (or the first), with its selection, to run a command there
  function restore(): HTMLElement | null {
    let at = saved.current;
    // fix round 1 (I1): a caret placed just before a toolbar control was used, whose selectionchange has not come yet, counts too (the
    // section's focus had cleared the place kept from another section, so the command went to the first section)
    const live = document.getSelection();
    if (!at && live && live.rangeCount > 0) {
      const now = live.getRangeAt(0);
      for (const [section, root] of roots.current) if (root.contains(now.startContainer)) at = { section, range: now.cloneRange() };
    }
    const root = (at && roots.current.get(at.section)) ?? roots.current.values().next().value ?? null;
    if (!root) return null;
    root.focus();
    const selection = document.getSelection();
    if (at && root.contains(at.range.startContainer)) {
      selection?.removeAllRanges();
      selection?.addRange(at.range);
    }
    return root;
  }
  function command(name: string, value?: string) {
    const root = restore();
    if (!root) return;
    const values = root.querySelectorAll("[data-merge]").length;
    document.execCommand("defaultParagraphSeparator", false, "p");
    document.execCommand(name, false, value);
    // fix round 3 (N1): on lines that end with a value, Chromium's list commands delete the value and WebKit's can delete the line (on
    // and off); such a change is undone at once, and the note says what works (with words after the value the value is kept)
    const list = name === "insertUnorderedList" || name === "insertOrderedList";
    const lost = list && root.querySelectorAll("[data-merge]").length < values;
    if (lost) document.execCommand("undo");
    setListNote(lost ? "That would remove a value. Type a word or a full stop after the value, then try again." : "");
    setMarks(currentMarks());
  }

  function closeMenu() {
    const opener = menu;
    setMenu(null);
    // Task 92-11 (C74): the toolbar's one tab stop moves to the button that opened the panel, with the focus
    if (opener)
      requestAnimationFrame(() => {
        const button = document.getElementById(`${menuId}-${opener}-button`);
        if (button) rove(button);
      });
  }

  // Minor 1: the characters the PDF cannot print, from every section's text, as it is typed
  function checkCharacters() {
    setOdd(unprintable(Array.from(roots.current.values(), (root) => root.textContent ?? "").join("\n")));
  }

  function insertValue(merge: PrefillKey) {
    setMenu(null);
    const root = restore();
    if (!root) return;
    const selection = document.getSelection();
    let range = selection && selection.rangeCount > 0 && root.contains(selection.getRangeAt(0).startContainer) ? selection.getRangeAt(0) : null;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(root.lastElementChild ?? root);
      range.collapse(false);
    }
    range.deleteContents();
    const node = chip(merge);
    range.insertNode(node);
    // QF-5: a value never touches another one: a space between them. Nothing else is added (fix round 1, M2: a no-break space after it
    // showed as a stray space before what was typed there later); the caret lands right after it
    const value = (n: Node | null, side: "previousSibling" | "nextSibling") => {
      while (n instanceof Text && !n.data) n = n[side];
      return !!(n as HTMLElement | null)?.dataset?.merge;
    };
    if (value(node.previousSibling, "previousSibling")) node.before(" ");
    if (value(node.nextSibling, "nextSibling")) node.after(" ");
    range.setStartAfter(node);
    range.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(range);
    setAnnounce(`Inserted ${PLACEHOLDERS[merge]?.label ?? merge}. It is filled in from the record when you send it.`);
  }

  // Adds a box or a page break after the paragraph the cursor is in: the section is split there (the rest goes in a new section after it).
  function addItem(item: Item, words: string) {
    setMenu(null);
    const at = saved.current;
    const root = at ? roots.current.get(at.section) : undefined;
    const after: Item = { key: key(), type: "text", blocks: [] };
    if (at && root && root.contains(at.range.startContainer)) {
      // the lines after the caret's list or line move to a new section after the item (done here, once: never inside a state updater);
      // fix round 2 (R1): its own list or line, innermost first, else (words typed straight into the section) its top-level node
      let top: Node | null = blockAt(at.range.startContainer, root);
      if (!top) for (top = at.range.startContainer; top && top.parentNode !== root; ) top = top.parentNode;
      const rest = document.createRange();
      if (top) rest.setStartAfter(top);
      else rest.setStart(root, 0);
      rest.setEnd(root, root.childNodes.length);
      const holder = document.createElement("div");
      holder.append(rest.extractContents());
      if (after.type === "text") after.blocks = read(holder);
      if (!root.firstChild) draw(root, []);
      setItems((list) => {
        const index = list.findIndex((i) => i.key === at.section);
        return [...list.slice(0, index + 1), item, after, ...list.slice(index + 1)];
      });
    } else setItems((list) => [...list, item, after]);
    saved.current = null;
    setAnnounce(`Added ${words}.`);
    requestAnimationFrame(() => document.getElementById(`witem-${item.key}`)?.focus());
  }

  function move(index: number, by: -1 | 1) {
    const item = items[index]!;
    setItems((list) => {
      const next = [...list];
      [next[index], next[index + by]] = [next[index + by]!, next[index]!];
      return next;
    });
    setAnnounce(`Moved ${item.type === "field" ? boxWords(item) : "the page break"} ${by < 0 ? "up" : "down"}.`);
    requestAnimationFrame(() => document.getElementById(`witem-${item.key}`)?.focus());
  }
  function remove(index: number) {
    const item = items[index]!;
    setItems((list) => list.filter((i) => i.key !== item.key));
    setAnnounce(`Removed ${item.type === "field" ? boxWords(item) : "the page break"}.`);
    requestAnimationFrame(() => toolbar.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus());
  }
  const change = (itemKey: number, values: Partial<Extract<Item, { type: "field" }>>) =>
    setItems((list) => list.map((i) => (i.key === itemKey && i.type === "field" ? { ...i, ...values } : i)));

  // ---------------------------------------------------------------- what is kept

  function content(): { content: WrittenDocument; logo: string | null } | { error: string } {
    const blocks: unknown[] = [];
    for (const item of items) {
      if (item.type === "text") {
        const root = roots.current.get(item.key);
        if (root) blocks.push(...read(root));
      } else if (item.type === "break") blocks.push({ type: "page_break" });
      else {
        const signer = position(item.signer);
        if (signer === 0) return { error: "Choose who fills each signing box" };
        blocks.push({ type: "field", kind: item.kind, signer, label: item.label.trim() || null, required: item.kind === "text" ? item.required : true });
      }
    }
    const checked = writtenSchema.safeParse({ blocks });
    if (!checked.success) return { error: checked.error.issues[0]?.message ?? "Check the document" };
    return { content: checked.data, logo };
  }

  async function showPreview() {
    setTab("preview");
    setPreviewError(null);
    const made = content();
    if ("error" in made) return setPreviewError(made.error);
    setBusy(true);
    try {
      const shown = await previewWrittenDocument({ client_id: clientId, title: title().trim() || "Document", roles: signers.map((s) => s.role.trim() || "Signer"), content: made.content, logo: made.logo });
      if (!shown.ok) return setPreviewError(Object.values(shown.fieldErrors ?? {})[0] ?? shown.error);
      setPreview({ pdf: Uint8Array.from(atob(shown.data.pdf), (c) => c.charCodeAt(0)), fields: shown.data.fields });
    } catch {
      setPreviewError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onLogo(file: File | undefined) {
    if (!file) return;
    setLogoError(null);
    const made = await logoPng(file);
    if ("error" in made) return setLogoError(made.error);
    setLogo(made.png);
    setAnnounce("Added the logo at the top of page 1.");
  }

  // the toolbar is one tab stop; Left and Right (Home, End) move inside it
  function onToolbarKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const controls = Array.from(toolbar.current?.querySelectorAll<HTMLElement>("[data-tool]") ?? []);
    const at = controls.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const to = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1 : (at + (event.key === "ArrowRight" ? 1 : -1) + controls.length) % controls.length;
    rove(controls[to]!);
  }
  // the toolbar keeps one tab stop: `to` takes it, and the focus
  function rove(to: HTMLElement) {
    toolbar.current?.querySelectorAll<HTMLElement>("[data-tool]").forEach((c) => c.setAttribute("tabindex", c === to ? "0" : "-1"));
    to.focus();
  }
  const tool = (first = false) => ({ "data-tool": true, tabIndex: first ? 0 : -1, onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() });

  // fix round 1 (M4): the missing-box message's button takes the person to Add a signing box
  useImperativeHandle(api, () => ({
    read: content,
    goToBoxes: () => {
      const button = document.getElementById(`${menuId}-box-button`);
      if (button) rove(button);
    },
  }));

  // QF-5: a click on the page but not on its text (above it, below it, between boxes) puts the caret in the nearest part, at its start when
  // the click is above it, else at its end
  function onPage(event: MouseEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    let nearest: [HTMLElement, number, boolean] | null = null;
    for (const item of items) {
      const root = item.type === "text" ? roots.current.get(item.key) : undefined;
      if (!root) continue;
      const box = root.getBoundingClientRect();
      const away = event.clientY < box.top ? box.top - event.clientY : Math.max(0, event.clientY - box.bottom);
      if (!nearest || away < nearest[1]) nearest = [root, away, event.clientY < box.top];
    }
    if (!nearest) return;
    event.preventDefault();
    nearest[0].focus();
    document.getSelection()?.collapse(...edgeOf(nearest[0], nearest[2]));
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault(); // plain text only: pasted styles, links and scripts never reach the page
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
    checkCharacters();
  }

  const TB = "inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground";
  const sections = new Map(items.filter((i) => i.type === "text").map((i, n) => [i.key, n + 1]));

  return (
    <section aria-labelledby="writer-title" hidden={hidden} className="card flex min-w-0 flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="writer-title" className="section-title">
          The document
        </h2>
        <div
          role="tablist"
          aria-label="Write or preview"
          className="inline-flex gap-0.5 rounded-md bg-secondary p-0.5"
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "write" : event.key === "End" ? "preview" : tab === "write" ? "preview" : "write";
            if (next === "preview") void showPreview();
            else setTab("write");
            requestAnimationFrame(() => document.getElementById(`writer-tab-${next}`)?.focus());
          }}
        >
          {(
            [
              ["write", "Write", PenLine],
              ["preview", "Preview pages", Eye],
            ] as const
          ).map(([value, words, Icon]) => (
            <button
              key={value}
              type="button"
              role="tab"
              id={`writer-tab-${value}`}
              aria-selected={tab === value}
              tabIndex={tab === value ? 0 : -1}
              aria-controls={`writer-panel-${value}`}
              onClick={() => (value === "preview" ? void showPreview() : setTab("write"))}
              className="inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm font-medium text-muted-foreground aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-sm"
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {words}
            </button>
          ))}
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      {/* Task 92-11 (C75): always there, so a screen reader hears the note when it appears or changes (hidden while empty) */}
      <p role="status" aria-live="polite" className={odd.length > 0 ? "rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning" : "sr-only"}>
        {odd.length > 0 ? `These print as ? in the PDF: ${odd.slice(0, 12).join(" ")}${odd.length > 12 ? " …" : ""}` : ""}
      </p>

      <div id="writer-panel-write" role="tabpanel" aria-labelledby="writer-tab-write" hidden={tab !== "write"} className="flex min-w-0 flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Type as in any editor. Values from the record (shaded, like Contact first name) are filled in for each person you send it to. Each signer needs a
          signature box.
        </p>
        <div className="rounded-lg border bg-surface-2 px-2 pb-4 sm:px-6 sm:pb-8">
          {/* fix round 4 (T1): the toolbar, the note and both panels stick together, so a note or a panel opens in sight however far down
              the caret is (in the page's flow under the sticking toolbar they opened far above the screen). The order is unchanged. */}
          <div className="sticky top-14 z-10 -mx-2 mb-4 rounded-t-lg bg-surface-2/95 backdrop-blur sm:-mx-6 md:top-16">
          <div
            ref={toolbar}
            role="toolbar"
            aria-label="Writing tools"
            onKeyDown={onToolbarKey}
            className="flex flex-wrap items-center gap-1 rounded-t-lg border-b p-1.5"
          >
            <label className="sr-only" htmlFor="writer-style">
              Text style
            </label>
            <select
              id="writer-style"
              {...tool(true)}
              onMouseDown={undefined}
              value={style}
              onChange={(event) => {
                setStyle(event.target.value);
                command("formatBlock", STYLES.find(([v]) => v === event.target.value)?.[2] ?? "p");
              }}
              className="h-9 rounded-md border border-input bg-card px-2 text-sm"
            >
              {STYLES.map(([value, words]) => (
                <option key={value} value={value}>
                  {words}
                </option>
              ))}
            </select>
            <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-border sm:block" />
            <button type="button" {...tool()} aria-pressed={marks.bold} aria-label="Bold" onClick={() => command("bold")} className={TB}>
              <Bold aria-hidden="true" className="size-4" />
            </button>
            <button type="button" {...tool()} aria-pressed={marks.italic} aria-label="Italic" onClick={() => command("italic")} className={TB}>
              <Italic aria-hidden="true" className="size-4" />
            </button>
            <button type="button" {...tool()} aria-pressed={marks.bullets} aria-label="Bulleted list" onClick={() => command("insertUnorderedList")} className={TB}>
              <List aria-hidden="true" className="size-4" />
            </button>
            <button type="button" {...tool()} aria-pressed={marks.numbers} aria-label="Numbered list" onClick={() => command("insertOrderedList")} className={TB}>
              <ListOrdered aria-hidden="true" className="size-4" />
            </button>
            <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-border sm:block" />
            <button type="button" {...tool()} id={`${menuId}-value-button`} aria-expanded={menu === "value"} aria-controls={`${menuId}-value`} onClick={() => setMenu(menu === "value" ? null : "value")} className={TB}>
              <Braces aria-hidden="true" className="size-4" />
              Insert a value
            </button>
            <button type="button" {...tool()} id={`${menuId}-box-button`} aria-expanded={menu === "box"} aria-controls={`${menuId}-box`} onClick={() => setMenu(menu === "box" ? null : "box")} className={TB}>
              <Signature aria-hidden="true" className="size-4" />
              Add a signing box
            </button>
            <button type="button" {...tool()} onClick={() => addItem({ key: key(), type: "break" }, "a page break")} className={TB}>
              <SeparatorHorizontal aria-hidden="true" className="size-4" />
              Page break
            </button>
            <button type="button" {...tool()} onClick={() => logoInput.current?.click()} className={TB}>
              <ImageIcon aria-hidden="true" className="size-4" />
              {logo ? "Change logo" : "Logo"}
            </button>
            <input ref={logoInput} type="file" accept="image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-label="Choose a logo" onChange={(event) => void onLogo(event.target.files?.[0])} />
          </div>
          <div className="px-2 sm:px-6">
          {/* fix round 3 (N1): under the toolbar, where the list button was pressed; always there, so it is read when it appears */}
          <p role="status" aria-live="polite" className={listNote ? "mx-auto mt-3 max-w-[44rem] rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning" : "sr-only"}>
            {listNote}
          </p>

          {menu === "value" && (
            <div id={`${menuId}-value`} role="group" aria-label="Insert a value" className="mx-auto mt-3 flex max-h-[60dvh] max-w-[44rem] flex-col overflow-y-auto gap-2 rounded-lg border bg-card p-3 shadow-md" onKeyDown={(event) => event.key === "Escape" && closeMenu()}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {GROUPS.map(([group, keys]) => (
                  <div key={group} role="group" aria-label={group} className="flex flex-col gap-1">
                    <p className="px-2 text-xs font-semibold text-muted-foreground">{group}</p>
                    {keys.map((k) => (
                      <button key={k} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insertValue(k)} className="flex min-h-9 items-center rounded-md px-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                        {SHORT[k]}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
              <p className="border-t pt-2 text-xs text-muted-foreground">Filled in for each person when you send it. Never an SSN, an EIN, a card or anything in the vault.</p>
            </div>
          )}
          {menu === "box" && (
            <div id={`${menuId}-box`} role="group" aria-label="Add a signing box" className="mx-auto mt-3 flex max-h-[60dvh] max-w-[44rem] flex-col overflow-y-auto gap-3 rounded-lg border bg-card p-3 shadow-md" onKeyDown={(event) => event.key === "Escape" && closeMenu()}>
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1 text-sm font-medium">Kind of box</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {WRITE_FIELD_KINDS.map((kind) => (
                    <label key={kind} className="flex min-h-10 items-center gap-2 rounded-md border px-2.5 text-sm font-medium has-checked:border-primary has-checked:ring-1 has-checked:ring-primary">
                      <input type="radio" name="writer-box-kind" className="size-4" checked={boxKind === kind} onChange={() => setBoxKind(kind)} />
                      {KIND_WORDS[kind]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectField label="Who fills it" id="writer-box-signer" value={boxSigner} onChange={(event) => setBoxSigner(Number(event.target.value))}>
                  {signers.map((s, i) => (
                    <option key={s.key} value={s.key}>{`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}</option>
                  ))}
                </SelectField>
                <TextField label="Label under it (optional)" id="writer-box-label" maxLength={80} autoComplete="off" value={boxLabel} onChange={(event) => setBoxLabel(event.target.value)} />
              </div>
              <div>
                <Button
                  type="button"
                  onClick={() => {
                    const item: Item = { key: key(), type: "field", kind: boxKind, signer: boxSigner, label: boxLabel, required: true };
                    setEditing((open) => [...open, item.key]);
                    addItem(item, boxWords(item));
                    setBoxLabel("");
                  }}
                >
                  Add it after this paragraph
                </Button>
              </div>
            </div>
          )}
          </div>
          </div>

          {/* QF-5: the preview's page (44rem, 72 of 612 points of margin), at least a Letter page tall; its margins are part of the text */}
          <div id="writer-page" className="@container mx-auto w-full max-w-[44rem] rounded-sm bg-white text-[0.9375rem] leading-relaxed text-neutral-900 shadow-md">
            <div onMouseDown={onPage} className="flex min-h-[129.4118cqw] flex-col p-[11.7647cqw]">
            {logo && (
              <div className="mb-6 flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- a PNG made in this browser, as a data address */}
                <img src={`data:image/png;base64,${logo}`} alt="Your logo" className="max-h-14 max-w-56 object-contain" />
                <Button type="button" variant="outline" size="sm" onClick={() => (setLogo(null), setAnnounce("Removed the logo."))}>
                  Remove logo
                </Button>
              </div>
            )}
            <FormError id="writer-logo-error" message={logoError} />
            {items.map((item, index) => {
              if (item.type === "text") {
                return (
                  <Section
                    key={item.key}
                    id={item.key}
                    blocks={item.blocks}
                    roots={roots}
                    label={`Document text, part ${sections.get(item.key)}`}
                    onFocus={() => {
                      if (!saved.current || saved.current.section !== item.key) saved.current = null;
                    }}
                    onPaste={onPaste}
                    onInput={() => {
                      checkCharacters();
                      setListNote("");
                    }}
                    last={index === items.length - 1}
                  />
                );
              }
              const moves = (
                <div className="flex gap-0.5">
                  <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={index === items.length - 1} onClick={() => move(index, 1)}>
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove" onClick={() => remove(index)}>
                    <Trash aria-hidden="true" />
                  </Button>
                </div>
              );
              if (item.type === "break") {
                return (
                  <div key={item.key} id={`witem-${item.key}`} tabIndex={-1} role="group" aria-label="Page break" className="my-6 flex items-center gap-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase outline-ring focus-visible:outline-2">
                    <span aria-hidden="true" className="flex-1 border-t-2 border-dashed border-input" />
                    Page break
                    <span aria-hidden="true" className="flex-1 border-t-2 border-dashed border-input" />
                    {moves}
                  </div>
                );
              }
              const colour = COLOURS[(position(item.signer) - 1 + COLOURS.length) % COLOURS.length];
              return (
                <div
                  key={item.key}
                  id={`witem-${item.key}`}
                  tabIndex={-1}
                  role="group"
                  aria-label={boxWords(item)}
                  className="my-5 flex flex-col gap-3 rounded-lg border-2 border-dashed p-3 outline-ring focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{ borderColor: colour, backgroundColor: `color-mix(in oklch, ${colour} 6%, white)` }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <p className="text-sm font-semibold" style={{ color: colour }}>
                        {`${KIND_WORDS[item.kind]} · ${position(item.signer) > 0 ? `Signer ${position(item.signer)} (${signers[position(item.signer) - 1]!.role.trim() || "no role yet"})` : "Choose who fills it"}`}
                      </p>
                      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        {item.kind === "date_signed" ? "Filled in when they sign. " : ""}
                        {`Says under it: ${item.label.trim() || defaultCaption(item)}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-expanded={editing.includes(item.key)}
                        aria-controls={`wbox-edit-${item.key}`}
                        onClick={() => setEditing((open) => (open.includes(item.key) ? open.filter((k) => k !== item.key) : [...open, item.key]))}
                      >
                        {editing.includes(item.key) ? "Done" : "Edit"}
                        <span className="sr-only">{`: ${boxWords(item)}`}</span>
                      </Button>
                      {moves}
                    </div>
                  </div>
                  <div id={`wbox-edit-${item.key}`} hidden={!editing.includes(item.key)} className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField label="Who fills it" id={`wbox-signer-${item.key}`} value={position(item.signer) > 0 ? item.signer : ""} onChange={(event) => change(item.key, { signer: Number(event.target.value) })}>
                      {position(item.signer) === 0 && <option value="">Choose who fills it</option>}
                      {signers.map((s, i) => (
                        <option key={s.key} value={s.key}>{`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}</option>
                      ))}
                    </SelectField>
                    <TextField label="Label under it (optional)" id={`wbox-label-${item.key}`} maxLength={80} autoComplete="off" value={item.label} onChange={(event) => change(item.key, { label: event.target.value })} hint={item.label ? undefined : `Left empty, it says "${defaultCaption(item)}".`} />
                  </div>
                  {item.kind === "text" && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-5" checked={item.required} onChange={(event) => change(item.key, { required: event.target.checked })} />
                      They must fill it in
                    </label>
                  )}
                  </div>
                  {item.kind !== "date_signed" && <span aria-hidden="true" className="block h-6 w-64 max-w-full border-b border-neutral-700" />}
                </div>
              );
            })}
            </div>
          </div>
        </div>
      </div>

      <div id="writer-panel-preview" role="tabpanel" aria-labelledby="writer-tab-preview" hidden={tab !== "preview"} className="flex min-w-0 flex-col gap-3">
        <FormError id="writer-preview-error" message={previewError} />
        {busy && <p className="meta">Making the pages…</p>}
        {preview && !busy && !previewError && (
          <>
            <p role="status" className="text-sm text-muted-foreground">
              This is the PDF your signers get. The boxes show where each one signs and where values are filled in.
              <span className="sm:hidden"> To read the pages, turn your phone sideways or use a computer.</span>
            </p>
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground" aria-label="What the boxes mean">
              {signers.map((s, i) => (
                <li key={s.key} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-3 w-4 rounded-[3px] border-2" style={{ borderColor: COLOURS[i % COLOURS.length] }} />
                  {`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}
                </li>
              ))}
              <li className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="h-3 w-4 rounded-[3px] border-2 border-dashed border-brand" />
                Filled in from the record
              </li>
            </ul>
            <div className="mx-auto w-full max-w-[44rem]">
              <PdfPages
                src={preview.pdf}
                overlay={(page) =>
                  preview.fields
                    .filter((f) => f.page === page)
                    .map((f, i) => (
                      <span
                        key={i}
                        className={`absolute overflow-hidden rounded-sm border-2 px-0.5 text-[0.625rem] leading-4 font-semibold ${f.prefill ? "border-dashed border-brand bg-brand-soft/60 text-brand-strong" : ""}`}
                        style={{
                          left: `${f.x * 100}%`,
                          top: `${f.y * 100}%`,
                          width: `${f.w * 100}%`,
                          height: `${f.h * 100}%`,
                          ...(!f.prefill && { borderColor: COLOURS[(f.signer_position - 1) % COLOURS.length], color: COLOURS[(f.signer_position - 1) % COLOURS.length], backgroundColor: "rgb(255 255 255 / 0.6)" }),
                        }}
                      >
                        {f.prefill ? SHORT[f.prefill as PrefillKey] : `${KIND_WORDS[f.kind as FieldKind]} · ${f.signer_position}`}
                      </span>
                    ))
                }
              />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

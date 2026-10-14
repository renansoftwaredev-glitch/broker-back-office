"use client";

import { UserRoundPlus } from "lucide-react";
import { createContext, Fragment, type RefObject, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { control } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { insertValue, previewText, readValueNodes, type ValueNode, valueParts, valuePieces } from "@/lib/automation/flow";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";

// A step's text with values in it (Task 95h, direction §2.3): every value is stored as {{key}} (the stored format does not change), one
// Personalize menu puts a value in where the caret is, and a message gets a preview with sample values. A message (a field of several
// lines) is the chip editor below, which shows each value as a chip while it is typed (EN203); a one-line field stays a native input with
// its values read back as chips under it. Only the values the registry offers are in the menu (EN42).

/** Where a menu in the side panel opens: inside the panel when it is a modal sheet (a <dialog> sits above everything else and makes the
 *  rest of the page inert), else in the page (undefined). */
export const PanelMenuContainer = createContext<RefObject<HTMLElement | null> | undefined>(undefined);

/** A text with its values as brass chips: on a step's card and under a field. */
export function ValueText({ text }: { text: string }) {
  return valueParts(text).map((part, i) =>
    "key" in part ? (
      <span key={i} className="value-chip">
        {part.label}
      </span>
    ) : (
      <Fragment key={i}>{part.text}</Fragment>
    ),
  );
}

// ---------------------------------------------------------------- the message editor (EN203)
// A message field that shows each value as a chip while it is typed ("First name", never {{…}}), and stores exactly the text the native
// field stored: {{key}} for a value (flow.ts readValueNodes / valuePieces, unit-tested both ways). It is a contenteditable textbox (role
// textbox, multiline, named by its label), so a screen reader reads the chips' words in the sentence ("Hi First name, welcome"). The
// browser's own editing does the typing, the arrows and Backspace (a chip goes as one); this code only keeps the text plain: Enter is a
// line break (an Android Enter too), a paste is plain text put in through the stored text (blank lines kept), dragging text is refused,
// formatting keys do nothing, a copy carries the stored form so a paste here gives chips back,
// and a value typed in full ({{contact.first_name}}) becomes a chip. ponytail: undo after a chip is put in is the browser's own (it may
// skip that step); a custom undo stack waits until owners ask for it.

type Composer = { put(key: string): void };

const drawChip = (value: string, label: string) => {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.className = "value-chip";
  chip.dataset.value = value;
  chip.textContent = label;
  return chip;
};

// The text as nodes: words, chips and <br>; a last line break gets one more <br>, or the browser would not show the empty line.
function draw(root: HTMLElement, text: string) {
  const pieces = valuePieces(text);
  const nodes: Node[] = pieces.map((p) => ("br" in p ? document.createElement("br") : "value" in p ? drawChip(p.value, p.label) : document.createTextNode(p.text)));
  if (pieces.at(-1) && "br" in pieces.at(-1)!) nodes.push(document.createElement("br"));
  root.replaceChildren(...nodes);
}

// What a copy or a cut puts on the clipboard, in the stored form. The field's last <br> only holds an empty last line open (the filler
// rule), so it is left out only when the selection reaches the end of the field; a whole line cut or copied elsewhere keeps its line
// break, as a native field does (95-3 re-review).
function clipped(root: HTMLElement, range: Range): string {
  const all = document.createRange();
  all.selectNodeContents(root);
  const toEnd = range.compareBoundaryPoints(Range.END_TO_END, all) >= 0;
  return readValueNodes(range.cloneContents() as unknown as ValueNode, { filler: toEnd });
}

// Where the caret is, counted in the stored text (a chip counts as its {{…}}).
function caretIn(root: HTMLElement): [number, number] | null {
  const selection = document.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const upTo = (node: Node, offset: number) => {
    const before = document.createRange();
    before.setStart(root, 0);
    before.setEnd(node, offset);
    return readValueNodes(before.cloneContents() as unknown as ValueNode, { filler: false }).length;
  };
  return [upTo(range.startContainer, range.startOffset), upTo(range.endContainer, range.endOffset)];
}

// Puts the caret `at` a place in the stored text, in an editor just drawn (its nodes are words, chips and <br> in a row).
function placeCaret(root: HTMLElement, at: number) {
  let left = at;
  const range = document.createRange();
  range.setStart(root, root.childNodes.length);
  const kids = Array.from(root.childNodes);
  for (let i = 0; i < kids.length; i++) {
    const node = kids[i]!;
    const size = node.nodeType === 3 ? (node.textContent ?? "").length : node.nodeName === "BR" ? 1 : ((node as HTMLElement).dataset.value ?? "").length;
    if (node.nodeType === 3 && left <= size) {
      range.setStart(node, left);
      break;
    }
    if (left <= 0) {
      range.setStart(root, i);
      break;
    }
    left -= size;
  }
  range.collapse(true);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function ValueComposer({
  id, labelId, describedBy, value, onChange, handle,
}: {
  id: string;
  labelId: string;
  describedBy?: string;
  value: string;
  onChange: (value: string) => void;
  handle: RefObject<Composer | null>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null); // the text the editor's nodes hold
  const caret = useRef<[number, number] | null>(null); // where the caret was when the field was left (Personalize's menu takes focus)

  // a value from outside (the panel opened, a restore): drawn again; the editor's own edits are already on screen
  useLayoutEffect(() => {
    if (root.current && value !== shown.current) {
      draw(root.current, value);
      shown.current = value;
    }
  }, [value]);

  const emit = () => {
    const el = root.current;
    if (!el) return;
    const text = readValueNodes(el as unknown as ValueNode);
    if (text === shown.current) return;
    shown.current = text;
    onChange(text);
  };
  // the stored text with `next` in place of the selection, drawn again with the caret at `to`
  const replace = (text: string, to: number) => {
    const el = root.current;
    if (!el) return;
    draw(el, text);
    shown.current = text;
    onChange(text);
    el.focus();
    placeCaret(el, to);
  };

  // words put in place of the selection through the stored text, then drawn again: what is on screen is exactly what is saved, blank
  // lines included (review I1; a browser's own insertText draws a pasted line break as a <div> line)
  const splice = (words: string) => {
    const el = root.current;
    if (!el) return;
    const text = readValueNodes(el as unknown as ValueNode);
    const [start, end] = caretIn(el) ?? [text.length, text.length];
    replace(text.slice(0, start) + words + text.slice(end), start + words.length);
  };

  useImperativeHandle(handle, () => ({
    put(key) {
      const [start, end] = caret.current ?? [shown.current?.length ?? 0, shown.current?.length ?? 0];
      const next = insertValue(shown.current ?? "", start, end, key);
      // once the menu has closed and handed focus back, so the caret lands after the value
      requestAnimationFrame(() => replace(next.text, next.caret));
    },
  }));

  // formatting (Ctrl+B and the like) has no place in a message; dragging text in or within it is refused (a move would first delete the
  // words, review m6); a new paragraph (an Android keyboard's Enter, no keydown) is a line break put in through the stored text (I1).
  // Attached again on every render, so it calls this render's splice (and through it the latest onChange).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const before = (event: InputEvent) => {
      if (event.inputType.startsWith("format") || event.inputType === "insertFromDrop" || event.inputType === "deleteByDrag") event.preventDefault();
      else if (event.inputType === "insertParagraph" && !event.isComposing) {
        event.preventDefault();
        splice("\n");
      }
    };
    el.addEventListener("beforeinput", before);
    return () => el.removeEventListener("beforeinput", before);
  });

  return (
    <div
      ref={root}
      id={id}
      role="textbox"
      aria-multiline="true"
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      tabIndex={0}
      data-value={value}
      className={`value-composer min-h-24 py-2 leading-[1.625rem] ${control}`}
      onInput={(event) => {
        const el = root.current;
        // a value typed in full becomes a chip (never while a word is being composed with an input method)
        if (el && !(event.nativeEvent as InputEvent).isComposing && Array.from(el.childNodes).some((n) => n.nodeType === 3 && /\{\{[^{}]*\}\}/.test(n.textContent ?? ""))) {
          const at = caretIn(el);
          const text = readValueNodes(el as unknown as ValueNode);
          return replace(text, at ? at[0] : text.length);
        }
        emit();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        document.execCommand("insertLineBreak");
      }}
      onPaste={(event) => {
        event.preventDefault();
        // a pasted value ({{…}}) is a chip once drawn
        splice(event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n"));
      }}
      onDragStart={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
      onCopy={(event) => {
        const el = root.current;
        const selection = document.getSelection();
        if (!el || !selection?.rangeCount || selection.isCollapsed) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", clipped(el, selection.getRangeAt(0)));
      }}
      onCut={(event) => {
        const el = root.current;
        const selection = document.getSelection();
        if (!el || !selection?.rangeCount || selection.isCollapsed) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", clipped(el, selection.getRangeAt(0)));
        document.execCommand("delete");
      }}
      onBlur={() => {
        if (root.current) caret.current = caretIn(root.current);
      }}
    />
  );
}

export function TextWithValues({
  id, label, hint, value, multiline, preview, sample, onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  multiline: boolean;
  preview: "text" | "email" | null; // a message: a text bubble or an email's lines, with the sample's values
  sample: Record<string, string>;
  onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const menuContainer = useContext(PanelMenuContainer);
  // the caret when the field was left (for the menu): focus is in the menu by the time a value is chosen. Never in the field: at the end.
  const caret = useRef<[number, number] | null>(null);
  const keep = () => {
    const el = field.current;
    if (el) caret.current = [el.selectionStart ?? value.length, el.selectionEnd ?? value.length];
  };
  const composer = useRef<Composer>(null);
  const put = (key: string) => {
    if (multiline) return composer.current?.put(key);
    const [start, end] = caret.current ?? [value.length, value.length];
    const next = insertValue(value, start, end, key);
    onChange(next.text);
    // back in the field, after the value (once the new text is on the page)
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const hasValues = /\{\{[^{}]*\}\}/.test(value);
  const props = {
    ref: field,
    id,
    name: id,
    value,
    autoComplete: "off",
    "aria-describedby": hint ? `${id}-hint` : undefined,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    onBlur: keep,
  };
  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1.5">
      {/* the message editor is a textbox, not a native field: its label names it (aria-labelledby) and a click on it focuses it */}
      <label id={`${id}-label`} htmlFor={id} className="w-fit text-sm font-medium" onClick={() => multiline && document.getElementById(id)?.focus()}>
        {label}
      </label>
      {multiline ? (
        <ValueComposer id={id} labelId={`${id}-label`} describedBy={hint ? `${id}-hint` : undefined} value={value} onChange={onChange} handle={composer} />
      ) : (
        <input {...props} className={`h-9 ${control}`} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({ variant: "outline", size: "sm" })}>
            <UserRoundPlus aria-hidden="true" />
            Personalize<span className="sr-only">: put a value in {label}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" container={menuContainer} className="w-64 max-w-(--available-width)">
            {Object.entries(PLACEHOLDERS).map(([key, { label: words }]) => (
              <DropdownMenuItem key={key} onClick={() => put(key)}>
                {words}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {multiline && <span className="meta tabular-nums">{value.length === 1 ? "1 character" : `${value.length.toLocaleString("en-US")} characters`}</span>}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {preview && value.trim() !== "" ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">Preview with sample values</p>
          <div className="rounded-lg bg-surface-2 p-3">
            <p className={`text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere] ${preview === "text" ? "w-fit max-w-[85%] rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2.5" : ""}`}>
              {previewText(value, sample)}
            </p>
          </div>
        </div>
      ) : (
        hasValues && !multiline && (
          <p className="text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
            Reads: <ValueText text={value} />
          </p>
        )
      )}
    </div>
  );
}

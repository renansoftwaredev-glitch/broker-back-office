"use client";

import { UserRoundPlus } from "lucide-react";
import { createContext, Fragment, type RefObject, useContext, useRef } from "react";
import { control } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { insertValue, previewText, valueParts } from "@/lib/automation/flow";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";

// A step's text with values in it (Task 95h, direction §2.3): a native field that keeps every value as {{key}} (the stored format does not
// change), one Personalize menu that puts a value in where the caret is, the values read back as chips under it, and for a message a
// preview with sample values. Only the values the registry offers are in the menu (EN42).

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
  const put = (key: string) => {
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
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {multiline ? <textarea {...props} className={`min-h-24 py-2 leading-[1.375rem] ${control}`} /> : <input {...props} className={`h-9 ${control}`} />}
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
        hasValues && (
          <p className="text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
            Reads: <ValueText text={value} />
          </p>
        )
      )}
    </div>
  );
}

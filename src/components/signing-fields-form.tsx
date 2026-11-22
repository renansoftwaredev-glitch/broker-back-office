"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { PdfPages } from "@/components/pdf-pages";
import { FIELD_WORDS, type FieldKind, fieldName, initialsOf } from "@/lib/signing/fields";

// The signer's own fields on the signer page (engine Task 85b): a plain list in reading order, inside the sign form, so signing without
// JavaScript still carries them (field-<id>; an unticked box is left out). What the signing fills itself (signature, initials, name, date)
// is listed in words. Fix round 1 (I1): every field that already holds a value (one an earlier signer filled, or one filled in from the
// record) is shown before signing, read-only, in words and on the pages. On screens 768 px and wider, the pages are drawn beside the list with
// the signer's boxes marked and the values filled so far (pdf.js in the browser only); a narrower screen has "Open the document".

export type SignerField = {
  id: number;
  kind: FieldKind;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
  label: string | null;
  prefill: string | null;
  value: string | null;
  options?: string[] | null; // Task ES-2a (item 10): a dropdown's or a radio group's
};
/** A field that already holds a value, in words: "Filled by signer 1 (Client): Company name, page 1: Acme" (fix round 1, I1). */
export type FilledField = { id: number; page: number; x: number; y: number; w: number; h: number; words: string; value: string };

const BY_SIGNING: Partial<Record<FieldKind, string>> = {
  signature: "your signature goes here when you sign",
  initials: "your initials go here when you sign",
  name: "your name goes here when you sign",
  date_signed: "today's date goes here when you sign",
};
const MASKED = "Numbers that look like a card or Social Security number are kept masked.";

/** The fields as form inputs, in the order given (the page sorts them: page, top to bottom, left to right). Values from the record are listed apart. */
export function SignerFields({ fields }: { fields: SignerField[] }) {
  const own = fields.filter((f) => !f.prefill);
  if (own.length === 0) return null;
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-sm font-medium">Your fields, in page order</legend>
      <ol className="flex flex-col gap-3">
        {own.map((f) => {
          const name = fieldName(f);
          const id = `field-${f.id}`;
          if (f.kind === "text") {
            return (
              <li key={f.id} className="flex flex-col gap-1">
                <label htmlFor={id} className="text-sm font-medium">
                  {f.required ? name : `${name} (optional)`}
                </label>
                <input
                  id={id}
                  name={id}
                  required={f.required}
                  maxLength={500}
                  defaultValue={f.value ?? ""}
                  autoComplete="off"
                  aria-describedby={`${id}-hint`}
                  className="min-h-11 rounded-md border border-border bg-card px-3 text-base"
                />
                <p id={`${id}-hint`} className="meta">
                  {MASKED}
                </p>
              </li>
            );
          }
          // Task ES-2a (item 10): a number (the phone's number pad, any decimal), a native list, a group of radio buttons; all post without
          // JavaScript, and the server checks each again (NUMBER, CHOICE)
          if (f.kind === "number") {
            return (
              <li key={f.id} className="flex flex-col gap-1">
                <label htmlFor={id} className="text-sm font-medium">
                  {f.required ? name : `${name} (optional)`}
                </label>
                <input
                  id={id}
                  name={id}
                  inputMode="decimal"
                  required={f.required}
                  maxLength={17}
                  pattern="-?[0-9]+(\.[0-9]+)?"
                  defaultValue={f.value ?? ""}
                  autoComplete="off"
                  aria-describedby={`${id}-hint`}
                  className="min-h-11 rounded-md border border-border bg-card px-3 text-base"
                />
                <p id={`${id}-hint`} className="meta">
                  A number such as 1250 or 12.5, with no commas or spaces.
                </p>
              </li>
            );
          }
          if (f.kind === "dropdown") {
            return (
              <li key={f.id} className="flex flex-col gap-1">
                <label htmlFor={id} className="text-sm font-medium">
                  {f.required ? name : `${name} (optional)`}
                </label>
                <select id={id} name={id} required={f.required} defaultValue={f.value ?? ""} className="min-h-11 rounded-md border border-border bg-card px-3 text-base">
                  <option value="">Choose one</option>
                  {(f.options ?? []).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </li>
            );
          }
          if (f.kind === "radio") {
            return (
              <li key={f.id}>
                <fieldset className="flex min-w-0 flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">{f.required ? name : `${name} (optional)`}</legend>
                  {(f.options ?? []).map((option, i) => (
                    <label key={option} className="flex min-h-6 items-start gap-3 text-sm">
                      <input type="radio" name={id} value={option} required={f.required && i === 0} defaultChecked={f.value === option} className="mt-0.5 size-6 shrink-0" />
                      <span>{option}</span>
                    </label>
                  ))}
                </fieldset>
              </li>
            );
          }
          if (f.kind === "checkbox") {
            return (
              <li key={f.id}>
                <label className="flex items-start gap-3 text-sm font-medium">
                  <input type="checkbox" name={id} required={f.required} defaultChecked={f.value === "yes"} className="mt-0.5 size-6 shrink-0" />
                  <span>{f.required ? `${name} (tick to agree)` : `${name} (optional)`}</span>
                </label>
              </li>
            );
          }
          return (
            <li key={f.id} className="text-sm">
              {`${name}: ${BY_SIGNING[f.kind] ?? FIELD_WORDS[f.kind]}`}
            </li>
          );
        })}
      </ol>
    </fieldset>
  );
}

/** What is already filled in on the document (I1), read-only, in page order. */
export function FilledFields({ filled }: { filled: FilledField[] }) {
  return (
    <ul className="flex flex-col gap-1 text-sm [overflow-wrap:anywhere]">
      {filled.map((f) => (
        <li key={f.id}>{f.words}</li>
      ))}
    </ul>
  );
}

/**
 * The initials the signing puts in the initials boxes (M2): the first letter of each word of the typed name, shown as it is typed. Without
 * JavaScript the rule is shown in words.
 */
export function InitialsPreview() {
  const [name, setName] = useState("");
  useEffect(() => {
    const input = document.getElementById("signer-name");
    if (!(input instanceof HTMLInputElement)) return;
    const read = () => setName(input.value);
    input.addEventListener("input", read);
    return () => input.removeEventListener("input", read);
  }, []);
  const initials = initialsOf(name);
  return (
    <p className="text-sm" aria-live="polite">
      {initials ? `Your initials: ${initials}` : "Your initials are the first letter of each word of your typed name."}
    </p>
  );
}

const WIDE = "(min-width: 768px)";
const subscribeWide = (onChange: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** The pages with the signer's boxes marked and named, and the values filled so far, on wide screens only (a narrow screen opens the document). */
export function SignerPages({ src, fields, filled = [] }: { src: string; fields: SignerField[]; filled?: FilledField[] }) {
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  if (!wide) return null;
  const place = (f: { x: number; y: number; w: number; h: number }) => ({ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
  return (
    <PdfPages
      src={src}
      overlay={(page) => (
        <>
          {filled
            .filter((f) => f.page === page)
            .map((f) => (
              // the list beside the pages says each value in words
              <div key={`v${f.id}`} aria-hidden="true" className="absolute flex items-end overflow-hidden text-[10px] leading-tight text-black" style={place(f)}>
                <span className="truncate bg-yellow-100 px-0.5">{f.value}</span>
              </div>
            ))}
          {fields
            .filter((f) => f.page === page && !f.prefill)
            .map((f) => (
              <div key={f.id} aria-hidden="true" className="absolute flex items-start border-2 border-primary bg-primary/10" style={place(f)}>
                <span className="bg-primary px-1 text-xs leading-tight text-primary-foreground">{fieldName(f)}</span>
              </div>
            ))}
        </>
      )}
    />
  );
}

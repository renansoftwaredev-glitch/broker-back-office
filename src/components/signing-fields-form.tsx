"use client";

import { useSyncExternalStore } from "react";
import { PdfPages } from "@/components/pdf-pages";
import { FIELD_WORDS, type FieldKind, fieldName } from "@/lib/signing/fields";

// The signer's own fields on the signer page (engine Task 85b): a plain list in reading order, inside the sign form, so signing without
// JavaScript still carries them (field-<id>; an unticked box is left out). What the signing fills itself (signature, initials, name, date)
// is listed in words; a value filled in from the record is shown as it is. On screens 768 px and wider, the pages are drawn beside the list
// with the signer's boxes marked (pdf.js in the browser only); a narrower screen has "Open the document".

export type SignerField = { id: number; kind: FieldKind; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; prefill: string | null; value: string | null };

const BY_SIGNING: Partial<Record<FieldKind, string>> = {
  signature: "your signature goes here when you sign",
  initials: "your initials go here when you sign",
  name: "your name goes here when you sign",
  date_signed: "today's date goes here when you sign",
};

/** The fields as form inputs, in the order given (the page sorts them: page, top to bottom, left to right). */
export function SignerFields({ fields }: { fields: SignerField[] }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-sm font-medium">Your fields, in page order</legend>
      <ol className="flex flex-col gap-3">
        {fields.map((f) => {
          const name = fieldName(f);
          const id = `field-${f.id}`;
          if (f.kind === "text" && !f.prefill) {
            return (
              <li key={f.id} className="flex flex-col gap-1">
                <label htmlFor={id} className="text-sm font-medium">
                  {f.required ? name : `${name} (optional)`}
                </label>
                <input id={id} name={id} required={f.required} maxLength={500} defaultValue={f.value ?? ""} autoComplete="off" className="min-h-11 rounded-md border border-border bg-card px-3 text-base" />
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
              {f.prefill ? `${name}: ${f.value ?? ""}` : `${name}: ${BY_SIGNING[f.kind] ?? FIELD_WORDS[f.kind]}`}
            </li>
          );
        })}
      </ol>
    </fieldset>
  );
}

const WIDE = "(min-width: 768px)";
const subscribeWide = (onChange: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** The pages with the signer's boxes marked and named, on wide screens only (a narrow screen opens the document instead). */
export function SignerPages({ src, fields }: { src: string; fields: SignerField[] }) {
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  if (!wide) return null;
  return (
    <PdfPages
      src={src}
      overlay={(page) =>
        fields
          .filter((f) => f.page === page)
          .map((f) => (
            <div
              key={f.id}
              aria-hidden="true" // the list beside the pages names each field
              className="absolute flex items-start border-2 border-primary bg-primary/10"
              style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}
            >
              <span className="bg-primary px-1 text-xs leading-tight text-primary-foreground">{fieldName(f)}</span>
            </div>
          ))
      }
    />
  );
}

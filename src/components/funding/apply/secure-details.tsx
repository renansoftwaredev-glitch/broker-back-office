"use client";

import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { PortalView } from "@/lib/vault/link";
import { post } from "../link-post";
import { describedBy, Field, INPUT, invalid } from "./fields";

type Kind = "ssn" | "itin" | "dob" | "ein";
const FIELDS: { kind: Kind; label: string; type: string }[] = [
  { kind: "ssn", label: LINK_COPY.ssn, type: "text" },
  { kind: "itin", label: LINK_COPY.itin, type: "text" },
  { kind: "dob", label: LINK_COPY.dob, type: "date" },
  { kind: "ein", label: LINK_COPY.ein, type: "text" },
];

// Step 4's secure details card (Task F1-4, funding spec §13.4, §20 "Your identity numbers (secure)"): the owner's SSN or ITIN, date of
// birth and the business's EIN, posted as JSON to /d/<token>/details (never in a URL: the form is method="post" and its script posts the
// body), sealed on the server. A number already on file is never shown, only said to be on file; what was just typed comes back as its last
// 4 and the field is emptied. Every word is LINK_COPY's.
// F2-C2 (funding F-2 spec §6.3): `owner`, on an owner's own link: their own numbers only, never the business's EIN (the database refuses it)
export function SecureDetails({ details, owner = false }: { details: PortalView["details"]; owner?: boolean }) {
  const fields = owner ? FIELDS.filter((f) => f.kind !== "ein") : FIELDS;
  const [errors, setErrors] = useState<Partial<Record<Kind, string>>>({});
  const [saved, setSaved] = useState<Partial<Record<Kind, string>>>({});
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const typed = Object.fromEntries(fields.map(({ kind }) => [kind, String(data.get(kind) ?? "").trim()])) as Record<Kind, string>;
    const stop = (text: string, marked: Partial<Record<Kind, string>> = {}) => {
      setErrors(marked);
      setResult({ text, error: true });
      queueMicrotask(() => (form.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form.querySelector<HTMLElement>("input"))?.focus());
    };
    if (!Object.values(typed).some(Boolean)) return stop(LINK_COPY.detailsNone);
    if (typed.ssn && typed.itin) return stop(LINK_COPY.detailsBoth, { ssn: LINK_COPY.detailsBoth, itin: LINK_COPY.detailsBoth });
    setBusy(true);
    setErrors({});
    setResult(null);
    const answer = await post("/details", Object.fromEntries(Object.entries(typed).filter(([, v]) => v)), LINK_COPY.detailsFailed);
    setBusy(false);
    if (!answer.ok) {
      if (answer.status === 429) return stop(LINK_COPY.detailsLimited);
      // a 400 names the numbers that are not one: each is marked, in the page's own words
      const bad = Array.isArray(answer.body?.fields) ? (answer.body.fields as Kind[]).filter((k) => fields.some((f) => f.kind === k)) : [];
      if (answer.status === 400) return stop(LINK_COPY.detailsInvalid, Object.fromEntries((bad.length ? bad : fields.map((f) => f.kind).filter((k) => typed[k])).map((k) => [k, LINK_COPY.detailsInvalid])));
      return stop(answer.message);
    }
    const values = (answer.data.values ?? []) as { kind: Kind; last4: string }[];
    setSaved((was) => ({ ...was, ...Object.fromEntries(values.map((v) => [v.kind, v.kind === "dob" ? LINK_COPY.detailsSavedDate : LINK_COPY.detailsSaved.replace("{last4}", v.last4)])) }));
    for (const { kind } of values) {
      const input = form.elements.namedItem(kind);
      if (input instanceof HTMLInputElement) input.value = ""; // never kept on the page
    }
    setResult({ text: LINK_COPY.detailsSavedAll, error: false });
  }

  return (
    <section aria-labelledby="details-title" className="flex min-w-0 flex-col gap-4 rounded-lg border p-4">
      <h3 id="details-title" className="font-heading text-xl leading-7 font-semibold">
        {LINK_COPY.detailsTitle}
      </h3>
      <p className="meta">{LINK_COPY.detailsLead}</p>
      <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {fields.map(({ kind, label, type }) => {
            const id = `details-${kind}`;
            const d = { hint: saved[kind] ?? (details.onFile[kind] ? LINK_COPY.detailsOnFile : null), error: errors[kind] };
            return (
              <Field key={kind} id={id} label={label} {...d}>
                <input
                  id={id}
                  name={kind}
                  type={type}
                  inputMode={type === "text" ? "numeric" : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={describedBy(id, d)}
                  aria-invalid={invalid(d)}
                  className={INPUT}
                />
              </Field>
            );
          })}
        </div>
        <div>
          <Button type="submit" disabled={busy} className="max-sm:h-11 max-sm:w-full">
            {LINK_COPY.detailsSave}
          </Button>
        </div>
        <p role="status" className={result?.error ? "text-sm font-medium text-destructive" : "text-sm font-medium"}>
          {result?.text}
        </p>
      </form>
    </section>
  );
}

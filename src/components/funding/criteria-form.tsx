"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveCriteria } from "@/lib/actions/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { CRITERIA, type CriterionKey, type CriterionValue, criterionFormValue, criterionWords, dayWords, ENTITY_TYPES } from "@/lib/funding/lenders";
import { CLASS_LABELS, VAULT_CLASSES } from "@/lib/vault/files";

// A lender's criteria per product (Funding Task 21, spec §5.3; FR41): each stated criterion with where it comes from and the day it was
// checked (DL §9.3), and the form for one product, which asks for both beside every criterion it states.

type Source = { source: string; verified_on: string; url?: string };
export type CriteriaRow = { id: number; product: string; sources: unknown } & Record<CriterionKey, CriterionValue>;

const box = "size-4 shrink-0 accent-primary";
const sourcesOf = (sources: unknown): Partial<Record<CriterionKey, Source>> =>
  typeof sources === "object" && sources !== null && !Array.isArray(sources) ? (sources as Partial<Record<CriterionKey, Source>>) : {};
const link = (href: string, text: string) => (
  <a href={href} rel="noopener noreferrer" className="underline underline-offset-4 hover:no-underline">
    {text}
  </a>
);

// Where a rule comes from: an https address is a link, anything else is text; a research page kept with it is a link too.
function SourceText({ source }: { source: Source | undefined }) {
  if (!source) return <span>Source not recorded</span>;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(source.verified_on) ? dayWords(source.verified_on) : source.verified_on;
  return (
    <span>
      Source: {source.source.startsWith("https://") ? link(source.source, source.source) : source.source}
      {source.url?.startsWith("https://") && <> ({link(source.url, "page")})</>}, checked {day}
    </span>
  );
}

// The products with criteria, each a block with its stated criteria and its edit form, and the form that adds a product.
export function CriteriaPanel({ clientId, lenderId, rows }: { clientId: number; lenderId: number; rows: CriteriaRow[] }) {
  const missing = FUNDING_PRODUCTS.filter((product) => !rows.some((r) => r.product === product));
  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 && <p className="meta">No criteria entered yet. Matching says so for every product.</p>}
      {rows.map((r) => {
        const sources = sourcesOf(r.sources);
        const stated = CRITERIA.filter((c) => r[c.key] !== null);
        return (
          <article key={r.id} aria-labelledby={`criteria-${r.id}`} className="flex flex-col gap-3 rounded-md border p-4">
            <h3 id={`criteria-${r.id}`} className="font-medium">
              {r.product}
            </h3>
            {stated.length === 0 ? (
              <p className="meta">No criteria entered for this product.</p>
            ) : (
              <dl className="flex flex-col gap-2 text-sm">
                {stated.map((c) => (
                  <div key={c.key}>
                    <dt className="font-medium">
                      {c.label}: {criterionWords(c.key, r[c.key] as Exclude<CriterionValue, null>)}
                    </dt>
                    <dd className="text-muted-foreground [overflow-wrap:anywhere]">
                      <SourceText source={sources[c.key]} />
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <Collapsible flat title={`Edit criteria for ${r.product}`}>
              <CriteriaForm clientId={clientId} lenderId={lenderId} row={r} products={[r.product]} />
            </Collapsible>
          </article>
        );
      })}
      {missing.length > 0 && (
        <Collapsible title="Add criteria for a product">
          <CriteriaForm clientId={clientId} lenderId={lenderId} row={null} products={missing} />
        </Collapsible>
      )}
    </div>
  );
}

function CriteriaForm({ clientId, lenderId, row: r, products }: { clientId: number; lenderId: number; row: CriteriaRow | null; products: string[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = r ? `criteria-${r.id}-` : `criteria-new-${lenderId}-`;
  const sources = sourcesOf(r?.sources);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const product = r ? r.product : text("product");
    setStatus("");
    const saved = await submit(() =>
      saveCriteria({
        client_id: clientId,
        lender_id: lenderId,
        product,
        values: Object.fromEntries(
          CRITERIA.map((c) => [c.key, c.kind === "entity" || c.kind === "documents" ? data.getAll(`${p}${c.key}`).map(String) : text(c.key)]),
        ),
        sources: Object.fromEntries(
          CRITERIA.map((c) => {
            const source = text(`${c.key}-source`);
            const kept = sources[c.key];
            // a research page stays with its source while the source text is unchanged
            return [c.key, { source, verified_on: text(`${c.key}-checked`), ...(kept?.url && kept.source === source.trim() ? { url: kept.url } : {}) }];
          }),
        ),
      }),
    );
    if (!saved) return;
    if (!r) form.reset();
    setStatus(`Saved the criteria for ${product}.`);
    router.refresh();
  }

  const checks = (key: CriterionKey, options: readonly string[], words: (o: string) => string) => (
    <ChoiceBoxes name={`${p}${key}`} options={options} chosen={(r?.[key] as string[] | null) ?? []} words={words} error={fieldErrors[`values.${key}`] ?? null} />
  );

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {!r && (
        <SelectField label="Product" id={`${p}product`} error={fieldErrors.product ?? null} defaultValue="">
          <option value="" disabled>
            Choose a product
          </option>
          {products.map((product) => (
            <option key={product} value={product}>
              {product}
            </option>
          ))}
        </SelectField>
      )}
      <p className="meta max-w-prose">Fill in only what the lender states. Each rule you fill in needs where it comes from (a page starting with https://, the agreement section or the person who said it) and the day you checked it.</p>
      {CRITERIA.map((c) => {
        const id = `${p}${c.key}`;
        const valueError = fieldErrors[`values.${c.key}`] ?? null;
        const value = criterionFormValue(c.key, r?.[c.key] ?? null);
        const source = sources[c.key];
        // each control names its criterion (the legend's words), so an error read on its own says which rule it is about
        const named = (label: string) => ({ label, "aria-label": `${label} (${c.label})` });
        let input;
        if (c.kind === "entity") input = checks(c.key, ENTITY_TYPES, (o) => o);
        else if (c.kind === "documents") input = checks(c.key, VAULT_CLASSES, (o) => CLASS_LABELS[o as keyof typeof CLASS_LABELS]);
        else if (c.kind === "choice")
          input = (
            <SelectField {...named("Value")} id={id} error={valueError} defaultValue={value as string}>
              <option value="">Not stated</option>
              {Object.entries(c.options).map(([code, words]) => (
                <option key={code} value={code}>
                  {words}
                </option>
              ))}
            </SelectField>
          );
        else if (c.kind === "list") input = <TextAreaField {...named("Value")} id={id} error={valueError} defaultValue={value as string} hint="One per line" />;
        else
          input = (
            <TextField
              {...named("Value")}
              id={id}
              error={valueError}
              defaultValue={value as string}
              inputMode={c.kind === "money" || c.kind === "percent" ? "decimal" : c.kind === "count" ? "numeric" : undefined}
              hint={c.kind === "money" ? "In dollars" : c.kind === "percent" ? "A percent, such as 40" : c.kind === "states" ? "Two-letter codes, such as NV, ND" : undefined}
            />
          );
        return (
          <fieldset key={c.key} className="flex flex-col gap-2 border-t pt-3">
            <legend className="text-sm font-medium">{c.label}</legend>
            <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)]">
              <div className="flex flex-col gap-1.5">
                {input}
              </div>
              <TextField
                {...named("Where this rule comes from")}
                id={`${id}-source`}
                error={fieldErrors[`sources.${c.key}`] ?? null}
                defaultValue={source?.source ?? ""}
                maxLength={500}
              />
              <TextField {...named("Checked on")} type="date" id={`${id}-checked`} error={fieldErrors[`sources.${c.key}.verified_on`] ?? null} defaultValue={source?.verified_on ?? ""} />
            </div>
          </fieldset>
        );
      })}
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Save criteria
        </Button>
      </div>
    </form>
  );
}

// A criterion's checkboxes (entity types, documents). With an error, every box points at it and the first is marked invalid, so the form
// can move focus there and a screen reader reads the error with each box.
export function ChoiceBoxes({
  name,
  options,
  chosen,
  words,
  error,
}: {
  name: string;
  options: readonly string[];
  chosen: string[];
  words: (option: string) => string;
  error: string | null;
}) {
  const errorId = `${name}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((o, i) => (
          <label key={o} className="inline-flex min-h-8 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name={name}
              value={o}
              defaultChecked={chosen.includes(o)}
              className={box}
              aria-invalid={error && i === 0 ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
            {words(o)}
          </label>
        ))}
      </div>
      <FormError id={errorId} message={error} />
    </div>
  );
}

"use client";

import { type FormEvent, useId, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { addKnowledgeItem } from "@/lib/actions/grant-knowledge";
import { DOC_TYPE_WORDS } from "@/lib/grants/knowledge/words";

// "Add a source" (spec §15.6), owners and admins: an official document's name, address and kind, what it applies to and where it was read.
// It lands on the Knowledge page as Waiting for licence review, and the agency's owners and admins are told (the platform's, for a shared
// item: only the platform owner gets Share with every agency, and grant_knowledge_item_add refuses anyone else with GR030). Next: Record the
// licence check. Its licence is never chosen here: the review records it.
const WHERE = [
  { value: "verified", label: "On the official page" },
  { value: "verified_mirror", label: "On an unofficial mirror, because the official site blocked us" },
  { value: "reported", label: "Another site reported it; I have not seen the official page" },
] as const;
const DOC_TYPES = Object.entries(DOC_TYPE_WORDS).filter(([k]) => k !== "playbook");

export function KnowledgeItemForm({ clientId, funders, operator }: { clientId: number; funders: readonly { id: number; name: string }[]; operator: boolean }) {
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [scope, setScope] = useState<"global" | "funder">("global");
  const [where, setWhere] = useState("verified");
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    setDone("");
    const added = await submit(() =>
      addKnowledgeItem({
        client_id: clientId,
        shared: operator && form.get(id("shared")) === "on",
        title: get("title"),
        source_url: get("source_url"),
        doc_type: get("doc_type"),
        scope,
        funder_id: scope === "funder" && get("funder_id") ? Number(get("funder_id")) : null,
        publisher: get("publisher"),
        version_label: get("version_label"),
        assistance_listings: get("assistance_listings"),
        summary_note: get("summary_note"),
        evidence_label: where as "verified",
        mirror_url: where === "verified_mirror" ? get("mirror_url") : "",
      }),
    );
    if (added) {
      formRef.current?.reset();
      setScope("global");
      setWhere("verified");
      setDone("Added. It is in the list below, waiting for its license review.");
    }
  }

  const err = (name: string) => fieldErrors[name];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Add an official document we should search: a funder&apos;s guide, a regulation, a notice. Its license is recorded next, by an owner or admin who read its terms.
      </p>
      <TextField label="Document name" id={id("title")} maxLength={1000} autoComplete="off" error={err("title")} />
      <TextField
        label="Official address"
        id={id("source_url")}
        type="url"
        inputMode="url"
        autoComplete="off"
        hint="The page or file on the funder's own site, starting with https://"
        error={err("source_url")}
      />
      <SelectField label="Kind of document" id={id("doc_type")} defaultValue="" error={err("doc_type")}>
        <option value="" disabled>Choose one</option>
        {DOC_TYPES.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
      </SelectField>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Applies to</legend>
        {(["global", "funder"] as const).map((value) => (
          <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
            <input type="radio" name={id("scope")} value={value} checked={scope === value} onChange={() => setScope(value)} className="size-4 shrink-0" />
            {value === "global" ? "Every grant" : "One funder's grants"}
          </label>
        ))}
      </fieldset>
      {scope === "funder" && (
        <SelectField label="Funder" id={id("funder_id")} defaultValue="" error={err("funder_id")} hint="Its own grants and those of the bodies under it.">
          <option value="" disabled>Choose the funder</option>
          {funders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </SelectField>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={err("evidence_label") ? id("where-error") : undefined}>
        <legend className="mb-1 text-sm font-medium">Where you read it</legend>
        {WHERE.map((w) => (
          <label key={w.value} className="flex min-h-6 items-start gap-2 text-sm">
            <input type="radio" name={id("where")} value={w.value} checked={where === w.value} onChange={() => setWhere(w.value)} className="mt-0.5 size-4 shrink-0" />
            {w.label}
          </label>
        ))}
        <FormError id={id("where-error")} message={err("evidence_label") ?? null} />
      </fieldset>
      {where === "verified_mirror" && (
        <TextField label="Mirror address" id={id("mirror_url")} type="url" inputMode="url" autoComplete="off" hint="Shown only as an unofficial mirror; the official address stays the source." error={err("mirror_url")} />
      )}
      {where === "reported" && (
        <p className="text-sm text-muted-foreground">It is listed, but its license cannot be recorded until someone reads the official page.</p>
      )}
      <TextField label="Publisher (optional)" id={id("publisher")} maxLength={500} autoComplete="off" error={err("publisher")} />
      <TextField label="Version or date (optional)" id={id("version_label")} maxLength={200} autoComplete="off" hint="As the document names it, such as 2024 or Revision 3." error={err("version_label")} />
      <TextField
        label="Assistance Listing numbers (optional)"
        id={id("assistance_listings")}
        autoComplete="off"
        hint="The federal program numbers it covers, such as 10.080, separated by commas."
        error={err("assistance_listings")}
      />
      <TextAreaField label="Our note (optional)" id={id("summary_note")} maxLength={1000} hint="Our own words on what it covers, up to 1,000 characters. For a link-only document, the only text shown." error={err("summary_note")} />
      {operator && (
        <label className="flex min-h-6 items-start gap-2 text-sm">
          <input type="checkbox" name={id("shared")} className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span>
            <span className="font-medium">Share with every agency</span>
            <span className="block text-muted-foreground">As the platform owner, you review it for everyone.</span>
          </span>
        </label>
      )}
      <FormError id={id("form-error")} message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>
          {busy ? "Adding…" : "Add the source"}
        </Button>
        <p role="status" className="meta min-h-5">{done}</p>
      </div>
    </form>
  );
}

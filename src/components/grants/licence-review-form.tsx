"use client";

import { type FormEvent, useId, useState } from "react";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { excludeKnowledgeItem, recheckKnowledgeItem, reviewKnowledgeItem } from "@/lib/actions/grant-knowledge";
import { autoLicence, LICENCE_USES } from "@/lib/grants/knowledge/licence";
import { LICENCE_WORDS, SCOPE_USE_WORDS, THIRD_PARTY_WORDS } from "@/lib/grants/knowledge/words";

// "Record the licence check" (spec §7.2, §15.6): an owner or admin (a shared item: the platform owner) records what the document's licence
// allows, with what each status needs, and that they read it on the official page (or its mirror). A federal body's page starts on Public
// domain with its 17 U.S.C. 105 basis written out; any other on Link only. Excluding it takes the reason instead. Once recorded, the
// document is fetched and searchable; the refreshed page shows its licence and the focus goes to its row.
type Status = "public_domain_us_gov" | "open_licence" | "licensed" | "permission_on_file" | "link_only" | "excluded";
const BASIS_LABEL: Partial<Record<Status, string>> = {
  public_domain_us_gov: "Basis",
  open_licence: "Licence name and version",
  licensed: "Agreement",
  permission_on_file: "Who gave the permission, and when",
  link_only: "Why link only (optional)",
};

const suggested = (host: string | null): { status: Status; basis: string } => {
  try {
    const auto = host ? autoLicence(host) : null;
    return auto?.licence_status === "public_domain_us_gov" ? { status: "public_domain_us_gov", basis: auto.licence_basis } : { status: "link_only", basis: "" };
  } catch {
    return { status: "link_only", basis: "" }; // not a plain host name: the address check refused it already
  }
};

export function LicenceReviewForm({ clientId, item }: { clientId: number; item: { id: number; title: string; host: string | null; mirror: boolean; shared: boolean } }) {
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const start = suggested(item.host);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState<Status>(start.status);
  // licensed and permission_on_file belong to one agency (grant_knowledge_item_review refuses them on a shared item)
  const statuses = (["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "link_only", "excluded"] as const).filter(
    (s) => !(item.shared && (s === "licensed" || s === "permission_on_file")),
  );

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    const ticked = (name: string) => form.getAll(id(name)).map(String);
    const done = await submit(() =>
      status === "excluded"
        ? excludeKnowledgeItem({ client_id: clientId, id: item.id, reason: get("reason") })
        : reviewKnowledgeItem({
            client_id: clientId,
            id: item.id,
            licence_status: status,
            evidence_label: (get("where") || "verified") as "verified",
            licence_basis: get("basis"),
            licence_reference: get("reference"),
            // an open licence allows every use or none (it permits commercial use and changes, or it is treated as link only)
            licence_scope: (status === "open_licence" ? (form.get(id("commercial")) === "on" ? [...LICENCE_USES] : []) : ticked("scope")) as ["store"],
            licence_expires_on: get("expires"),
            third_party_flags: ticked("flags") as ["logo"],
            attribution_text: get("attribution"),
          }),
    );
    if (done) document.getElementById(`knowledge-item-${item.id}`)?.focus(); // this form is gone with the refresh
  }

  const err = (name: string) => fieldErrors[name];
  const agreement = status === "licensed" || status === "permission_on_file";
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">Open the document and read its terms. Record what its licence lets us do; nothing from it is searched or used until you do.</p>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Licence</legend>
        {statuses.map((s) => (
          <label key={s} className="flex min-h-6 items-start gap-2 text-sm">
            <input type="radio" name={id("status")} value={s} checked={status === s} onChange={() => setStatus(s)} className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              <span className="font-medium">{s === "excluded" ? "Exclude it" : LICENCE_WORDS[s]!.label}</span>
              <span className="block text-muted-foreground">{s === "excluded" ? "It must never be used, for example a released application with no permission." : LICENCE_WORDS[s]!.tip}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {status === "excluded" ? (
        <TextAreaField label="Why it must never be used" id={id("reason")} maxLength={1000} hint="Kept so nobody adds it again." error={err("reason")} />
      ) : (
        <>
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Where you checked it</legend>
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input type="radio" name={id("where")} value="verified" defaultChecked className="size-4 shrink-0" />
              On the official page
            </label>
            {item.mirror && (
              <label className="flex min-h-6 items-center gap-2 text-sm">
                <input type="radio" name={id("where")} value="verified_mirror" className="size-4 shrink-0" />
                On the unofficial mirror
              </label>
            )}
            <FormError id={id("where-error")} message={err("evidence_label") ?? null} />
          </fieldset>
          <TextField
            key={status}
            label={BASIS_LABEL[status]!}
            id={id("basis")}
            maxLength={1000}
            autoComplete="off"
            defaultValue={status === "public_domain_us_gov" ? start.basis || "17 U.S.C. 105; federal notice from " : ""}
            hint={status === "public_domain_us_gov" ? "Cite 17 U.S.C. 105 and the federal body that published it." : undefined}
            error={err("licence_basis")}
          />
          {status === "public_domain_us_gov" && (
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">What else is on the page</legend>
              <p className="text-sm text-muted-foreground">Tick what you found. These are not the government&apos;s own work. Leave all clear when there are none.</p>
              {Object.entries(THIRD_PARTY_WORDS).map(([value, words]) => (
                <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
                  <input type="checkbox" name={id("flags")} value={value} className="size-4 shrink-0 accent-primary" />
                  {words}
                </label>
              ))}
            </fieldset>
          )}
          {(status === "open_licence" || agreement) && (
            <TextField
              label={status === "open_licence" ? "Licence address" : "Where the signed copy is kept"}
              id={id("reference")}
              maxLength={1000}
              autoComplete="off"
              hint={status === "open_licence" ? "The licence's own page, starting with https://" : undefined}
              error={err("licence_reference")}
            />
          )}
          {status === "open_licence" && (
            <>
              <TextField label="Attribution" id={id("attribution")} maxLength={1000} autoComplete="off" hint="The credit line the licence asks for." error={err("attribution_text")} />
              <label className="flex min-h-6 items-start gap-2 text-sm">
                <input type="checkbox" name={id("commercial")} className="mt-0.5 size-4 shrink-0 accent-primary" />
                <span>
                  The licence allows commercial use and changes
                  <span className="block text-muted-foreground">Without this, it is treated as link only: nothing from it is stored or shown.</span>
                </span>
              </label>
            </>
          )}
          {agreement && (
            <>
              <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={err("licence_scope") ? id("scope-error") : undefined}>
                <legend className="mb-1 text-sm font-medium">What it allows</legend>
                {Object.entries(SCOPE_USE_WORDS).map(([value, words]) => (
                  <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
                    <input type="checkbox" name={id("scope")} value={value} className="size-4 shrink-0 accent-primary" />
                    {words}
                  </label>
                ))}
                <FormError id={id("scope-error")} message={err("licence_scope") ?? null} />
              </fieldset>
              <TextField label={status === "licensed" ? "Agreement ends on" : "Permission expires on"} id={id("expires")} type="date" error={err("licence_expires_on")} />
            </>
          )}
        </>
      )}
      <FormError id={id("form-error")} message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy} aria-label={busy ? undefined : `${status === "excluded" ? "Exclude it" : "Record the licence check"}: ${item.title}`}>
          {busy ? "Recording…" : status === "excluded" ? "Exclude it" : "Record the licence check"}
        </Button>
      </div>
    </form>
  );
}

// "Check again" (owners and admins): the document is fetched again shortly; the line says so.
export function RecheckButton({ clientId, itemId, title }: { clientId: number; itemId: number; title: string }) {
  const { formRef, busy, error, submit } = useSubmit();
  const [done, setDone] = useState("");
  const uid = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setDone("");
    if (await submit(() => recheckKnowledgeItem({ client_id: clientId, id: itemId }))) setDone("Queued: it is fetched again shortly.");
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="outline" size="sm" focusableWhenDisabled disabled={busy} aria-label={busy ? undefined : `Check again: ${title}`}>
        {busy ? "Queuing…" : "Check again"}
      </Button>
      <p role="status" className="meta min-h-5">{done}</p>
      <FormError id={`${uid}recheck-error`} message={error} />
    </form>
  );
}

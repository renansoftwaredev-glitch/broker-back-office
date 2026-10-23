"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { setSiteOptOut } from "@/lib/actions/business-audits";

export type OptOutRow = { domain: string; reason: string | null; added: string };

// The agency's site opt-outs (Audit Task 8; spec §14): the sites that asked the audit's reader not to read them, and every site under them.
// Owners and admins add one (the address, and why) and remove one from its row's ⋮ after a question.
export function SiteOptOuts({ agencyId, rows }: { agencyId: number; rows: OptOutRow[] }) {
  const [status, setStatus] = useState("");
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="optouts-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="optouts-title" tabIndex={-1} className="section-title outline-none">Sites not to read</h2>
        {rows.length === 0 ? (
          <p className="meta">No site has asked yet.</p>
        ) : (
          <div className="-mx-2 overflow-x-auto [&_.data-table_:is(th,td)]:px-2">
            <table className="data-table">
              <caption className="sr-only">Sites not to read</caption>
              <thead>
                <tr>
                  <th scope="col">Site</th>
                  <th scope="col">Why</th>
                  <th scope="col">Added</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.domain}>
                    <th scope="row" className="[overflow-wrap:anywhere]">{r.domain}</th>
                    <td className="[overflow-wrap:anywhere]">{r.reason ?? "No reason given"}</td>
                    <td className="whitespace-nowrap">{r.added}</td>
                    <td>
                      <RemoveOptOut
                        agencyId={agencyId}
                        domain={r.domain}
                        onRemoved={() => {
                          setStatus(`Removed ${r.domain}. Audits may read it again.`);
                          document.getElementById("optouts-title")?.focus(); // its row, and the button that had focus, are gone
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p role="status" className="min-h-5 text-sm">{status}</p>
      </section>
      <section aria-labelledby="optout-add-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="optout-add-title" className="section-title">Add a site</h2>
        <AddOptOut agencyId={agencyId} onAdded={setStatus} />
      </section>
    </div>
  );
}

function AddOptOut({ agencyId, onAdded }: { agencyId: number; onAdded: (message: string) => void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    onAdded("");
    const domain = String(data.get("domain") ?? "");
    if (!(await submit(() => setSiteOptOut({ agencyId, domain, on: true, reason: String(data.get("reason") ?? "") })))) return;
    form.reset();
    onAdded("Added. No new audit reads that site or any site under it.");
    router.refresh();
  }
  const field = (name: string) => ({ id: name, error: fieldErrors[name] ?? null });
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Site (required)" autoComplete="off" spellCheck={false} hint="Like example.com, or paste its address" {...field("domain")} />
        <TextField label="Why" autoComplete="off" maxLength={300} hint="Like: asked by email on Oct 3" {...field("reason")} />
      </div>
      <FormError id="optout-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Add site</Button>
      </div>
    </form>
  );
}

function RemoveOptOut({ agencyId, domain, onRemoved }: { agencyId: number; domain: string; onRemoved: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { busy, error, submit } = useSubmit();
  async function onRemove() {
    if (!(await submit(() => setSiteOptOut({ agencyId, domain, on: false, reason: "" })))) return;
    dialog.current?.close();
    onRemoved();
    router.refresh();
  }
  return (
    <div className="flex items-center justify-end">
      <RowMenu label={`More actions for ${domain}`} items={[{ label: "Remove from the list", destructive: true, opens: true, run: () => dialog.current?.showModal() }]} />
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">Remove {domain}?</h2>
        <p className="mt-2 text-sm">New audits may read it again. Do this only when the site has said it no longer minds.</p>
        <FormError id={`${titleId}-error`} message={error} />
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onRemove}>Remove</Button>
        </div>
      </dialog>
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { type VaultItem, VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { CLASS_LABELS, VaultUpload } from "@/components/funding/vault-upload";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { saveVaultValue } from "@/lib/actions/vault";
import { VALUE_KINDS, type ValueKind, type VaultClass } from "@/lib/vault/files";

export type VaultDocumentRow = {
  id: number;
  class: VaultClass;
  file_name: string;
  status: string;
  received_on: string | null;
  uploaded_by: string; // a team member's email, "Client link" or "Former team member"
  retain_until: string | null;
};
export type VaultValueRow = { id: number; kind: ValueKind; last4: string; received_on: string | null; retain_until: string | null; disposed: boolean };

const KIND_LABELS: Record<ValueKind, string> = { ssn: "SSN", itin: "ITIN", ein: "EIN", dob: "Date of birth", account_number: "Account number" };
const STATUS_LABELS: Record<string, string> = { pending: "Not finished", stored: "Stored", disposed: "Disposed of" };
const masked = (last4: string) => (last4 ? `•••• ${last4}` : "••••");
const day = (date: string | null, none: string) => (date ? <time dateTime={date}>{date}</time> : none);

// The vault on a contact or a deal (spec §6): the documents and numbers it holds, shown by their metadata only (type, name, dates, who
// uploaded). Open and Reveal show only to those who may open an item (canOpen: owners, admins, staff with the vault grant); each asks why,
// and the database checks again and logs the open. Anyone who reaches the client may upload a file or save a new number; replacing a
// stored number needs the vault power too (FR20), so without it a stored kind is not offered.
export function VaultPanel({
  clientId,
  contactId,
  opportunityId,
  documents,
  values,
  canOpen,
  classes,
  valueKinds = VALUE_KINDS,
}: {
  clientId: number;
  contactId: number | null;
  opportunityId: number | null;
  documents: VaultDocumentRow[];
  values?: VaultValueRow[]; // left out on a deal: numbers belong to the contact
  canOpen: boolean;
  classes?: readonly VaultClass[]; // the document types an upload offers (all by default)
  valueKinds?: readonly ValueKind[]; // the kinds of number it offers to save (all by default)
}) {
  const [item, setItem] = useState<VaultItem | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const show = (next: VaultItem) => (event: { currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
    setItem(next);
  };
  const close = () => {
    setItem(null);
    opener.current?.focus();
  };
  const stored = new Set(values?.filter((v) => !v.disposed).map((v) => v.kind));
  const kinds = valueKinds.filter((kind) => canOpen || !stored.has(kind));

  return (
    <div className="flex flex-col gap-4">
      {documents.length === 0 ? (
        <p className="meta">No documents yet.</p>
      ) : (
        <div className="-mx-2 overflow-x-auto [&_.data-table_:is(th,td)]:px-2">
          <table className="data-table">
            <caption className="sr-only">Documents</caption>
            <thead>
              <tr>
                {["File", "Type", "Received", "Uploaded by", "Keep until", "Status"].map((heading) => <th key={heading} scope="col">{heading}</th>)}
                {canOpen && <th scope="col"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id}>
                  <th scope="row" className="font-normal break-all">{d.file_name}</th>
                  <td>{CLASS_LABELS[d.class] ?? d.class}</td>
                  <td className="tabular-nums">{day(d.received_on, "Not yet")}</td>
                  <td className="break-all">{d.uploaded_by}</td>
                  <td className="tabular-nums">{day(d.retain_until, "No date yet")}</td>
                  <td>{STATUS_LABELS[d.status] ?? d.status}</td>
                  {canOpen && (
                    <td>
                      {d.status === "stored" && (
                        <Button type="button" variant="outline" size="sm" aria-label={`Open ${d.file_name}`} onClick={show({ kind: "document", id: d.id, name: d.file_name })}>
                          Open
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Collapsible flat title="Upload a document">
        <VaultUpload clientId={clientId} contactId={contactId} opportunityId={opportunityId} classes={classes} />
      </Collapsible>

      {values && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 id="vault-numbers" className="font-medium">Numbers</h3>
          {values.length === 0 ? (
            <p className="meta">No numbers saved.</p>
          ) : (
            <div className="-mx-2 overflow-x-auto [&_.data-table_:is(th,td)]:px-2">
              <table className="data-table" aria-labelledby="vault-numbers">
                <thead>
                  <tr>
                    {["Kind", "Number", "Saved", "Keep until"].map((heading) => <th key={heading} scope="col">{heading}</th>)}
                    {canOpen && <th scope="col"><span className="sr-only">Actions</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {values.map((v) => (
                    <tr key={v.id}>
                      <th scope="row" className="font-normal">{KIND_LABELS[v.kind] ?? v.kind}</th>
                      <td className="tabular-nums">{v.disposed ? "Disposed of" : masked(v.last4)}</td>
                      <td className="tabular-nums">{day(v.received_on, "Not yet")}</td>
                      <td className="tabular-nums">{day(v.retain_until, "No date yet")}</td>
                      {canOpen && (
                        <td>
                          {!v.disposed && (
                            <Button type="button" variant="outline" size="sm" aria-label={`Reveal ${KIND_LABELS[v.kind]}`} onClick={show({ kind: "value", id: v.id, name: KIND_LABELS[v.kind] })}>
                              Reveal
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {kinds.length > 0 && (
            <Collapsible flat title="Save a number">
              <ValueForm clientId={clientId} contactId={contactId} kinds={kinds} stored={stored} />
            </Collapsible>
          )}
        </div>
      )}

      {item && <VaultOpenDialog key={`${item.kind}-${item.id}`} item={item} onClose={close} />}
    </div>
  );
}

// Saves a number, sealed on the server; only its last four digits (the year of a date of birth) come back to show.
function ValueForm({ clientId, contactId, kinds, stored }: { clientId: number; contactId: number | null; kinds: ValueKind[]; stored: Set<ValueKind> }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setStatus("");
    const saved = await submit(() =>
      saveVaultValue({ client_id: clientId, contact_id: contactId, kind: String(data.get("vault_kind") ?? "") as ValueKind, value: String(data.get("vault_value") ?? "") }),
    );
    if (saved) {
      form.reset();
      setStatus("Number saved.");
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <SelectField label="Kind of number" id="vault_kind" defaultValue="" error={fieldErrors.kind}>
        <option value="" disabled>
          Choose a kind
        </option>
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {stored.has(kind) ? `${KIND_LABELS[kind]} (replaces the saved one)` : KIND_LABELS[kind]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Number"
        id="vault_value"
        autoComplete="off"
        spellCheck={false}
        maxLength={40}
        hint="SSN, ITIN and EIN: 9 digits. Date of birth: YYYY-MM-DD. Account number: 4 to 17 digits. It is encrypted, and only the last 4 show."
        error={fieldErrors.value}
      />
      <FormError id="vault-value-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Save number
        </Button>
      </div>
    </form>
  );
}

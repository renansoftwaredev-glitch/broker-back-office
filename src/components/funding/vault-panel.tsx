"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { type VaultItem, VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { CLASS_LABELS, VaultUpload } from "@/components/funding/vault-upload";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { recordCallBack, saveVaultValue } from "@/lib/actions/vault";
import { dayWords } from "@/lib/format";
import { VALUE_KINDS, VALUE_LABELS, type ValueKind, type VaultClass } from "@/lib/vault/files";

export type VaultDocumentRow = {
  id: number;
  class: VaultClass;
  file_name: string;
  status: string;
  received_on: string | null;
  uploaded_by: string; // a team member's email, "Client link" or "Former team member"
  retain_until: string | null;
  title?: string | null; // F2-J: a signing's copy by its title and signer (copyTitles); the file name then goes on the line under it
};
export type VaultValueRow = { id: number; kind: ValueKind; last4: string; received_on: string | null; retain_until: string | null; disposed: boolean };

const KIND_LABELS = VALUE_LABELS;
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
  lenderId,
  upload = true,
  documents,
  values,
  canOpen,
  classes,
  valueKinds = VALUE_KINDS,
  phoneOnFile,
}: {
  clientId: number;
  contactId: number | null;
  opportunityId: number | null;
  lenderId?: number; // the lender page's agreement files (Task QF-2, F4): an upload is that lender's
  upload?: boolean; // false: the list only (the lender page's files not tied to a lender)
  documents: VaultDocumentRow[];
  values?: VaultValueRow[]; // left out on a deal: numbers belong to the contact
  canOpen: boolean;
  classes?: readonly VaultClass[]; // the document types an upload offers (all by default)
  valueKinds?: readonly ValueKind[]; // the kinds of number it offers to save (all by default)
  phoneOnFile?: { last4: string; changedAt: string | null } | null; // C603: the contact's number to call back (null: none on file)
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
  const scans = useScanStatuses(documents.map((d) => d.id)); // fix wave B: a grant document's malware check, as the Documents tab says it
  const stored = new Set(values?.filter((v) => !v.disposed).map((v) => v.kind));
  const kinds = valueKinds.filter((kind) => canOpen || !stored.has(kind));

  return (
    <div className="flex flex-col gap-4">
      {documents.length === 0 ? (
        <p className="meta">No documents yet.</p>
      ) : (
        // Task 98-3c (audit: file names broke one syllable a line in a table's narrow column): a list, the name on its own line, whole
        // unless it is longer than the line itself, then its type, dates and who uploaded it, and Open
        <ul aria-label="Documents" className="flex flex-col divide-y">
          {documents.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="flex min-w-0 flex-col">
                <span data-slot="file-name" className="font-medium [overflow-wrap:anywhere]">{d.title ?? d.file_name}</span>
                {scans[d.id] && scans[d.id] !== "clean" && <span className="py-0.5"><ScanChip scan={scans[d.id]} /></span>}
                <span className="meta">
                  {[CLASS_LABELS[d.class] ?? d.class, ...(d.title ? [d.file_name] : []), d.received_on ? `Received ${dayWords(d.received_on)}` : "Not received yet", STATUS_LABELS[d.status] ?? d.status].join(" · ")}
                </span>
                <span className="meta [overflow-wrap:anywhere]">
                  {`Uploaded by ${d.uploaded_by} · ${d.retain_until ? `Kept until ${dayWords(d.retain_until)}` : "No keep-until date yet"}`}
                </span>
              </span>
              {canOpen && d.status === "stored" && (
                <Button type="button" variant="outline" size="sm" aria-label={`Open ${d.title ?? d.file_name}`} onClick={show({ kind: "document", id: d.id, name: d.file_name })}>
                  Open
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {upload && (
        <Collapsible flat title="Upload a document">
          <VaultUpload clientId={clientId} contactId={contactId} opportunityId={opportunityId} lenderId={lenderId} classes={classes} />
        </Collapsible>
      )}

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
          {contactId !== null && canOpen && stored.has("account_number") && (
            <Collapsible flat title="Record a call-back">
              <CallBackForm clientId={clientId} contactId={contactId} phoneOnFile={phoneOnFile ?? null} />
            </Collapsible>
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

// C603 (EN1000 B14): before a stored account number changes, the person who called the contact back on the number on file records it here
// (the database keeps who, when and the number); it allows one change in the next 24 hours. Fix round 1 (correctness M4): it names the
// number on file and when it last changed, and asks for the confirmed new account's last four, which the saved number must end in.
function CallBackForm({ clientId, contactId, phoneOnFile }: { clientId: number; contactId: number; phoneOnFile: { last4: string; changedAt: string | null } | null }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const last4 = String(new FormData(event.currentTarget).get("vault_callback_last4") ?? "").trim();
    setStatus("");
    const made = await submit(() => recordCallBack({ client_id: clientId, contact_id: contactId, last4 }));
    if (made) setStatus(`Call-back recorded to the number on file ending ${made.phoneLast4}. Save the new account number ending ${last4} within 24 hours.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p className="text-sm">
        Call the contact back on the number on file, never a number given in the request to change it, and confirm the new account with
        them. Then record the call-back here and save the new number within 24 hours.
      </p>
      <p className="text-sm font-medium">
        {phoneOnFile
          ? `Number on file ends ${phoneOnFile.last4}${phoneOnFile.changedAt ? `, last changed ${dayWords(phoneOnFile.changedAt)}` : ""}.`
          : "No phone number on file, so no call-back can be recorded."}
      </p>
      <TextField
        label="Last 4 digits of the new account number"
        id="vault_callback_last4"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        hint="As the contact confirmed them on the call."
        error={fieldErrors.last4}
      />
      <FormError id="vault-callback-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Record the call-back
        </Button>
      </div>
    </form>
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

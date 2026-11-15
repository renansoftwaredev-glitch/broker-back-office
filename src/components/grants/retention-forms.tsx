"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { assignRetention, confirmDisposal, saveRetentionPolicy } from "@/lib/actions/grant-retention";
import type { RetentionPolicy } from "@/lib/grants/data";
import { DOC_KIND_LABELS, GRANT_DOC_KINDS, type GrantDocKind } from "@/lib/grants/documents";
import { dayWords, humanize } from "@/lib/format";
import {
  BASIS_LABELS, EVENT_LABELS, eventDateName, GRANT_STAGES, type GrantStage, type KeepView, RETENTION_BASES, RETENTION_EVENTS, type RetentionBasis,
  type RetentionEvent,
} from "@/lib/grants/retention";

// The Retention page's controls (grant spec §4.3.2, §10; rulings T12-a, T12-b, T12-c, T12-e, T12-g), owners and admins only (the page is a
// 404 for anyone else, and the database refuses them with GR004). Each saves on its own and says what happened; the focus never drops to
// the page: a save keeps it on its button (focusableWhenDisabled), a removed assignment gives it to its customer's notice, and a disposal to
// the Documents section's notice. No field ever starts with a retention period: a rule's months are blank until someone enters them.

const meta = "meta min-h-5";
const DIALOG = "m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]";
const AGENCY_WIDE = "This rule is your agency's; changing it updates every client it applies to."; // ruling T12-m

// A modal <dialog> opened once per press (an inline ref would open it again on the re-render after the answer). Cancel takes the focus
// after showModal (fix round 1, M4): React writes no autofocus attribute, and the dialog would otherwise focus its first field.
function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open && !dialog.current?.open) {
      dialog.current?.showModal();
      cancel.current?.focus();
    }
  }, [open]);
  return { dialog, cancel, open, setOpen };
}

// ---------------------------------------------------------------- a rule of the library

export function PolicyForm({ clientId, policy }: { clientId: number; policy?: RetentionPolicy }) {
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    // "kind:<kind>", "stage:<stage>" or "" (every grant document): one select, so a rule never has both (M-7)
    const [scope, value] = get("applies_to").split(":");
    setStatus("");
    const saved = await submit(() =>
      saveRetentionPolicy({
        client_id: clientId,
        policy_id: policy?.id ?? null,
        name: get("name"),
        basis: get("basis") as RetentionBasis, // checked by the action
        citation: get("citation"),
        citation_url: get("citation_url"),
        period_months: get("period_months"),
        starts_on_event: get("starts_on_event") as RetentionEvent,
        applies_kind: scope === "kind" ? (value as GrantDocKind) : null, // both checked by the action
        applies_stage: scope === "stage" ? (value as GrantStage) : null,
        active: form.get(id("active")) === "on",
      }),
    );
    if (saved === null) return;
    if (policy) {
      setStatus(`Saved. ${AGENCY_WIDE}`);
      return;
    }
    setStatus(`Added ${get("name").trim()}. Apply it to a customer next.`);
    formRef.current?.reset();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      {policy && <p className="text-sm text-muted-foreground">{AGENCY_WIDE}</p>}
      <TextField label="Name" id={id("name")} defaultValue={policy?.name ?? ""} maxLength={200} error={fieldErrors.name} hint="For example, the funder's award terms for this program." />
      {/* one column: in the half-width Add a rule card, two columns cut the select text ("Choose where the rule cc") */}
      <div className="grid gap-3">
        <SelectField label="Comes from" id={id("basis")} defaultValue={policy?.basis ?? ""} error={fieldErrors.basis}>
          <option value="" disabled>
            Choose where the rule comes from
          </option>
          {RETENTION_BASES.map((b) => (
            <option key={b} value={b}>
              {BASIS_LABELS[b]}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Months to keep"
          id={id("period_months")}
          inputMode="numeric"
          defaultValue={policy ? String(policy.period_months) : ""}
          error={fieldErrors.period_months}
          hint="The period the rule states, from 1 to 1200 months."
        />
        <SelectField label="Counted from" id={id("starts_on_event")} defaultValue={policy?.starts_on_event ?? ""} error={fieldErrors.starts_on_event}>
          <option value="" disabled>
            Choose the date it counts from
          </option>
          {RETENTION_EVENTS.map((e) => (
            <option key={e} value={e}>
              {eventDateName(e)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Applies to"
          id={id("applies_to")}
          defaultValue={policy?.applies_stage ? `stage:${policy.applies_stage}` : policy?.applies_kind ? `kind:${policy.applies_kind}` : ""}
          error={fieldErrors.applies_kind ?? fieldErrors.applies_stage}
          hint="A stage rule keeps a customer's grant documents once one of its applications reaches that stage."
        >
          <option value="">All grant documents</option>
          <optgroup label="Only one kind of document">
            {GRANT_DOC_KINDS.map((k) => (
              <option key={k} value={`kind:${k}`}>
                {DOC_KIND_LABELS[k]}
              </option>
            ))}
          </optgroup>
          <optgroup label="Applications that reached a stage">
            {GRANT_STAGES.map((stage) => (
              <option key={stage} value={`stage:${stage}`}>
                Reached {humanize(stage)}
              </option>
            ))}
          </optgroup>
        </SelectField>
        <TextField label="Citation (optional)" id={id("citation")} defaultValue={policy?.citation ?? ""} maxLength={500} error={fieldErrors.citation} hint="The regulation section, funder term or contract clause." />
        <TextField label="Citation link (optional)" id={id("citation_url")} type="url" defaultValue={policy?.citation_url ?? ""} error={fieldErrors.citation_url} hint="A web address that starts with https://" />
      </div>
      <div className="flex items-start gap-2">
        <input type="checkbox" id={id("active")} name={id("active")} defaultChecked={policy?.active ?? false} aria-describedby={id("active-hint")} className="mt-0.5 size-4 shrink-0" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <label htmlFor={id("active")} className="text-sm font-medium">
            On: it keeps documents now
          </label>
          <p id={id("active-hint")} className="text-sm text-muted-foreground">
            A rule that is off applies to nothing. Turning it on, or saving it while on, records you as its approver.
          </p>
        </div>
      </div>
      <FocusedError id={id("error")} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={policy ? "outline" : "default"} focusableWhenDisabled disabled={busy}>
          {busy ? "Saving…" : policy ? "Save rule" : "Add rule"}
        </Button>
        <p role="status" className={meta}>
          {status}
        </p>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- where a rule applies

export type AssignOption = { id: number; label: string };

// "Apply a rule": a rule of the library to one customer's workspace, every document of it or one, with the event date if it is known.
export function AssignForm({ workspaces, policies, documents }: { workspaces: AssignOption[]; policies: AssignOption[]; documents: (AssignOption & { workspaceId: number })[] }) {
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [workspace, setWorkspace] = useState("");
  const offered = documents.filter((d) => String(d.workspaceId) === workspace);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    const doc = get("document");
    setStatus("");
    const applied = await submit(() =>
      assignRetention({ workspace_id: Number(get("workspace")), policy_id: Number(get("policy")), vault_document_id: doc === "" ? null : Number(doc), event_date: get("date"), on: true }),
    );
    if (applied === null) return;
    formRef.current?.reset();
    setWorkspace("");
    setStatus("Applied. Each document's keep-until is updated above.");
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-3">
      <SelectField label="Customer" id={id("workspace")} defaultValue="" onChange={(event) => setWorkspace(event.target.value)} error={fieldErrors.workspace_id}>
        <option value="" disabled>
          Choose a customer
        </option>
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.label}
          </option>
        ))}
      </SelectField>
      <SelectField label="Rule" id={id("policy")} defaultValue="" error={fieldErrors.policy_id}>
        <option value="" disabled>
          Choose a rule
        </option>
        {policies.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </SelectField>
      <SelectField label="Documents" id={id("document")} defaultValue="" error={fieldErrors.vault_document_id} hint="A rule for every document also covers the ones added later.">
        <option value="">Every document of this customer</option>
        {offered.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Event date (optional)"
        id={id("date")}
        type="date"
        error={fieldErrors.event_date}
        hint="The day the event the rule counts from happened. Until it is entered, the documents are kept. Applying a rule again with this blank clears a date already entered."
      />
      <FocusedError id={id("error")} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" focusableWhenDisabled disabled={busy}>
          {busy ? "Applying…" : "Apply rule"}
        </Button>
        <p role="status" className={meta}>
          {status}
        </p>
      </div>
    </form>
  );
}

export type AssignmentItem = {
  workspaceId: number;
  company: string;
  policyId: number;
  rule: string;
  event: RetentionEvent;
  terms: string; // "Every document · 36 months (3 years) from the final financial report date"
  active: boolean;
  documentId: number | null;
  applicationId: number | null; // M-7: one application's own assignment; null: the workspace's
  eventDate: string | null;
};

// A customer's rules (in its group on the page): each row, and the notice a removal leaves, which takes the focus (the row goes, and this
// list stays across the refresh). With none left it says its documents are kept.
export function AssignmentList({ company, items }: { company: string; items: AssignmentItem[] }) {
  const notice = useRef<HTMLParagraphElement>(null);
  const [removed, setRemoved] = useState<{ text: string } | null>(null); // a new object each time, so the same words take the focus again
  useEffect(() => {
    if (removed) notice.current?.focus();
  }, [removed]);

  return (
    <>
      <p ref={notice} role="status" tabIndex={-1} className="text-sm font-medium empty:hidden focus:outline-none">
        {removed?.text}
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No retention rule assigned, so its documents are kept.</p>
      ) : (
        <ul className="flex flex-col rounded-md border px-4 py-3" aria-label={`Rules for ${company}`}>
          {items.map((item) => (
            <AssignmentRow key={`${item.policyId}-${item.applicationId ?? "workspace"}-${item.documentId ?? "all"}`} item={item} onRemoved={(text) => setRemoved({ text })} />
          ))}
        </ul>
      )}
    </>
  );
}

// One rule where it applies: its event date entered or changed here (ruling T12-b), or the rule taken off after a question that says its
// documents may then become due (ruling T12-l); the notice then names the rule and the date it had.
function AssignmentRow({ item, onRemoved }: { item: AssignmentItem; onRemoved: (text: string) => void }) {
  const uid = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const removing = useSubmit();
  const { dialog: askDialog, cancel: askCancel, open: asking, setOpen: setAsking } = useModal();
  const [status, setStatus] = useState("");
  const call = (event_date: string, on: boolean) =>
    assignRetention({ workspace_id: item.workspaceId, policy_id: item.policyId, vault_document_id: item.documentId, application_id: item.applicationId, event_date, on });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setStatus("");
    const date = String(new FormData(event.currentTarget).get(`${uid}date`) ?? "");
    if ((await submit(() => call(date, true))) !== null) setStatus("Saved. The keep-until dates are updated above.");
  }
  async function remove() {
    if (removing.busy) return;
    if ((await removing.submit(() => call(item.eventDate ?? "", false))) === null) return;
    askDialog.current?.close(); // null once the refreshed page took this row away
    const had = item.eventDate ? `Its ${EVENT_LABELS[item.event]} date was ${dayWords(item.eventDate)}.` : "It had no date entered.";
    onRemoved(`Removed ${item.rule} from ${item.company}. ${had} Apply it again to restore it.`);
  }

  return (
    <li aria-labelledby={`${uid}name`} className="flex min-w-0 flex-col gap-2 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 id={`${uid}name`} className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {item.rule}
        </h4>
        {!item.active && <Chip tone="neutral">Off: applies to nothing</Chip>}
      </div>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{item.terms}</p>
      <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <TextField
          label={eventDateName(item.event)}
          id={`${uid}date`}
          type="date"
          defaultValue={item.eventDate ?? ""}
          error={fieldErrors.event_date}
          hint={item.eventDate ? undefined : "Not entered yet, so its documents are kept."}
        />
        <div className="flex gap-2 pb-px">
          <Button type="submit" size="sm" variant="outline" focusableWhenDisabled disabled={busy} aria-label={`Save date: ${item.rule}`}>
            Save date
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(true)} aria-label={`Remove ${item.rule} from ${item.company}`}>
            Remove
          </Button>
        </div>
      </form>
      <FocusedError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <p role="status" className={meta}>
        {status}
      </p>
      {asking && (
        <dialog ref={askDialog} aria-labelledby={`${uid}ask`} aria-describedby={`${uid}ask-body`} onClose={() => setAsking(false)} className={DIALOG}>
          <h2 id={`${uid}ask`} className="section-title break-words">
            Remove {item.rule} from {item.company}?
          </h2>
          <p id={`${uid}ask-body`} className="mt-3 text-sm">
            Documents it keeps may become due for disposal. Nothing is disposed of until an owner or admin confirms it.
          </p>
          <FocusedError id={`${uid}ask-error`} message={removing.error} />
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button ref={askCancel} type="button" variant="outline" disabled={removing.busy} onClick={() => askDialog.current?.close()}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" focusableWhenDisabled disabled={removing.busy} onClick={() => void remove()}>
              {removing.busy ? "Removing…" : "Remove rule"}
            </Button>
          </div>
        </dialog>
      )}
    </li>
  );
}

// ---------------------------------------------------------------- each document's keep-until, and disposal

export type RetentionItem = { id: number; fileName: string; company: string; kind: string; view: KeepView; due: boolean };

// The documents with their keep-until and its reasons (T12-c). A disposed document leaves the list (it is no longer kept), so the notice
// above the list says so and takes the focus.
export function RetentionDocuments({ items }: { items: RetentionItem[] }) {
  const notice = useRef<HTMLParagraphElement>(null);
  const scans = useScanStatuses(items.map((i) => i.id)); // foundation check D3: each document's malware check, as the other lists say it (wave B)
  const [done, setDone] = useState("");
  useEffect(() => {
    if (done) notice.current?.focus();
  }, [done]);

  return (
    <>
      <p ref={notice} role="status" tabIndex={-1} className="text-sm font-medium empty:hidden focus:outline-none">
        {done}
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No grant documents are kept for this client. Documents uploaded or linked in a grant customer&apos;s workspace show here.</p>
      ) : (
        <ul className="flex flex-col" aria-label="Documents">
          {items.map((item) => (
            <li key={item.id} aria-labelledby={`retention-doc-${item.id}-name`} className="flex min-w-0 flex-col gap-1.5 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 id={`retention-doc-${item.id}-name`} className="min-w-0 font-medium [overflow-wrap:anywhere]">
                  {item.fileName}
                </h3>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {item.company} · {item.kind}
                </p>
                <ScanChip scan={scans[item.id]} />
              </div>
              <p className="font-medium">{item.view.keep}</p>
              {item.view.decidedBy.map((line) => (
                <p key={line} className="text-sm [overflow-wrap:anywhere]">
                  Decided by {line}
                </p>
              ))}
              {item.view.applies.length > 0 && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Rules that apply: {item.view.applies.join(", ")}</p>}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-0.5">
                <Chip tone={item.view.state.tone}>{item.view.state.words}</Chip>
                {item.view.state.detail && <span className="text-sm text-muted-foreground">{item.view.state.detail}</span>}
                {item.due && <DisposeButton item={item} onDone={setDone} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// "Confirm disposal" (T12-c): only on a document that is due (not under a hold, not in use). It asks first in a modal <dialog> that says the
// file goes for good, and it needs the note; nothing is disposed of without both. Cancel has the focus when it opens, and closing gives it
// back to the button.
function DisposeButton({ item, onDone }: { item: RetentionItem; onDone: (notice: string) => void }) {
  const uid = useId();
  const { dialog, cancel, open, setOpen } = useModal();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const note = String(new FormData(event.currentTarget).get(`${uid}note`) ?? "");
    if ((await submit(() => confirmDisposal({ document_id: item.id, note }))) === null) return;
    dialog.current?.close(); // null once the refreshed page took this row away
    onDone(`${item.fileName} was disposed of. The vault's daily run removes its file.`);
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} aria-label={`Confirm disposal: ${item.fileName}`}>
        Confirm disposal
      </Button>
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby={`${uid}title`}
          aria-describedby={`${uid}body`}
          onClose={() => setOpen(false)}
          className={DIALOG}
        >
          <h2 id={`${uid}title`} className="section-title break-words">
            Dispose of {item.fileName}?
          </h2>
          <div id={`${uid}body`} className="mt-3 flex flex-col gap-2 text-sm">
            <p className="font-medium">Disposal deletes the file for good and cannot be undone.</p>
            <p className="text-muted-foreground">
              Its key goes now and the vault&apos;s daily run removes the file. Facts read from it keep their words, without its quotes. Your name
              and note are recorded.
            </p>
            <p className="text-muted-foreground [overflow-wrap:anywhere]">
              {item.view.keep}
              {item.view.decidedBy.length > 0 && `, decided by ${item.view.decidedBy.join("; ")}`}.
            </p>
          </div>
          <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="mt-4 flex flex-col gap-3">
            <TextAreaField
              label="Why it can be disposed of"
              id={`${uid}note`}
              maxLength={500}
              error={fieldErrors.note}
              hint="For example: the funder's period after the final report has passed. No ID or card numbers."
            />
            <FocusedError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button ref={cancel} type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" focusableWhenDisabled disabled={busy}>
                {busy ? "Disposing…" : "Dispose of it for good"}
              </Button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

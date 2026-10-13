"use client";

import { Building2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/status-badge";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { deleteClient, restoreClient } from "@/lib/actions/clients";
import { CLIENT_PURGE_DAYS, type DeletedClient, deletedWords, deleteWarning } from "@/lib/clients/trash";

// All clients (ruling EN100): every client the user reaches; on a client of an agency the user owns, Delete client asks for the client's
// name and moves it to Deleted for 30 days. The Deleted view lists those with Restore. One sentence above the table says what happened
// (a refusal in red) and takes focus once the row it was about has gone, so focus is never lost to the page.

// `signed`: how many of its documents are signed (engine Task 84b), for the delete question's line about them
export type ClientRow = { id: number; name: string; timezone: string; pack: string; status: string; deletable: boolean; signed: number };

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
const unreachable = () => ({ ok: false as const, error: UNREACHABLE });
const NAME_MISMATCH = "Type the client's name exactly as it is shown.";

type Say = (text: string, error?: boolean, focus?: boolean) => void;

export function ClientList({ view, admin, clients, deleted }: { view: "all" | "deleted"; admin: boolean; clients: ClientRow[]; deleted: DeletedClient[] }) {
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState({ text: "", error: true, focus: 0 });
  const say: Say = (text, error = true, focus = false) => setNotice((current) => ({ text, error, focus: focus ? current.focus + 1 : current.focus }));
  useEffect(() => {
    if (notice.focus) noticeRef.current?.focus();
  }, [notice.focus]);
  return (
    <div className="flex flex-col gap-2">
      <p ref={noticeRef} tabIndex={-1} aria-live="polite" className={`min-h-5 text-sm [overflow-wrap:anywhere] ${notice.error ? "text-destructive" : ""}`}>
        {notice.text}
      </p>
      {view === "deleted" ? (
        <DeletedTable rows={deleted} say={say} />
      ) : clients.length === 0 ? (
        admin ? (
          <EmptyState icon={Building2} title="No clients yet">Create the first one to start adding contacts and deals.</EmptyState>
        ) : (
          <EmptyState icon={Building2} title="No clients are assigned to you yet">Ask an owner or admin.</EmptyState>
        )
      ) : (
        <ClientTable rows={clients} say={say} />
      )}
    </div>
  );
}

function ClientTable({ rows, say }: { rows: ClientRow[]; say: Say }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const buttons = useRef(new Map<number, HTMLElement>());
  const settled = useRef(false); // the dialog closes after its delete went through: focus goes to the sentence, not back to the row
  const [target, setTarget] = useState<ClientRow | null>(null);
  const deletes = rows.some((row) => row.deletable);

  function ask(row: ClientRow) {
    setTarget(row);
    settled.current = false; // a dialog whose table re-rendered without it never reported its close
    say("");
    dialog.current?.showModal();
  }

  function deleted(row: ClientRow) {
    settled.current = true;
    dialog.current?.close();
    say(`Deleted ${row.name}. You can restore it from Deleted for ${CLIENT_PURGE_DAYS} days.`, false, true);
    router.refresh();
  }

  return (
    <>
      {/* A short list that scrolls inside its card when a narrow window is too small for the columns. */}
      <div className="card relative overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">Clients</caption>
          <thead>
            <tr>
              {["Name", "Time zone", "Pack", "Status"].map((heading) => (
                <th key={heading} scope="col">
                  {heading}
                </th>
              ))}
              {deletes && (
                <th scope="col">
                  <span className="sr-only">Delete</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((client) => (
              <tr key={client.id}>
                <th scope="row">
                  <AppLink href={`/clients/${client.id}`} className="font-medium [overflow-wrap:anywhere]">{client.name}</AppLink>
                </th>
                <td>{client.timezone}</td>
                {/* "hvac v2" stays on one line (the Delete column narrows the table; the long name wraps instead) */}
                <td className="whitespace-nowrap">{client.pack}</td>
                <td><StatusBadge status={client.status} /></td>
                {deletes && (
                  <td>
                    {/* a flex box, so the button does not sit on the text baseline and the row keeps its 52 px */}
                    {client.deletable && (
                      <div className="flex">
                        <Button
                          ref={(el: HTMLElement | null) => {
                            if (el) buttons.current.set(client.id, el);
                            else buttons.current.delete(client.id);
                          }}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => ask(client)}
                        >
                          Delete client<span className="sr-only"> {client.name}</span>
                        </Button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {deletes && (
        <DeleteDialog
          dialogRef={dialog}
          row={target}
          onDeleted={deleted}
          onClose={() => {
            // Cancel, Escape or a refusal: back to the row's button; after a delete the row is gone and the sentence has focus
            if (settled.current) settled.current = false;
            else if (target) buttons.current.get(target.id)?.focus();
          }}
        />
      )}
    </>
  );
}

// The question: what goes, and the client's name to type. The name is compared here first (the database checks it again, CR036).
function DeleteDialog({
  dialogRef, row, onDeleted, onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  row: ClientRow | null;
  onDeleted: (row: ClientRow) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!row) return;
    const typed = String(new FormData(event.currentTarget).get("delete-client-name") ?? "");
    setError(null);
    if (typed.trim() !== row.name.trim()) {
      setNameError(NAME_MISMATCH);
      inputRef.current?.focus();
      return;
    }
    setNameError(null);
    setBusy(true);
    const result = await deleteClient({ id: row.id, name: typed }).catch(unreachable);
    setBusy(false);
    if (result.ok) return onDeleted(row);
    if ("fieldErrors" in result && result.fieldErrors?.name) {
      setNameError(result.fieldErrors.name);
      inputRef.current?.focus();
    } else setError(result.error);
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={row && row.signed > 0 ? `${textId} ${textId}-signed` : textId}
      onClose={() => {
        setError(null);
        setNameError(null);
        onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      {/* keyed by the client, so a new question starts with an empty field */}
      <form key={row?.id ?? 0} method="post" noValidate onSubmit={onSubmit}>
        <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">Delete {row?.name ?? ""}?</h2>
        <p id={textId} className="mt-2 [overflow-wrap:anywhere]">{row ? deleteWarning(row.name) : ""}</p>
        {row && row.signed > 0 && (
          <p id={`${textId}-signed`} className="mt-2">
            {row.signed === 1 ? "1 signed document" : `${row.signed} signed documents`} will be deleted after {CLIENT_PURGE_DAYS} days. Download them first, or put one on legal hold.
          </p>
        )}
        <div className="mt-3">
          <TextField ref={inputRef} id="delete-client-name" label="Client name" autoComplete="off" spellCheck={false} maxLength={200} error={nameError} />
        </div>
        <div className="mt-2">
          <FormError id={`${titleId}-error`} message={error} />
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={busy}>
            Delete client
          </Button>
        </div>
      </form>
    </dialog>
  );
}

// The clients in Deleted, newest first: when each was deleted and when it goes for good (or why it is kept); Restore brings one back with
// one click (EN102: the runs the delete paused stay paused until the owner resumes them, which the sentence says). Restore keeps focus while it works (focusableWhenDisabled), so after a refusal focus is still on it; after a restore the row
// goes, and focus moves to the sentence that says so.
function DeletedTable({ rows, say }: { rows: DeletedClient[]; say: Say }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (rows.length === 0) return <p className="meta">Nothing is in Deleted. A deleted client waits here for {CLIENT_PURGE_DAYS} days, then goes for good.</p>;

  async function restore(row: DeletedClient) {
    setBusy(true);
    say("");
    const result = await restoreClient({ id: row.id }).catch(unreachable);
    setBusy(false);
    if (!result.ok) return say(`${row.name} was not restored: ${result.error}`);
    say(`Restored ${row.name}. Workflow runs it had under way stay paused: resume them from each workflow's runs. Bulk adds that were waiting do not continue.`, false, true);
    router.refresh();
  }

  return (
    <div className="card relative overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">Deleted clients</caption>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Pack</th>
            <th scope="col">In Deleted</th>
            <th scope="col">
              <span className="sr-only">Restore</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row" className="min-w-40 font-medium [overflow-wrap:anywhere]">{row.name}</th>
              <td className="whitespace-nowrap">{row.pack ?? "None"}</td>
              <td className="min-w-56">{deletedWords(row)}</td>
              <td>
                <div className="flex">
                  <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void restore(row)}>
                    Restore<span className="sr-only"> {row.name}</span>
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

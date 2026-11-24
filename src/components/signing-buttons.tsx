"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { StepUp } from "@/components/funding/step-up";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { archiveSigningTemplate, changeSigningDeadline, pauseBulkSend, replaceSigner, saveRequestAsTemplate, sendCopiesAgain, sendSigningAgain, startInPerson, voidSigning } from "@/lib/actions/signing";
import { FIXED_SIGNERS } from "@/lib/signing/signers";

// Documents & Contracts for staff (engine Task 84b): Send again, and the signed copy's download; Task 85a: Void and Sign in person; Task
// 85b: Archive a template; Task 87: Replace signer. Each says what happened in a live region.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";

/** Send again: a fresh link to the contact's current email; the earlier link stops working (EN152). In a list, `waiting` says whether the
 *  request still waits for its email: the button shows only then, but the component stays, so what it said survives the refresh that ends
 *  the wait (Task 92-12: the list's row then had no Send again, and "Sent again" went with it). */
export function SendAgainButton({ clientId, requestId, title, waiting = true }: { clientId: number; requestId: number; title: string; waiting?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Focus never falls to the page (WCAG 2.4.3; Task 92-12 fix round 1, M4): the button is disabled while it sends, and in a list the
  // refresh then takes it away, so a send ends on its words; a refused one goes back to the button. Moved once React has drawn the change.
  const statusRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"status" | "button" | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    (next === "status" ? statusRef : next === "button" ? buttonRef : null)?.current?.focus();
  });

  async function again() {
    setBusy(true);
    setError(null);
    setStatus("Sending…");
    const result = await sendSigningAgain({ client_id: clientId, request_id: requestId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      focusNext.current = "button";
      return setError(result.error);
    }
    setStatus(result.data.emailed ? "Sent again. The earlier link no longer works." : "Saved, but the email has not gone yet. It is tried again within the hour.");
    focusNext.current = "status";
    router.refresh();
  }

  if (!waiting && !status && !error) return null;
  return (
    <span className="flex flex-col items-start gap-1">
      {waiting && (
        <Button ref={buttonRef} type="button" variant="outline" size="sm" disabled={busy} onClick={() => void again()}>
          Send again<span className="sr-only"> {title}</span>
        </Button>
      )}
      <span ref={statusRef} role="status" tabIndex={-1} className="meta min-h-5 rounded-sm outline-offset-2">
        {status}
      </span>
      <FormError id={`send-again-${requestId}-error`} message={error} />
    </span>
  );
}

/**
 * ES-2a fix round 1 (item 7): "Send the copy again" on a signed request whose copy-only recipients did not all get the signed copy (held by
 * a closed day, refused, failed, or no email sender then). Says how many went; the page then shows each copy's state again.
 */
export function SendCopiesAgainButton({ clientId, requestId }: { clientId: number; requestId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function again() {
    setBusy(true);
    setError(null);
    setStatus("Sending…");
    const result = await sendCopiesAgain({ client_id: clientId, request_id: requestId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    const { sent, left } = result.data;
    setStatus(left > 0 ? `Sent ${sent}. ${left} did not go; the history says why.` : sent > 0 ? `Sent ${sent === 1 ? "the copy" : `all ${sent} copies`}.` : "Every copy has gone already.");
    router.refresh();
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void again()} aria-describedby={`copies-again-${requestId}-error`}>
        Send the copy again
      </Button>
      <span role="status" className="meta min-h-5">
        {status}
      </span>
      <FormError id={`copies-again-${requestId}-error`} message={error} />
    </span>
  );
}

/**
 * The signed copy for staff with the vault power (Ruling EN149): the route checks it, a fresh MFA and logs the open for review. When the
 * server asks for a fresh code, the code form shows here, then the download is asked for again. The file is saved, never shown in the page.
 */
export function SignedCopyButton({ clientId, requestId, documentId }: { clientId: number; requestId: number; documentId: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const scans = useScanStatuses([documentId]); // fix wave B: a signed copy a grant workspace links shows its malware check
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(0); // a new code form each time the server asks for one
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    setStatus("Checking your access…");
    let answer: Response;
    try {
      answer = await fetch(`/clients/${clientId}/documents/${requestId}/signed`, { cache: "no-store" });
    } catch {
      setBusy(false);
      setStatus("");
      return setError(UNREACHABLE);
    }
    setBusy(false);
    if (answer.status === 401) {
      setAsking(true);
      setCode((n) => n + 1);
      return setStatus("Enter a code from your authenticator app to continue.");
    }
    setAsking(false);
    if (!answer.ok) {
      setStatus("");
      return setError(answer.headers.get("content-type")?.startsWith("text/plain") ? await answer.text() : "Could not open the signed copy. Try again.");
    }
    const url = URL.createObjectURL(new Blob([await answer.arrayBuffer()], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `signed-${requestId}.pdf`;
    link.hidden = true;
    holder.current?.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus("Downloaded the signed copy.");
  }

  return (
    <div ref={holder} className="flex flex-col items-start gap-2">
      <ScanChip scan={scans[documentId]} />
      <Button type="button" disabled={busy} onClick={() => void open()}>
        Download signed copy
      </Button>
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <FormError id={`signed-copy-${requestId}-error`} message={error} />
      {asking && (
        <StepUp
          key={code}
          onVerified={() => void open()}
          onCancel={() => {
            setAsking(false);
            setStatus("");
          }}
        />
      )}
    </div>
  );
}

/**
 * A new deadline (Task ES-2a, item 10): the last day the current signer's link works, tomorrow to 60 days away (`min` and `max`, in the
 * client's time zone). The link they have keeps working until the end of that day; one that expired works again. No email goes.
 */
// ES-2b fix round 1 (correctness 5): `group`, a group signing at the same time: the words name every link of the turn
export function DeadlineButton({ clientId, requestId, min, max, current, group = false }: { clientId: number; requestId: number; min: string; max: string; current: string; group?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = `deadline-${requestId}`;

  async function change(until: string) {
    setBusy(true);
    setError(null);
    setStatus("Saving…");
    const result = await changeSigningDeadline({ client_id: clientId, request_id: requestId, until }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    setStatus(group ? "Saved. Their links work until the end of that day." : "Saved. The signer's link works until the end of that day.");
    router.refresh();
  }

  return (
    <form
      method="post"
      className="flex flex-col items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void change(String(new FormData(event.currentTarget).get("until") ?? ""));
      }}
    >
      <TextField
        label="New deadline"
        id={id}
        name="until"
        type="date"
        required
        min={min}
        max={max}
        defaultValue={current}
        hint={
          group
            ? "The last day the links of the signers whose turn it is work, tomorrow to 60 days from now. The links they have keep working; no email goes."
            : "The last day the signer's link works, tomorrow to 60 days from now. The link they have keeps working; no email goes."
        }
      />
      <Button type="submit" variant="outline" size="sm" disabled={busy}>
        Change the deadline
      </Button>
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <FormError id={`${id}-error`} message={error} />
    </form>
  );
}

/**
 * Void (Task 85a): one confirm, with an optional reason. Every link stops working and every signer who had one is told by email. For the
 * sender, owners and admins (the page shows it only to them; the database checks again).
 */
export function VoidButton({ clientId, requestId }: { clientId: number; requestId: number }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasonId = `void-${requestId}-reason`;

  async function confirm(reason: string) {
    setBusy(true);
    setError(null);
    setStatus("Voiding…");
    const result = await voidSigning({ client_id: clientId, request_id: requestId, reason }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    setAsking(false);
    setStatus(`Voided. ${result.data.told === 1 ? "1 signer was" : `${result.data.told} signers were`} told by email.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {asking ? (
        <form
          method="post"
          className="flex w-full flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void confirm(String(new FormData(event.currentTarget).get("reason") ?? ""));
          }}
        >
          <p className="text-sm">Voiding stops this document for everyone. Every signing link stops working, and each signer who had one is told by email.</p>
          <label htmlFor={reasonId} className="text-sm font-medium">
            Why (optional)
          </label>
          <textarea id={reasonId} name="reason" maxLength={500} rows={2} className="rounded-md border border-border bg-card px-3 py-2 text-base" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={busy}>
              Void and tell the signers
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="outline" onClick={() => setAsking(true)}>
          Void
        </Button>
      )}
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <FormError id={`void-${requestId}-error`} message={error} />
    </div>
  );
}

/**
 * Sign in person (Task 85a): the member hosts the signer whose turn it is on this device. One click makes the one-use link (15 minutes
 * [A]); a second opens the signing page in a new tab to hand over. The member is recorded as host on the signer's events.
 */
export function InPersonButton({ clientId, signerId, name }: { clientId: number; signerId: number; name: string }) {
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    const result = await startInPerson({ client_id: clientId, signer_id: signerId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setPath(result.data.path);
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {path ? (
        <a href={path} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Open the signing page<span className="sr-only"> for {name}</span>
        </a>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void start()}>
          Sign in person<span className="sr-only"> with {name}</span>
        </Button>
      )}
      <p role="status" className="meta min-h-5">
        {path ? `Hand the device to ${name}. The page works once, for 15 minutes.` : ""}
      </p>
      <FormError id={`in-person-${signerId}-error`} message={error} />
    </div>
  );
}

/** Archive a template (Task 85b; owners and admins): it is no longer offered; documents already sent from it are not changed. */
export function ArchiveTemplateButton({ clientId, templateId, name }: { clientId: number; templateId: number; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function archive() {
    setBusy(true);
    setError(null);
    setStatus("Archiving…");
    const result = await archiveSigningTemplate({ client_id: clientId, template_id: templateId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    setStatus("Archived.");
    router.refresh();
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void archive()}>
        Archive<span className="sr-only"> {name}</span>
      </Button>
      <span role="status" className="meta min-h-5">
        {status}
      </span>
      <FormError id={`archive-template-${templateId}-error`} message={error} />
    </span>
  );
}

/**
 * Replace signer (Task 87): the sender, an owner or an admin gives a place that has not signed to another person, with why. A modal dialog
 * (the action kills a link and emails someone new): it traps focus, closes on Escape and hands focus back to the button. `current`: the
 * signer whose turn it is (their link dies now and the new person is emailed); otherwise the new person gets a link when their turn comes.
 */
export function ReplaceSignerButton({
  clientId, signerId, position, role, name, email, current,
}: { clientId: number; signerId: number; position: number; role: string; name: string; email: string; current: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState("");
  const id = `replace-${signerId}`;
  const first = newName.trim().split(/\s+/)[0] || "them";

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    setFieldErrors({});
    const result = await replaceSigner({
      client_id: clientId,
      signer_id: signerId,
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      reason: String(data.get("reason") ?? ""),
    }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setFieldErrors(("fieldErrors" in result && result.fieldErrors) || {});
      return setError(result.error);
    }
    const who = String(data.get("name") ?? "").trim();
    dialog.current?.close();
    form.reset();
    setNewName("");
    setStatus(
      result.data.emailed === null
        ? `Replaced. ${who} gets a link when their turn comes.`
        : result.data.emailed
          ? `Replaced. ${who} was emailed a link, and the earlier link stopped working.`
          : "Replaced, but the email has not gone yet. It is tried again within the hour.",
    );
    router.refresh();
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" onClick={() => dialog.current?.showModal()}>
        Replace signer<span className="sr-only"> {position}, {name}</span>
      </Button>
      <span role="status" className="meta min-h-5">
        {status}
      </span>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <form
          method="post"
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          <h2 id={`${id}-title`} className="section-title">{`Replace signer ${position} (${role})`}</h2>
          <p className="rounded-md bg-surface-2 px-3 py-2 text-sm [overflow-wrap:anywhere]">{`Now: ${name}, ${email}`}</p>
          <TextField id={`${id}-name`} name="name" label="New signer's full name" required maxLength={200} autoComplete="off" error={fieldErrors.name} value={newName} onChange={(event) => setNewName(event.target.value)} />
          <TextField id={`${id}-email`} name="email" label="New signer's email" type="email" required maxLength={320} autoComplete="off" error={fieldErrors.email} />
          <TextAreaField id={`${id}-reason`} name="reason" label="Why" required maxLength={500} rows={2} hint="Printed on the signing record." error={fieldErrors.reason} />
          <p className="text-sm">
            {current
              ? `${name}'s link stops working now. The new signer gets an email with their own link, in the same place in the order.`
              : "The new signer gets their own link when their turn comes, in the same place in the order."}
          </p>
          <FormError id={`${id}-error`} message={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {current ? `Replace and email ${first}` : "Replace"}
            </Button>
          </div>
        </form>
      </dialog>
    </span>
  );
}

const REFRESH_MS = 5_000; // [A] how often a bulk send's progress page reads again while anything waits to go

/**
 * A bulk send's controls (Task 87): Pause sending / Resume sending for owners and admins, and, while anything waits to go, the page reads
 * its progress again every 5 seconds [A] (the engine sends whether the page is open or not).
 */
export function BulkSendControls({ clientId, bulkId, paused, canManage, active }: { clientId: number; bulkId: number; paused: boolean; canManage: boolean; active: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, router]);

  async function toggle() {
    setBusy(true);
    setError(null);
    const result = await pauseBulkSend({ client_id: clientId, bulk_id: bulkId, paused: !paused }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setStatus(result.data.paused ? "Paused. Nothing more goes out until you resume it." : "Resumed. Sending carries on where it stopped.");
    router.refresh();
  }

  if (!canManage) return null;
  return (
    <span className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void toggle()}>
        {paused ? "Resume sending" : "Pause sending"}
      </Button>
      <span role="status" className="meta min-h-5">
        {status}
      </span>
      <FormError id={`bulk-${bulkId}-error`} message={error} />
    </span>
  );
}

/**
 * Task ES-2b (item 5): Save as template from a sent document (owners and admins; the page shows it only to them and the action checks
 * again): its name (the title to start with) and the exclusions box, ticked by the person saving. The new template opens in the editor.
 * Fix round 1 (M1): each signer it keeps by name and email (`fixed`) is named with a tick of its own, since they will be asked to sign every
 * document sent from it; and the form says the pages are copied as they are.
 */
export function SaveAsTemplateButton({
  clientId,
  requestId,
  title,
  excluded,
  fixed,
}: {
  clientId: number;
  requestId: number;
  title: string;
  excluded: string[];
  fixed: { name: string; email: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = `save-template-${requestId}`;

  async function save(form: HTMLFormElement) {
    const data = new FormData(form);
    const ticked = data.getAll("fixed_signers").map(String);
    const unticked = form.querySelector<HTMLInputElement>('input[name="fixed_signers"]:not(:checked)');
    if (unticked) {
      setError(FIXED_SIGNERS);
      return unticked.focus();
    }
    setBusy(true);
    setError(null);
    setStatus("Saving the template…");
    const result = await saveRequestAsTemplate({
      client_id: clientId,
      request_id: requestId,
      name: String(data.get("name") ?? ""),
      not_excluded: data.get("not_excluded") === "on",
      fixed_signers: ticked,
    }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    if (!result.ok) {
      setBusy(false);
      setStatus("");
      return setError(result.error);
    }
    setStatus("Saved. Opening the template…");
    router.push(`/clients/${clientId}/documents/templates/${result.data.template_id}?saved=1`);
  }

  if (!open) {
    return (
      <div className="flex flex-col items-start gap-1">
        <p className="meta">Save this document, its fields, its signers and its deadline as a template to send again.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          Save as a template
        </Button>
      </div>
    );
  }
  return (
    <form
      method="post"
      className="flex flex-col items-start gap-3 rounded-md border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save(event.currentTarget);
      }}
    >
      <TextField label="Template name" id={`${id}-name`} name="name" required maxLength={120} autoComplete="off" defaultValue={title} hint="Only your team sees it." />
      <p className="text-sm">Whatever is printed on the pages is copied as it is, into every document sent from this template.</p>
      {fixed.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Signers it keeps by name and email: tick each one</legend>
          {fixed.map((s) => (
            <label key={s.email} className="flex items-start gap-2 text-sm [overflow-wrap:anywhere]">
              <input type="checkbox" name="fixed_signers" value={s.email} className="mt-1 size-5 shrink-0" />
              <span>{`${s.name && s.name !== s.email ? `${s.name}, ${s.email}` : s.email} will be asked to sign every document sent from this template.`}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="not_excluded" className="mt-1 size-5 shrink-0" aria-describedby={`${id}-kinds`} />
        <span>This document is none of the kinds listed below, which cannot be signed this way.</span>
      </label>
      <ul id={`${id}-kinds`} className="meta ml-6 list-disc">
        {excluded.map((kind) => (
          <li key={kind}>{kind}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          Save as a template
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <FormError id={`${id}-error`} message={error} />
    </form>
  );
}

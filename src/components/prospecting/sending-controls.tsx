"use client";

import { CircleCheck, CircleDashed, CircleX, OctagonPause, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { useSubmit } from "@/components/use-submit";
import { savePostalAddress, sendOutreachNow, setOutreachMode, setOutreachStopped } from "@/lib/actions/sending";

// Settings → Sending's controls (Task R6c-3; spec "The one gate", Screen decisions 3 and 6; the approved mockup
// design/mocks/r6/settings-sending.html): the account's prospecting email mode, Stop all, the footer's postal address, and Waiting for
// Send. Owners and admins change the first three (the definers refuse anyone else); Send is for owners, admins and the run's reviewers.
// Words and a shape for every state.

export type EmailMode = "off" | "by_hand" | "automatic";
// C226 "any hold" (Ruling EN463 Q1, D6): Off, Stop all and Waiting for Send each say that a held run ends after 5 business days
const HELD_END = "A run held 5 business days ends, so a follow-up never goes out late.";

const MODES: { value: EmailMode; label: string; words: string }[] = [
  { value: "automatic", label: "Automatic", words: "Approved emails send by themselves inside the window, Monday to Friday, 9 a.m. to 5 p.m. where each business is." },
  { value: "by_hand", label: "By hand", words: "A person presses Send on each approved email, on Sending today." },
  { value: "off", label: "Off", words: `No prospecting email. Finding, drafting, test calls and LinkedIn tasks go on. ${HELD_END}` },
];

export function EmailModeForm({ clientId, mode, admin }: { clientId: number; mode: EmailMode; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [chosen, setChosen] = useState<EmailMode>(mode);
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    if (!(await submit(() => setOutreachMode({ client_id: clientId, mode: chosen })))) return;
    setStatus(chosen === "automatic" ? "Saved. Runs set to automatic now send inside the window." : "Saved. Every run is at this mode or lower now.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3 px-5 pb-4 max-md:px-4">
      <fieldset className="flex flex-col gap-2" disabled={!admin || busy} aria-describedby={error ? errorId : undefined}>
        <legend className="sr-only">Prospecting email mode</legend>
        {MODES.map((m) => (
          <label key={m.value} className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary has-disabled:cursor-default">
            <input type="radio" name="mode" value={m.value} className="mt-1 size-4 shrink-0" checked={chosen === m.value} onChange={() => setChosen(m.value)} />
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">{m.label}</span>
              <span className="meta whitespace-normal">{m.words}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {admin ? (
        <div>
          <Button type="submit" variant="outline" disabled={busy || chosen === mode}>
            {busy ? "Saving…" : "Save the mode"}
          </Button>
        </div>
      ) : (
        <p className="meta">Owners and admins change it.</p>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </form>
  );
}

export function StopAllControl({ clientId, stopped, admin }: { clientId: number; stopped: boolean; admin: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = useId();

  async function toggle() {
    if ((await submit(() => setOutreachStopped({ client_id: clientId, stopped: !stopped }))) !== null) router.refresh();
  }

  return (
    <div className="flex flex-col gap-3 px-5 pb-4 max-md:px-4">
      {stopped ? (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <OctagonPause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>
            <b>All prospecting email is stopped.</b> Nothing sends from any run until an owner or admin turns it back on. Finding, drafting and
            replies go on. {HELD_END}
          </span>
        </p>
      ) : (
        <p className="meta max-w-prose">{`Holds every prospecting email in every run at once. Finding, drafting and replies go on. ${HELD_END}`}</p>
      )}
      {admin ? (
        <div>
          <Button type="button" variant={stopped ? "outline" : "destructive"} disabled={busy} aria-describedby={error ? errorId : undefined} onClick={toggle}>
            {busy ? "Saving…" : stopped ? "Turn sending back on" : "Stop all prospecting email"}
          </Button>
        </div>
      ) : (
        <p className="meta">Owners and admins turn it on and off.</p>
      )}
      <FormError id={errorId} message={error} />
    </div>
  );
}

export function PostalAddressForm({ clientId, address, admin }: { clientId: number; address: string | null; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const postal = String(new FormData(event.currentTarget).get("postal_address") ?? "");
    if (!(await submit(() => savePostalAddress({ client_id: clientId, postal_address: postal })))) return;
    setStatus("Postal address saved. Every prospecting email's footer uses it.");
    router.refresh();
  }

  if (!admin) return <p className="px-5 pb-4 text-sm max-md:px-4">{address ?? "No postal address yet: prospecting email waits for one, and runs cannot start."}</p>;
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2 px-5 pb-4 max-md:px-4">
      <div className="w-full max-w-xl">
        <TextField id="postal_address" label="Postal address for the footer" defaultValue={address ?? ""} autoComplete="street-address" error={fieldErrors.postal_address}
          hint="One line, as it should read in every email: a street address or a PO Box." />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={error && !fieldErrors.postal_address ? errorId : undefined}>
          {busy ? "Saving…" : "Save the address"}
        </Button>
      </div>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </form>
  );
}

export type WaitingRow = {
  checkId: number;
  business: string;
  step: number | null;
  approved: string; // "Approved by Dana Reyes at Oct 27, 9:58 AM", in words already
  mailbox: string | null;
  pressedBy: string | null; // who pressed Send, in words; null until then
  held: string | null; // why the email waits now, in words
  canSend: boolean;
  failed: string | null; // its last send failed (fix round 1, EN457 M4): why, in words; it waits for Send again
  ends?: string | null; // when its held run ends unless it goes (C226; EN463 D6), in words
};

function SendButton({ clientId, row, stopped }: { clientId: number; row: WaitingRow; stopped: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = useId();
  async function send() {
    if ((await submit(() => sendOutreachNow({ client_id: clientId, check_id: row.checkId }))) !== null) router.refresh();
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" size="sm" disabled={busy || stopped} aria-label={`Send the email to ${row.business}`} aria-describedby={error ? errorId : stopped ? "send-stopped" : undefined} onClick={send}>
        <Send aria-hidden="true" />
        {busy ? "Sending…" : "Send"}
      </Button>
      <FormError id={errorId} message={error} />
    </div>
  );
}

// Each email's state in words: waiting for a person's Send, or Send pressed and on its way (or held, with why), or its send failed (and it
// waits for Send again, fix round 1 EN457 M4).
function state(row: WaitingRow) {
  if (row.failed) return <Chip tone="danger"><CircleX aria-hidden="true" />{`Not sent: ${row.failed}`}</Chip>;
  if (!row.pressedBy) return <Chip tone="neutral"><CircleDashed aria-hidden="true" />Waiting for Send</Chip>;
  if (row.held) return <Chip tone="warning"><CircleX aria-hidden="true" />{`Held: ${row.held}`}</Chip>;
  return <Chip tone="success"><CircleCheck aria-hidden="true" />{`Send pressed by ${row.pressedBy}`}</Chip>;
}

// Task R6c-4 (carry C226): Sending today lists them grouped by mailbox, one list (with its own caption) per mailbox.
export function WaitingForSend({ clientId, rows, stopped, caption = "Approved emails waiting for a person to press Send", notice = true }: {
  clientId: number; rows: WaitingRow[]; stopped: boolean; caption?: string; notice?: boolean; // notice: this list says Stop all is on (one list of the page does)
}) {
  if (rows.length === 0) return <p className="border-t px-5 py-4 text-sm max-md:px-4">No email is waiting for Send.</p>;
  // fix round 1 (EN457 M4): while Stop all is on, Send is off, and the list says so
  const columns: DataColumn<WaitingRow>[] = [
    {
      header: "Email",
      phone: "title",
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold [overflow-wrap:anywhere]">{row.business || "A lead"}</span>
          <span className="meta whitespace-normal">{`${row.step === 1 || row.step === null ? "First email" : `Follow-up, step ${row.step}`}. ${row.approved}`}</span>
          {row.ends && <span className="meta whitespace-normal">{row.ends}</span>}
        </span>
      ),
    },
    { header: "From", phone: "meta", cell: (row) => <span className="[overflow-wrap:anywhere]">{row.mailbox ?? "No mailbox yet"}</span> },
    { header: "State", phone: "meta", cell: state },
    {
      header: <span className="sr-only">Send</span>,
      phone: "below",
      cell: (row) => (row.canSend && (!row.pressedBy || row.failed) ? <SendButton clientId={clientId} row={row} stopped={stopped} /> : null),
    },
  ];
  return (
    <>
      {stopped && notice && (
        <p id="send-stopped" role="status" className="flex items-start gap-2 border-t px-5 py-3 text-sm max-md:px-4">
          <OctagonPause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          Stop all prospecting email is on, so Send is off. Turn sending back on to send these.
        </p>
      )}
      <DataList caption={caption} rows={rows} rowKey={(row) => row.checkId} columns={columns} bare className="border-t" />
      {notice && <p className="meta border-t px-5 py-3 max-md:px-4">{`An email waiting for Send is held too. ${HELD_END}`}</p>}
    </>
  );
}

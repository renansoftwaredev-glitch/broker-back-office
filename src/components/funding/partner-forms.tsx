"use client";

import { CircleCheck, CirclePause, CirclePlay, CircleX, Copy, Eye, FilePlus2, Plus, Send, Wallet } from "lucide-react";
import { RecordHeader } from "@/components/record-header";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import {
  addPartner,
  type BulkLinks,
  decidePartnerApplication,
  decidePartnerClaim,
  type LinkOutcome,
  savePartnerDocuments,
  savePartnerProgram,
  sendAllPartnerSignInLinks,
  sendPartnerSignInLink,
  setPartnerCommission,
  setPartnerSignup,
  setPartnerStatus,
  updatePartner,
  updatePartnerPerson,
} from "@/lib/actions/partners";
import { addPartnerStarterDocuments, sendPartnerDocument } from "@/lib/actions/signing";
import type { DocumentKind } from "@/lib/partners/documents";
import { plural } from "@/lib/format";
import { PARTNER_KINDS, PROGRAM_KINDS } from "@/lib/partners/kinds";

// The partner portal's staff forms (Task 94a; mockups mock-partners-list and mock-partner-detail). Each says what happened in a status
// line; the page refreshes from the server after a change.

const text = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? "");

/** What the email outcome reads as. */
export function linkWords(outcome: LinkOutcome, to: string): string {
  if (outcome === "sent") return `We emailed ${to} a sign-in link. It works for 15 minutes.`;
  if (outcome === "no_sender") return "No email went: connect an email account in Settings, Connections, then press Send a sign-in link.";
  return "The email did not go. Press Send a sign-in link to try again.";
}

function Status({ message }: { message: string }) {
  return (
    <p role="status" className="min-h-5 text-sm">
      {message}
    </p>
  );
}

/** Start the program, or change its name and type. */
export function ProgramForm({ clientId, program }: { clientId: number; program: { name: string; kind: string; isNew: boolean } }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus("");
    const saved = await submit(() => savePartnerProgram({ client_id: clientId, name: text(form, "program_name"), kind: text(form, "program_kind") }));
    if (!saved) return;
    setStatus(program.isNew ? "" : "Program saved.");
    if (!program.isNew) close();
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex max-w-xl flex-col gap-4">
      <TextField label="Program name" id="program_name" defaultValue={program.name} required maxLength={120} hint="Partners see this name when they sign in and in their emails." error={fieldErrors.name} />
      <SelectField label="Program type" id="program_kind" defaultValue={program.kind} error={fieldErrors.kind}>
        {PROGRAM_KINDS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <FormError id="program-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          {program.isNew ? "Start the program" : "Save program"}
        </Button>
      </div>
      <Status message={status} />
    </form>
  );
}

/** Add a partner and the person who signs in; the person gets a sign-in link by email. */
export function AddPartnerForm({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus("");
    const to = text(form, "partner_email").trim();
    const added = await submit(() =>
      addPartner({
        client_id: clientId,
        name: text(form, "partner_name"),
        kind: text(form, "partner_kind"),
        person: text(form, "partner_person"),
        email: to,
        earns_commission: text(form, "earns_commission") === "yes",
      }),
    );
    if (!added) return;
    form.reset();
    setStatus(`Partner added. ${linkWords(added.email, to)}`);
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <TextField label="Partner name" id="partner_name" required maxLength={200} hint="The firm, or the person if they work alone." error={fieldErrors.name} />
      <SelectField label="Type" id="partner_kind" defaultValue="iso" error={fieldErrors.kind}>
        {PARTNER_KINDS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <TextField label="Person's name" id="partner_person" required maxLength={200} autoComplete="off" hint="The person who signs in." error={fieldErrors.person} />
      <TextField label="Person's email" id="partner_email" type="email" required maxLength={254} autoComplete="off" error={fieldErrors.email} />
      <div className="sm:col-span-2">
        <CommissionChoice id="add" value={false} error={fieldErrors.earns_commission} />
      </div>
      <div className="flex flex-col gap-3 sm:col-span-2">
        <FormError id="add-partner-error" message={error} />
        <div>
          <Button type="submit" disabled={busy}>
            <Send aria-hidden="true" />
            Add and send sign-in link
          </Button>
        </div>
        <Status message={status} />
      </div>
    </form>
  );
}

/** "Earns commission" (EN212, EN212b): Yes or No, No to start. No: no W-9 is asked for, and the agreement has no pay clause. */
function CommissionChoice({ id, value, error }: { id: string; value: boolean; error?: string }) {
  const radio = "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-4 text-sm has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary";
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-commission-hint${error ? ` ${id}-commission-error` : ""}`}>
      <legend className="mb-1 text-sm font-medium">Earns commission</legend>
      <div className="flex flex-wrap gap-2">
        <label className={radio}>
          <input type="radio" name="earns_commission" value="no" defaultChecked={!value} className="size-4 accent-primary" />
          No
        </label>
        <label className={radio}>
          <input type="radio" name="earns_commission" value="yes" defaultChecked={value} className="size-4 accent-primary" />
          Yes
        </label>
      </div>
      <p id={`${id}-commission-hint`} className="text-sm text-muted-foreground">
        Yes: they sign the agreement with commission and give a W-9. No: they sign the agreement without pay, and no tax form is asked for.
      </p>
      <FormError id={`${id}-commission-error`} message={error ?? null} />
    </fieldset>
  );
}

/** Change whether a partner earns commission (owners and admins; audited). */
export function CommissionForm({ clientId, partner }: { clientId: number; partner: { id: number; earns: boolean } }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await submit(() => setPartnerCommission({ client_id: clientId, id: partner.id, earns_commission: text(form, "earns_commission") === "yes" })))) return;
    close();
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <CommissionChoice id="edit" value={partner.earns} error={fieldErrors.earns_commission} />
      <FormError id="commission-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Edit the partner's name and type. */
export function PartnerDetailsForm({ clientId, partner }: { clientId: number; partner: { id: number; name: string; kind: string } }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await submit(() => updatePartner({ client_id: clientId, id: partner.id, name: text(form, "details_name"), kind: text(form, "details_kind") })))) return;
    close();
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <TextField label="Partner name" id="details_name" defaultValue={partner.name} required maxLength={200} error={fieldErrors.name} />
      <SelectField label="Type" id="details_kind" defaultValue={partner.kind} error={fieldErrors.kind}>
        {PARTNER_KINDS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <FormError id="details-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          Save details
        </Button>
      </div>
    </form>
  );
}

/** Edit the person who signs in. A new email signs them out. */
export function PersonForm({ clientId, person }: { clientId: number; person: { id: number; name: string; email: string } }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await submit(() => updatePartnerPerson({ client_id: clientId, id: person.id, name: text(form, "person_name"), email: text(form, "person_email") })))) return;
    close();
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <TextField label="Person's name" id="person_name" defaultValue={person.name} required maxLength={200} error={fieldErrors.name} />
      <TextField
        label="Person's email"
        id="person_email"
        type="email"
        defaultValue={person.email}
        required
        maxLength={254}
        hint="Changing the email signs them out. Their old sign-in links stop working."
        error={fieldErrors.email}
      />
      <FormError id="person-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          Save person
        </Button>
      </div>
    </form>
  );
}

/** "Send a sign-in link" to the person (owners and admins). */
export function SendLinkButton({ clientId, userId, email, paused }: { clientId: number; userId: number; email: string; paused: boolean }) {
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const sent = await submit(() => sendPartnerSignInLink({ client_id: clientId, user_id: userId }));
    if (sent) setStatus(linkWords(sent.email, email));
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={busy || paused} aria-describedby={paused ? "send-link-paused" : undefined}>
          <Send aria-hidden="true" />
          Send a sign-in link
        </Button>
      </div>
      {paused && (
        <p id="send-link-paused" className="meta">
          Resume the partner to send a link.
        </p>
      )}
      <FormError id="send-link-error" message={error} />
      <Status message={status} />
    </form>
  );
}

/** What "Send a sign-in link to all active partners" did, in counts only (never who). */
/** What "Add the starter documents" says: what was added, or that nothing was (92-6 carry). */
export function starterWords(added: number): string {
  if (added === 0) return "Nothing was added: the partner documents already have a template each.";
  if (added === 3 /* the agreement, its version without pay, the W-9 */) return "The starter agreements and W-9 were added as templates and chosen. Have your lawyer review them before you send them.";
  return added === 1
    ? "1 starter template was added and chosen. Have your lawyer review it before you send it."
    : `${added} starter templates were added and chosen. Have your lawyer review them before you send them.`;
}

export function bulkWords(result: BulkLinks): string {
  if (result.noSender) return "No email went: connect an email account in Settings, Connections, then try again.";
  const words = [`Sent ${plural(result.sent, "sign-in link")}.`];
  if (result.limited) words.push(`${plural(result.limited, "partner")} already had 3 links that still work, so got no new one.`);
  if (result.failed) words.push(`${plural(result.failed, "email")} did not go. Try again in a few minutes.`);
  // Task 92-7 (C60)
  if (result.noPerson === 1) words.push("1 partner has no one to sign in, so got none: add a person on its page.");
  else if (result.noPerson > 1) words.push(`${result.noPerson} partners have no one to sign in, so got none: add a person on their pages.`);
  return words.join(" ");
}

/** "Send a sign-in link to all active partners" (EN222; owners and admins): one confirm step, then one fresh link to the person of each
 *  active partner, with the same limits as one link. Focus never falls to the page: Cancel, Escape and a finished send put it back on the
 *  button. */
export function SendAllLinks({ clientId, active }: { clientId: number; active: number }) {
  const { busy, error, submit } = useSubmit();
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState("");
  // set before the other button mounts; its ref takes focus once (Task 92-12, C94 and C128: a requestAnimationFrame could run before React
  // had put that button on the page, above all after the send's await, and focus fell to the page)
  const wantFocus = useRef(false);
  const takeFocus = (button: HTMLButtonElement | null) => {
    if (button && wantFocus.current) {
      wantFocus.current = false;
      button.focus();
    }
  };
  const close = () => {
    wantFocus.current = true;
    setAsking(false);
  };
  async function send() {
    setStatus("");
    const done = await submit(() => sendAllPartnerSignInLinks({ client_id: clientId }));
    if (!done) return;
    setStatus(bulkWords(done));
    close();
  }
  return (
    <div className="flex flex-col gap-2">
      {asking ? (
        <div
          role="group"
          aria-labelledby="send-all-question"
          className="flex flex-col gap-2 rounded-lg border bg-card p-3"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) close();
          }}
        >
          <p id="send-all-question" className="text-sm font-medium">{`Email a sign-in link to all ${plural(active, "active partner")}? Each link works once, for 15 minutes.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={takeFocus} type="button" disabled={busy} onClick={send}>
              Send the links
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button
            ref={takeFocus}
            type="button"
            variant="outline"
            onClick={() => {
              setStatus("");
              wantFocus.current = true;
              setAsking(true);
            }}
          >
            <Send aria-hidden="true" />
            Send a sign-in link to all active partners
          </Button>
        </div>
      )}
      <FormError id="send-all-error" message={error} />
      <Status message={status} />
    </div>
  );
}

/** Pause (after a confirm step) or resume a partner. Focus never falls to the page (WCAG 2.4.3): Cancel, Escape and a finished change put
 *  it on the Pause partner or Resume partner button that is shown next. */
export function StatusButton({ clientId, partner }: { clientId: number; partner: { id: number; name: string; status: string } }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [asking, setAsking] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // set before the next toggle button mounts; its ref takes focus once
  const wantFocus = useRef(false);
  const takeFocus = (button: HTMLButtonElement | null) => {
    if (button && wantFocus.current) {
      wantFocus.current = false;
      button.focus();
    }
  };
  const paused = partner.status === "paused";
  async function change() {
    if (!(await submit(() => setPartnerStatus({ client_id: clientId, id: partner.id, status: paused ? "active" : "paused" })))) return;
    wantFocus.current = true;
    // pausing keeps the question up (disabled) until the refreshed page shows Resume, so focus moves straight there
    if (paused) setAsking(false);
    router.refresh();
  }
  function cancel() {
    wantFocus.current = true;
    setAsking(false);
  }
  if (paused) {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button ref={takeFocus} type="button" variant="outline" disabled={busy} onClick={change}>
            <CirclePlay aria-hidden="true" />
            Resume partner
          </Button>
        </div>
        <FormError id="status-error" message={error} />
      </div>
    );
  }
  if (!asking) {
    return (
      <div>
        <Button
          ref={takeFocus}
          type="button"
          variant="outline"
          onClick={() => {
            setAsking(true);
            requestAnimationFrame(() => confirmRef.current?.focus());
          }}
        >
          <CirclePause aria-hidden="true" />
          Pause partner
        </Button>
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-labelledby="pause-question"
      className="flex flex-col gap-2 rounded-lg border bg-card p-3"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) cancel();
      }}
    >
      <p id="pause-question" className="text-sm font-medium">{`Pause ${partner.name}? They are signed out and their sign-in links stop working.`}</p>
      <div className="flex flex-wrap gap-2">
        <Button ref={confirmRef} type="button" disabled={busy} onClick={change}>
          Pause
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
      </div>
      <FormError id="status-error" message={error} />
    </div>
  );
}

/** The program's sign-in address with a Copy button. */
export function CopyAddress({ url }: { url: string }) {
  const [copied, setCopied] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("Address copied.");
    } catch {
      setCopied("Could not copy. Select the address and copy it.");
    }
  }
  return (
    <div className="card flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <span className="meta">Partners sign in at</span>
      <span className="text-sm font-medium break-all">{url}</span>
      <Button type="button" variant="outline" size="sm" onClick={copy} aria-label="Copy the sign-in address">
        <Copy aria-hidden="true" />
        Copy
      </Button>
      <p role="status" className="meta w-full">
        {copied}
      </p>
    </div>
  );
}

// Broker P1 Task 3 (spec 6.1): agents who asked to join on /partners/<code>/join and confirmed their email. Approve adds them and sends the
// invite, the agreement and the W-9; Decline emails a short no. Hidden when nothing waits.
export type WaitingRequest = { id: number; name: string; company: string; email: string; phone: string; date: string };

export function WaitingRequests({ clientId, requests, canDecide }: { clientId: number; requests: WaitingRequest[]; canDecide: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  const [shown, setShown] = useState(requests.length > 0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  if (requests.length > 0 && !shown) setShown(true);
  async function decide(request: WaitingRequest, approve: boolean) {
    setSaid("");
    const result = await submit(() => decidePartnerApplication({ client_id: clientId, id: request.id, approve }));
    if (!result) return;
    const { email, documents } = result as { email: LinkOutcome; documents: boolean };
    setSaid(
      approve
        ? `${request.name} is a partner now.${email === "sent" ? " We emailed their sign-in link." : " Their sign-in link did not go: send it from their page."}${documents ? " The agreement and W-9 are on their way." : " Send the agreement and W-9 from their page."}`
        : `${request.name}'s request is declined.${email === "sent" ? " We emailed them." : ""}`,
    );
    headingRef.current?.focus();
    router.refresh();
  }
  if (!shown) return null;
  return (
    <section aria-labelledby="requests-heading" className="card flex flex-col">
      <div className="flex flex-col gap-1 px-5 pt-5">
        <h2 id="requests-heading" ref={headingRef} tabIndex={-1} className="section-title outline-none">
          Waiting for approval
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">These agents asked to join and confirmed their email. Approve them to send their sign-in link, partner agreement and W-9.</p>
      </div>
      <p role="status" className="min-h-5 px-5 pt-2 text-sm">
        {said}
      </p>
      {error && (
        <div className="px-5 pb-2">
          <FormError id="requests-error" message={error} />
        </div>
      )}
      {requests.length === 0 ? (
        <p className="meta px-5 pb-5">Nothing waiting.</p>
      ) : (
        <ul className="divide-y border-t">
          {requests.map((request) => (
            <li key={request.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
              <div className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium">{`${request.name}, ${request.company}`}</span>
                <span className="meta">{`${request.email} · ${request.phone} · ${request.date}`}</span>
              </div>
              {canDecide ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={busy} onClick={() => decide(request, true)} aria-label={`Approve ${request.name}`}>
                    <CircleCheck aria-hidden="true" />
                    Approve
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => decide(request, false)} aria-label={`Decline ${request.name}`}>
                    <CircleX aria-hidden="true" />
                    Decline
                  </Button>
                </div>
              ) : (
                <span className="meta">An owner or admin decides.</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "Let agents sign up": turns /partners/<code>/join on or off, and shows its address while on. */
export function SignupSwitch({ clientId, on, url }: { clientId: number; on: boolean; url: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [checked, setChecked] = useState(on); // shown at once; put back if the save fails
  async function toggle(next: boolean) {
    setChecked(next);
    if (await submit(() => setPartnerSignup({ client_id: clientId, on: next }))) router.refresh();
    else setChecked(!next);
  }
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4" checked={checked} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        Let agents sign up
      </label>
      <p className="max-w-prose text-sm text-muted-foreground">
        {checked ? `Agents ask to join at ${url}. You approve each one under Waiting for approval.` : "Off: agents join only when you add them."}
      </p>
      {error && <FormError id="signup-error" message={error} />}
    </div>
  );
}

export type Claim = { id: number; partner: string; partnerId: number; date: string; owner: string; business: string; contact: { id: number; name: string } | null };

/** "Referrals to check" (Task 94b; spec §9.3): referrals of contacts the client already had. Owners and admins give the partner credit
 *  (the contact's open deal in the program pipeline, or a new one, becomes the partner's) or none; the contact itself never changes. A
 *  decided row leaves the list, focus goes to the heading and the status line says what happened. */
// Task 98-3 (audit P3): the card shows only once there is a referral to check; after the last decision it stays, with its result line.
export function ClaimsSection({ clientId, claims, canDecide }: { clientId: number; claims: Claim[]; canDecide: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  const [shown, setShown] = useState(claims.length > 0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  if (claims.length > 0 && !shown) setShown(true);
  async function decide(claim: Claim, approve: boolean) {
    setSaid("");
    if (!(await submit(() => decidePartnerClaim({ client_id: clientId, id: claim.id, approve })))) return;
    setSaid(approve ? `${claim.partner} gets credit for ${claim.business}.` : `${claim.partner} gets no credit for ${claim.business}.`);
    headingRef.current?.focus();
    router.refresh();
  }
  if (!shown) return null;
  return (
    <section aria-labelledby="claims-heading" className="card flex flex-col">
      <div className="flex flex-col gap-1 px-5 pt-5">
        <h2 id="claims-heading" ref={headingRef} tabIndex={-1} className="section-title outline-none">
          Referrals to check
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          These businesses were already your contacts when a partner referred them. Nothing about the contact changed. Decide whether the partner gets credit.
        </p>
      </div>
      <p role="status" className="min-h-5 px-5 pt-2 text-sm">
        {said}
      </p>
      {error && (
        <div className="px-5 pb-2">
          <FormError id="claims-error" message={error} />
        </div>
      )}
      {claims.length === 0 ? (
        <p className="meta px-5 pb-5">Nothing to check.</p>
      ) : (
        <ul className="divide-y border-t">
          {claims.map((claim) => (
            <li key={claim.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
              <div className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium">{claim.business}</span>
                <span className="meta">{`${claim.owner} · referred by `}<Link href={`/clients/${clientId}/funding/partners/${claim.partnerId}`} className="underline underline-offset-4 hover:no-underline">{claim.partner}</Link>{` · ${claim.date}`}</span>
                {claim.contact && (
                  <span className="meta">
                    {"Matches "}
                    <Link href={`/clients/${clientId}/contacts/${claim.contact.id}`} className="underline underline-offset-4 hover:no-underline">
                      {claim.contact.name}
                    </Link>
                  </span>
                )}
              </div>
              {canDecide ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={busy} onClick={() => decide(claim, true)} aria-label={`Give ${claim.partner} credit for ${claim.business}`}>
                    <CircleCheck aria-hidden="true" />
                    Give credit
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => decide(claim, false)} aria-label={`No credit for ${claim.partner} on ${claim.business}`}>
                    <CircleX aria-hidden="true" />
                    No credit
                  </Button>
                </div>
              ) : (
                <span className="meta">An owner or admin decides.</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the agreement and the W-9 (Task 94c; spec §10.3)

/** "Send the agreement" / "Send the W-9" (owners and admins): from the program's template, by email, through the e-sign. */
export function SendDocumentButton({ clientId, partnerId, kind, label, again }: { clientId: number; partnerId: number; kind: DocumentKind; label: string; again: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const sent = await submit(() => sendPartnerDocument({ client_id: clientId, partner_id: partnerId, kind }));
    if (!sent) return;
    setStatus(sent.emailed ? "Sent. We emailed them a link to sign." : "Made, but the email did not go. Open it and press Send again.");
    router.refresh();
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col items-start gap-1.5 sm:items-end">
      <Button type="submit" variant={again ? "outline" : "default"} size="sm" disabled={busy}>
        <Send aria-hidden="true" />
        {label}
      </Button>
      <FormError id={`send-${kind}-error`} message={error} />
      <Status message={status} />
    </form>
  );
}

/** The taxpayer ID's Reveal: the vault's own dialog (a reason, a fresh code, logged). */
export function TinReveal({ id, kind }: { id: number; kind: string }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Reveal the ${kind}`}
        onClick={(event) => {
          opener.current = event.currentTarget;
          setOpen(true);
        }}
      >
        <Eye aria-hidden="true" />
        Reveal
      </Button>
      {open && (
        <VaultOpenDialog
          item={{ kind: "value", id, name: kind }}
          onClose={() => {
            setOpen(false);
            opener.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** Program settings: which templates go out as the partner agreement and the W-9, or Trifecta's starter ones in one click. */
export function PartnerDocumentsForm({ clientId, templates, current }: { clientId: number; templates: { id: number; name: string }[]; current: { agreement: number | null; w9: number | null; unpaid: number | null } }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const starter = useSubmit();
  const [status, setStatus] = useState("");
  const id = (form: HTMLFormElement, name: string) => Number(text(form, name)) || null;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus("");
    const saved = await submit(() =>
      savePartnerDocuments({
        client_id: clientId,
        agreement_template_id: id(form, "agreement_template"),
        w9_template_id: id(form, "w9_template"),
        unpaid_agreement_template_id: id(form, "unpaid_agreement_template"),
      }),
    );
    if (saved) {
      setStatus("Partner documents saved.");
      router.refresh();
    }
  }
  async function addStarter() {
    setStatus("");
    const made = await starter.submit(() => addPartnerStarterDocuments({ client_id: clientId }));
    if (made) {
      setStatus(starterWords(made.added));
      router.refresh();
    }
  }
  const select = (name: string, label: string, value: number | null) => (
    <SelectField label={label} id={name} defaultValue={value ? String(value) : ""} key={`${name}-${value}`}>
      <option value="">None chosen</option>
      {templates.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </SelectField>
  );
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
        {select("agreement_template", "Partner agreement (earns commission)", current.agreement)}
        {select("unpaid_agreement_template", "Partner agreement (no commission)", current.unpaid)}
        {select("w9_template", "W-9 (earns commission only)", current.w9)}
        <FormError id="partner-documents-error" message={error} />
        <div>
          <Button type="submit" disabled={busy}>
            Save partner documents
          </Button>
        </div>
      </form>
      <div className="flex flex-col items-start gap-2 border-t pt-4">
        <p className="text-sm text-muted-foreground">
          No templates yet? Add the starter agreements (with and without commission) and W-9. They are placeholders: have your lawyer review them
          before you send them.
        </p>
        <Button type="button" variant="outline" disabled={starter.busy} onClick={addStarter}>
          <FilePlus2 aria-hidden="true" />
          Add the starter documents
        </Button>
        <FormError id="partner-starter-error" message={starter.error} />
      </div>
      <Status message={status} />
    </div>
  );
}

// The Partners page's header (Task 98-3, 92-7 carry): Add a partner (owners and admins) is its primary and opens the form under the
// header, never always open; Commissions (money holders) is a link beside it.
export function PartnersHeader({ intro, meta, commissionsHref, addForm }: { intro: string; meta?: string; commissionsHref: string | null; addForm: ReactNode | null }) {
  return (
    <RecordHeader
      title="Partners"
      intro={intro}
      meta={meta}
      extra={
        commissionsHref && (
          <Link href={commissionsHref} className={buttonVariants({ variant: "outline" })}>
            <Wallet aria-hidden="true" />
            Commissions
          </Link>
        )
      }
      primary={addForm ? "add" : undefined}
      panels={addForm ? [{ key: "add", label: "Add a partner", title: "Add a partner", icon: <Plus aria-hidden="true" />, content: addForm }] : []}
      menuLabel="More partner actions"
    />
  );
}

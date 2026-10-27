"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { eraseLead } from "@/lib/actions/outreach";
import { approveFirstEmails, doNotCall, doNotContact } from "@/lib/actions/prospecting";

// The lead drawer's actions (Task R6a-7; the mock lead-drawer.html; EN434 M1): Approve the first email shown in the drawer; and, when they ask,
// Do not contact (their address, their website's domain and their number, for good), Do not call (their number, for good) and Erase (owners
// and admins: the lead's data goes, its address is blocked for every account, and, when chosen, the contact and company the lead made go too;
// the erasure is in the audit log). Each asks first in a modal <dialog> that names what it does. Fix round 1 (EN462): the box to remove the
// contact and company starts ticked (Q4); the dialog says plainly what stays (R2), and after Erase the page says what went and what stayed,
// and why (the erasure's reason codes in the query: never an address).
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const dialogClass = "m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]";

export function ApproveEmail({ clientId, checkId, name }: { clientId: number; checkId: number; name: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <div><Button type="button" disabled={busy} onClick={async () => {
        setBusy(true);
        setError(null);
        try {
          const result = await approveFirstEmails({ clientId, checkIds: [checkId] });
          if (!result.ok) setError(result.error);
          else if (result.data.refused.length) setError(result.data.refused[0]!.error);
          else setStatus(`${name}'s email approved.`);
        } catch {
          setError(OFFLINE);
        }
        setBusy(false);
      }}>Approve</Button></div>
      <p role="status" className="text-sm">{status}</p>
      <FormError id="approve-one-error" message={error} />
    </div>
  );
}

export function LeadActions({ clientId, leadId, name, address, domain, phone, admin, contact, made, blocked, backHref }: {
  clientId: number; leadId: number; name: string; address: string | null; domain: string | null; phone: string | null; admin: boolean;
  contact: boolean; made: { contact: boolean; company: boolean }; blocked: { contact: string | null; call: string | null }; backHref: string;
}) {
  const router = useRouter();
  const contactDialog = useRef<HTMLDialogElement>(null);
  const callDialog = useRef<HTMLDialogElement>(null);
  const eraseDialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [removeCrm, setRemoveCrm] = useState(true);
  const madeContact = contact && made.contact;
  const crm = [madeContact && "the contact", made.company && "the company"].filter(Boolean).join(" and ");
  const [sure, setSure] = useState(false);

  async function run(dialog: HTMLDialogElement | null, act: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await act();
      if (!result.ok) setError(result.error ?? "Something went wrong.");
      else {
        dialog?.close();
        setStatus(done);
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  // Erase, then the queue, told what went and what stayed: "removed", or the reason it stays (absent: the lead had none)
  async function erase() {
    setBusy(true);
    setError(null);
    try {
      const result = await eraseLead({ clientId, leadId, removeCrm });
      if (!result.ok) {
        setError(result.error);
        return setBusy(false);
      }
      eraseDialog.current?.close();
      const query = new URLSearchParams({ erased: "1" });
      const contactWas = result.data.contactRemoved ? "removed" : result.data.contactKept;
      const companyWas = result.data.companyRemoved ? "removed" : result.data.companyKept;
      if (contactWas) query.set("contact", contactWas);
      if (companyWas) query.set("company", companyWas);
      router.push(`${backHref}&${query}`);
    } catch {
      setError(OFFLINE);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {blocked.contact && <p className="text-sm"><b>On Do not contact.</b> Its address and website&apos;s domain are blocked for every run.</p>}
      {blocked.call && <p className="text-sm"><b>On Do not call.</b> Calls to its number are refused.</p>}
      <div className="flex flex-wrap gap-2">
        {!blocked.contact && <Button type="button" variant="outline" onClick={() => contactDialog.current?.showModal()}>Do not contact</Button>}
        {!blocked.call && phone && <Button type="button" variant="outline" onClick={() => callDialog.current?.showModal()}>Do not call</Button>}
        {admin && <Button type="button" variant="outline" onClick={() => { setSure(false); setRemoveCrm(true); eraseDialog.current?.showModal(); }}>Erase</Button>}
      </div>
      <p role="status" className="text-sm">{status}</p>
      <FormError id="lead-action-error" message={error} />

      <dialog ref={contactDialog} aria-labelledby="dnc-title" className={dialogClass}>
        <h2 id="dnc-title" className="section-title">Do not contact {name}?</h2>
        <p className="mt-2 text-sm">Use this when they ask not to hear from us. This blocks, for every run in this account:</p>
        <ul className="mt-1 list-disc pl-5 text-sm">
          {address && <li>the address {address}</li>}
          {domain && <li>their website&apos;s domain, {domain}</li>}
          {phone && <li>the phone {phone}</li>}
        </ul>
        <p className="mt-2 meta">Blocks are never removed. An address on a free-mail domain such as gmail.com blocks only the address, never the whole domain.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => contactDialog.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => run(contactDialog.current, () => doNotContact({ clientId, leadId }), `${name} is on Do not contact.`)}>Block this business</Button>
        </div>
      </dialog>

      <dialog ref={callDialog} aria-labelledby="dncall-title" className={dialogClass}>
        <h2 id="dncall-title" className="section-title">Mark {phone} as do not call?</h2>
        <p className="mt-2 text-sm">{name} asked not to be called. Calls to this number are refused from here on, in every run. Email is not blocked by this; use Do not contact for that.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => callDialog.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => run(callDialog.current, () => doNotCall({ clientId, leadId }), `${phone} is on Do not call.`)}>Do not call</Button>
        </div>
      </dialog>

      <dialog ref={eraseDialog} aria-labelledby="erase-title" className={dialogClass}>
        <h2 id="erase-title" className="section-title">Erase {name}?</h2>
        <p className="mt-2 text-sm">For an erasure request. This can&apos;t be undone. It deletes the lead, its facts, its checks and its email draft, and keeps a scrambled copy of the address, so this business is never emailed again.</p>
        {contact && !made.contact && <p className="mt-2 text-sm">Its contact stays in Contacts: it was there before this lead.</p>}
        {crm && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={removeCrm} onChange={(e) => setRemoveCrm(e.target.checked)} className="mt-1" />
            <span>Also remove {crm} this lead made <span className="meta block">Each stays if something else points at it, such as a deal or an email already sent.</span></span>
          </label>
        )}
        {crm && !removeCrm && (
          <p className="mt-2 text-sm">
            {madeContact ? `Unticked, the contact ${address ?? ""} stays in Contacts${made.company ? ", and so does the company" : ""}.` : "Unticked, the company stays in Companies."}
          </p>
        )}
        <label className="mt-3 flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          I understand this can&apos;t be undone
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => eraseDialog.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy || !sure}
            onClick={erase}>Erase</Button>
        </div>
      </dialog>
    </div>
  );
}

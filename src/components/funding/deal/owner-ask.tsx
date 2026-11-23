"use client";

import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { askOwnerToSign } from "@/lib/actions/links";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { renderTemplate } from "@/lib/funding/templates";

export type AskedOwner = { id: number; first: string; name: string; email: string | null };

/**
 * Ask Luis (Task F2-C2, funding F-2 spec §6.3, §6.4): one owner's one button, on the Missing band's card and the Apply phase's owner line.
 * Any member presses it. The Send dialog shows owner_sign_ready to that owner exactly as it goes (subject, body with "[your link]", the
 * footer); Send asks the owner on their own link (askOwnerToSign: made, or their open one reused), then approves the email, which the send
 * gate sends. Where no client email can go (`copyLink`: a demo client, §16, or one without the lender hub), it asks and shows the owner's
 * link once with Copy link and the message to send from your own email or phone.
 */
export function OwnerAsk({ opportunityId, owner, business, footer, copyLink, quiet = false }: {
  opportunityId: number;
  owner: AskedOwner;
  business: string; // the client's name, as the email says it
  footer: string | null; // the funding footer the email ends with; null: no business address yet
  copyLink: boolean;
  quiet?: boolean; // the outline style: on the Apply phase's list (EN908 M6), or once asked
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [copy, setCopy] = useState<string | null>(null);
  const who = owner.first || "the owner";
  const email = renderTemplate("owner_sign_ready", { first_name: owner.first || "there", business, link: "[your link]" });

  async function press() {
    setStatus("");
    setError(null);
    if (!copyLink) return openModal(dialog);
    setBusy(true);
    try {
      const made = await askOwnerToSign({ opportunity_id: opportunityId, contact_id: owner.id, copy: true });
      if (!made.ok) return setStatus(made.error);
      setCopy(made.data.link);
      router.refresh();
    } catch {
      setStatus("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const asked = await askOwnerToSign({ opportunity_id: opportunityId, contact_id: owner.id });
      if (!asked.ok) return setError(asked.error);
      const done = await approveClientMessage({ opportunity_id: opportunityId, template: "owner_sign_ready", item_keys: [], reminders: false, values: { contact_id: owner.id } });
      setStatus(done.ok ? `Sent to ${who}. The email goes within the minute.` : `${who} is now asked on their own link, but the email did not go: ${done.error}`);
      dialog.current?.close();
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant={quiet ? "outline" : "default"}
        aria-label={`Ask ${who} to add their details and sign`}
        disabled={busy}
        className="self-start max-md:h-11 max-md:w-full"
        onClick={() => void press()}
      >
        <Send aria-hidden="true" />
        {`Ask ${who}`}
      </Button>
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      {copy && <LinkShownOnce path={copy} message={(url) => renderTemplate("owner_sign_ready", { first_name: owner.first || "there", business, link: url }).body} />}
      <Modal dialog={dialog} title={`Ask ${who} to sign the application`} busy={busy} wide>
        <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">To</dt>
            <dd className="break-words">{`${owner.name} · ${owner.email ?? ""}`}</dd>
            <dt className="text-muted-foreground">When</dt>
            <dd>Now, within the minute</dd>
            <dt className="text-muted-foreground">Subject</dt>
            <dd className="break-words">{email.subject}</dd>
          </dl>
          <div className="rounded-md border bg-surface-2 px-4 py-3 text-sm whitespace-pre-line break-words">
            {email.body}
            {footer ? `\n\n${footer}` : ""}
          </div>
          {!footer && <p className="meta">{FOOTER_MISSING}</p>}
          <p className="meta">Pressing Send is your approval of this email. It is recorded with your name and the time.</p>
          <FormError id={`owner-ask-error-${owner.id}`} message={error} />
          <div className="flex justify-end gap-2 max-md:flex-col-reverse">
            <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} className="max-md:h-11" onClick={() => void send()}>
              <Send aria-hidden="true" />
              Send
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

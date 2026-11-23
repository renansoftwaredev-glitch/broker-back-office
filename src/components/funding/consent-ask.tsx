"use client";

import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { askLenderConsent } from "@/lib/actions/links";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { cap } from "@/lib/funding/headline";
import { renderTemplate } from "@/lib/funding/templates";

// Who is asked and how (the deal page's): the contact's first name, "Dana Wells · dana@example.com" for the Send dialog's To line (null: no
// email to send to), the client's name the email says, its footer, and whether no client email can go (a demo client, or no lender hub).
export type ConsentContext = { first: string; to: string | null; business: string; footer: string | null; copyLink: boolean };

/**
 * "Ask Dana to allow these lenders" (Task F2-H, Must fix 2): one button where packaging was refused for want of the client's application
 * consent. Any member presses it. The Send dialog shows lenders_consent_ready as it goes; Send asks for every lender named at once
 * (askLenderConsent: one request naming them, on the deal's link), then approves the email, which the send gate sends. Where no client email
 * can go (`copyLink`), it asks and shows the link once with Copy link and the message to send from your own email or phone. The client's page
 * names the lenders, and they agree in one step; then Package again.
 */
export function ConsentAsk({ opportunityId, product, card, lenders, ask }: {
  opportunityId: number;
  product: string;
  card: boolean;
  lenders: { id: number; name: string; issuer: string | null }[];
  ask: ConsentContext;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [copy, setCopy] = useState<string | null>(null);
  const who = ask.first || "the client";
  const label = `Ask ${who} to allow these lenders`;
  const email = (link: string) => renderTemplate("lenders_consent_ready", { first_name: ask.first || "there", business: ask.business, link });
  const asked = { opportunity_id: opportunityId, product, card, lenders: lenders.map((l) => ({ lender_id: l.id, issuer: l.issuer })) };

  async function press() {
    setStatus("");
    setError(null);
    if (!ask.copyLink) return openModal(dialog);
    setBusy(true);
    try {
      const made = await askLenderConsent({ ...asked, copy: true });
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
      const made = await askLenderConsent(asked);
      if (!made.ok) return setError(made.error);
      const done = await approveClientMessage({ opportunity_id: opportunityId, template: "lenders_consent_ready", item_keys: [], reminders: false });
      setStatus(done.ok ? `Sent to ${who}. The email goes within the minute. Package again once ${who} agrees.` : `${cap(who)} is now asked on their link, but the email did not go: ${done.error}`);
      dialog.current?.close();
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!ask.copyLink && ask.to === null) return <p className="text-sm">{`Add ${who}'s email to ask them to allow these lenders.`}</p>;
  const names = lenders.map((l) => l.name).join(", ");
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">{`${cap(who)} has not allowed us to send the application to ${names} yet.`}</p>
      <Button type="button" disabled={busy} className="self-start max-md:h-11 max-md:w-full" onClick={() => void press()}>
        <Send aria-hidden="true" />
        {label}
      </Button>
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      {copy && <LinkShownOnce path={copy} message={(url) => email(url).body} />}
      <Modal dialog={dialog} title={label} sub={names} busy={busy} wide>
        <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">To</dt>
            <dd className="break-words">{ask.to}</dd>
            <dt className="text-muted-foreground">When</dt>
            <dd>Now, within the minute</dd>
            <dt className="text-muted-foreground">Subject</dt>
            <dd className="break-words">{email("[your link]").subject}</dd>
          </dl>
          <div className="rounded-md border bg-surface-2 px-4 py-3 text-sm whitespace-pre-line break-words">
            {email("[your link]").body}
            {ask.footer ? `\n\n${ask.footer}` : ""}
          </div>
          {!ask.footer && <p className="meta">{FOOTER_MISSING}</p>}
          <p className="meta">Pressing Send is your approval of this email. It is recorded with your name and the time.</p>
          <FormError id={`consent-ask-error-${opportunityId}`} message={error} />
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

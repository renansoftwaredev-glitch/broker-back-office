"use client";

import { Link2, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { askApplication } from "@/lib/actions/links";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { cap } from "@/lib/funding/headline";
import { renderTemplate } from "@/lib/funding/templates";

const OFFLINE = "Could not reach the server. Check your connection and try again.";

// F2-B (funding F-2 spec §16, N6), F2-H: where no client email can go (a demo client, which sends nothing, or one without the lender hub), the
// Apply phase opens the applicant's own page by its link: a token of its own for the deal's open link that asks the application (made now
// when there is none: askApplication), shown once with Copy link and the message to send from your own email or phone.
export function ApplicantLinkCopy({ opportunityId, first, business, demo = true }: { opportunityId: number; first: string; business: string; demo?: boolean }) {
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const whose = first ? `${first}'s` : "the client's";

  async function make() {
    setBusy(true);
    setError("");
    try {
      const made = await askApplication({ opportunity_id: opportunityId, copy: true });
      if (made.ok && made.data.link) setPath(made.data.link);
      else if (!made.ok) setError(made.error);
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  if (path) return <LinkShownOnce path={path} message={(url) => renderTemplate("application_ready", { first_name: first || "there", business, link: url }).body} />;
  return (
    <div className="flex flex-col gap-1">
      <p className="meta">
        {demo
          ? `This is a demo client, so no email goes. Open ${whose} application with its link.`
          : `Emails to clients need the lender hub, so copy ${whose} application link and send it yourself.`}
      </p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void make()} className="self-start max-md:h-11 max-md:w-full">
        <Link2 aria-hidden="true" />
        Get the link
      </Button>
      <p role="status" className="text-sm text-destructive empty:hidden">
        {error}
      </p>
    </div>
  );
}

/**
 * Send the application (Task F2-H, Must fix 1): the Apply phase's one button on a business funding file whose application is not signed.
 * The Send dialog shows application_ready as it goes; Send asks on the applicant's link (askApplication: the open link that asks the
 * application, or one made now as the online application makes it), then approves the email, which the send gate sends.
 */
export function ApplicationSend({ opportunityId, first, to, business, footer, again = false, quiet = false }: {
  opportunityId: number;
  first: string;
  to: string; // "Dana Wells · dana@example.com"
  business: string; // the client's name, as the email says it
  footer: string | null; // the funding footer the email ends with; null: no business address yet
  again?: boolean; // fix round 1 (EN933, 2): emailed before, so the button says Send again
  quiet?: boolean; // W-1 (c): the headline's button says the same step, so this one is secondary
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const who = first || "the client";
  const email = renderTemplate("application_ready", { first_name: first || "there", business, link: "[your link]" });

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const asked = await askApplication({ opportunity_id: opportunityId });
      if (!asked.ok) return setError(asked.error);
      const done = await approveClientMessage({ opportunity_id: opportunityId, template: "application_ready", item_keys: [], reminders: false });
      if (!done.ok) return setError(done.error);
      setStatus(`Sent to ${who}. The email goes within the minute.`);
      dialog.current?.close();
      router.refresh();
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant={quiet ? "outline" : "default"}
        disabled={busy}
        className="self-start max-md:h-11 max-md:w-full"
        onClick={() => {
          setStatus("");
          setError(null);
          openModal(dialog);
        }}
      >
        <Send aria-hidden="true" />
        {again ? "Send again" : "Send the application"}
      </Button>
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <Modal dialog={dialog} title={`Send ${who} the application`} busy={busy} wide>
        <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
          <p className="meta">{`${cap(who)} fills in the rest, adds the secure details and the documents, and signs on this link.`}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">To</dt>
            <dd className="break-words">{to}</dd>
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
          <FormError id={`application-send-error-${opportunityId}`} message={error} />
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

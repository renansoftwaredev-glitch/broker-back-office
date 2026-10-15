"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { createConnectInvite, revokeConnectInvite } from "@/lib/actions/connections";

// "Send an invite link" on the Google and Stripe cards (engine Task 69), for owners and admins: a link the client opens to connect its own
// account, with no sign-in and no password shared. Two clicks: "Send an invite link", then Copy. The link is shown this once (only its hash
// is kept); after a refresh the card says where the invite stands, in words, with "Cancel the invite" while it is open.
export type InviteView = { id: number; line: string; open: boolean };

export function ConnectInvite({ clientId, provider, label, invite }: { clientId: number; provider: "google" | "stripe"; label: string; invite: InviteView | null }) {
  const router = useRouter();
  const id = useId();
  const { formRef, busy, error, submit } = useSubmit();
  const [link, setLink] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (link) inputRef.current?.focus(); // the new link, ready to copy (WCAG 2.4.3)
  }, [link]);

  async function send() {
    setStatus("");
    const made = await submit(() => createConnectInvite({ client_id: clientId, provider }));
    if (!made) return;
    setLink(made.link);
    router.refresh();
  }
  async function cancel() {
    if (!invite) return;
    setStatus("");
    if (!(await submit(() => revokeConnectInvite({ id: invite.id })))) return;
    setLink(null);
    setStatus("The invite is cancelled. Its link no longer works.");
    router.refresh();
  }
  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setStatus("Link copied.");
    } catch {
      inputRef.current?.select();
      setStatus("Could not copy. The link is selected: copy it with your keyboard.");
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate aria-label={`${label} invite link`} className="mt-1 flex flex-col gap-2 border-t pt-3">
      {!link && <p className={invite ? "text-sm" : "meta"}>{invite?.line ?? `Or send the client a link to connect their own ${label} account. No password is shared.`}</p>}
      {link ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-link`} className="text-sm font-medium">
            Invite link for the client: works once, for 7 days
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              id={`${id}-link`}
              readOnly
              value={link}
              onFocus={(event) => event.currentTarget.select()}
              className={`h-9 min-w-0 flex-1 basis-72 ${control}`}
            />
            <Button type="button" variant="outline" onClick={copy}>
              Copy
            </Button>
          </div>
          <p className="meta">Shown only this once. Send it to the client from your own email or phone. A new link cancels this one.</p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={send}>
            {invite?.open ? "Send a new invite link" : "Send an invite link"}
          </Button>
          {invite?.open && (
            <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>
              Cancel the invite
            </Button>
          )}
        </div>
      )}
      <FormError id={`${id}-error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </form>
  );
}

"use client";

import { ArrowRight, Landmark, RefreshCw, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Modal, openModal } from "@/components/calendars/shared";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { confirmBalance, startRenewal } from "@/lib/actions/renewals";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { type PaidDown, paidDownLine, pointLine, RENEWAL_WORDS, type renewalStep } from "@/lib/funding/renewals";
import { renderTemplate } from "@/lib/funding/templates";
import { addDays } from "@/lib/time";

// The Funded phase's "Paid down" block (funding F-2 spec §10.4, F2-F): how far our funding is paid down (the estimate, labelled as one, or
// the lender's figure with its day), the renewal check, and the next step as the one primary button (G1): Confirm the balance (the
// lender's figure, as of a day after the funding), Email {first} about a renewal (once it is due: the Send dialog with renewal_ready,
// shown as it goes), Start the renewal (a new business funding deal, opened at once). Once a renewal deal names the file, its link. Fix
// round 1 (EN928, I1, M9): without the lender hub, or with no row of ours, the line and Start the renewal only.
export function RenewalBlock(p: {
  clientId: number;
  opportunityId: number;
  advanceId: number | null; // our funding's row, open (null: none to confirm)
  paid: PaidDown | null;
  checkOn: string | null;
  fundedOn: string | null;
  step: ReturnType<typeof renewalStep>;
  renewal: { id: number; name: string } | null;
  hub: boolean; // the lender hub: the renewal check, the balance and the email are its (I1)
  lender: string;
  first: string; // the contact's first name; "" when there is none
  business: boolean; // business funding: the email and Start the renewal (G5)
  today: string;
  to: { name: string; email: string } | null; // the deal's contact, with an address
  clientName: string; // {business} in the email: the client's own business
  footer: string | null;
}) {
  const router = useRouter();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const emailDialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); // the block's
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const who = p.first || "the client";
  const email = renderTemplate("renewal_ready", { first_name: p.first || "there", business: p.clientName });
  const firstDay = p.fundedOn ? addDays(p.fundedOn, 1) : undefined;

  // one action at a time; its refusal shows where it was pressed
  async function run(what: () => Promise<string | null>, show: (message: string | null) => void) {
    setBusy(true);
    show(null);
    try {
      show(await what());
    } catch {
      show("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const confirm = (form: HTMLFormElement) =>
    run(async () => {
      const data = new FormData(form);
      const done = await confirmBalance({ advance_id: p.advanceId!, balance: String(data.get("balance") ?? ""), as_of: String(data.get("as_of") ?? "") });
      if (!done.ok) {
        setFieldErrors(done.fieldErrors ?? {});
        return done.fieldErrors ? null : done.error;
      }
      setFieldErrors({});
      confirmDialog.current?.close();
      setStatus(`Saved the balance ${p.lender} gave you.`);
      router.refresh();
      return null;
    }, setDialogError);

  const send = () =>
    run(async () => {
      const done = await approveClientMessage({ opportunity_id: p.opportunityId, template: "renewal_ready", item_keys: [], reminders: false });
      if (!done.ok) return done.error;
      emailDialog.current?.close();
      setStatus(`Approved the email to ${who}. It goes within the minute.`);
      router.refresh();
      return null;
    }, setDialogError);

  const start = () =>
    run(async () => {
      const done = await startRenewal({ opportunity_id: p.opportunityId });
      if (!done.ok) return done.error;
      router.push(`/clients/${p.clientId}/opportunities/${done.data.id}`);
      return null;
    }, setError);

  const variant = (key: typeof p.step.primary) => (p.step.primary === key ? "default" : "outline");
  const buttons = [
    ...(p.step.primary === "email" && p.to
      ? [
          <Button key="email" type="button" variant={variant("email")} disabled={busy} className="max-md:h-11" onClick={() => { setDialogError(null); openModal(emailDialog); }}>
            <Send aria-hidden="true" />
            {RENEWAL_WORDS.email(who)}
          </Button>,
        ]
      : []),
    ...(p.advanceId !== null
      ? [
          <Button key="confirm" type="button" variant={variant("confirm")} disabled={busy} className="max-md:h-11" onClick={() => { setDialogError(null); setFieldErrors({}); openModal(confirmDialog); }}>
            <Landmark aria-hidden="true" />
            {RENEWAL_WORDS.confirm}
          </Button>,
        ]
      : []),
    ...(p.business && !p.renewal
      ? [
          <Button key="start" type="button" variant={variant("start")} disabled={busy} className="max-md:h-11" onClick={() => void start()}>
            <RefreshCw aria-hidden="true" />
            {RENEWAL_WORDS.start}
          </Button>,
        ]
      : []),
  ];
  // the primary first (G1)
  buttons.sort((a, b) => Number(b.key === p.step.primary) - Number(a.key === p.step.primary));

  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-[62ch] text-sm font-medium">{paidDownLine(p.paid, p.lender)}</p>
      {p.hub && p.paid !== null && <p className="meta max-w-[62ch]">{pointLine(p.checkOn)}</p>}
      {p.renewal ? (
        <p className="text-sm">
          {"Renewal started: "}
          <AppLink href={`/clients/${p.clientId}/opportunities/${p.renewal.id}`}>
            {p.renewal.name}
            <ArrowRight aria-hidden="true" className="ml-1 inline size-3.5" />
          </AppLink>
        </p>
      ) : (
        p.step.why && <p className="meta max-w-[62ch]">{p.step.why}</p>
      )}
      {buttons.length > 0 && <div className="flex flex-wrap items-center gap-2 max-md:flex-col max-md:items-stretch">{buttons}</div>}
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <FormError id="renewal-error" message={error} />

      <Modal dialog={confirmDialog} title={RENEWAL_WORDS.confirm} sub={RENEWAL_WORDS.hint} busy={busy}>
        <form
          method="post"
          noValidate
          className="flex flex-col gap-4 px-5 pb-5 max-md:px-4"
          onSubmit={(event) => {
            event.preventDefault();
            void confirm(event.currentTarget);
          }}
        >
          <TextField label={RENEWAL_WORDS.balance(p.lender)} id="renewal-balance" name="balance" inputMode="decimal" autoComplete="off" hint={RENEWAL_WORDS.balanceHint} error={fieldErrors.balance ?? null} />
          <TextField label={RENEWAL_WORDS.asOf} id="renewal-as-of" name="as_of" type="date" defaultValue={p.today} min={firstDay} max={p.today} error={fieldErrors.as_of ?? null} />
          <FormError id="renewal-dialog-error" message={dialogError} />
          <div className="flex justify-end gap-2 max-md:flex-col-reverse">
            <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => confirmDialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} className="max-md:h-11">
              {RENEWAL_WORDS.save}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal dialog={emailDialog} title={RENEWAL_WORDS.email(who)} busy={busy} wide>
        {p.to && (
          <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">To</dt>
              <dd className="break-words">{`${p.to.name} · ${p.to.email}`}</dd>
              <dt className="text-muted-foreground">When</dt>
              <dd>Now, within the minute</dd>
              <dt className="text-muted-foreground">Subject</dt>
              <dd className="break-words">{email.subject}</dd>
            </dl>
            <div className="rounded-md border bg-surface-2 px-4 py-3 text-sm whitespace-pre-line break-words">
              {`${email.body}\n\nUnsubscribe: [unsubscribe link]${p.footer ? `\n\n${p.footer}` : ""}`}
            </div>
            {!p.footer && <p className="meta">{FOOTER_MISSING}</p>}
            <p className="meta">
              {`This goes only if ${who} agreed to emails about other funding. Pressing Send is your approval of this email. It is recorded with your name and the time.`}
            </p>
            <FormError id="renewal-email-error" message={dialogError} />
            <div className="flex justify-end gap-2 max-md:flex-col-reverse">
              <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => emailDialog.current?.close()}>
                Cancel
              </Button>
              <Button type="button" disabled={busy} className="max-md:h-11" onClick={() => void send()}>
                <Send aria-hidden="true" />
                Send
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

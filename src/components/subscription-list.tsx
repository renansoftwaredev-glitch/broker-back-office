"use client";

import { Info } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { cancelSubscription } from "@/lib/actions/payments";
import { dayWords } from "@/lib/format";
import { CAPABILITIES, isPaymentProvider } from "@/lib/payments/capabilities";
import { nextWords, planName, priceWords, providerName, type SubscriptionView, subscriptionRunning, subscriptionState } from "@/lib/payments/subscription-view";

// The contact's subscriptions at the payment provider (engine Task 37), distinct from repeating invoices (Task 35, under Invoices): each
// plan, its state in words, its price and what comes next. Owners and admins cancel one with a confirm in words: at the end of the period
// already paid (the default: the customer keeps what they paid for) or now. For a funding or credit-repair client only members with the
// money power see any of it (EN10): the others get "—".
export function SubscriptionList(props: { subscriptions: SubscriptionView[]; firstName: string | null; timeZone: string; canSee: boolean; admin: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [open, setOpen] = useState<number | null>(null);
  const [when, setWhen] = useState<"period_end" | "now">("period_end");
  const [notice, setNotice] = useState("");
  const legend = useRef<HTMLLegendElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const openers = useRef(new Map<number, HTMLButtonElement>());
  const refocus = useRef<number | "notice" | "form" | null>(null);
  useEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    refocus.current = null;
    (target === "notice" ? noticeRef.current : target === "form" ? legend.current : openers.current.get(target))?.focus();
  });

  if (!props.canSee)
    return (
      <p className="text-sm">
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not shown.</span> <span className="meta">Only owners, admins and staff with the money permission see this client&apos;s subscriptions.</span>
      </p>
    );

  const who = props.firstName?.trim() || "The customer";
  const close = (id: number) => {
    setOpen(null);
    refocus.current = id;
  };
  async function confirm(event: FormEvent<HTMLFormElement>, sub: SubscriptionView) {
    event.preventDefault();
    setNotice("");
    if (await submit(() => cancelSubscription({ subscription_id: sub.id, when }))) {
      setOpen(null);
      refocus.current = "notice";
      setNotice(
        when === "now"
          ? `${planName(sub)} is cancelled.`
          : `${planName(sub)} ends${sub.next_charge_on ? ` on ${dayWords(sub.next_charge_on)}` : " at the end of its period"}. Nothing more is charged.`,
      );
      router.refresh();
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p ref={noticeRef} tabIndex={-1} role="status" className="text-sm empty:sr-only focus:outline-none">
        {notice}
      </p>
      {props.subscriptions.length === 0 ? (
        <p className="meta">No subscriptions.</p>
      ) : (
        <ul aria-label="Subscriptions" className="flex flex-col divide-y text-sm">
          {props.subscriptions.map((sub) => {
            const state = subscriptionState(sub);
            const name = planName(sub);
            const provider = providerName(sub.provider);
            const cancels = props.admin && subscriptionRunning(sub) && !sub.cancel_at_period_end && isPaymentProvider(sub.provider) && CAPABILITIES[sub.provider].cancelSubscription;
            const endsNow = props.admin && subscriptionRunning(sub) && sub.cancel_at_period_end;
            return (
              <li key={sub.id} className="flex flex-col gap-1 py-3 first:pt-0 [overflow-wrap:anywhere]">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{name}</span>
                  <Chip tone={state.tone} dot>
                    {state.words}
                  </Chip>
                </span>
                <span className="meta">
                  {priceWords(sub)} · {provider} · {nextWords(sub, props.timeZone)}
                </span>
                {(cancels || endsNow) && open !== sub.id && (
                  <span className="mt-1 flex flex-wrap gap-2">
                    <Button
                      ref={(el) => void (el ? openers.current.set(sub.id, el) : openers.current.delete(sub.id))}
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`${endsNow ? "End now" : "Cancel subscription"}: ${name}`}
                      onClick={() => {
                        setWhen(endsNow ? "now" : "period_end");
                        setOpen(sub.id);
                        refocus.current = "form";
                      }}
                    >
                      {endsNow ? "End it now" : "Cancel subscription"}
                    </Button>
                  </span>
                )}
                {open === sub.id && (
                  <form method="post" aria-label={`Cancel ${name}`} onSubmit={(event) => confirm(event, sub)} className="mt-2 flex max-w-xl flex-col gap-3 rounded-lg border bg-muted/60 p-4">
                    <fieldset className="flex flex-col gap-1">
                      <legend ref={legend} tabIndex={-1} className="mb-2 font-semibold focus:outline-none">
                        When should {props.firstName?.trim() ? `${who}'s` : "the"} {name} end?
                      </legend>
                      {!endsNow && (
                        <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1">
                          <input type="radio" name={`when-${sub.id}`} value="period_end" className="mt-0.5 size-4" checked={when === "period_end"} onChange={() => setWhen("period_end")} />
                          <span>
                            At the end of the paid period{sub.next_charge_on ? `, ${dayWords(sub.next_charge_on)}` : ""}
                            <span className="meta block">
                              {who} keeps it until then. {provider} charges nothing more.
                            </span>
                          </span>
                        </label>
                      )}
                      <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1">
                        <input type="radio" name={`when-${sub.id}`} value="now" className="mt-0.5 size-4" checked={when === "now"} onChange={() => setWhen("now")} />
                        <span>
                          Now
                          <span className="meta block">It ends today. {provider} charges nothing more and refunds nothing on its own.</span>
                        </span>
                      </label>
                    </fieldset>
                    <p className="meta">This is done at {provider} and cannot be undone here.</p>
                    <FormError id={`cancel-${sub.id}-error`} message={error} />
                    <span className="flex flex-wrap gap-2">
                      <Button type="submit" variant="destructive" disabled={busy}>
                        {busy ? "Cancelling…" : "Cancel subscription"}
                      </Button>
                      <Button type="button" variant="ghost" disabled={busy} onClick={() => close(sub.id)}>
                        Keep it
                      </Button>
                    </span>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex gap-2 text-sm leading-5 text-muted-foreground">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        Plans at your payment provider, which charges the saved card. Repeating invoices are different: this app sends them, and they are under Invoices.
      </p>
    </div>
  );
}

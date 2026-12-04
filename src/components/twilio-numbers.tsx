"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import {
  attachTwilioNumbers,
  listTwilioNumbers,
  listTwilioServices,
  moveTwilioNumber,
  moveTwilioNumberBack,
  type TwilioAccountView,
  type TwilioServiceRow,
  chooseTwilioService,
} from "@/lib/actions/connections";
import type { ActionResult } from "@/lib/actions/result";
import { A2P_STATUS_LABELS } from "@/lib/connectors/twilio/a2p-checks";
import { CAMPAIGN_WORDS, forgetWords, MOVE_WARNING, NUMBER_WARNING, numberWords, oneAddressWords, type TwilioNumber } from "@/lib/connectors/twilio/spec";

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

// Settings, Phone numbers (Task F2-O, Rulings EN963, EN964), owners and admins while Twilio is connected: every number of the connected
// Twilio account with its state in words, and one press for each: use a free number (the CRM's own Messaging Service), or, on a
// registered service shared with GoHighLevel, move a number here and back. The Messaging Service texts go through, and a choice of
// another; a shared one that sends every text to one address is said plainly. The Connections card links here (one list).
export function TwilioAccountNumbers({ clientId, serviceName }: { clientId: number; serviceName: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [view, setView] = useState<TwilioAccountView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [services, setServices] = useState<TwilioServiceRow[] | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null); // fix round 2 (N2): the gone move whose Clear asks first
  const titleId = useId();
  const errorId = useId();

  const load = useCallback(() => {
    listTwilioNumbers({ client_id: clientId }).then(
      (result) => (result.ok ? setView(result.data) : setLoadError(result.error)),
      () => setLoadError(OFFLINE),
    );
  }, [clientId]);
  useEffect(load, [load]);

  async function act<T>(work: () => Promise<ActionResult<T>>, said: (data: T) => string) {
    setStatus("");
    const done = await submit(work);
    if (!done) return;
    setStatus(said(done));
    setServices(null);
    load();
    router.refresh();
  }
  const press = (n: TwilioNumber) =>
    n.action === "use"
      ? act(() => attachTwilioNumbers({ client_id: clientId, provider_refs: [n.provider_ref] }), (d) => (d.attached.length ? `In use here now: ${d.attached.join(", ")}.` : `Used elsewhere, so not added: ${d.elsewhere.join(", ")}.`))
      : n.action === "move"
        ? act(() => moveTwilioNumber({ client_id: clientId, provider_ref: n.provider_ref }), (d) => `Moved here: ${d.e164}.`)
        : act(() => moveTwilioNumberBack({ client_id: clientId, provider_ref: n.provider_ref }), (d) => `Moved back: ${d.e164}.`);
  async function choose() {
    setStatus("");
    const done = await submit(() => listTwilioServices({ client_id: clientId }));
    if (done) setServices(done.services);
  }
  const pick = (row: TwilioServiceRow | null) =>
    act(() => chooseTwilioService({ client_id: clientId, service_sid: row?.sid ?? null }), (d) => `Texts go through ${row?.name ?? "the CRM's own Messaging Service"} now. A2P: ${A2P_STATUS_LABELS[d.a2p].toLowerCase()}.`);

  const service = view?.service ?? null;
  const shown = (n: TwilioNumber) => (n.name === n.e164 ? n.e164 : `${n.name} (${n.e164})`);
  const label = (n: TwilioNumber) => (n.action === "back" ? "Move back" : n.action === "move" && n.state !== "free" ? "Move here" : "Use this number");
  return (
    <section aria-labelledby={titleId} className="card flex min-w-0 flex-col gap-3 px-5 py-4 max-md:px-4">
      <h2 id={titleId} className="section-title">
        In your Twilio account
      </h2>
      {loadError && <FormError id={`${errorId}-load`} message={loadError} />}
      {!loadError && !view && <p className="meta" role="status">Reading the numbers in this Twilio account…</p>}
      {view && (
        <>
          {service && (
            <p className="text-sm max-w-prose">
              Texts go through the Messaging Service {service.name}.{service.shared && " It is shared: the CRM changes only the numbers you move here."}
            </p>
          )}
          {service?.shared && service.oneAddress !== null && <p className="text-sm max-w-prose font-medium">{oneAddressWords(service.name, service.oneAddress === "" ? null : service.oneAddress)}</p>}
          {view.numbers.length === 0 ? (
            <p className="meta">This Twilio account has no numbers yet. Add one below.</p>
          ) : (
            <ul aria-label="Numbers in the Twilio account" className="flex flex-col gap-2">
              {view.numbers.map((n) => (
                <li key={n.provider_ref} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {shown(n)}: {numberWords(n)}
                  </span>
                  {n.action && (
                    <Button type="button" variant="outline" size="sm" disabled={busy} aria-describedby={error ? errorId : undefined} onClick={() => void press(n)}>
                      {label(n)}
                      <span className="sr-only"> {n.e164}</span>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {/* fix round 1 (review I3): a stored move whose number is no longer in this account (released, or another account's) */}
          {view.gone.length > 0 && (
            <ul aria-label="Moved here before, no longer in this Twilio account" className="flex flex-col gap-2">
              {view.gone.map((m) => (
                <li key={m.provider_ref} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {m.e164}: moved here before, no longer in this Twilio account{m.was && `; its texts went to ${m.was}`}
                  </span>
                  {forgetting === m.provider_ref ? (
                    <span role="group" aria-label={`Clear ${m.e164}?`} className="flex w-full flex-col gap-2">
                      <span>{forgetWords(m.e164, m.was)}</span>
                      <span className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={busy}
                          autoFocus
                          onClick={() => {
                            setForgetting(null);
                            void act(() => moveTwilioNumberBack({ client_id: clientId, provider_ref: m.provider_ref }), (d) => `Cleared: ${d.e164}.`);
                          }}
                        >
                          Yes, forget it
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => setForgetting(null)}>
                          Cancel
                        </Button>
                      </span>
                    </span>
                  ) : (
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setForgetting(m.provider_ref)}>
                      Clear
                      <span className="sr-only"> {m.e164}</span>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {view.numbers.some((n) => n.action === "use") && <p className="meta max-w-prose">{NUMBER_WARNING}</p>}
          {view.numbers.some((n) => n.action === "move" || n.action === "back") && <p className="meta max-w-prose">{MOVE_WARNING}</p>}
          {services === null ? (
            <div>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void choose()}>
                Choose another Messaging Service
              </Button>
            </div>
          ) : (
            <ul aria-label="Messaging Services in the Twilio account" className="flex flex-col gap-2 border-t pt-3">
              {services.map((row) => (
                <li key={row.sid} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {row.name}: {CAMPAIGN_WORDS[row.a2p]}, {plural(row.numbers, "number")}
                    {row.current && " (in use)"}
                  </span>
                  {!row.current && (
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void pick(row)}>
                      Use {row.name}
                    </Button>
                  )}
                </li>
              ))}
              {/* the CRM's own service, when the account no longer has one (serviceName, "<brand> <client id>", above is the CRM's own too) */}
              {service?.shared && !services.some((row) => row.name === serviceName) && (
                <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                  <span>A new Messaging Service the CRM makes for this business</span>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void pick(null)}>
                    Use the CRM&apos;s own service
                  </Button>
                </li>
              )}
            </ul>
          )}
        </>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </section>
  );
}

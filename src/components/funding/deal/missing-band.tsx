"use client";

import { Bell, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import type { Ask, BandCard } from "@/components/funding/deal/band";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { createDocumentLink } from "@/lib/actions/links";
import { askClientForStip } from "@/lib/actions/offers";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { renderTemplate } from "@/lib/funding/templates";

const REMINDERS = "Remind by email on day 1, 3 and 7 until it is uploaded";

// The Missing band (F1-6b, spec §17.1 item 3): every item the file still needs, one card each (three across at 1440, stacked on a phone),
// with Ask (not asked yet) or Remind (asked) opening the Send dialog (§15.2): the exact email (subject, body with "[your link]" where the
// link goes, and the footer), to whom, when, and the reminders on day 1, 3 and 7, on by default. Send is the person's approval: the
// database queues the email (client_message_approve) and the engine sends it with the link's own token. A refusal (FN003, FN010, "already
// sent") shows in the dialog in its own words. A card's line says where the item stands.
export function MissingBand({ heading, cards, to, business, footer, ids }: {
  heading: string;
  cards: BandCard[];
  to: { first: string; name: string; email: string | null } | null; // the deal's contact; null: no contact, so nothing is asked
  business: string; // the client's name, as the email says it
  footer: string | null; // the funding footer the email ends with; null: no business address yet
  ids: { client: number; contact: number | null; opportunity: number };
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [card, setCard] = useState<BandCard | null>(null);
  const [reminders, setReminders] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const who = to?.first || "the client";

  const ask = card?.ask ?? null;
  const template = ask === null ? null : ask.kind === "remind" ? ask.template : ask.kind === "stip" ? "stip_requested" : "documents_missing";
  const email = card && template ? renderTemplate(template, { first_name: to?.first || "there", business, link: "[your link]", missing: "1", total: "1", stip: card.title, count: "1" }) : null;

  function open(next: BandCard) {
    setCard(next);
    setReminders(true);
    setError(null);
    openModal(dialog);
  }

  async function send(a: Ask) {
    setBusy(true);
    setError(null);
    const approve = (tpl: "documents_missing" | "stip_requested", key: string) => approveClientMessage({ opportunity_id: ids.opportunity, template: tpl, item_keys: [key], reminders });
    try {
      let unsent: string | null = null;
      if (a.kind === "stip") {
        const done = await askClientForStip({ stip_id: a.stipId, reminders });
        if (!done.ok) return setError(done.error);
        unsent = done.data.unsent;
      } else if (a.kind === "document") {
        // a staff link that asks for the item, then the email for it on that link (the approval finds the link that asks)
        const made = await createDocumentLink({ client_id: ids.client, contact_id: ids.contact!, opportunity_id: ids.opportunity, documents: [{ title: a.title, class: a.class, item_key: a.key }], authorizations: [] });
        if (!made.ok) return setError(made.error);
        const done = await approve("documents_missing", a.key);
        if (!done.ok) unsent = `${a.title} is now asked on the client's link, but the email did not go: ${done.error} Use Remind to send it.`;
      } else {
        const done = await approve(a.template, a.key);
        if (!done.ok) return setError(done.error);
      }
      setStatus(unsent ?? `Sent for ${card!.title}. The email goes within the minute${reminders ? ", and the reminders on day 1, 3 and 7 until it is uploaded" : ""}.`);
      dialog.current?.close();
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="missing" aria-labelledby="missing-heading" className="mt-8 scroll-mt-24 max-md:mt-6">
      <h2 id="missing-heading" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">
        {heading}
      </h2>
      <p role="status" className="mt-1 text-sm empty:hidden">
        {status}
      </p>
      <ul aria-label="Missing items" className="mt-3 grid grid-cols-3 gap-3 max-xl:grid-cols-2 max-md:grid-cols-1">
        {cards.map((c) => (
          <li key={c.id} className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3.5 shadow-xs">
            <h3 className="font-semibold break-words">{c.title}</h3>
            <p className="meta">{c.line}</p>
            {c.ask && to && (
              <Button
                type="button"
                variant={c.ask.kind === "remind" ? "outline" : "default"}
                aria-label={`${c.ask.kind === "remind" ? "Remind" : `Ask ${who}`}: ${c.title}`}
                className="mt-auto self-start max-md:h-11 max-md:w-full"
                onClick={() => open(c)}
              >
                {c.ask.kind === "remind" ? <Bell aria-hidden="true" /> : <Send aria-hidden="true" />}
                {c.ask.kind === "remind" ? "Remind" : `Ask ${who}`}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Modal dialog={dialog} title={card ? `${ask?.kind === "remind" ? "Remind" : "Ask"} ${who}: ${card.title}` : "Send"} busy={busy} wide>
        {card && ask && email && to && (
          <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">To</dt>
              <dd className="break-words">{to.email ? `${to.name} · ${to.email}` : `${to.name} has no email address on file, so this becomes a task to reach them another way.`}</dd>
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
            <label className="flex min-h-6 items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={reminders} onChange={(e) => setReminders(e.target.checked)} />
              {REMINDERS}
            </label>
            <p className="meta">Pressing Send is your approval of this email. It is recorded with your name and the time.</p>
            <FormError id="send-dialog-error" message={error} />
            <div className="flex justify-end gap-2 max-md:flex-col-reverse">
              <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button type="button" disabled={busy} className="max-md:h-11" onClick={() => void send(ask)}>
                <Send aria-hidden="true" />
                Send
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}

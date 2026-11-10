"use client";

import { Bell, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import { type AskAll, askAllLabel, type AskStip, askStipsLabel, type BandCard, type BandRequest, type BandStip, stipsBatch, stipsEmail } from "@/components/funding/deal/band";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { approveClientMessage } from "@/lib/actions/client-messages";
import { createDocumentLink } from "@/lib/actions/links";
import { askClientForStips } from "@/lib/actions/offers";
import { FOOTER_MISSING } from "@/lib/funding/footer";
import { renderTemplate } from "@/lib/funding/templates";

const REMINDERS = "Remind by email on day 1, 3 and 7 until it is uploaded";
// What the Send dialog sends: every catalogue item not asked yet, in one link and one email (fix round 1, EN729, I3); every lender condition
// not asked yet, the same way (Task F1-10, C464; at most 20 conditions a press, the rest for the next, fix round 1 M3); or one card's item
// already asked (Remind)
type Sending = { kind: "all"; documents: AskAll["documents"] } | { kind: "stips"; batch: AskStip[]; left: number } | { kind: "card"; card: BandCard };

// The Missing band (F1-6b, spec §17.1 item 3): every item the file still needs, one card each (three across at 1440, stacked on a phone).
// The catalogue items not asked yet are asked together in one press, "Ask Dana for these 5 items" (§14.4: one press): one link that asks
// for them all, one approval and one email that counts them, never a link and an email chain per item (fix round 1, I3). The lenders'
// conditions not asked yet are asked the same way in a press of their own, "Ask Dana for these 3 lender items" (Task F1-10, C464:
// askClientForStips, one link, one approval, one chain that counts the real items), and an item already asked keeps its own Remind. Each
// opens the Send dialog (§15.2): the exact email (subject, body with "[your link]" where the link goes, and the footer), to whom, when, and
// the reminders on day 1, 3 and 7, on by default. Send is the person's approval: the database queues the email (client_message_approve)
// and the engine sends it with the link's own token. A refusal (FN003, FN010, "already sent") shows in the dialog in its own words.
export function MissingBand({ heading, cards, askAll, requests, stips, to, business, footer, ids }: {
  heading: string;
  cards: BandCard[];
  askAll: AskAll | null; // the catalogue items not asked yet
  requests: BandRequest[]; // the deal's requests the band reads, for the lenders' email as it is sent (M4)
  stips: BandStip[]; // the deal's conditions not cleared, with their titles
  to: { first: string; name: string; email: string | null } | null; // the deal's contact; null: no contact, so nothing is asked
  business: string; // the client's name, as the email says it
  footer: string | null; // the funding footer the email ends with; null: no business address yet
  ids: { client: number; contact: number | null; opportunity: number };
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [sending, setSending] = useState<Sending | null>(null);
  const [reminders, setReminders] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const who = to?.first || "the client";

  const card = sending?.kind === "card" ? sending.card : null;
  const ask = card?.ask ?? null;
  // the titles the send fills from the link's items (M4): for the lenders' email, every open condition of those keys on the link too
  const listed = sending?.kind === "all" ? sending.documents.map((d) => d.title) : sending?.kind === "stips" ? stipsEmail(sending.batch, requests, stips) : null;
  const n = listed?.length ?? 1;
  const template = sending?.kind === "all" ? "documents_missing" : sending?.kind === "stips" ? "stip_requested" : ask?.kind === "remind" ? ask.template : null;
  const stip = listed ? listed.join(", ") : (card?.title ?? "");
  // Task F1-11 part B (C480, F1-2j's review M2): a Remind previews the email that goes: its template and what the send fills from the link
  const email =
    sending && template
      ? renderTemplate(template, {
          first_name: to?.first || "there",
          business,
          link: "[your link]",
          missing: String(n),
          total: String(n),
          stip,
          count: String(n),
          ...(ask?.kind === "remind" ? ask.values : {}),
        })
      : null;
  const title =
    sending?.kind === "all"
      ? askAllLabel(to?.first ?? "", sending.documents)
      : sending?.kind === "stips"
        ? askStipsLabel(to?.first ?? "", askAll?.stips ?? sending.batch)
        : card
          ? `Remind ${who}: ${card.title}`
          : "Send";

  function open(next: Sending) {
    setSending(next);
    setReminders(true);
    setError(null);
    openModal(dialog);
  }

  async function send(what: Sending) {
    setBusy(true);
    setError(null);
    try {
      let unsent: string | null = null;
      if (what.kind === "all") {
        // one staff link that asks for every item, then one email for all of them on that link (the approval finds the link that asks)
        const made = await createDocumentLink({
          client_id: ids.client,
          contact_id: ids.contact!,
          opportunity_id: ids.opportunity,
          documents: what.documents.map((d) => ({ title: d.title, class: d.class, item_key: d.key })),
          authorizations: [],
        });
        if (!made.ok) return setError(made.error);
        const done = await approveClientMessage({ opportunity_id: ids.opportunity, template: "documents_missing", item_keys: what.documents.map((d) => d.key), reminders });
        if (!done.ok) unsent = `The ${what.documents.length === 1 ? "item is" : "items are"} now asked on the client's link, but the email did not go: ${done.error} Use Remind to send it.`;
      } else if (what.kind === "stips") {
        // C464: every condition on one link in one call (all or nothing), then one approval of one email for all of them
        const done = await askClientForStips({ stip_ids: what.batch.flatMap((s) => s.ids), reminders });
        if (!done.ok) return setError(done.error);
        unsent = done.data.unsent;
      } else if (what.card.ask?.kind === "remind") {
        const done = await approveClientMessage({ opportunity_id: ids.opportunity, template: what.card.ask.template, item_keys: [what.card.ask.key], reminders });
        if (!done.ok) return setError(done.error);
      }
      const count = what.kind === "all" ? what.documents.length : what.kind === "stips" ? what.batch.length : 1;
      const named = what.kind === "card" ? what.card.title : `${count} ${count === 1 ? "item" : "items"}`;
      // M3: the lenders' items past this press's 20 conditions stay on the band, with the press, for the next one
      const rest = what.kind === "stips" && what.left > 0 ? ` ${what.left} more lender ${what.left === 1 ? "item waits" : "items wait"}: press again to ask for ${what.left === 1 ? "it" : "them"}.` : "";
      setStatus(`${unsent ?? `Sent for ${named}. The email goes within the minute${reminders ? ", and the reminders on day 1, 3 and 7 until it is uploaded" : ""}.`}${rest}`);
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
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="missing-heading" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">
          {heading}
        </h2>
        {askAll && to && (
          <div className="flex flex-wrap gap-2 max-md:w-full max-md:flex-col">
            {askAll.documents.length > 0 && (
              <Button type="button" className="max-md:h-11 max-md:w-full" onClick={() => open({ kind: "all", documents: askAll.documents })}>
                <Send aria-hidden="true" />
                {askAllLabel(to.first, askAll.documents)}
              </Button>
            )}
            {askAll.stips.length > 0 && (
              <Button type="button" className="max-md:h-11 max-md:w-full" onClick={() => open({ kind: "stips", ...stipsBatch(askAll.stips) })}>
                <Send aria-hidden="true" />
                {askStipsLabel(to.first, askAll.stips)}
              </Button>
            )}
          </div>
        )}
      </div>
      <p role="status" className="mt-1 text-sm empty:hidden">
        {status}
      </p>
      <ul aria-label="Missing items" className="mt-3 grid grid-cols-3 gap-3 max-xl:grid-cols-2 max-md:grid-cols-1">
        {cards.map((c) => (
          <li key={c.id} className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3.5 shadow-xs">
            <h3 className="font-semibold break-words">{c.title}</h3>
            <p className="meta">{c.line}</p>
            {c.ask?.kind === "remind" && to && (
              <Button type="button" variant="outline" aria-label={`Remind: ${c.title}`} className="mt-auto self-start max-md:h-11 max-md:w-full" onClick={() => open({ kind: "card", card: c })}>
                <Bell aria-hidden="true" />
                Remind
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Modal dialog={dialog} title={title} busy={busy} wide>
        {sending && email && to && (
          <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">To</dt>
              <dd className="break-words">{to.email ? `${to.name} · ${to.email}` : `${to.name} has no email address on file, so this becomes a task to reach them another way.`}</dd>
              <dt className="text-muted-foreground">When</dt>
              <dd>Now, within the minute</dd>
              <dt className="text-muted-foreground">Subject</dt>
              <dd className="break-words">{email.subject}</dd>
            </dl>
            {listed && (
              <ul aria-label="The items asked" className="list-disc pl-5 text-sm">
                {listed.map((title, i) => (
                  <li key={i}>{title}</li>
                ))}
              </ul>
            )}
            <div className="rounded-md border bg-surface-2 px-4 py-3 text-sm whitespace-pre-line break-words">
              {email.body}
              {footer ? `\n\n${footer}` : ""}
            </div>
            {card?.note && <p className="meta">{card.note}</p>}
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
              <Button type="button" disabled={busy} className="max-md:h-11" onClick={() => void send(sending)}>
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

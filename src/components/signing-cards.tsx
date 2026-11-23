import { AppLink } from "@/components/app-link";
import { SendAgainButton } from "@/components/signing-buttons";
import { EVENT_WORDS } from "@/components/signing-events";
import { StatusBadge } from "@/components/status-badge";
import type { SigningCard } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { orderWords } from "@/lib/signing/signers";
import { cardDeadline, nextStep, SIGNER_WORDS, signingState } from "@/lib/signing/state";

// Task ES-2b (item 4): the Documents page as cards. Each request is a card: its title (to its page), what kind it is (the funding application
// and the fee agreement are marked), its status, every signer with their own state (and who signs at the same time), the deadline, the
// last thing that happened, and what happens next, in plain words; Send again while its email waits. A server component: row-level security
// decides what the member reads (signingCards).

const PURPOSE: Record<string, string> = { funding_application: "Funding application", fee_agreement: "Fee agreement" };

export function SigningCards({ clientId, cards, timeZone }: { clientId: number; cards: SigningCard[]; timeZone: string }) {
  const when = (iso: string) => formatDateTime(iso, timeZone);
  return (
    <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Documents sent for signature">
      {cards.map((card) => {
        const signed = card.signers.filter((s) => s.status === "signed").length;
        const state = signingState(card.status, card.email, { signed, total: card.signers.length });
        const deadline = ["sent", "viewed", "partly_signed", "expired"].includes(card.status) ? cardDeadline(card.signers) : null;
        const order = orderWords(card.signers.map((s) => s.signing_group));
        const kind = card.purpose ? PURPOSE[card.purpose] : null;
        return (
          <li key={card.id} className="card flex min-w-0 flex-col gap-3 p-4 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="text-base font-semibold">
                <AppLink href={`/clients/${clientId}/documents/${card.id}`}>{card.title}</AppLink>
              </h2>
              <StatusBadge status={state.words} />
            </div>
            <p className="meta">
              {kind && <span className="mr-2 inline-block rounded-sm border border-primary px-1.5 py-0.5 text-xs font-semibold text-primary">{kind}</span>}
              {`${card.contact_id ? `For ${card.contact}` : "Contact deleted"}. ${card.template ? `From the template ${card.template}.` : "Sent without a template."} Sent ${when(card.sent_at)}.`}
            </p>
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-medium">Signers</h3>
              {order && <p className="meta">{order}</p>}
              <ol className="flex flex-col gap-1 text-sm">
                {card.signers.map((s) => (
                  <li key={s.position}>{`${s.position}. ${s.name?.trim() || s.email || "No name"} (${s.role ?? "Signer"}): ${SIGNER_WORDS[s.status] ?? s.status}`}</li>
                ))}
              </ol>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              {card.signed_at ? (
                <>
                  <dt className="font-medium">Signed by everyone</dt>
                  <dd>{when(card.signed_at)}</dd>
                </>
              ) : deadline ? (
                <>
                  <dt className="font-medium">Deadline</dt>
                  <dd>{`The link works until ${when(deadline)}`}</dd>
                </>
              ) : null}
              <dt className="font-medium">Last activity</dt>
              <dd>{card.last ? `${EVENT_WORDS[card.last.kind] ?? card.last.kind}, ${when(card.last.at)}` : "None yet"}</dd>
              <dt className="font-medium">Next step</dt>
              <dd>{nextStep(card.status, card.signers, state.waiting, card.email?.held_positions)}</dd>
            </dl>
            <SendAgainButton clientId={clientId} requestId={card.id} title={card.title} waiting={state.waiting} />
          </li>
        );
      })}
    </ul>
  );
}

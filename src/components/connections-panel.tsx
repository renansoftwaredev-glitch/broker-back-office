import { CONNECTOR_CARDS, type ConnectorCard } from "@/lib/automation/catalog";

// The connection cards of a client's Connections page (engine Task 15), one per CONNECTOR_CARDS entry: its status in words, what it does,
// and what must happen first. Every member sees them; what can be changed lives in the cards below them.

type Facts = { connections: { provider: string; status: string }[]; endpoints: { direction: string; enabled: boolean }[] };

// A webhook card counts as connected while the client has a switched-on webhook that way; any other card follows its connection row.
function cardStatus(card: ConnectorCard, facts: Facts): "Connected" | "Needs reconnecting" | "Not connected" {
  if (card.key === "webhooks_in" || card.key === "webhooks_out") {
    const direction = card.key === "webhooks_in" ? "in" : "out";
    return facts.endpoints.some((e) => e.direction === direction && e.enabled) ? "Connected" : "Not connected";
  }
  const status = facts.connections.find((c) => c.provider === card.key)?.status;
  return status === "connected" ? "Connected" : status === "invalid" ? "Needs reconnecting" : "Not connected";
}

const NOTHING_TO_WAIT_FOR = "First: add one under Webhooks below. Nothing outside this app needs to happen.";

export function ConnectionsPanel({ facts }: { facts: Facts }) {
  return (
    <ul aria-label="Connections" className="grid gap-4 sm:grid-cols-2">
      {CONNECTOR_CARDS.map((card) => {
        const status = cardStatus(card, facts);
        return (
          <li key={card.key} className="card flex min-w-0 flex-col gap-2 p-5">
            <h2 className="section-title">{card.label}</h2>
            <p className="text-sm font-medium">{status}</p>
            <p className="text-sm">{card.does}</p>
            <p className="meta">{card.outsideWait ?? NOTHING_TO_WAIT_FOR}</p>
          </li>
        );
      })}
    </ul>
  );
}

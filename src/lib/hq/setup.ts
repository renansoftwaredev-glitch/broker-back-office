import { type Sending, sendingReady } from "@/lib/automation/needs";
import { clientChecklist } from "@/lib/home/checklist";

// Agency HQ's "x of y clients set up" (direction §3.2, carry C33; Task 98-1 fix I-2): a client is set up when its Getting started checklist
// is complete, judged from the same facts Home reads, here for every client at once from batched rows. Pure: lib/hq/load.ts reads the rows.

export type SetupRows = {
  locations: { client_id: number; id: number; phone: string | null; address: string | null }[];
  settings: { client_id: number; email_provider: string | null; sms_provider: string | null }[];
  connections: { client_id: number; provider: string; status: string; scopes: string[] | null }[];
  enabled: { client_id: number }[]; // a workflow that is switched on, not in Deleted
  withContacts: ReadonlySet<number>; // the clients with at least one contact
};

const filled = (value: string | null | undefined) => !!value && value.trim() !== "";

/** The clients whose checklist is complete. The first location (lowest id) is the client's, as Home reads it. */
export function setUpClients(clientIds: number[], rows: SetupRows): Set<number> {
  const done = new Set<number>();
  for (const id of clientIds) {
    const location = rows.locations.filter((l) => l.client_id === id).sort((a, b) => a.id - b.id)[0];
    const settings = rows.settings.find((s) => s.client_id === id);
    const sending: Sending = settings ? { email_provider: settings.email_provider, sms_provider: settings.sms_provider } : null;
    const ready = sendingReady(sending, rows.connections.filter((c) => c.client_id === id));
    const checklist = clientChecklist(id, {
      business: filled(location?.phone) && filled(location?.address),
      contacts: rows.withContacts.has(id) ? 1 : 0,
      texting: ready.sms,
      email: ready.email,
      workflowOn: rows.enabled.some((w) => w.client_id === id),
      leadWorkflow: null, // only the step's button uses it
      ghlOnly: false, // only the step's sentence uses it
    });
    if (checklist.complete) done.add(id);
  }
  return done;
}

/** The city of a written address in the usual "street, City, ST 12345" shape; null when the address does not have that shape (never a
 *  guess from the time zone, review M-1). */
export function cityFromAddress(address: string | null | undefined): string | null {
  const parts = (address ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 3 || !/^[A-Z]{2}(\s+\d{5}(-\d{4})?)?$/.test(parts.at(-1)!)) return null;
  return parts.at(-2)!;
}

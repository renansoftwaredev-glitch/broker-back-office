import { sendingReady } from "@/lib/automation/needs";
import { clientChecklist } from "@/lib/home/checklist";

// Agency HQ's "x of y clients set up" (direction §3.2, carry C33; Task 98-1 fix I-2): a client is set up when its Getting started checklist
// is complete, judged from the same facts Home reads. The facts come with each client's row of agency_hq_summary (Task 92-9, carry C126),
// so the count takes no read of its own. Pure.

/** A client's Getting started facts, as agency_hq_summary sends them: its first location (lowest id), its sending settings' providers
 *  (null without settings), its connections, whether it has a contact and whether a workflow is switched on and not in Deleted. */
export type SetupFacts = {
  client_id: number;
  location_phone: string | null;
  location_address: string | null;
  email_provider: string | null;
  sms_provider: string | null;
  connections: { provider: string; status: string; scopes: string[] | null }[];
  has_contact: boolean;
  workflow_on: boolean;
};

const filled = (value: string | null | undefined) => !!value && value.trim() !== "";

/** The clients whose checklist is complete. */
export function setUpClients(rows: SetupFacts[]): Set<number> {
  const done = new Set<number>();
  for (const row of rows) {
    const ready = sendingReady({ email_provider: row.email_provider, sms_provider: row.sms_provider }, row.connections);
    const checklist = clientChecklist(row.client_id, {
      business: filled(row.location_phone) && filled(row.location_address),
      contacts: row.has_contact ? 1 : 0,
      texting: ready.sms,
      email: ready.email,
      workflowOn: row.workflow_on,
      leadWorkflow: null, // only the step's button uses it
      ghlOnly: false, // only the step's sentence uses it
    });
    if (checklist.complete) done.add(row.client_id);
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

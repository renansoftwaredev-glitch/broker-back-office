import { contactName } from "@/lib/contacts/phone";
import { formatMoney } from "@/lib/format";
import { type BoardCard, ownerInitials } from "@/lib/pipelines/board";

// A deal as pipeline_board_cards reads it (Task QF-4, QA-2 SC1, SC3): only what its card shows. The contact's fields are null when the deal
// has none (or the member cannot read it); its email and phone only stand in for a contact with no name, and never reach the browser.
export type CardRow = {
  id: number;
  name: string;
  value_cents: number;
  status: string;
  stage_id: number;
  stage_entered_at: string;
  owner_user_id: string | null;
  contact_id: number | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  partner_name: string | null; // broker P1 Task 7: the agent who sent the deal
};

// A card of the board: the value formatted, the contact's name, the owner by email from the client's team (Task 86; one who has left the
// client is named as such), and the whole days since it entered its stage (Task 98-2d). Server-side: contactName loads the phone library.
export function toBoardCard(row: CardRow, emails: Map<string, string>, now: number): BoardCard {
  const owner = row.owner_user_id ? (emails.get(row.owner_user_id) ?? "Someone no longer on this client") : null;
  return {
    id: row.id,
    name: row.name,
    value: formatMoney(row.value_cents),
    value_cents: row.value_cents,
    status: row.status,
    stage_id: row.stage_id,
    contact: row.contact_id === null ? null : contactName(row),
    owner: owner ? { email: owner, initials: emails.has(row.owner_user_id!) ? ownerInitials(owner) : "?" } : null,
    days: Math.max(0, Math.floor((now - Date.parse(row.stage_entered_at)) / 86_400_000)),
    ...(row.partner_name ? { partner: row.partner_name } : {}), // only on an agent's deal
  };
}

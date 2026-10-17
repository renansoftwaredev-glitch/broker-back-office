import { Landmark } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";

// Task 98-4e (audit §1 Settings): a funding-only settings address (Registrations, Fees, Authorizations, Vault log) reached on another
// client, by Find anything or an old link, says why it is empty instead of a bare 404. `what`: the page's subject, in words.
export function FundingOnly({ clientId, what }: { clientId: number; what: string }) {
  return (
    <EmptyState icon={Landmark} title="Only for funding clients">
      {`${what} belong to funding clients. This client uses another industry pack, so it has none.`}{" "}
      <AppLink href={`/clients/${clientId}/settings`}>Back to Settings</AppLink>
    </EmptyState>
  );
}

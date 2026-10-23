// The audit pages' door (Audit Task 8): the client must be one the member reaches (getClient answers 404 otherwise, so staff not assigned to
// Trifecta's account get a 404) and the agency's own ai-agency account (hasAudits); any other client's audits address is a 404 too.
import "server-only";
import { notFound } from "next/navigation";
import { getClient } from "@/lib/data/load";
import { hasAudits } from "@/lib/nav";
import { getEntitlements } from "@/lib/plans/entitlements";

export async function auditClient(clientId: number) {
  const [client, entitlements] = await Promise.all([getClient(clientId), getEntitlements(clientId)]);
  if (!hasAudits(client.pack_key, entitlements)) notFound();
  return client;
}

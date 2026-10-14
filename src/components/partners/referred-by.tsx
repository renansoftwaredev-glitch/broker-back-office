import { Handshake } from "lucide-react";
import Link from "next/link";
import { rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

// "Referred by <partner>" on a contact's or a deal's page (Task 94b; spec §9.7): one chip per partner who referred it, linking to the
// partner. Nothing when no partner did (every client but a funding client with a partner program). A claim that got no credit shows none.
export async function ReferredBy({ clientId, contactId, opportunityId }: { clientId: number; contactId?: number; opportunityId?: number }) {
  const supabase = await createServerSupabase();
  const query = supabase.from("referrals").select("partner_id, partners(name)").eq("client_id", clientId).neq("outcome", "claim_declined");
  const found = rows(await (opportunityId ? query.eq("opportunity_id", opportunityId) : query.eq("contact_id", contactId!)).limit(10), "load who referred it");
  const partners = [...new Map(found.map((r) => [r.partner_id, r.partners.name])).entries()];
  if (partners.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-2">
      {partners.map(([id, name]) => (
        <Link
          key={id}
          href={`/clients/${clientId}/funding/partners/${id}`}
          className="inline-flex min-h-6 items-center gap-1 rounded-full bg-brand-soft px-2.5 text-xs font-medium text-[oklch(0.42_0.09_70)] underline-offset-2 hover:underline"
        >
          <Handshake aria-hidden="true" className="size-3.5 shrink-0" />
          {`Referred by ${name}`}
        </Link>
      ))}
    </span>
  );
}

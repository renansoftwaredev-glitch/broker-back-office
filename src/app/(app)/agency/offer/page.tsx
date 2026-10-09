import { notFound } from "next/navigation";
import { OfferForm } from "@/components/offer-form";
import { getMemberRoles } from "@/lib/data/load";
import { loadOffer } from "@/lib/proposals/load";
import { DEFAULT_OFFER, toOfferForm } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Plans and prices" };

// Owners edit; admins read, because they build proposals; anyone else gets a 404. The database enforces the same rule (spec §7).
export default async function OfferPage() {
  const roles = await getMemberRoles();
  // ponytail: one agency per user today, so the first owner (else admin) membership is the agency; an agency picker comes with multi-agency users.
  const role = roles.find((m) => m.role === "owner") ?? roles.find((m) => m.role === "admin");
  if (!role) notFound();
  // No row yet, or one that does not pass: the defaults, with no prices.
  const offer = (await loadOffer(await createServerSupabase(), role.agency_id)) ?? DEFAULT_OFFER;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Plans and prices</h1>
        <p className="meta">
          Proposals use these prices, per location. Sending a proposal with options stays off until Starter and the Option A plan have prices; a
          breakdown needs only the booking link.
        </p>
      </div>
      <OfferForm agencyId={role.agency_id} values={toOfferForm(offer)} readOnly={role.role !== "owner"} />
    </div>
  );
}

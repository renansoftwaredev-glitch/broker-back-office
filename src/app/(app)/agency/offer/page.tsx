import { notFound } from "next/navigation";
import { OfferForm } from "@/components/offer-form";
import { getMemberRoles } from "@/lib/data/load";
import { loadOfferState } from "@/lib/proposals/load";
import { DEFAULT_OFFER, OFFER_HELP, toOfferForm } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Plans and prices" };

// With no saved offer the form shows the launch prices, but a proposal with options is sent only from saved ones.
const SAVE_FIRST = "Save your plans and prices first. Nothing is saved yet, so the launch prices are shown, and proposals with options cannot be sent until an owner saves them.";

// Owners edit; admins read, because they build proposals; anyone else gets a 404. The database enforces the same rule (spec §7).
export default async function OfferPage() {
  const roles = await getMemberRoles();
  // ponytail: one agency per user today, so the first owner (else admin) membership is the agency; an agency picker comes with multi-agency users.
  const role = roles.find((m) => m.role === "owner") ?? roles.find((m) => m.role === "admin");
  if (!role) notFound();
  // No row yet, or one that does not pass: the defaults, with the FR72 launch prices. A row that does not pass says so, never silently.
  const { offer, unreadable } = await loadOfferState(await createServerSupabase(), role.agency_id);
  const readOnly = role.role !== "owner";
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-title">Plans and prices</h1>
      <section aria-labelledby="how-heading" className="card flex max-w-3xl flex-col gap-2 p-5">
        <h2 id="how-heading" className="section-title">How this page works</h2>
        {OFFER_HELP.intro.map((text) => (
          <p key={text} className="text-sm">{text}</p>
        ))}
      </section>
      {offer === null && !unreadable && <p className="card max-w-3xl p-4 text-sm font-medium">{SAVE_FIRST}</p>}
      {unreadable && (
        <p className="card max-w-3xl p-4 text-sm font-medium">
          {`Your saved plans could not be read, so the defaults are shown.${readOnly ? "" : " Saving replaces them."}`}
        </p>
      )}
      <OfferForm agencyId={role.agency_id} values={toOfferForm(offer ?? DEFAULT_OFFER)} readOnly={readOnly} today={new Date().toISOString().slice(0, 10)} />
    </div>
  );
}

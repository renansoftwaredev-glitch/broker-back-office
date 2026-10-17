import { ChevronRight } from "lucide-react";
import { OfferForm } from "@/components/offer-form";
import { PageHeader } from "@/components/page-header";
import { administeredAgencies } from "@/lib/data/administered";
import { loadOfferState, UNREADABLE_OFFER } from "@/lib/proposals/load";
import { DEFAULT_OFFER, OFFER_HELP, toOfferForm } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Plans and prices" };

// With no saved offer the form shows the launch prices, but a proposal with options is sent only from saved ones.
const SAVE_FIRST = "Save your plans and prices first. Nothing is saved yet, so the launch prices are shown, and proposals with options cannot be sent until an owner saves them.";

// Owners edit; admins read, because they build proposals; anyone else gets a 404. The database enforces the same rule (spec §7).
export default async function OfferPage() {
  // ponytail: one agency per user today, so the first owner (else admin) membership is the agency; an agency picker comes with multi-agency users.
  const role = (await administeredAgencies())[0]!;
  // No row yet, or one that does not pass: the defaults, with the FR72 launch prices. A row that does not pass says so, never silently.
  const { offer, unreadable } = await loadOfferState(await createServerSupabase(), role.agency_id);
  const readOnly = role.role !== "owner";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Plans and prices"
        intro="The plans, prices and setup fees your proposals offer. Each client's plan starts from these."
      />
      <section aria-label="How proposals use these prices" className="max-w-3xl">
        <details className="group">
          <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm font-medium [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            How proposals use these prices
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {OFFER_HELP.intro.map((text) => (
              <p key={text} className="text-sm">{text}</p>
            ))}
          </div>
        </details>
      </section>
      {offer === null && !unreadable && <p className="card max-w-3xl p-4 text-sm font-medium">{SAVE_FIRST}</p>}
      {unreadable && (
        <p className="card max-w-3xl p-4 text-sm font-medium">
          {`${UNREADABLE_OFFER}${readOnly ? "" : " Saving replaces them."}`}
        </p>
      )}
      <OfferForm agencyId={role.agency_id} values={toOfferForm(offer ?? DEFAULT_OFFER)} readOnly={readOnly} today={new Date().toISOString().slice(0, 10)} />
    </div>
  );
}

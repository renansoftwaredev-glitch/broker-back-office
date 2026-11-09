import { Plus } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { FilterForm } from "@/components/filter-form";
import { HQ_WORDS } from "@/components/funding/hq/words";
import { PageHeader } from "@/components/page-header";
import { control, SelectField } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { INTROS } from "@/lib/page-intros";

// Funding HQ's header (Task F1-9, funding spec §17.2 item 1): "Funding HQ", the date and time on the client's calendar, All processors (a
// GET form: the route, the sentence, the stuck lines and needs you follow the deal owner chosen; the money and the scorecard stay
// client-wide; the scorecard's period rides along) and New deal, which opens the staff application form (FUND/apply). `team`: null
// without the lender hub, whose route the owner filter reads, so the filter is not offered there.
export function HqHeader({ clientId, asOf, owner, team, period }: {
  clientId: number;
  asOf: string;
  owner: string | null;
  team: { userId: string; email: string }[] | null;
  period: { from: string; to: string } | null; // only when the address names one
}) {
  const base = `/clients/${clientId}/funding`;
  return (
    <PageHeader
      title="Funding HQ"
      intro={INTROS.fundingHq}
      meta={asOf}
      actions={
        <>
          {team && (
            <FilterForm action={base} label="Choose a processor" quiet result={owner ? "Showing one processor's files. The commissions and the scorecard still count every processor's." : ""}>
              {period && <input type="hidden" name="from" value={period.from} />}
              {period && <input type="hidden" name="to" value={period.to} />}
              <SelectField label={HQ_WORDS.processor} id="owner" defaultValue={owner ?? ""} className={`h-9 w-52 max-md:w-full ${control}`}>
                <option value="">{HQ_WORDS.allProcessors}</option>
                {/* an address that names someone who has since left the client still says whose files these are */}
                {owner && !team.some((m) => m.userId === owner) && <option value={owner}>{HQ_WORDS.formerMember}</option>}
                {team.map((m) => (
                  <option key={m.userId} value={m.userId}>{m.email}</option>
                ))}
              </SelectField>
            </FilterForm>
          )}
          <Link href={`${base}/apply`} className={cn(buttonVariants(), "h-9 self-end max-md:h-11 max-md:w-full")}>
            <Plus aria-hidden="true" />
            {HQ_WORDS.newDeal}
          </Link>
        </>
      }
    />
  );
}

import { AppLink } from "@/components/app-link";
import { GrowthActions } from "@/components/funding/deal/growth-actions";
import type { Supabase } from "@/lib/actions/common";
import { getDemoClient, row, rows } from "@/lib/data/load";
import { loadReadiness } from "@/lib/data/readiness";
import { DEMO_WORDS } from "@/lib/demo/words";
import { businessCreditLine, GROWTH_WORDS, type GrowthStep, recheckOn } from "@/lib/funding/gaps";
import { BUSINESS_CREDIT } from "@/lib/funding/tradelines";
import { createServerSupabase } from "@/lib/supabase/server";

// Where "Open business credit" goes: the contact's newest business credit deal (its tradelines and bureau scores), else that pipeline's
// board to start one; null when the client has neither.
async function creditHref(supabase: Supabase, clientId: number, contactId: number): Promise<string | null> {
  const [deal, pipeline] = await Promise.all([
    supabase.from("opportunities").select("id, pipelines!inner(key)").match({ client_id: clientId, contact_id: contactId, "pipelines.key": BUSINESS_CREDIT }).order("id", { ascending: false }).limit(1),
    supabase.from("pipelines").select("id").match({ client_id: clientId, key: BUSINESS_CREDIT }).limit(1),
  ]);
  const dealId = rows(deal, "load the business credit deal")[0]?.id;
  if (dealId !== undefined) return `/clients/${clientId}/opportunities/${dealId}`;
  const pipelineId = rows(pipeline, "load the business credit pipeline")[0]?.id;
  return pipelineId === undefined ? null : `/clients/${clientId}/pipelines?pipeline=${pipelineId}`;
}

// The growth card (funding F-2 spec §11, F2-G) on a lost or funded business funding deal: "What would get {business} funded" (or "more"),
// the top 3 gaps against the lenders you work with (gaps.ts, worked out by the deal view from the rows it has), the business credit line
// from the readiness checklist's business lane, and its two actions. This loads only what the deal page does not hand the view: the
// checklist (vault grant), the deal's owner (the recheck task is theirs), the business credit link and whether the client is a typed demo.
export async function GrowthCard(p: {
  ids: { client: number; contact: number | null; opportunity: number };
  business: string;
  funded: boolean;
  result: { entered: boolean; of: number; steps: GrowthStep[] };
  noProduct: boolean; // the deal's product is not set, so nothing could be compared
  today: string;
  timeZone: string;
  canVault: boolean;
  to: { first: string; name: string; email: string | null } | null;
  footer: string | null;
}) {
  const supabase = await createServerSupabase();
  const contact = p.ids.contact;
  const [demo, deal, blockedBy] = await Promise.all([
    getDemoClient(p.ids.client),
    supabase.from("opportunities").select("owner_user_id").eq("id", p.ids.opportunity).maybeSingle(),
    contact !== null && p.canVault ? loadReadiness(supabase, p.ids.client, contact, p.timeZone).then((r) => r.result.business.blockedBy) : [],
  ]);
  const credit = businessCreditLine(blockedBy);
  const href = credit && contact !== null ? await creditHref(supabase, p.ids.client, contact) : null;
  const { steps, entered, of } = p.result;
  return (
    <section id="growth" aria-labelledby="growth-heading" className="mt-8 scroll-mt-24 max-md:mt-6">
      <h2 id="growth-heading" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium text-balance break-words">
        {GROWTH_WORDS.title(p.business, p.funded)}
      </h2>
      <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">{GROWTH_WORDS.lead}</p>
      {(steps.length > 0 || credit) && (
        <ol aria-label="What the lenders ask for" className="mt-3 flex flex-col rounded-lg border bg-card shadow-xs">
          {steps.map((s) => {
            const [target, ...now] = s.line.split(" · ");
            return (
              <li key={s.line} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t px-4 py-3 first:border-t-0 max-md:flex-col">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{target}</span>
                  {now.length > 0 && <span className="text-muted-foreground">{` · ${now.join(" · ")}`}</span>}
                </span>
                <span className="meta shrink-0">{`${s.lenders} of ${of} ${of === 1 ? "lender" : "lenders"} you work with ${s.lenders === 1 ? "asks" : "ask"} for this`}</span>
              </li>
            );
          })}
          {credit && (
            <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t px-4 py-3 first:border-t-0 max-md:flex-col">
              <span className="min-w-0 font-medium break-words">{credit}</span>
              {href && <AppLink href={href} className="shrink-0 text-sm">{GROWTH_WORDS.openCredit}</AppLink>}
            </li>
          )}
        </ol>
      )}
      {p.noProduct ? (
        <p className="mt-3 max-w-[62ch] text-sm">
          {`${GROWTH_WORDS.noProduct} `}
          <a href="#panel-edit" className="underline underline-offset-4 hover:no-underline">
            Edit deal
          </a>
        </p>
      ) : !entered ? (
        <p className="mt-3 max-w-[62ch] text-sm">
          {`${GROWTH_WORDS.none} `}
          <AppLink href={`/clients/${p.ids.client}/funding/lenders`}>Open lenders</AppLink>
        </p>
      ) : (
        steps.length === 0 && <p className="mt-3 max-w-[62ch] text-sm">{GROWTH_WORDS.met}</p>
      )}
      <GrowthActions
        ids={p.ids}
        business={p.business}
        today={p.today}
        initialDay={recheckOn(steps, p.today)}
        timeZone={p.timeZone}
        steps={[...steps.map((s) => s.line), ...(credit ? [credit] : [])]}
        to={p.to}
        footer={p.footer}
        owner={row(deal, "load the deal's owner")?.owner_user_id ?? null}
        demoWords={demo ? DEMO_WORDS.noLive : null}
      />
    </section>
  );
}

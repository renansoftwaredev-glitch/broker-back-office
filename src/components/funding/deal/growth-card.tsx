import { AppLink } from "@/components/app-link";
import { GrowthActions } from "@/components/funding/deal/growth-actions";
import { DEMO_WORDS } from "@/lib/demo/words";
import { businessCreditLine, type Growth, GROWTH_WORDS, recheckOn } from "@/lib/funding/gaps";

// A card's words that end "... in Edit deal.", with Edit deal as the link that opens the header's panel
function withEditDeal(words: string) {
  return (
    <>
      {words.replace(/Edit deal\.$/, "")}
      <a href="#panel-edit" className="underline underline-offset-4 hover:no-underline">
        Edit deal
      </a>
      .
    </>
  );
}

// The growth card (funding F-2 spec §11, F2-G) on a lost or funded business funding deal: "What would get {business} funded" (or "more
// funding"), the top 3 gaps against the lenders you work with (gaps.ts, worked out by the deal view), the business credit line from the
// readiness checklist's business lane, what the comparison could not say (fix round 1, EN887 I1, I3) and the two actions. Fix round 1
// (M4): a plain component; the page hands down everything it reads.
export function GrowthCard(p: {
  ids: { client: number; contact: number | null; opportunity: number };
  business: string;
  funded: boolean;
  result: Growth;
  noProduct: boolean; // the deal's product is not set, so nothing could be compared
  today: string;
  timeZone: string;
  to: { first: string; name: string; email: string | null } | null;
  footer: string | null;
  blockedBy: string[] | null; // the checklist's business lane blockers; null without the vault grant
  owner: string; // whom the recheck task is for: the deal's owner, else the person pressing
  demo: boolean;
  creditDeal: number | null; // the contact's newest business credit deal
  recheckDays: string[]; // the days of the deal's open recheck tasks (EN888 3)
}) {
  const { steps, entered, met, missing, excluded, scoreInRange, of } = p.result;
  const credit = businessCreditLine(p.blockedBy ?? []);
  // where the business credit steps are worked on: the business credit deal, else the contact's checklist
  const creditLink =
    p.creditDeal !== null
      ? { href: `/clients/${p.ids.client}/opportunities/${p.creditDeal}`, label: GROWTH_WORDS.openCredit }
      : p.ids.contact !== null
        ? { href: `/clients/${p.ids.client}/contacts/${p.ids.contact}#readiness`, label: GROWTH_WORDS.openChecklist }
        : null;
  const notes = p.noProduct
    ? [p.funded ? GROWTH_WORDS.noProductFunded : withEditDeal(GROWTH_WORDS.noProduct)]
    : !entered
      ? [<>{`${GROWTH_WORDS.none} `}<AppLink href={`/clients/${p.ids.client}/funding/lenders`}>Open lenders</AppLink></>]
      : [
          // fix round 2 (EN888): the lenders that do not fund the state or industry counted, met over the others, the missing figures named
          ...(excluded > 0 ? [GROWTH_WORDS.excluded(excluded, of)] : []),
          ...(met ? [excluded > 0 ? GROWTH_WORDS.metOthers : GROWTH_WORDS.met] : []),
          ...(missing.length > 0 ? [withEditDeal(GROWTH_WORDS.missing(missing))] : []),
          ...(scoreInRange ? [GROWTH_WORDS.scoreInRange] : []),
        ];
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
              {creditLink && (
                <AppLink href={creditLink.href} className="shrink-0 text-sm">
                  {creditLink.label}
                </AppLink>
              )}
            </li>
          )}
        </ol>
      )}
      {notes.map((note, i) => (
        <p key={i} className="mt-3 max-w-[62ch] text-sm">
          {note}
        </p>
      ))}
      <GrowthActions
        ids={p.ids}
        business={p.business}
        today={p.today}
        initialDay={recheckOn(steps, p.today)}
        timeZone={p.timeZone}
        steps={[...steps.map((s) => s.line), ...(credit ? [credit] : [])]}
        to={p.to}
        footer={p.footer}
        owner={p.owner}
        recheckDays={p.recheckDays}
        demoWords={p.demo ? DEMO_WORDS.noLive : null}
      />
    </section>
  );
}

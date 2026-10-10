"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setClientInternal, setClientPlan } from "@/lib/actions/plans";
import { aiAddonChoices, type AiTier, isCore, moduleReason, type OfferSetup, planFeeCents, sellableAddons } from "@/lib/plans/setup";
import { MODULE_KEYS, type ModuleKey, MODULES } from "@/lib/proposals/modules";
import { PLAN_KEYS, type PlanKey, usdExact } from "@/lib/proposals/offer";

const box = "mt-0.5 size-4 shrink-0 accent-primary";
const row = "flex min-h-6 items-start gap-2 text-sm";

// A card with a legend, as on Plans and prices.
function Group({ legend, hint, children }: { legend: string; hint?: string; children: ReactNode }) {
  return (
    <div className="card max-w-3xl p-5">
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="section-title mb-3">{legend}</legend>
        {hint && <p className="meta">{hint}</p>}
        {children}
      </fieldset>
    </div>
  );
}

// The client's plan, add-ons, AI add-on and monthly fee, in one save (plans spec §6.2, §10). Owners and admins only: the page decides, the
// action and the database check it again. Everything is computed here from the offer laid over the launch defaults (`setup`), so the add-ons
// a plan leaves to sell, the fee it makes and the setup fees to bill follow each choice at once. A save sends only the add-ons the chosen plan
// leaves to sell, so one the new plan already includes is dropped rather than refused. An own account is never billed (PL10): it has no fee
// choice and no setup fees, and a save sends fee "keep".
export function ClientPlanForm({
  clientId,
  setup,
  plans,
  saved,
  internal,
  locations,
  currentFee,
  startFee,
}: {
  clientId: number;
  setup: OfferSetup;
  plans: Record<PlanKey, { name: string; setup_cents: number | null }>;
  saved: { plan_key: PlanKey | null; addons: ModuleKey[]; ai_tier: AiTier | null };
  internal: boolean;
  locations: number;
  currentFee: number | null;
  startFee: "plan" | "keep";
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [plan, setPlan] = useState<PlanKey | "">(saved.plan_key ?? "");
  const [addons, setAddons] = useState<ModuleKey[]>(saved.addons);
  const [aiTier, setAiTier] = useState<AiTier | "">(saved.ai_tier ?? "");
  const [fee, setFee] = useState(startFee);
  const [noPlan, setNoPlan] = useState(false);
  const [done, setDone] = useState("");
  const [billed, setBilled] = useState<{ label: string; cents: number | null }[] | null>(null);

  const tierName = (tier: AiTier) => setup.ai[tier].name;
  const planTier = plan === "" ? null : setup.plans[plan].ai_tier;
  const planIncludes = plan === "" ? [] : setup.plans[plan].includes;
  const sellable = plan === "" ? [] : sellableAddons(MODULES, setup, plan);
  const coming = plan === "" ? [] : MODULE_KEYS.filter((key) => MODULES[key].status === "planned" && !isCore(key) && !planIncludes.includes(key));
  const taken = addons.filter((key) => sellable.includes(key));
  // One radio per outcome (PL11): an own tier equal to the plan's, or below it, is not a choice, so it reads as "included in the plan" (null).
  const choices = aiAddonChoices(setup, planTier);
  const ownTier = choices.find((choice) => choice.tier !== null && choice.tier === aiTier)?.tier ?? null;
  const planFee = plan === "" ? null : planFeeCents(setup, { plan_key: plan, addons: taken, ai_tier: ownTier }, locations);
  const money = (cents: number | null) => (cents === null ? "no monthly price set" : `${usdExact(cents)} a month per location`);

  // What this change would add to the client's one-time bill, shown to bill by hand (PL9): a new plan's setup fee, each new add-on's, and the
  // setup fee of each module the AI tier now in force turns on that was not on before (the seeded AI receptionist's $497). After a save the
  // list stays (`billed`) until the next change, since the saved setup no longer has anything new in it.
  const tierNow = ownTier ?? planTier;
  const wasOn = { ...saved, internal: false };
  const pending = [
    ...(plan !== "" && plan !== saved.plan_key ? [{ label: `${plans[plan].name} plan`, cents: plans[plan].setup_cents }] : []),
    ...taken.filter((key) => !saved.addons.includes(key)).map((key) => ({ label: MODULES[key].name, cents: setup.addon_prices[key]?.setup_cents ?? null })),
    ...(tierNow === null ? [] : setup.ai[tierNow].includes.filter((key) => moduleReason(setup, wasOn, key) === null).map((key) => ({ label: `${MODULES[key].name} (with ${tierName(tierNow)})`, cents: setup.addon_prices[key]?.setup_cents ?? null }))),
  ].filter((item) => item.cents !== null && item.cents > 0);
  const once = billed ?? pending;

  // What a plan comes with: the core, each module it includes and its AI tier.
  const includesText = (key: PlanKey) => {
    const { includes, ai_tier } = setup.plans[key];
    const modules = ["the CRM and automations", ...includes.map((module) => MODULES[module].name)].join(", ");
    return `Includes ${modules}.${ai_tier === null ? "" : ` AI add-on included: ${tierName(ai_tier)}.`}`;
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDone("");
    if (plan === "") {
      setNoPlan(true);
      formRef.current?.querySelector<HTMLElement>('input[name="plan"]')?.focus();
      return;
    }
    setNoPlan(false);
    const toBill = pending;
    const result = await submit(() => setClientPlan({ client_id: clientId, plan_key: plan, addons: taken, ai_tier: ownTier, fee: planFee === null || internal ? "keep" : fee }));
    if (!result) return;
    setDone(result.fee_set ? "Saved. The monthly fee is now the plan price." : "Saved.");
    setBilled(toBill);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => { setDone(""); setBilled(null); }} noValidate className="flex flex-col gap-6">
      <Group legend="Plan" hint="Prices are per location each month. A module not live yet turns on by itself when it ships.">
        {PLAN_KEYS.map((key, i) => (
          <div key={key} className="flex flex-col">
            <label className={row}>
              <input
                type="radio"
                name="plan"
                value={key}
                checked={plan === key}
                onChange={() => {
                  setPlan(key);
                  setNoPlan(false);
                }}
                aria-invalid={i === 0 && noPlan ? true : undefined}
                aria-describedby={[`plan-${key}-includes`, i === 0 && noPlan ? "plan-error" : ""].filter(Boolean).join(" ")}
                className={box}
              />
              <span className="font-medium">{`${plans[key].name}: ${money(setup.plans[key].monthly_cents)}`}</span>
            </label>
            <p id={`plan-${key}-includes`} className="meta pl-6">
              {includesText(key)}
            </p>
          </div>
        ))}
        <FormError id="plan-error" message={noPlan ? "Choose a plan" : null} />
      </Group>

      <Group legend="Add-ons" hint="Sold on top of the plan, each at its own price per location.">
        {plan === "" ? (
          <p className="text-sm">Choose a plan to see its add-ons.</p>
        ) : (
          <>
            {sellable.length === 0 && coming.length === 0 && <p className="text-sm">This plan has no add-ons to sell.</p>}
            {MODULE_KEYS.flatMap((key) => {
              if (sellable.includes(key)) {
                return [
                  <label key={key} className={row}>
                    <input
                      type="checkbox"
                      name="addons"
                      value={key}
                      checked={taken.includes(key)}
                      onChange={(event) => setAddons(event.target.checked ? [...taken, key] : taken.filter((other) => other !== key))}
                      aria-invalid={key === sellable[0] && fieldErrors.addons ? true : undefined}
                      aria-describedby={key === sellable[0] && fieldErrors.addons ? "addons-error" : undefined}
                      className={box}
                    />
                    {`${MODULES[key].name}: ${money(setup.addon_prices[key]?.monthly_cents ?? null)}`}
                  </label>,
                ];
              }
              return coming.includes(key) ? [<p key={key} className="min-h-6 text-sm">{`${MODULES[key].name} (Coming soon)`}</p>] : [];
            })}
            <FormError id="addons-error" message={fieldErrors.addons ?? null} />
          </>
        )}
      </Group>

      <Group legend="AI add-on" hint="A flat price per location with a fair-use cap each month, not a charge per use.">
        {choices.map((choice) => (
          <label key={choice.tier ?? "none"} className={row}>
            <input type="radio" name="ai_tier" value={choice.tier ?? ""} checked={ownTier === choice.tier} onChange={() => setAiTier(choice.tier ?? "")} className={box} />
            {choice.label}
          </label>
        ))}
      </Group>

      {plan !== "" && !internal && (
        <Group legend="Monthly fee">
          {planFee === null ? (
            <p className="text-sm">This plan has no price yet, so the fee stays as it is.</p>
          ) : (
            <>
              <label className={row}>
                <input type="radio" name="fee" value="plan" checked={fee === "plan"} onChange={() => setFee("plan")} className={box} />
                {`Set the monthly fee to the plan price (${usdExact(planFee)})`}
              </label>
              <label className={row}>
                <input type="radio" name="fee" value="keep" checked={fee === "keep"} onChange={() => setFee("keep")} className={box} />
                {`Keep the current fee (${usdExact(currentFee ?? 0)})`}
              </label>
              {locations > 1 && <p className="meta">Added locations are priced by hand for now: record this client&apos;s fee on Billing.</p>}
            </>
          )}
        </Group>
      )}

      {!internal && (
        <Group legend="One-time setup" hint="Shown for you to bill by hand; the app does not record these.">
          {once.length === 0 ? (
            <p className="text-sm">Nothing to bill once for this change.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {once.map((item) => (
                <li key={item.label}>{`${item.label}: ${usdExact(item.cents ?? 0)}`}</li>
              ))}
            </ul>
          )}
        </Group>
      )}

      <FormError id="plan-form-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>Save the plan</Button>
        <p role="status" className="text-sm">{done}</p>
      </div>
    </form>
  );
}

// The own-account switch (plans spec §6.4, FR69): shown to owners only, since the database refuses an admin. Its own save, apart from the plan.
export function OwnAccountForm({ clientId, internal }: { clientId: number; internal: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [done, setDone] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDone(false);
    const on = (event.currentTarget.elements.namedItem("internal") as HTMLInputElement).checked;
    if (!(await submit(() => setClientInternal({ client_id: clientId, internal: on })))) return;
    setDone(true);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setDone(false)} noValidate className="card flex max-w-3xl flex-col gap-3 p-5">
      <h2 className="section-title">Own account</h2>
      <label className={row}>
        <input type="checkbox" name="internal" defaultChecked={internal} className={box} />
        Trifecta&apos;s own business: everything on, no caps.
      </label>
      <p className="meta">Its plan, add-ons and AI add-on are kept and ignored while this is on.</p>
      <FormError id="internal-error" message={error} />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary" disabled={busy}>Save the own-account setting</Button>
        <p role="status" className="text-sm">{done ? "Saved." : ""}</p>
      </div>
    </form>
  );
}

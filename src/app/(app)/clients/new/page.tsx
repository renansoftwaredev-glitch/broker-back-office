import { redirect } from "next/navigation";
import { NewClientForm } from "@/components/new-client-form";
import { PageHeader } from "@/components/page-header";
import { getDeskPath } from "@/lib/broker/desk";
import { canManageBilling, getMemberRoles, rows } from "@/lib/data/load";
import { HELD_PACKS } from "@/lib/packs/schema";
import { loadOffer } from "@/lib/proposals/load";
import { DEFAULT_OFFER, PLAN_KEYS } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";
import { zoneChoices } from "@/lib/time";

export const metadata = { title: "New client" };

// The same list the create action accepts (see timeZone in lib/actions/common.ts), US zones first, in words (QA-1 G5). Built once: the words
// do not change between requests.
const TIME_ZONES = zoneChoices([...Intl.supportedValuesOf("timeZone"), "UTC"]);

export default async function NewClientPage({ searchParams }: PageProps<"/clients/new">) {
  // Broker P0: one copy holds one funding client; once it exists, setup is done and this address opens its desk
  const desk = await getDeskPath();
  if (desk !== "/clients/new") redirect(desk);
  // Only owners and admins create clients (the database refuses anyone else). Broker P0: staff who reach no desk land on My tasks here.
  const admin = (await getMemberRoles()).find((member) => canManageBilling([member]));
  if (!admin) redirect("/tasks");
  const supabase = await createServerSupabase();
  // Highest version first, so the first row seen for a key is its latest version. The saved offer (for the plan names below) is read alongside.
  const [packRows, savedOffer] = await Promise.all([
    supabase.from("packs").select("key, version, name, internal:definition->internal").order("version", { ascending: false }),
    loadOffer(supabase, admin.agency_id),
  ]);
  const all = rows(packRows, "load the packs");
  // FR56: a pack on hold (HELD_PACKS) is not offered, so `?pack=` cannot choose it either.
  const latest = new Map<string, (typeof all)[number]>();
  for (const pack of all) if (!latest.has(pack.key) && !HELD_PACKS.includes(pack.key)) latest.set(pack.key, pack);
  // FR33: internal packs stay on offer here (Trifecta's own clients are set up from them), marked as such.
  const packs = [...latest.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ value: `${p.key}@${p.version}`, label: p.internal === true ? `${p.name} (internal)` : p.name, internal: p.internal === true }));
  // `?pack=<key>` (a pack page's "Use this setup") preselects that pack's newest version, only when the key is one this form offers; any
  // other value is ignored, so the URL never chooses anything the list does not hold.
  const asked = (await searchParams).pack;
  const preset = typeof asked === "string" ? latest.get(asked) : undefined;
  // The three plans by the names the agency saved (the launch names without a readable offer). `?plan=<key>` follows the same rule as
  // `?pack=`: only one of the three preselects it, anything else is ignored and Starter stays chosen.
  const offer = savedOffer ?? DEFAULT_OFFER;
  const plans = PLAN_KEYS.map((key) => ({ key, name: offer.plans[key].name }));
  const askedPlan = (await searchParams).plan;
  const plan = PLAN_KEYS.find((key) => key === askedPlan);

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{ href: "/clients", label: "Clients" }}
        title="New client"
        intro="A new business to run. It starts with its industry pack's pipelines, fields and ready-made workflows."
      />
      <div className="card p-6">
        <NewClientForm packs={packs} plans={plans} timeZones={TIME_ZONES} pack={preset ? `${preset.key}@${preset.version}` : ""} plan={plan} />
      </div>
    </div>
  );
}

import { notFound } from "next/navigation";
import { ProspectEditor } from "@/components/demo/prospect-form";
import type { ProspectForm } from "@/lib/actions/demo-prospects";
import { formatPhone } from "@/lib/contacts/phone";
import { getMemberRoles, getUserId, rows } from "@/lib/data/load";
import { loadProspect } from "@/lib/demo/prospect";
import type { Trade } from "@/lib/demo/trades";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Demo prospect" };

// Task DS-4 (demo-sprint-spec.md §2 D-b, D-e 3): a prospect's full form with what is stored: the row, the client's hours and its services
// on, in their order. The on-call number is the row's, else the owner's checked cell. Owners only: the row is read through the member's
// own session (row-level security), never from the address alone; anyone else, and an id that is not one, gets a 404.
export default async function EditProspectPage({ params }: PageProps<"/agency/demo/[prospectId]/edit">) {
  const id = Number((await params).prospectId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  if (!(await getMemberRoles()).some((m) => m.role === "owner")) notFound();
  const supabase = await createServerSupabase();
  const prospect = await loadProspect(supabase, id);
  if (!prospect) notFound();
  const userId = await getUserId();
  const [hours, services, settings, cell] = await Promise.all([
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", prospect.client_id).order("weekday").order("opens"),
    supabase.from("services").select("name").eq("client_id", prospect.client_id).eq("active", true).order("sort").order("name").limit(8),
    supabase.from("receptionist_settings").select("client_id").eq("client_id", prospect.client_id).maybeSingle(),
    supabase.from("user_alert_settings").select("verified_cell").eq("user_id", userId).maybeSingle(),
  ]);
  if (settings.error) throw new Error(`could not load the prospect's setup (${settings.error.code})`);
  if (cell.error) throw new Error(`could not load your cell (${cell.error.code})`);
  const form: ProspectForm = {
    prospectId: prospect.id,
    businessName: prospect.business_name,
    businessPhone: formatPhone(prospect.business_phone),
    website: prospect.website ?? "",
    trade: prospect.trade as Trade,
    area: prospect.area ?? "",
    hours: rows(hours, "load the hours").map((h) => ({ weekday: h.weekday, opens: h.opens.slice(0, 5), closes: h.closes.slice(0, 5) })),
    services: rows(services, "load the services").map((s) => s.name),
    feeKind: prospect.fee_label === "diagnostic" || prospect.fee_label === "trip" ? prospect.fee_label : "none",
    fee: prospect.fee_cents === null ? "" : String(prospect.fee_cents / 100),
    urgentWords: prospect.urgent_words,
    onCallPhone: formatPhone(prospect.on_call_phone ?? cell.data?.verified_cell ?? null),
  };

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <ProspectEditor initial={form} notice={null} saved={settings.data !== null} />
    </div>
  );
}

import { ClosedDays } from "@/components/closed-days-form";
import { getClientPowers, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Closed days" };

// The days a client is closed (engine Task 15): holidays and time off, once or every year, in the client's own time zone. Every member who
// reaches the client reads them; owners and admins add and delete them (EF21).
export default async function ClosedDaysPage({ params }: PageProps<"/clients/[clientId]/settings/closed-days">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [powers, days] = await Promise.all([
    getClientPowers(clientId),
    supabase.from("client_closed_days").select("id, label, starts_on, ends_on, repeats_yearly").eq("client_id", clientId).order("starts_on").order("id"),
  ]);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="meta max-w-prose">Workflows set to pause on closed days wait; messages wait unless a step says Send anyway.</p>
      <ClosedDays clientId={clientId} days={rows(days, "load the closed days")} admin={powers.admin} />
    </div>
  );
}

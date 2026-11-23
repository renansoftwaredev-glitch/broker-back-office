import { notFound, redirect } from "next/navigation";
import { NewProspect } from "@/components/demo/prospect-form";
import { getMemberRoles } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { zoneChoices } from "@/lib/time";

export const metadata = { title: "New prospect" };
// Start reads up to 3 pages of the website (45 s at most) and asks for its facts (30 s at most) in its Server Action, which runs within this
// page's maxDuration
export const maxDuration = 120;

// The US zones, in words; a prospect elsewhere is not a demo this line sells to (built once: the words do not change between requests)
const TIME_ZONES = zoneChoices(Intl.supportedValuesOf("timeZone")).us;

// Task DS-4 (demo-sprint-spec.md §2 D-b, §5 Flow A): step 1 of a new prospect, then its full form in place. Owners only (a 404 for anyone
// else; the actions refuse them too).
export default async function NewProspectPage() {
  if (!(await getMemberRoles()).some((m) => m.role === "owner")) notFound();
  // C609: only our own agency's owner starts a prospect (Start refuses anyone else too, before anything is made)
  if ((await (await createServerSupabase()).rpc("demo_line_open")).data !== true) redirect("/agency/demo");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <NewProspect timeZones={TIME_ZONES} />
    </div>
  );
}

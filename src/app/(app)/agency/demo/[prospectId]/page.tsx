import { notFound } from "next/navigation";
import { PartTile } from "@/components/demo/part-tile";
import { PageHeader } from "@/components/page-header";
import { getMemberRoles, rows } from "@/lib/data/load";
import { officeInput, officeParts } from "@/lib/demo/office-parts";
import { loadProspect } from "@/lib/demo/prospect";
import { TRADE_FACTS } from "@/lib/demo/trades";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Full office" };

// Task DS-5 (demo-sprint-spec.md §5 Flow C, §6): the full office for one prospect, its tiles named by what the owner says, each with the
// business (nine; thirteen since DS-6). The receptionist opens Try it (DS-3's live chat); the others open their sample part in one click.
// Nothing is written.
// Owners only: the row is read through the member's own session (row-level security), never from the address alone; anyone else, and an
// id that is not one, gets a 404.
export default async function FullOfficePage({ params }: PageProps<"/agency/demo/[prospectId]">) {
  const id = Number((await params).prospectId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  if (!(await getMemberRoles()).some((m) => m.role === "owner")) notFound();
  const supabase = await createServerSupabase();
  const prospect = await loadProspect(supabase, id);
  if (!prospect) notFound();
  const services = rows(
    await supabase.from("services").select("name").eq("client_id", prospect.client_id).eq("active", true).order("sort").order("name").limit(8),
    "load the services",
  ).map((s) => s.name);
  const input = officeInput(prospect, services);

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <PageHeader
        back={{ href: "/agency/demo", label: "Demo line" }}
        title={prospect.business_name}
        intro="Your office, part by part. Open the part for what's slowing you down."
        meta={[TRADE_FACTS[input.trade].label, input.town].filter(Boolean).join(" · ")}
      />
      <p className="max-w-[70ch] text-sm leading-6 text-pretty text-muted-foreground">
        The receptionist answers live. The other twelve parts run on sample data, marked as such on every screen.
      </p>
      <ul aria-label="Parts of the office" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {officeParts(input).map((part) => (
          <PartTile key={part.key} part={part} href={`/agency/demo/${id}/${part.key}`} />
        ))}
      </ul>
    </div>
  );
}

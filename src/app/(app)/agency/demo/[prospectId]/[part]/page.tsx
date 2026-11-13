import { ArrowRight, Info } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PartScreen } from "@/components/demo/screen";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { getMemberRoles, rows } from "@/lib/data/load";
import { demoBand, officeInput, officeParts, packageWords } from "@/lib/demo/office-parts";
import { loadProspect } from "@/lib/demo/prospect";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Full office" };

// Task DS-5 (demo-sprint-spec.md §5 Flow C, §6): one sample part of the full office for one prospect, under the Demo data band: its steps
// on sample data, then the package that includes it, Next part and All parts. Nothing is written or sent. The receptionist is live at its
// own static route (DS-3's Try it), so its key here is a 404, as is any key that is not a part. Owners only: the row is read through the
// member's own session (row-level security), never from the address alone.
export default async function OfficePartPage({ params }: PageProps<"/agency/demo/[prospectId]/[part]">) {
  const { prospectId, part: key } = await params;
  const id = Number(prospectId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  if (!(await getMemberRoles()).some((m) => m.role === "owner")) notFound();
  const supabase = await createServerSupabase();
  const prospect = await loadProspect(supabase, id);
  if (!prospect) notFound();
  const services = rows(
    await supabase.from("services").select("name").eq("client_id", prospect.client_id).eq("active", true).order("sort").order("name").limit(8),
    "load the services",
  ).map((s) => s.name);
  const parts = officeParts(officeInput(prospect, services));
  const at = parts.findIndex((p) => p.key === key && p.demo);
  if (at < 0) notFound();
  const part = parts[at]!;
  const next = parts[at + 1];
  const office = `/agency/demo/${id}`;

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <PageHeader back={{ href: office, label: prospect.business_name }} title={part.title} intro={part.line} meta={`“${part.ownerSays}”`} />
      <p role="note" className="flex items-start gap-2.5 rounded-lg bg-brand-soft px-4 py-3 text-sm leading-5 font-medium text-brand-strong">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {demoBand(prospect.business_name)}
      </p>
      <PartScreen steps={part.steps} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t pt-5">
        <p className="text-sm">{packageWords(part)}</p>
        <div className="flex flex-wrap gap-2">
          <Link href={office} className={buttonVariants({ variant: "ghost" })}>
            All parts
          </Link>
          {next && (
            <Link href={`${office}/${next.key}`} className={buttonVariants({ variant: "outline" })}>
              Next part: {next.title}
              <ArrowRight aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

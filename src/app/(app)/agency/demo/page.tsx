import { Headset, Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { type ListedProspect, ProspectList } from "@/components/demo/prospect-list";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { siteHost } from "@/lib/business-audit/parse";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { getMemberRoles, rows } from "@/lib/data/load";
import { TRADE_FACTS, type Trade } from "@/lib/demo/trades";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Demo line" };

// Task DS-4 (demo-sprint-spec.md §2 D-b, D-c, §5 Flow A): the owner's demo prospects, the live one first, then the newest. Owners only:
// anyone else gets a 404, as for a page that does not exist, and row-level security shows them no prospect. A prospect is ready (Try it,
// Make live) once Save wrote its receptionist settings (EN812 M8).
export default async function DemoLinePage() {
  if (!(await getMemberRoles()).some((m) => m.role === "owner")) notFound();
  const supabase = await createServerSupabase();
  // C609: an owner outside our own agency gets plain words, and nothing to press that would make a client
  const open = await supabase.rpc("demo_line_open");
  if (open.error) throw Object.assign(new Error(`could not read the demo line (${open.error.code})`), { code: open.error.code });
  if (open.data !== true) {
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        <PageHeader title="Demo line" intro="Set up a prospect's own receptionist in one form, then try it with them on the call." />
        <EmptyState icon={Headset} title="Not available">
          {CODE_MESSAGES.DM006}
        </EmptyState>
      </div>
    );
  }
  const found = rows(
    await supabase
      .from("demo_prospects")
      .select("id, client_id, business_name, trade, area, website, live")
      .order("live", { ascending: false })
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false }),
    "load the demo line",
  );
  const ready = new Set(
    found.length === 0 ? [] : rows(await supabase.from("receptionist_settings").select("client_id").in("client_id", found.map((p) => p.client_id)), "load the demo line's setup").map((r) => r.client_id),
  );
  const prospects: ListedProspect[] = found.map((p) => ({
    id: p.id,
    name: p.business_name,
    trade: TRADE_FACTS[p.trade as Trade]?.label ?? p.trade,
    area: p.area,
    site: p.website ? siteHost(p.website) : null,
    live: p.live,
    ready: ready.has(p.client_id),
  }));

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        title="Demo line"
        intro="Set up a prospect's own receptionist in one form, then try it with them on the call."
        meta="The live prospect comes first. Only owners see this page."
        actions={
          <Link href="/agency/demo/new" className={buttonVariants()}>
            <Plus aria-hidden="true" />
            New prospect
          </Link>
        }
      />
      {prospects.length === 0 ? (
        <EmptyState icon={Headset} title="No prospects yet">
          Start with New prospect: their name, phone, website, trade and town. Their demo is ready in a few minutes.
        </EmptyState>
      ) : (
        <ProspectList prospects={prospects} />
      )}
    </div>
  );
}

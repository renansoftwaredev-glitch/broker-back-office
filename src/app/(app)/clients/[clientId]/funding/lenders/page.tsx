import { Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { FilterForm } from "@/components/filter-form";
import { type ContactOption, LenderForm, LendersHeader, LendersTable } from "@/components/funding/lender-form";
import { NotInPlan } from "@/components/not-in-plan";
import { contactName } from "@/lib/contacts/phone";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, param, parseId, rows } from "@/lib/data/load";
import { formatCount, plural } from "@/lib/format";
import { lenderTab, LENDER_TABS, type LenderTab } from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Lenders" };

// The lenders of a funding client (Funding Task 21, spec §5.3; Task 98-3b): Trifecta Funding's lender relationships, each in words (kind,
// status, channel, turn time, whether an agreement is active), in tabs by status (Working with: active and applying; Not applied; Paused;
// offboarded ones under ⋮), with a search by name that applies as you type. Funding clients only; any other client gets a 404, as for a page
// that does not exist. Whoever reaches the client reads and adds lenders; owners and admins load the program directory. The lender hub must
// be on the client's plan (plans spec §9.4): otherwise the locked page. The tab and the search are lender names and words, never personal data.
export default async function LendersPage({ params, searchParams }: PageProps<"/clients/[clientId]/funding/lenders">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "lender_hub"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const query = await searchParams;
  const q = (param(query.q) ?? "").trim().slice(0, 80);
  const supabase = await createServerSupabase();
  const mine = { client_id: client.id };
  const [powers, lenderRows, contactRows] = await Promise.all([
    getClientPowers(client.id),
    supabase
      .from("lenders")
      .select("id, name, class, status, channel, turn_time_hours, lender_agreements(status), lender_programs!lender_programs_client_id_lender_id_fkey(key, name)")
      .match(mine)
      .order("name"),
    supabase.from("contacts").select("id, first_name, last_name, email, phone").match(mine).contains("tags", ["lender_contact"]).order("first_name"),
  ]);
  const all = rows(lenderRows, "load the lenders").map(({ lender_agreements, lender_programs, ...l }) => {
    const program = lender_programs.toSorted((a, b) => a.name.localeCompare(b.name, "en"))[0]; // its first program's card on the hub
    return {
      ...l,
      status: l.status as LenderStatus,
      hasActiveAgreement: lender_agreements.some((a) => a.status === "active"),
      programKey: program?.key ?? null,
      programName: program?.name ?? null,
    };
  });
  const contacts: ContactOption[] = rows(contactRows, "load the lender contacts").map((c) => ({ id: c.id, name: contactName(c) }));

  const found = q ? all.filter((l) => l.name.toLowerCase().includes(q.toLowerCase())) : all;
  const count = (tab: LenderTab) => found.filter((l) => lenderTab(l.status) === tab).length;
  const asked = param(query.show);
  // the tab asked for; else Working with, or Not applied while the client works with no lender yet
  const show: LenderTab = LENDER_TABS.some((t) => t.key === asked) || asked === "offboarded" ? (asked as LenderTab) : all.some((l) => lenderTab(l.status) === "working") ? "working" : "not-applied";
  const shown = found.filter((l) => lenderTab(l.status) === show);
  const base = `/clients/${client.id}/funding/lenders`;
  const href = (tab: LenderTab) => `${base}?show=${tab}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const offboarded = all.filter((l) => l.status === "offboarded").length;
  const tabs = [...LENDER_TABS, ...(show === "offboarded" ? [{ key: "offboarded" as const, words: "Offboarded" }] : [])];
  const active = all.filter((l) => l.status === "active").length;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <LendersHeader
        clientId={client.id}
        meta={all.length > 0 ? `${plural(all.length, "lender")} · ${formatCount(active)} active` : undefined}
        canLoad={powers.admin}
        addForm={<LenderForm clientId={client.id} lender={null} contacts={contacts} />}
        offboarded={offboarded > 0 && show !== "offboarded" ? { href: href("offboarded"), count: offboarded } : null}
      />
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <nav aria-label="Lender views" className="max-w-full min-w-0 overflow-x-auto">
          <ul className="flex gap-5 border-b">
            {tabs.map(({ key, words }) => (
              <li key={key} className="shrink-0">
                <Link href={href(key)} aria-current={show === key ? "page" : undefined} className="tab-link -mb-px gap-1.5 text-sm font-medium whitespace-nowrap">
                  {words}{" "}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{formatCount(count(key))}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <FilterForm
          action={base}
          label="Find lenders"
          filtered={q !== ""}
          quiet={shown.length === 0}
          result={q === "" ? "" : `${plural(shown.length, "lender")} in ${tabs.find((t) => t.key === show)?.words} ${shown.length === 1 ? "matches" : "match"} “${q}”.`}
          className="w-full md:w-auto"
        >
          <input type="hidden" name="show" value={show} />
          <div className="relative min-w-0 basis-full md:w-64 md:basis-auto">
            <label htmlFor="lender-q" className="sr-only">Search lenders by name</label>
            <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <input
              id="lender-q"
              name="q"
              type="search"
              autoComplete="off"
              maxLength={80}
              placeholder="Search lenders"
              defaultValue={q}
              className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground"
            />
          </div>
        </FilterForm>
      </div>
      {shown.length > 0 ? (
        <LendersTable clientId={client.id} lenders={shown} notApplied={show === "not-applied"} />
      ) : q ? (
        <EmptyState icon={Search} title={`No lender matches “${q}” here`}>
          {found.length > 0 ? "Another tab has a match: its count says how many." : "Try another name, or clear the search."}
        </EmptyState>
      ) : (
        <EmptyState icon={Search} title={EMPTY[show].title}>
          {show === "not-applied" && !powers.admin ? "An owner or admin loads the programs from the research." : EMPTY[show].text}
        </EmptyState>
      )}
    </div>
  );
}

const EMPTY: Record<LenderTab, { title: string; text: string }> = {
  working: { title: "No lender you work with yet", text: "Lenders you apply to or work with show here. Not applied lists the programs you can join." },
  "not-applied": { title: "No program left to apply to", text: "Load the programs from the research, or add a lender with Add a lender." },
  paused: { title: "No paused lender", text: "A lender you pause leaves matching and shows here; its open files continue." },
  offboarded: { title: "No offboarded lender", text: "A lender you offboard leaves matching and shows here, with every record kept." },
};

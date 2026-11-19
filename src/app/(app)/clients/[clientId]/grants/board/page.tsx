import { Kanban, Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FilterForm } from "@/components/filter-form";
import { Term } from "@/components/grants/term";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { SelectField } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClient, getMemberRoles, param, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { humanize, plural } from "@/lib/format";
import type { MilestoneKind } from "@/lib/grants/ops/contract";
import { BOARD_COLUMNS, funderDeadlineWords, milestoneWords } from "@/lib/grants/ops/words";
import { plainText } from "@/lib/grants/search";
import { zonedWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { daysBetween, localDate } from "@/lib/time";
import { BoardTabs } from "./board-tabs";

export const metadata = { title: "Applications" };

const WITHIN = [7, 14, 30] as const;

// The agency board (spec §10, §8; rulings T11-c, T1-a, T2-b, C-8): every application the viewer reaches (owners and admins: every workspace
// of the client; staff: the ones they are assigned to), one read (public.grant_ops_board), in the seven columns of its stage; withdrawn
// ones only when asked for. A card: customer, grant, stage, the funder's deadline with its zone, the lead, the next milestone and the
// checklist's ready count. Filters: lead, and a funder deadline within 7, 14 or 30 days (calendar days in the deadline's zone). No drag and
// drop: a card opens its application, where each move and its guard live. Funding clients only (404 otherwise); the grant desk gates it.
export default async function BoardPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/board">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const query = await searchParams;
  const supabase = await createServerSupabase();
  const [cards, team] = await Promise.all([
    supabase.rpc("grant_ops_board", { p_client_id: client.id }).then((r) => rows(r, "load the board")),
    getClientTeam(client.id),
  ]);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const person = (id: string) => emails.get(id) ?? "A former team member";
  const leads = [...new Set(cards.flatMap((c) => (c.lead_user_id ? [c.lead_user_id] : [])))].map((id) => [id, person(id)] as const)
    .sort((a, b) => a[1].localeCompare(b[1]));

  // the filters, each read only as one of its own values
  const leadParam = param(query.lead);
  const lead = leadParam === "none" || leads.some(([id]) => id === leadParam) ? leadParam : "";
  const within = WITHIN.find((d) => String(d) === param(query.within)) ?? null;
  const withdrawn = param(query.withdrawn) === "on";
  const now = new Date();
  const nowMs = now.getTime();
  const soon = (c: (typeof cards)[number]) => {
    if (within === null) return true;
    if (!c.close_date) return false;
    const days = daysBetween(localDate(now, c.close_tz ?? "America/New_York"), c.close_date);
    return days >= 0 && days <= within;
  };
  const shown = cards.filter((c) => (withdrawn || c.column_key !== "withdrawn") && (lead === "" || (lead === "none" ? !c.lead_user_id : c.lead_user_id === lead)) && soon(c));
  const filtered = lead !== "" || within !== null || withdrawn;
  const open = cards.filter((c) => c.column_key !== "withdrawn").length;
  const base = `/clients/${client.id}/grants/board`;
  const columns = BOARD_COLUMNS.filter(([key]) => withdrawn || key !== "withdrawn");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Applications"
        intro={
          admin
            ? "Every grant application of this account by stage, so you can see who leads each one, what is due next and what is still missing."
            : "The grant applications of the customers you are assigned to by stage, so you can see who leads each one, what is due next and what is still missing."
        }
        meta={open > 0 ? plural(open, "application") : undefined}
        actions={
          <Link
            href={`/clients/${client.id}/grants`}
            data-pinned-bar
            className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
          >
            <Search aria-hidden="true" />
            Find grants
          </Link>
        }
      />
      <BoardTabs base={base} current="board" />

      {cards.length === 0 ? (
        <EmptyState icon={Kanban} title="No applications yet">
          Start one from the <AppLink href={`/clients/${client.id}/grants`}>Grant Finder</AppLink>.
        </EmptyState>
      ) : (
        <>
          <FilterForm
            action={base}
            label="Filter the board"
            filtered={filtered}
            quiet={shown.length === 0}
            result={filtered ? `${plural(shown.length, "application")} ${shown.length === 1 ? "matches" : "match"} these filters.` : ""}
          >
            <SelectField label="Lead" id="lead" defaultValue={lead}>
              <option value="">Anyone</option>
              <option value="none">No lead</option>
              {leads.map(([id, email]) => (
                <option key={id} value={id}>{email}</option>
              ))}
            </SelectField>
            <SelectField label="Funder's deadline" id="within" defaultValue={within === null ? "" : String(within)}>
              <option value="">Any date</option>
              {WITHIN.map((d) => (
                <option key={d} value={d}>Within {d} days</option>
              ))}
            </SelectField>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" name="withdrawn" defaultChecked={withdrawn} className="size-4 accent-primary" />
              Show withdrawn
            </label>
          </FilterForm>
          <p className="meta max-w-[70ch]">
            Each card shows the funder&apos;s <Term term="deadline">deadline</Term>, the <Term term="lead">lead</Term>, the{" "}
            <Term term="next">next milestone</Term> and how many required documents are{" "}
            <span className="whitespace-nowrap"><Term term="ready">ready</Term>.</span> Open a card to move it on.
          </p>

          {shown.length === 0 && !filtered && open === 0 ? (
            // T12 M3: every application is withdrawn and the board hides withdrawn ones; no filter is set, so there is none to clear
            <EmptyState icon={Kanban} title="Every application was withdrawn">
              Tick Show withdrawn to see them, or start a new one from the <AppLink href={`/clients/${client.id}/grants`}>Grant Finder</AppLink>.
            </EmptyState>
          ) : shown.length === 0 ? (
            <EmptyState icon={Kanban} title="No application matches these filters">
              Clear the filters to see every application.
            </EmptyState>
          ) : (
            // one lane per stage group, drawn as the Deals board's lanes: side by side on a wide screen (scrolling sideways), one under the
            // other on a phone, where nothing is dragged. relative: the hidden count words are placed against this box, so they never
            // widen the page
            <div className="relative flex min-w-0 gap-3 overflow-x-auto pb-2 max-md:flex-col max-md:overflow-visible">
              {columns.map(([key, title]) => {
                const list = shown.filter((c) => c.column_key === key);
                return (
                  <section key={key} aria-labelledby={`column-${key}`} className="flex w-64 shrink-0 flex-col gap-3 rounded-lg border bg-muted p-3 max-md:w-full">
                    <div className="flex items-start justify-between gap-2">
                      <h2 id={`column-${key}`} className="text-[0.84375rem] leading-5 font-semibold">
                        <Term term={`column_${key}`}>{title}</Term>
                      </h2>
                      <span className="shrink-0 rounded-full border bg-card px-2 text-xs leading-5 font-medium tabular-nums">
                        {list.length}
                        <span className="sr-only"> {list.length === 1 ? "application" : "applications"}</span>
                      </span>
                    </div>
                    {list.length === 0 ? (
                      <p className="meta">None</p>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {list.map((c) => {
                          const due = c.next_milestone_due_at;
                          const title = plainText(c.grant_title);
                          return (
                            <li key={c.application_id} aria-label={title} className="card flex min-w-0 flex-col gap-2 p-3">
                              <div className="flex min-w-0 flex-col gap-0.5">
                                <p className="meta [overflow-wrap:anywhere]">{c.company}</p>
                                <AppLink href={`/clients/${client.id}/grants/applications/${c.application_id}`} className="text-sm font-medium [overflow-wrap:anywhere]">
                                  {title}
                                </AppLink>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {key !== "client_review" && key !== "ready" && key !== "submitted" && <span className="text-xs text-muted-foreground">{humanize(c.stage)}</span>}
                                {c.test_data && <TestDataTag />}
                              </div>
                              <dl className="flex flex-col gap-1.5 text-xs">
                                <div>
                                  <dt className="text-muted-foreground">Deadline</dt>
                                  <dd className="[overflow-wrap:anywhere]">{funderDeadlineWords(c.close_at, c.close_tz, c.close_date)}</dd>
                                </div>
                                <div>
                                  <dt className="text-muted-foreground">Lead</dt>
                                  <dd className="[overflow-wrap:anywhere]">{c.lead_user_id ? person(c.lead_user_id) : "No lead"}</dd>
                                </div>
                                <div>
                                  <dt className="text-muted-foreground">Next</dt>
                                  <dd className="flex flex-wrap items-center gap-1 [overflow-wrap:anywhere]">
                                    {due && c.next_milestone_kind ? (
                                      <>
                                        <span>
                                          {milestoneWords(c.next_milestone_kind as MilestoneKind)}
                                          {c.next_milestone_label ? `: ${c.next_milestone_label}` : ""}, {zonedWords(new Date(due), c.next_milestone_tz ?? "America/New_York")}
                                        </span>
                                        {Date.parse(due) < nowMs && <StatusBadge status="overdue" />}
                                      </>
                                    ) : (
                                      "No open milestone"
                                    )}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-muted-foreground">Documents</dt>
                                  <dd>{c.checklist_required > 0 ? `${c.checklist_ready} of ${c.checklist_required} ready` : "No required items yet"}</dd>
                                </div>
                              </dl>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

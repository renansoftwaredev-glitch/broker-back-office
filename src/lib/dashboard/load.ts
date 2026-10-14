import "server-only";
import { getUserId, one, row, rows } from "@/lib/data/load";
import { contactName } from "@/lib/contacts/phone";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate, localPeriod } from "@/lib/time";
import { type DashboardSummary, LEAD_SOURCE_LIMIT, REVIEW_DAYS, type ReviewLocationSnapshot, summarizeDashboard } from "./summary";

export type DueTask = { id: number; title: string; due_at: string; contact_id: number | null; contact: string | null };

/** The most tasks the "Due today" list shows. */
export const DUE_LIMIT = 10;
const PAGE = 1000; // the API's max_rows: a page can be no longer

type Page<T> = { data: T[] | null; error: { code?: string } | null };

// Every row of an ordered query, in pages of PAGE, or the first `limit` of them. The order must be total (end it with the id), or pages overlap.
async function allRows<T>(page: (from: number, to: number) => PromiseLike<Page<T>>, what: string, limit = Infinity): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; from < limit; from += PAGE) {
    const to = Math.min(from + PAGE, limit) - 1;
    const got = rows(await page(from, to), what);
    all.push(...got);
    if (got.length < to - from + 1) break;
  }
  return all;
}

// The number a head request (`count: "exact", head: true`) counted.
const counted = (result: { count: number | null; error: { code?: string } | null }, what: string) => row({ data: result.count, error: result.error }, what) ?? 0;

// Everything the client dashboard shows, from the RLS client. Periods and "today" are the client's, in `timeZone`.
export async function loadDashboard(
  clientId: number,
  timeZone: string,
  now: Date,
): Promise<
  DashboardSummary & { tasks: { today: number; overdue: number; due: DueTask[] }; collectedCents: number; reviews: { count: number; locations: ReviewLocationSnapshot[] } }
> {
  const supabase = await createServerSupabase();
  const userId = await getUserId();
  const week = localPeriod("week", now, timeZone);
  const month = localPeriod("month", now, timeZone);
  const dayEnd = localPeriod("day", now, timeZone).end;
  const nowIso = now.toISOString();

  // The viewer's open tasks of this client: the same set as /tasks?client=<id>.
  const myTasks = () => supabase.from("tasks").select("id", { count: "exact", head: true }).match({ client_id: clientId, assignee_user_id: userId }).is("done_at", null);
  // A new lead is a contact made this week by hand: one an import created (imported_at is set) is not, so both contacts queries below, the
  // count and the source breakdown, filter imported_at is null.
  // TODO(parity Task 21): leave out trashed contacts (deleted_at is null) in BOTH contacts queries (the new-leads count here and the lead
  // sources below), and the deals of trashed contacts from the open and won sums.
  const newLeads = () =>
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("client_id", clientId).is("imported_at", null).gte("created_at", week.start).lt("created_at", week.end);

  // Collected this month (Task 24): payment_summary over the client's local month so far, under row-level security (EN10: a funding
  // client's staff without the money grant read no payment; the page shows them "—")
  const todayLocal = localDate(now, timeZone);
  // Reviews (Task 31): the chosen Business Profile locations with Google's own rating, and the reviews written in the last 30 days that are
  // still kept (EN172)
  const reviewsSince = new Date(now.getTime() - REVIEW_DAYS * 86_400_000).toISOString();
  const [pipelines, stages, openDeals, wonDeals, leadCount, leadSources, overdue, today, due, collected, reviewLocations, newReviews] = await Promise.all([
    supabase.from("pipelines").select("id, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("pipeline_stages").select("id, name, kind, pipeline_id").eq("client_id", clientId).order("position").order("id"),
    // ponytail: one row per open deal; switch the stage part to opportunity_stage_totals (parity Task 28) when it lands
    allRows(
      (from, to) => supabase.from("opportunities").select("id, pipeline_id, stage_id, value_cents").eq("client_id", clientId).eq("status", "open").order("id").range(from, to),
      "load the open deals",
    ),
    allRows(
      (from, to) =>
        supabase.from("opportunities").select("id, value_cents").eq("client_id", clientId).eq("status", "won").gte("closed_at", month.start).lt("closed_at", month.end).order("id").range(from, to),
      "load the won deals",
    ),
    newLeads(),
    // Only the newest LEAD_SOURCE_LIMIT leads of the week: the count above is exact, the source breakdown is of these.
    allRows(
      (from, to) =>
        supabase
          .from("contacts")
          .select("id, source")
          .eq("client_id", clientId)
          .is("imported_at", null)
          .gte("created_at", week.start)
          .lt("created_at", week.end)
          .order("id", { ascending: false })
          .range(from, to),
      "load the lead sources",
      LEAD_SOURCE_LIMIT,
    ),
    myTasks().lt("due_at", nowIso),
    myTasks().gte("due_at", nowIso).lt("due_at", dayEnd),
    supabase
      .from("tasks")
      .select("id, title, due_at, contact_id, contacts(first_name, last_name, email, phone)")
      .match({ client_id: clientId, assignee_user_id: userId })
      .is("done_at", null)
      .lt("due_at", dayEnd)
      .order("due_at")
      .order("id")
      .limit(DUE_LIMIT),
    supabase.rpc("payment_summary", { p_client_id: clientId, p_from: `${todayLocal.slice(0, 8)}01`, p_to: todayLocal }),
    supabase.from("review_locations").select("title, average_rating, total_reviews").eq("client_id", clientId).order("title").order("id"),
    supabase.from("reviews").select("id", { count: "exact", head: true }).eq("client_id", clientId).gte("reviewed_at", reviewsSince),
  ]);

  const summary = summarizeDashboard({
    pipelines: rows(pipelines, "load the pipelines"),
    stages: rows(stages, "load the stages"),
    openDeals,
    wonValues: wonDeals.map((deal) => deal.value_cents),
    leadSources: leadSources.map((lead) => lead.source),
  });
  return {
    ...summary,
    collectedCents: rows(collected, "load the payments collected")[0]?.collected_cents ?? 0,
    reviews: {
      count: counted(newReviews, "count the new reviews"),
      locations: rows(reviewLocations, "load the review locations").map((l) => ({ ...l, average_rating: l.average_rating === null ? null : Number(l.average_rating) })),
    },
    leads: { ...summary.leads, count: counted(leadCount, "count the new leads") },
    tasks: {
      today: counted(today, "count the tasks due today"),
      overdue: counted(overdue, "count the overdue tasks"),
      due: rows(due, "load the tasks due today").flatMap((task) => {
        const contact = one(task.contacts);
        return task.due_at ? [{ id: task.id, title: task.title, due_at: task.due_at, contact_id: task.contact_id, contact: contact ? contactName(contact) : null }] : [];
      }),
    },
  };
}

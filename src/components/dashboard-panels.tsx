import { ArrowUpRight, ChevronRight, Kanban, ListChecks, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { DoneButton } from "@/components/contact-forms";
import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/status-badge";
import type { DueTask } from "@/lib/dashboard/load";
import { type DashboardSummary, googleRatings, LEAD_SOURCE_LIMIT, REVIEW_DAYS, type ReviewLocationSnapshot } from "@/lib/dashboard/summary";
import { formatCount, formatMoney } from "@/lib/format";

/** "1 deal", "2 deals". */
const count = (n: number, word: string) => `${formatCount(n)} ${word}${n === 1 ? "" : "s"}`;

type Cell = { label: string; value: string; parts: string[]; alert?: string; note?: string; href?: string; action?: string };

// One card split by hairlines into four cells. Each whole cell is the link, named by what it shows (label, value and context) and where it goes.
// "Collected this month" (Task 24) is the net of the client's payments this month, net of refunds; `collected` is null for a member who may not
// see a funding or credit-repair client's money (EN10), shown as "—". It has no list of its own yet, so it is the one cell that is not a link.
export function KeyNumbers({
  clientId,
  summary,
  tasks,
  since,
  collected,
  reviews,
}: {
  clientId: number;
  summary: DashboardSummary;
  tasks: { today: number; overdue: number };
  since: string;
  collected: number | null;
  reviews: { count: number; locations: ReviewLocationSnapshot[] };
}) {
  const base = `/clients/${clientId}`;
  const { open, won, leads } = summary;
  const cells: Cell[] = [
    { label: "Open pipeline value", value: formatMoney(open.valueCents), parts: [count(open.deals, "open deal")], href: `${base}/pipelines`, action: "Open the pipeline board" },
    {
      label: "Won this month",
      value: formatMoney(won.valueCents),
      parts: [count(won.deals, "deal"), ...(won.averageCents === null ? [] : [`average ${formatMoney(won.averageCents)}`])],
      href: `${base}/pipelines?view=list`,
      action: "Open the deal list",
    },
    {
      label: "Your tasks due today",
      value: formatCount(tasks.today + tasks.overdue),
      // Overdue is only an alert when there is something overdue: a red "0 overdue" would be a false alarm.
      parts: [`${formatCount(tasks.today)} today`, ...(tasks.overdue > 0 ? [] : ["0 overdue"])],
      alert: tasks.overdue > 0 ? `${formatCount(tasks.overdue)} overdue` : undefined,
      href: `/tasks?client=${clientId}`,
      action: "Open your task list",
    },
    {
      label: "New leads this week",
      value: formatCount(leads.count),
      parts: [`Since ${since}`, ...leads.sources.map((source) => `${source.label} ${formatCount(source.count)}`)],
      note: leads.count > LEAD_SOURCE_LIMIT ? `Based on the newest ${formatCount(LEAD_SOURCE_LIMIT)} leads` : undefined,
      href: `${base}/contacts`,
      action: "Open contacts",
    },
    collected === null
      ? { label: "Collected this month", value: "—", parts: ["Shown to members with the money permission"] }
      : { label: "Collected this month", value: formatMoney(collected), parts: ["Payments recorded, less refunds"] },
    // Task 31: only for a client with Business Profile locations chosen; Google's own rating, never an average of ours (EN172)
    ...(reviews.locations.length
      ? [
          {
            label: `New reviews (last ${REVIEW_DAYS} days)`,
            value: formatCount(reviews.count),
            parts: googleRatings(reviews.locations),
            href: `${base}/reviews`,
            action: "Open the reviews",
          },
        ]
      : []),
  ];
  return (
    <section aria-label="Key numbers" className="card overflow-hidden">
      {/* Two columns from 640 px (the odd last cell takes the whole row, so no empty slot shows the hairline colour), five from 1280 px (three
          when the reviews make six cells). */}
      <ul className={`grid gap-px bg-border sm:grid-cols-2 ${cells.length === 6 ? "xl:grid-cols-3" : "xl:grid-cols-5"}`}>
        {cells.map(({ label, value, parts, alert, note, href, action }) => {
          const body = (
            <>
              <span className="meta flex items-start justify-between gap-2">
                {label}
                {href && <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />}
              </span>
              <span className="text-3xl leading-none font-semibold tracking-[-0.02em]">{value}</span>
              <span className="meta mt-1">
                {parts.join(" · ")}
                {alert && (
                  <>
                    {" · "}
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
                      {alert}
                    </span>
                  </>
                )}
                {note && <span className="block">{note}</span>}
              </span>
            </>
          );
          return (
            <li key={label} className="bg-card sm:max-xl:odd:last:col-span-2">
              {href ? (
                <Link
                  href={href}
                  aria-label={`${label} ${value}, ${[...parts, alert, note].filter(Boolean).join(" · ")}. ${action}`}
                  className="flex h-full flex-col gap-1 p-5 hover:bg-accent focus-visible:outline-offset-[-4px]"
                >
                  {body}
                </Link>
              ) : (
                <div className="flex h-full flex-col gap-1 p-5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Open value by stage of the first pipeline: one 12 px bar per stage, in one hue, as long as its value is against the largest.
export function StagePanel({ clientId, pipeline }: { clientId: number; pipeline: DashboardSummary["pipeline"] }) {
  if (!pipeline) return <EmptyState icon={Kanban} title="No pipelines yet">Pipelines come from the client&apos;s industry pack.</EmptyState>;
  const largest = Math.max(...pipeline.stages.map((stage) => stage.valueCents));
  return (
    <section aria-labelledby="stage-panel-title" className="card flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div>
          <h2 id="stage-panel-title" className="section-title">{pipeline.name}</h2>
          <p className="meta">
            Open value by stage · {count(pipeline.deals, "deal")} · {formatMoney(pipeline.valueCents)}
            {/* UI-1: the rest of the open deals counted above, so the two agree */}
            {pipeline.others > 0 && ` · ${count(pipeline.others, "more open deal")} in ${count(pipeline.otherPipelines, "other pipeline")}`}
          </p>
        </div>
        <AppLink href={`/clients/${clientId}/pipelines`} className="inline-flex items-center gap-1 text-sm">
          View board
          <ChevronRight aria-hidden="true" className="size-4" />
        </AppLink>
      </div>
      <ul className="flex flex-col gap-3">
        {pipeline.stages.map((stage) => (
          <li key={stage.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,14rem)_1fr_auto]">
            <span className="order-1 min-w-0 break-words">{stage.name}</span>
            <span className="order-2 text-right tabular-nums sm:order-3">
              <span className="font-medium">{formatMoney(stage.valueCents)}</span> <span className="text-muted-foreground">· {count(stage.deals, "deal")}</span>
            </span>
            <span aria-hidden="true" className="order-3 col-span-2 flex h-6 items-center border-l sm:order-2 sm:col-span-1">
              <span className="h-3 rounded-r-[4px] bg-chart-2" style={{ width: `${largest ? (stage.valueCents / largest) * 100 : 0}%`, minWidth: stage.valueCents > 0 ? 4 : 0 }} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The empty state is a card of its own; inside the panel's card it sheds its border and shadow.
const flat = "[&>[data-slot=empty-state]]:rounded-none [&>[data-slot=empty-state]]:border-0 [&>[data-slot=empty-state]]:shadow-none [&>[data-slot=empty-state]]:inset-shadow-none";

// The viewer's tasks of this client that are overdue or due before the end of the client's day, soonest first. `total` counts them all.
export function DuePanel({ clientId, due, total, now, timeZone }: { clientId: number; due: DueTask[]; total: number; now: Date; timeZone: string }) {
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  const allTasks = `/tasks?client=${clientId}`;
  return (
    <section aria-labelledby="due-panel-title" className="card flex flex-col">
      <div className="flex items-center justify-between gap-4 border-b px-5 py-4">
        <h2 id="due-panel-title" className="section-title">Due today</h2>
        <AppLink href={allTasks} className="text-sm">All tasks</AppLink>
      </div>
      {due.length === 0 ? (
        <div className={flat}>
          <EmptyState icon={ListChecks} title="No tasks due today">Tasks assigned to you that are due today or overdue show here.</EmptyState>
        </div>
      ) : (
        <ul className="flex flex-col">
          {due.map((task) => (
            <li key={task.id} className="flex items-start gap-3 border-b px-5 py-3 last:border-b-0">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium break-words">{task.title}</span>
                {task.contact_id && task.contact && (
                  <AppLink href={`/clients/${clientId}/contacts/${task.contact_id}`} className="meta self-start">
                    {task.contact}
                  </AppLink>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                {new Date(task.due_at) < now ? (
                  <StatusBadge status="overdue" />
                ) : (
                  <time dateTime={task.due_at} className="meta tabular-nums">{time.format(new Date(task.due_at))}</time>
                )}
                <DoneButton taskId={task.id} title={task.title} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > due.length && (
        <p className="meta border-t px-5 py-3">
          <AppLink href={allTasks}>{count(total - due.length, "more task")} due</AppLink>
        </p>
      )}
    </section>
  );
}

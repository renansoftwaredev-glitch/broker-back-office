import { ChevronDown, CircleCheck, CircleDollarSign, Clock, Info, Kanban, ListFilter, type LucideIcon, Tags, TextCursorInput, Workflow, X } from "lucide-react";
import type { ReactNode } from "react";
import { Chip } from "@/components/ui/chip";
import { TriggerIcon } from "@/components/workflow-icons";
import { walkNodes } from "@/lib/automation/definition";
import { galleryFrom, startsWords } from "@/lib/automation/gallery";
import { GOALS, templateGoal } from "@/lib/automation/goals";
import { humanize, plural } from "@/lib/format";
import { describeFilter, dueWords, fieldTypeWords, keepInMindLabel, PACK_HELP, packHelps, segmentSentence } from "@/lib/packs/describe";
import type { PackDefinition } from "@/lib/packs/schema";

// The parts of a pack's page (Task 98-1b, mock-98-pack-setup), server components. Each part is a card with an icon tile, its name and count,
// and one sentence; long lists show their first rows and keep the rest behind "Show N more" (a native <details>, so the keyboard opens it).
// The pack's own names are shown, never its keys.

/** One part of the page: a labelled region the "On this page" list links to (`#id`). */
export function PackSection({ id, title, count, intro, icon: Icon, children }: {
  id: string;
  title: string;
  count?: number;
  intro: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="card flex min-w-0 scroll-mt-24 flex-col gap-4 p-4 md:px-6 md:py-5">
      <header className="flex items-start gap-3">
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary">
          <Icon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`${id}-heading`} className="section-title">
            {title}
            {count !== undefined && <span className="ml-1.5 font-sans text-sm font-medium text-muted-foreground">{count}</span>}
          </h2>
          <p className="meta">{intro}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

/** "Show 8 more": the rest of a list, closed. */
function More({ count, what, children }: { count: number; what?: string; children: ReactNode }) {
  if (count <= 0) return null;
  return (
    <details className="group">
      <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm font-medium [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        <span className="group-open:hidden">{`Show ${count} more${what ? `: ${what}` : ""}`}</span>
        <span className="hidden group-open:inline">Show fewer</span>
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

// One row on a wide screen (review M-6): as many columns as needs, up to four (Tailwind needs the whole class names).
const COLUMNS: Record<number, string> = { 3: "lg:grid-cols-3", 4: "2xl:grid-cols-4" }; // 4-up only once the page is wide enough beside the "On this page" rail (98-1 re-review N-1)

/** What the pack helps with: its needs, money ones with a dollar icon and time ones with a clock (the need's own section in the pack). */
export function PackHelps({ pack }: { pack: Pick<PackDefinition, "roi"> }) {
  const helps = packHelps(pack);
  if (helps.length === 0) return null;
  return (
    <section id="helps" aria-label="What it helps with" className={`grid scroll-mt-24 gap-3 sm:grid-cols-2 ${COLUMNS[Math.min(helps.length, 4)] ?? ""}`}>
      {helps.map((help, i) => {
        const Icon = pack.roi!.estimates[i]!.section === "time" ? Clock : CircleDollarSign;
        return (
          <div key={i} className={`flex gap-3 rounded-lg border bg-surface-2 p-4 ${help.note ? "items-start" : "items-center"}`}>
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-warning-soft text-warning">
              <Icon className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">{help.title}</span>
              {help.note && <span className="meta">{help.note}</span>}
            </span>
          </div>
        );
      })}
    </section>
  );
}

/** The pack's ready-made workflows by goal, each as the start page words it ("Never lose a missed call", "When a call is missed, …"). */
export function PackWorkflows({ pack }: { pack: { key: string; name: string; definition: unknown } }) {
  const cards = galleryFrom([pack]).map((t) => {
    const words = templateGoal(t.key);
    return { key: t.key, goal: words?.goal ?? null, title: words?.title ?? t.name, when: words?.when ?? "", rest: words?.rest ?? startsWords(t.triggers), steps: walkNodes(t.definition).length, trigger: t.definition.triggers[0]?.kind };
  });
  if (cards.length === 0) return null;
  const groups = [...GOALS, null].map((goal) => ({ goal, cards: cards.filter((c) => c.goal === goal) })).filter((g) => g.cards.length > 0);
  return (
    <PackSection id="workflows" title="Ready-made workflows" count={cards.length} intro={PACK_HELP.workflows} icon={Workflow}>
      {groups.map(({ goal, cards: inGoal }) => {
        const headingId = `workflows-${goal ? goal.toLowerCase().replaceAll(" ", "-") : "other"}`;
        return (
          <div key={headingId} className="flex flex-col">
            <h3 id={headingId} className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">{goal ?? "Other"}</h3>
            <ul aria-labelledby={headingId} className="divide-y">
              {inGoal.map((card) => (
                <li key={card.key} className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-3.5 gap-y-1.5 py-3 sm:grid-cols-[2.25rem_minmax(0,1fr)_auto]">
                  <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-md bg-secondary">
                    <TriggerIcon kind={card.trigger} className="size-4" />
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[0.9375rem] font-semibold">{card.title}</span>
                    <span className="max-w-[68ch] text-sm text-muted-foreground">
                      {card.when && <strong className="font-medium text-foreground">{card.when}</strong>}
                      {card.rest}
                    </span>
                  </span>
                  <Chip className="col-start-2 justify-self-start sm:col-start-3 sm:justify-self-end">{plural(card.steps, "step")}</Chip>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </PackSection>
  );
}

// A pipeline: its stages as numbered pills, Won and Lost as chips that say so. A stage with a checklist opens to its tasks.
function Pipeline({ pipeline, checklists }: { pipeline: PackDefinition["pipelines"][number]; checklists: PackDefinition["checklists"] }) {
  let open = 0;
  return (
    <div className="flex min-w-0 flex-col gap-2.5 py-3.5">
      <div className="flex items-baseline justify-between gap-4">
        <h3 id={`pipeline-${pipeline.key}`} className="text-[0.9375rem] font-semibold">{pipeline.name}</h3>
        <span className="meta shrink-0">{plural(pipeline.stages.length, "stage")}</span>
      </div>
      <ol aria-labelledby={`pipeline-${pipeline.key}`} className="flex min-w-0 flex-wrap gap-1.5">
        {pipeline.stages.map((stage) => {
          const tasks = checklists?.[pipeline.key]?.[stage.key] ?? [];
          const number = stage.kind === "open" ? ++open : null;
          const pill = (
            <>
              {number !== null && <span aria-hidden="true" className="text-[0.6875rem] font-semibold text-muted-foreground tabular-nums">{number}</span>}
              {stage.kind === "won" && <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" />}
              {stage.kind === "lost" && <X aria-hidden="true" className="size-3.5 shrink-0" />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{stage.name}</span>
              {stage.kind !== "open" && <span className="sr-only">{stage.kind === "won" ? "(won)" : "(lost)"}</span>}
            </>
          );
          const tone =
            stage.kind === "won" ? "border-transparent bg-success-soft font-medium text-success" : stage.kind === "lost" ? "border-transparent bg-destructive-soft font-medium text-destructive" : "bg-surface-2";
          return (
            <li key={stage.key} data-stage-kind={stage.kind} className={tasks.length ? "min-w-0 has-[details[open]]:basis-full" : "min-w-0"}>
              {tasks.length === 0 ? (
                <span className={`inline-flex min-h-7.5 max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.8125rem] ${tone}`}>{pill}</span>
              ) : (
                <details className="group">
                  <summary className={`inline-flex min-h-7.5 max-w-full cursor-pointer list-none items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.8125rem] [&::-webkit-details-marker]:hidden ${tone}`}>
                    {pill}
                    <span className="text-muted-foreground">· {plural(tasks.length, "task")}</span>
                    <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                  </summary>
                  <ul className="mt-2 mb-1 ml-3 flex flex-col gap-1.5 border-l pl-3 text-sm">
                    {tasks.map((task, j) => (
                      <li key={j} className="[overflow-wrap:anywhere]">
                        {task.title} <span className="text-muted-foreground">({dueWords(task.due_in_days)})</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The pipelines: the first two open, the rest behind "Show N more". */
export function PackPipelines({ pipelines, checklists }: Pick<PackDefinition, "pipelines" | "checklists">) {
  const hasTasks = Object.values(checklists ?? {}).some((byStage) => Object.keys(byStage).length > 0);
  const [first, rest] = [pipelines.slice(0, 2), pipelines.slice(2)];
  return (
    <PackSection id="pipelines" title="Pipelines" count={pipelines.length} intro={hasTasks ? `${PACK_HELP.pipelines} ${PACK_HELP.tasks}` : PACK_HELP.pipelines} icon={Kanban}>
      {pipelines.length === 0 ? (
        <p className="meta">This pack has no pipelines.</p>
      ) : (
        <div className="-my-3.5 flex flex-col divide-y">
          {first.map((p) => <Pipeline key={p.key} pipeline={p} checklists={checklists} />)}
          {rest.length > 0 && (
            <div className="py-3.5">
              <More count={rest.length} what={rest.map((p) => p.name).join(", ")}>
                <div className="flex flex-col divide-y">{rest.map((p) => <Pipeline key={p.key} pipeline={p} checklists={checklists} />)}</div>
              </More>
            </div>
          )}
        </div>
      )}
    </PackSection>
  );
}

const PLACES = [
  ["contact", "On each contact"],
  ["opportunity", "On each deal"],
  ["company", "On each company"],
] as const;
const FIRST_FIELDS = 6;

function FieldRows({ fields }: { fields: PackDefinition["fields"] }) {
  return (
    <ul className="flex flex-col divide-y text-sm">
      {fields.map((field) => (
        <li key={field.key} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(8rem,10rem)_minmax(0,1fr)]">
          <span className="font-medium [overflow-wrap:anywhere]">
            {field.label}
            {field.required && <Chip className="ml-2 align-middle">Required</Chip>}
          </span>
          <span className="text-muted-foreground [overflow-wrap:anywhere]">{fieldTypeWords(field)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Fields by where they live (contact, deal, company), the first six of each shown. */
export function PackFields({ fields }: Pick<PackDefinition, "fields">) {
  return (
    <PackSection id="fields" title="Fields" count={fields.length} intro={PACK_HELP.fields} icon={TextCursorInput}>
      {fields.length === 0 ? (
        <p className="meta">This pack has no custom fields.</p>
      ) : (
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
          {PLACES.map(([object, title]) => {
            const inObject = fields.filter((field) => field.object === object);
            if (inObject.length === 0) return null;
            return (
              <div key={object} className="flex min-w-0 flex-col gap-1">
                <h3 className="font-semibold">
                  {title} <span className="text-sm font-medium text-muted-foreground">{inObject.length}</span>
                </h3>
                {object === "company" && <p className="meta">{PACK_HELP.company}</p>}
                <FieldRows fields={inObject.slice(0, FIRST_FIELDS)} />
                <More count={inObject.length - FIRST_FIELDS}>
                  <FieldRows fields={inObject.slice(FIRST_FIELDS)} />
                </More>
              </div>
            );
          })}
        </div>
      )}
    </PackSection>
  );
}

/** Tags as words: "do_not_contact" reads "Do not contact". */
export function PackTags({ tags }: Pick<PackDefinition, "tags">) {
  return (
    <PackSection id="tags" title="Tags" count={tags.length} intro={PACK_HELP.tags} icon={Tags}>
      {tags.length === 0 ? (
        <p className="meta">This pack has no suggested tags.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((tag) => <li key={tag}><Chip className="h-6.5 px-2.5 text-[0.8125rem] text-foreground">{humanize(tag)}</Chip></li>)}
        </ul>
      )}
    </PackSection>
  );
}

const FIRST_ROWS = 4;

/** A saved list (a segment) as its name and a sentence from its filter; a filter with no exact sentence shows its raw summary. */
export function PackSavedLists({ segments, fields }: Pick<PackDefinition, "segments" | "fields">) {
  const contactFields = fields.filter((f) => f.object === "contact");
  const labels = new Map(contactFields.map((f) => [f.key, f.label]));
  const row = (segment: PackDefinition["segments"][number]) => (
    <li key={segment.key} className="flex flex-col gap-x-6 gap-y-0.5 py-2.5 sm:flex-row sm:items-baseline sm:justify-between">
      <h3 className="font-semibold">{segment.name}</h3>
      <p className="text-sm text-muted-foreground sm:text-right">{segmentSentence(segment.filter, contactFields) ?? `Contacts where ${describeFilter(segment.filter, labels)}`}</p>
    </li>
  );
  return (
    <PackSection id="saved-lists" title="Saved lists" count={segments.length} intro={PACK_HELP.savedLists} icon={ListFilter}>
      {segments.length === 0 ? (
        <p className="meta">This pack has no saved lists.</p>
      ) : (
        <>
          <ul className="-my-2.5 flex flex-col divide-y">{segments.slice(0, FIRST_ROWS).map(row)}</ul>
          <More count={segments.length - FIRST_ROWS}>
            <ul className="flex flex-col divide-y">{segments.slice(FIRST_ROWS).map(row)}</ul>
          </More>
        </>
      )}
    </PackSection>
  );
}

/** The pack's compliance flags as plain labels (keepInMindLabel), reminders only. */
export function PackKeepInMind({ flags }: { flags: string[] }) {
  const list = (items: string[]) => (
    <ul className="grid gap-2.5 text-sm sm:grid-cols-2">
      {items.map((flag) => (
        <li key={flag} className="flex min-w-0 items-start gap-2.5 rounded-lg border px-3.5 py-3">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{keepInMindLabel(flag)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <PackSection id="keep-in-mind" title="Keep in mind" count={flags.length} intro={PACK_HELP.keepInMind} icon={Info}>
      {flags.length === 0 ? (
        <p className="meta">This pack has nothing to keep in mind.</p>
      ) : (
        <>
          {list(flags.slice(0, FIRST_ROWS))}
          <More count={flags.length - FIRST_ROWS}>{list(flags.slice(FIRST_ROWS))}</More>
        </>
      )}
    </PackSection>
  );
}

/** "On this page": a sticky list beside the parts on a wide screen, a row of chips above them otherwise. */
export function PackContents({ items, variant }: { items: { id: string; label: string; count?: number }[]; variant: "side" | "chips" }) {
  if (variant === "chips")
    return (
      <nav aria-label="On this page" className="xl:hidden">
        <ul className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <li key={item.id}>
              <a href={`#${item.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-[0.8125rem] font-medium hover:bg-accent">
                {item.label}
                {item.count !== undefined && <span className="text-muted-foreground">{item.count}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    );
  return (
    <nav aria-label="On this page" className="sticky top-20 flex flex-col gap-0.5 max-xl:hidden">
      <p aria-hidden="true" className="px-2.5 pb-1.5 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">On this page</p>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => (
          <li key={item.id}>
            <a href={`#${item.id}`} className="flex h-8 items-center justify-between gap-2 rounded-md px-2.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
              {item.label}
              {item.count !== undefined && <span className="text-xs">{item.count}</span>}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}


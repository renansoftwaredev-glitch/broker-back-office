import { ChevronDown, ChevronRight, Info } from "lucide-react";
import { Section } from "@/components/contact-sections";
import { StatusBadge } from "@/components/status-badge";
import { describeFilter, dueWords, fieldTypeWords, flagWords, PACK_HELP, packSummary, segmentSentence } from "@/lib/packs/describe";
import type { PackDefinition } from "@/lib/packs/schema";

// Read-only sections of a pack's detail page (server components), each one a card with a "how to use" line under its heading. The pack's
// own names are shown, never its keys.

const help = (text: string) => <p className="meta max-w-prose">{text}</p>;
const none = (what: string) => <p className="meta">This pack has no {what}.</p>;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// "4 pipelines · 25 fields · …": on the detail page each count links to its section.
export function PackSummary({ pack, links = false }: { pack: Parameters<typeof packSummary>[0]; links?: boolean }) {
  const items = packSummary(pack);
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-x-2 text-sm">
      {items.map((item, i) => (
        <li key={item.id} className="inline-flex items-center gap-x-2">
          {i > 0 && <span aria-hidden="true" className="text-muted-foreground">·</span>}
          {links ? (
            <a href={`#${item.id}-heading`} className="inline-flex min-h-6 items-center rounded-sm underline underline-offset-4 hover:no-underline">
              {item.text}
            </a>
          ) : (
            item.text
          )}
        </li>
      ))}
    </ul>
  );
}

// Each pipeline is a row of stage steps with arrows (a list down the page below 640 px). Won and Lost say so in words; a stage with a
// checklist shows "N tasks", which opens to the titles and their due days.
export function PackPipelines({ pipelines, checklists }: Pick<PackDefinition, "pipelines" | "checklists">) {
  const hasTasks = Object.values(checklists ?? {}).some((byStage) => Object.keys(byStage).length > 0);
  return (
    <Section id="pipelines" title="Pipelines">
      {help(hasTasks ? `${PACK_HELP.pipelines} ${PACK_HELP.tasks}` : PACK_HELP.pipelines)}
      {pipelines.length === 0 ? none("pipelines") : null}
      {pipelines.map((pipeline) => (
        <div key={pipeline.key} className="flex min-w-0 flex-col gap-2">
          <h3 id={`pipeline-${pipeline.key}`} className="font-medium">{pipeline.name}</h3>
          <ol aria-labelledby={`pipeline-${pipeline.key}`} className="flex min-w-0 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-start sm:gap-2">
            {pipeline.stages.map((stage, i) => {
              const tasks = checklists?.[pipeline.key]?.[stage.key] ?? [];
              const next = i < pipeline.stages.length - 1;
              return (
                <li key={stage.key} className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:gap-2">
                  <div className="flex min-w-0 max-w-full flex-col gap-1 rounded-md border bg-card px-3 py-2 text-sm sm:max-w-80">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words">{stage.name}</span>
                      {stage.kind !== "open" && <StatusBadge status={stage.kind} />}
                    </span>
                    {tasks.length > 0 && (
                      <details className="group">
                        <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
                          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-90" />
                          {plural(tasks.length, "task", "tasks")}
                        </summary>
                        <ul className="mt-2 flex flex-col gap-1.5">
                          {tasks.map((task, j) => (
                            <li key={j} className="break-words">
                              {task.title} <span className="text-muted-foreground">({dueWords(task.due_in_days)})</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                  {next && <ChevronRight aria-hidden="true" className="mt-3 hidden size-4 shrink-0 text-muted-foreground sm:block" />}
                  {next && <ChevronDown aria-hidden="true" className="ml-3 size-4 shrink-0 text-muted-foreground sm:hidden" />}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </Section>
  );
}

// Fields by where they live, each with its type in words and "Required" when it is.
const PLACES = [
  ["contact", "On each contact"],
  ["company", "On each company"],
  ["opportunity", "On each deal"],
] as const;

export function PackFields({ fields }: Pick<PackDefinition, "fields">) {
  return (
    <Section id="fields" title="Fields">
      {help(PACK_HELP.fields)}
      {fields.length === 0 ? none("custom fields") : null}
      {PLACES.map(([object, title]) => {
        const inObject = fields.filter((field) => field.object === object);
        if (inObject.length === 0) return null;
        return (
          <div key={object} className="flex min-w-0 flex-col gap-1">
            <h3 className="font-medium">{title}</h3>
            {object === "company" && help(PACK_HELP.company)}
            <ul className="flex flex-col divide-y text-sm">
              {inObject.map((field) => (
                <li key={field.key} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="font-medium break-words">{field.label}</span>
                  <span className="min-w-0 break-words text-muted-foreground">{fieldTypeWords(field)}</span>
                  {field.required && <span className="inline-flex h-6 items-center rounded-sm border px-2 text-xs font-medium">Required</span>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </Section>
  );
}

export function PackTags({ tags }: Pick<PackDefinition, "tags">) {
  return (
    <Section id="tags" title="Tags">
      {help(PACK_HELP.tags)}
      {tags.length === 0 ? none("suggested tags") : (
        <ul className="flex flex-wrap gap-2 text-sm">
          {tags.map((tag) => <li key={tag} className="inline-flex h-6 items-center rounded-sm border bg-muted px-2 text-xs">{tag}</li>)}
        </ul>
      )}
    </Section>
  );
}

// A saved list (a segment) as a sentence from its filter; a filter with no exact sentence shows its raw summary.
export function PackSavedLists({ segments, fields }: Pick<PackDefinition, "segments" | "fields">) {
  const contactFields = fields.filter((f) => f.object === "contact");
  const labels = new Map(contactFields.map((f) => [f.key, f.label]));
  return (
    <Section id="saved-lists" title="Saved lists">
      {help(PACK_HELP.savedLists)}
      {segments.length === 0 ? none("saved lists") : (
        <ul className="flex flex-col gap-3">
          {segments.map((segment) => (
            <li key={segment.key}>
              <h3 className="font-medium">{segment.name}</h3>
              <p className="text-sm text-muted-foreground">{segmentSentence(segment.filter, contactFields) ?? `Contacts where ${describeFilter(segment.filter, labels)}`}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// The pack's compliance flags, as calm callouts in words.
export function PackKeepInMind({ flags }: { flags: string[] }) {
  return (
    <Section id="keep-in-mind" title="Things to keep in mind">
      {help(PACK_HELP.keepInMind)}
      {flags.length === 0 ? none("things to keep in mind") : (
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {flags.map((flag) => (
            <li key={flag} className="flex min-w-0 items-start gap-2 rounded-md border bg-muted px-3 py-2">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-words">{flagWords(flag)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

import type { ReactNode } from "react";
import { describeFilter } from "@/lib/packs/describe";
import type { PackDefinition } from "@/lib/packs/schema";
import { OBJECTS, fieldTypeLabel, stageKindLabel } from "@/lib/settings/labels";

// Read-only sections of a pack's detail page (server components). The pack's own names are shown, not its keys, where it has them.


function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`} className="section-title">{title}</h2>
      {children}
    </section>
  );
}

const none = (what: string) => <p>This pack has no {what}.</p>;

export function PackPipelines({ pipelines }: Pick<PackDefinition, "pipelines">) {
  return (
    <Section id="pipelines" title="Pipelines">
      {pipelines.length === 0 ? none("pipelines") : null}
      {pipelines.map((pipeline) => (
        <div key={pipeline.key} className="flex flex-col gap-2">
          <h3 className="font-medium">{pipeline.name}</h3>
          <ol className="flex flex-col gap-1 text-sm">
            {pipeline.stages.map((stage) => (
              <li key={stage.key}>
                {stage.name} <span className="text-muted-foreground">({stageKindLabel(stage.kind)})</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </Section>
  );
}

export function PackFields({ fields }: Pick<PackDefinition, "fields">) {
  return (
    <Section id="fields" title="Fields">
      {fields.length === 0 ? none("custom fields") : null}
      {OBJECTS.map(([object, label]) => {
        const inObject = fields.filter((field) => field.object === object);
        if (inObject.length === 0) return null;
        return (
          <div key={object} className="flex flex-col gap-2">
            <h3 className="font-medium">{label} fields</h3>
            <div className="overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">{label} fields</caption>
                <thead>
                  <tr>
                    {["Label", "Key", "Type", "Options", "Required"].map((heading) => (
                      <th key={heading} scope="col">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {inObject.map((field) => (
                    <tr key={field.key}>
                      <th scope="row">{field.label}</th>
                      <td><code>{field.key}</code></td>
                      <td>{fieldTypeLabel(field.type)}</td>
                      <td>{field.options?.join(", ") || "None"}</td>
                      <td>{field.required ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </Section>
  );
}

export function PackTags({ tags }: Pick<PackDefinition, "tags">) {
  return (
    <Section id="tags" title="Tags">
      {tags.length === 0 ? none("suggested tags") : (
        <ul className="flex flex-wrap gap-2 text-sm">
          {tags.map((tag) => <li key={tag} className="rounded-lg border px-3 py-1">{tag}</li>)}
        </ul>
      )}
    </Section>
  );
}

export function PackSegments({ segments, fields }: Pick<PackDefinition, "segments" | "fields">) {
  const labels = new Map(fields.filter((f) => f.object === "contact").map((f) => [f.key, f.label]));
  return (
    <Section id="segments" title="Segments">
      {segments.length === 0 ? none("saved segments") : (
        <ul className="flex flex-col gap-3">
          {segments.map((segment) => (
            <li key={segment.key}>
              <h3 className="font-medium">{segment.name}</h3>
              <p className="text-sm text-muted-foreground">Contacts where {describeFilter(segment.filter, labels)}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function PackFlags({ flags }: { flags: string[] }) {
  return (
    <Section id="flags" title="Compliance flags">
      {flags.length === 0 ? none("compliance flags") : (
        <ul className="flex flex-wrap gap-2 text-sm">
          {flags.map((flag) => <li key={flag} className="rounded-lg border px-3 py-1"><code>{flag}</code></li>)}
        </ul>
      )}
    </Section>
  );
}

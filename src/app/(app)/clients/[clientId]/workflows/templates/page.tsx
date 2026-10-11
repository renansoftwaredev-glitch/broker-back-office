import { AppLink } from "@/components/app-link";
import { type CardState, type GalleryCard, TemplateGallery } from "@/components/template-gallery";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { walkNodes } from "@/lib/automation/definition";
import { filterGallery, galleryCategories, galleryFor, latestPacks, parseGalleryParams, recordNeeds } from "@/lib/automation/gallery";
import { clientFacts } from "@/lib/automation/load";
import { placeholderGaps, workflowNeeds } from "@/lib/automation/needs";
import { getClient, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Workflow templates" };

const lowerFirst = (text: string) => (/^[A-Z](?![A-Z])/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

// The template gallery (engine Task 80): every pack's workflow templates from the newest version of each pack (the funding and credit
// repair packs' only for their own clients, EN82), by category, with a search by name and a category select in the address (template names
// and category names only, never contact data). Each card says what the template needs for this client: the connections and business
// values the Workflows list checks, and the pipelines and fields it names that this client lacks.
export default async function WorkflowTemplatesPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows/templates">) {
  const clientId = parseId((await params).clientId);
  const asked = parseGalleryParams(await searchParams);
  const supabase = await createServerSupabase();
  const [client, packRows, facts, pipelineRows, stageRows, fieldRows, keyedRows] = await Promise.all([
    getClient(clientId),
    supabase.from("packs").select("key, version, name, definition"),
    clientFacts(supabase, clientId),
    supabase.from("pipelines").select("id, key").eq("client_id", clientId),
    supabase.from("pipeline_stages").select("pipeline_id, key").eq("client_id", clientId),
    supabase.from("field_definitions").select("object, key").eq("client_id", clientId),
    // the client's workflows made from a template, in Deleted too: a deleted workflow keeps its key for 90 days (Task 78)
    supabase.from("workflows").select("id, key, deleted_at").eq("client_id", clientId).not("key", "is", null),
  ]);
  const templates = galleryFor(latestPacks(rows(packRows, "load the templates")), client.pack_key);
  const categories = galleryCategories(templates);
  // a category the gallery does not have is dropped, never echoed back
  const filters = { ...(asked.q ? { q: asked.q } : {}), ...(asked.category && categories.includes(asked.category) ? { category: asked.category } : {}) };

  const stages = rows(stageRows, "load the stages");
  const records = {
    pipelines: rows(pipelineRows, "load the pipelines").map((p) => ({ key: p.key, stages: stages.filter((s) => s.pipeline_id === p.id).map((s) => s.key) })),
    fields: rows(fieldRows, "load the custom fields"),
  };
  const keyed = new Map(rows(keyedRows, "load the workflows").map((w) => [w.key, w]));
  const stateOf = (key: string): CardState => {
    const found = keyed.get(key);
    return !found ? { kind: "new" } : found.deleted_at ? { kind: "deleted" } : { kind: "added", id: found.id };
  };

  const cards = filterGallery(templates, filters).map(
    (t): GalleryCard & { category: string } => ({
      key: t.key,
      name: t.name,
      category: t.category,
      starts: t.triggers.map(lowerFirst).join(", or "),
      steps: t.steps,
      count: walkNodes(t.definition).length,
      needs: [...workflowNeeds(t.definition, { ...facts.status, gaps: placeholderGaps(t.definition, facts.context) }), ...recordNeeds(t, records)],
      state: stateOf(t.key),
    }),
  );
  const groups = categories.flatMap((category) => {
    const inIt = cards.filter((card) => card.category === category);
    return inIt.length ? [{ category, cards: inIt }] : [];
  });

  const base = `/clients/${clientId}/workflows/templates`;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-sm">
          <AppLink href={`/clients/${clientId}/workflows`}>All workflows</AppLink>
        </div>
        <h1 className="page-title">Workflow templates</h1>
        <p className="meta max-w-prose">
          Ready-made workflows from every pack. Each one is added switched off, as a draft: read it, change what you need, then an owner or admin
          publishes it and turns it on.
        </p>
      </div>
      {/* a GET form: reading only. Keyed by the filters, so its fields show the values the page was opened with. */}
      <form key={`${filters.q ?? ""}|${filters.category ?? ""}`} role="search" aria-label="Find templates" action={base} method="get" className="flex flex-wrap items-end gap-3">
        <TextField id="q" label="Search by name" type="search" autoComplete="off" maxLength={80} defaultValue={filters.q ?? ""} />
        <SelectField id="category" label="Category" defaultValue={filters.category ?? ""}>
          <option value="">All categories</option>
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </SelectField>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>
      <TemplateGallery clientId={clientId} groups={groups} filtered={filters.q !== undefined || filters.category !== undefined} />
    </div>
  );
}

import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { ConsentForm, NoteForm, TaskForm } from "@/components/contact-forms";
import { Collapsible, CustomFields, Details, Section, TaskList, Timeline } from "@/components/contact-sections";
import { DeleteContactButton } from "@/components/delete-contact-button";
import { EditContact } from "@/components/edit-contact";
import { OpportunityForm, type StageGroup } from "@/components/opportunity-form";
import { consentsInForce } from "@/lib/consents";
import { getClient, getUserId, parseId, row, rows } from "@/lib/data/load";
import { customFormValue, toFieldDefs } from "@/lib/fields/form";
import { contactName, formatDateTime, formatMoney, formatPhone } from "@/lib/format";
import { statusLabel } from "@/lib/pipelines/board";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Contact" };

const TIMELINE_LIMIT = 100;
const CHANNEL = { sms: "Text message", email: "Email", voice: "Voice call" } as const;
const th = "border-b px-2 py-2 text-left font-medium";
const td = "border-b px-2 py-2";

export default async function ContactPage({ params }: PageProps<"/clients/[clientId]/contacts/[contactId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const contactId = parseId(route.contactId);
  const supabase = await createServerSupabase();
  const mine = { client_id: clientId };

  // One round trip's worth of independent queries; row-level security limits all of them to this agency's clients.
  const [client, userId, contactResult, defs, activities, tasks, opportunities, consents, pipelineRows, stageRows, opportunityDefs] = await Promise.all([
    getClient(clientId),
    getUserId(),
    supabase.from("contacts").select("*").match({ ...mine, id: contactId }).maybeSingle(),
    supabase.from("field_definitions").select("key, label, type, options, required").match({ ...mine, object: "contact" }).order("position"),
    supabase.from("activities").select("id, type, body, created_at, opportunity_id").match({ ...mine, contact_id: contactId }).order("created_at", { ascending: false }).limit(TIMELINE_LIMIT),
    supabase.from("tasks").select("id, title, due_at, done_at").match({ ...mine, contact_id: contactId }).order("due_at", { nullsFirst: false }),
    supabase.from("opportunities").select("id, name, status, value_cents, stage_id").match({ ...mine, contact_id: contactId }).order("id"),
    supabase.from("consents").select("id, channel, purpose, status, source, captured_at").match({ ...mine, contact_id: contactId }).order("captured_at", { ascending: false }).order("id", { ascending: false }),
    supabase.from("pipelines").select("id, name").match(mine).order("position").order("id"),
    supabase.from("pipeline_stages").select("id, name, kind, pipeline_id").match(mine).order("position").order("id"),
    supabase.from("field_definitions").select("key, label, type, options, required").match({ ...mine, object: "opportunity" }).order("position"),
  ]);
  const contact = row(contactResult, "load the contact") ?? notFound();
  const when = (iso: string) => formatDateTime(iso, client.timezone);
  const name = contactName(contact);

  const consentRows = rows(consents, "load the consents");
  const inForce = consentsInForce(consentRows);
  const timeline = rows(activities, "load the timeline");
  const fieldDefs = toFieldDefs(rows(defs, "load the custom fields"));
  const opportunityRows = rows(opportunities, "load the opportunities");
  const stages = rows(stageRows, "load the stages");
  const stageNames = new Map(stages.map((s) => [s.id, s.name]));
  // A new deal starts in an open stage of any of the client's pipelines.
  const stageGroups: StageGroup[] = rows(pipelineRows, "load the pipelines")
    .map((p) => ({ pipelineId: p.id, pipeline: p.name, stages: stages.filter((s) => s.pipeline_id === p.id && s.kind === "open") }))
    .filter((group) => group.stages.length > 0);
  const custom = typeof contact.custom === "object" && !Array.isArray(contact.custom) ? contact.custom : {};
  const values = {
    first_name: contact.first_name ?? "",
    last_name: contact.last_name ?? "",
    email: contact.email ?? "",
    phone: formatPhone(contact.phone),
    source: contact.source ?? "",
    tags: contact.tags.join(", "),
    custom: Object.fromEntries(fieldDefs.map((def) => [def.key, customFormValue(def.type, custom[def.key])])),
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <AppLink href={`/clients/${clientId}/contacts`} className="text-sm">Back to contacts</AppLink>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold">{name}</h1>
          <DeleteContactButton clientId={clientId} contactId={contactId} name={name} />
        </div>
      </div>

      <EditContact clientId={clientId} contactId={contactId} fields={fieldDefs} tagOptions={client.tag_options} values={values} />

      <Section id="details" title="Details">
        <Details
          items={[
            ["Email", contact.email],
            ["Phone", formatPhone(contact.phone)],
            ["Source", contact.source],
            ["Tags", contact.tags.join(", ")],
            ["Added", when(contact.created_at)],
          ]}
        />
      </Section>

      {fieldDefs.length > 0 && (
        <Section id="fields" title="Custom fields">
          <CustomFields defs={fieldDefs} values={custom} />
        </Section>
      )}

      <Section id="timeline" title="Notes and timeline">
        <Collapsible title="Add note">
          <NoteForm clientId={clientId} contactId={contactId} />
        </Collapsible>
        <Timeline activities={timeline} timeZone={client.timezone} stageNames={stageNames} dealNames={new Map(opportunityRows.map((o) => [o.id, o.name]))} />
        {timeline.length === TIMELINE_LIMIT && <p className="text-sm text-muted-foreground">Showing the latest {TIMELINE_LIMIT} entries.</p>}
      </Section>

      <Section id="tasks" title="Tasks">
        <TaskList tasks={rows(tasks, "load the tasks")} timeZone={client.timezone} empty="No tasks for this contact." />
        <Collapsible title="New task">
          <TaskForm clientId={clientId} contactId={contactId} timeZone={client.timezone} userId={userId} />
        </Collapsible>
      </Section>

      <Section id="opportunities" title="Opportunities">
        {opportunityRows.length === 0 ? (
          <p>No opportunities for this contact.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Opportunities</caption>
            <thead>
              <tr>
                {["Name", "Stage", "Status", "Value"].map((heading) => <th key={heading} scope="col" className={th}>{heading}</th>)}
              </tr>
            </thead>
            <tbody>
              {opportunityRows.map((o) => (
                <tr key={o.id}>
                  <th scope="row" className={`${td} text-left font-normal`}>
                    <AppLink href={`/clients/${clientId}/opportunities/${o.id}`}>{o.name}</AppLink>
                  </th>
                  <td className={td}>{stageNames.get(o.stage_id)}</td>
                  <td className={td}>{statusLabel(o.status)}</td>
                  <td className={td}>{formatMoney(o.value_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {stageGroups.length === 0 ? (
          <p>This client has no pipelines yet, so a deal cannot be added.</p>
        ) : (
          <Collapsible title="New opportunity">
            <OpportunityForm clientId={clientId} fields={toFieldDefs(rows(opportunityDefs, "load the opportunity fields"))} create={{ contactId, groups: stageGroups }} />
          </Collapsible>
        )}
      </Section>

      <Section id="consents" title="Consents">
        {inForce.length === 0 ? (
          <p>No consent has been recorded for this contact.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Consent in force</caption>
            <thead>
              <tr>
                {["Channel", "Purpose", "Status", "Source", "Recorded"].map((heading) => <th key={heading} scope="col" className={th}>{heading}</th>)}
              </tr>
            </thead>
            <tbody>
              {inForce.map((c) => (
                <tr key={c.id}>
                  <td className={td}>{CHANNEL[c.channel as keyof typeof CHANNEL] ?? c.channel}</td>
                  <td className={td}>{c.purpose}</td>
                  <td className={td}>{c.status}</td>
                  <td className={td}>{c.source}</td>
                  <td className={td}>{when(c.captured_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {consentRows.length > inForce.length && (
          <details>
            <summary className="cursor-pointer text-sm">Consent history ({consentRows.length} entries)</summary>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {consentRows.map((c) => (
                <li key={c.id}>
                  {when(c.captured_at)}: {c.status} {c.channel} {c.purpose}
                  {c.source ? `, source ${c.source}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        <Collapsible title="Record consent">
          <ConsentForm contactId={contactId} />
        </Collapsible>
      </Section>
    </div>
  );
}

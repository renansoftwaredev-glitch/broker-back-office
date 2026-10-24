import { Building2, ScrollText } from "lucide-react";
import { z } from "zod";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SelectField, TextField } from "@/components/text-field";
import { FilterForm } from "@/components/filter-form";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { auditDiff } from "@/lib/audit/diff";
import { aboutWords, auditDay, auditLabel, auditPlace, auditTime, isClientRow, SETTINGS_ACTION, TEAM_ACTION } from "@/lib/audit/labels";
import { administeredAgencies } from "@/lib/data/administered";
import { param, rows } from "@/lib/data/load";
import { getAgencyTeam } from "@/lib/data/team";
import { humanize } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays } from "@/lib/time";

export const metadata = { title: "Audit log" };

const INTRO = "Who changed the team and client settings, and when.";

const PER_PAGE = 50;
// A27: All (every action, so rows of later features show too), Team and Settings. Tasks 21, 35 and 32 add Contacts, Exports and Bulk.
const AREAS = { all: "All", team: "Team", settings: "Settings" } as const;
type Area = keyof typeof AREAS;

// A real calendar day of 1900 to 2099 written YYYY-MM-DD, or null.
const day = (text: string) => {
  const ms = /^(19|20)\d{2}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(text) ? text : null;
};
const userId = (text: string) => (z.guid().safeParse(text).success ? text : null);

// What changed on the agency's team and in its clients' settings, newest first, 50 to a page (spec §7.9). Owners and admins only; the
// database shows them their own agency's rows and nobody else any. Someone who owns or administers more than one agency is told so instead
// (not supported yet). The filters live in the address: ids, an area and dates only. Days are UTC days, and times are shown in UTC.
export default async function AuditLogPage({ searchParams }: PageProps<"/agency/audit">) {
  const administered = await administeredAgencies();
  if (administered.length > 1)
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Audit log" intro={INTRO} />
        <EmptyState icon={Building2} title="Your account manages more than one agency">
          This page works for one agency at a time, which is not available yet for your account.
        </EmptyState>
      </div>
    );
  const query = await searchParams;
  const member = userId(param(query.member));
  const client = positiveInt(param(query.client));
  const area: Area = Object.hasOwn(AREAS, param(query.area)) ? (param(query.area) as Area) : "all";
  const from = day(param(query.from));
  const to = day(param(query.to));
  const page = (positiveInt(param(query.page)) ?? 1) - 1; // the address counts pages from 1

  const { agencyId, members } = await getAgencyTeam();
  const supabase = await createServerSupabase();
  let entries = supabase
    .from("audit_log")
    .select("id, created_at, actor_user_id, client_id, action, object_type, object_id, before, after")
    .eq("agency_id", agencyId);
  if (member) entries = entries.eq("actor_user_id", member);
  if (client) entries = entries.eq("client_id", client);
  if (area === "team") entries = entries.filter("action", "match", TEAM_ACTION.source);
  if (area === "settings") entries = entries.filter("action", "match", SETTINGS_ACTION.source);
  if (from) entries = entries.gte("created_at", `${from}T00:00:00Z`);
  if (to) entries = entries.lt("created_at", `${addDays(to, 1)}T00:00:00Z`);
  const [entryRows, clientRows] = await Promise.all([
    entries
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page * PER_PAGE, (page + 1) * PER_PAGE), // one more than a page: tells whether there is a next page
    supabase.from("clients").select("id, name").eq("agency_id", agencyId).order("name"),
  ]);
  const found = rows(entryRows, "load the audit log");
  const clients = rows(clientRows, "load the clients");

  const shown = found.slice(0, PER_PAGE);
  const emails = new Map(members.map((m) => [m.userId, m.email]));
  const clientNames = new Map(clients.map((c) => [c.id, c.name]));
  const who = (id: string | null) => (id === null ? "System" : (emails.get(id) ?? "Former member"));

  // Task 98-4c: About links to the record while it still exists. The records with a page of their own are read here, by id (the
  // member's own row-level security: a record the member cannot see is not linked); a workflow in Deleted is not linked.
  const ids = (type: string) => [...new Set(shown.filter((e) => e.object_type === type && e.object_id !== null).map((e) => Number(e.object_id)).filter(Number.isSafeInteger))];
  const named = async (table: "workflows" | "lenders" | "partners", type: string) => {
    const wanted = ids(type);
    if (wanted.length === 0) return new Map<number, string>();
    const read = await supabase.from(table).select(table === "workflows" ? "id, name, deleted_at" : "id, name").in("id", wanted);
    const live = (rows(read, `load the ${table}`) as unknown as { id: number; name: string; deleted_at?: string | null }[]).filter((r) => !r.deleted_at);
    return new Map(live.map((r) => [r.id, r.name]));
  };
  const [workflows, lenders, partners] = await Promise.all([named("workflows", "workflow"), named("lenders", "lender"), named("partners", "partner")]);
  const RECORDS: Record<string, { names: Map<number, string>; href: (client: number, id: number) => string }> = {
    workflow: { names: workflows, href: (c, id) => `/clients/${c}/workflows/${id}` },
    lender: { names: lenders, href: (c, id) => `/clients/${c}/funding/lenders/${id}` },
    partner: { names: partners, href: (c, id) => `/clients/${c}/funding/partners/${id}` },
  };

  // A team row names the member it is about, a grant row the member and the grant (object_id is their user id); a record names itself;
  // any other row says what it is in words (aboutWords: with its name, for the calendar records) and links to the page it lives on (auditPlace) while its client is there.
  type Entry = (typeof shown)[number];
  const about = (entry: Entry): { words: string; href: string | null } => {
    const sides = [entry.after, entry.before].filter((side) => side && typeof side === "object" && !Array.isArray(side)) as Record<string, unknown>[];
    const subject = sides.find((side) => typeof side.user_id === "string")?.user_id as string | undefined;
    if (entry.object_type === "agency_members" && subject) return { words: who(subject), href: emails.has(subject) ? "/agency/team" : null };
    const grant = sides.find((side) => typeof side.grant === "string")?.grant as string | undefined;
    if (entry.object_type === "client_grant" && entry.object_id && grant) return { words: `${who(entry.object_id)} (${humanize(grant)})`, href: null };
    const client = entry.client_id !== null && clientNames.has(entry.client_id) ? entry.client_id : null;
    const id = Number(entry.object_id);
    const record = entry.object_type ? RECORDS[entry.object_type] : undefined;
    if (record && client !== null && record.names.has(id)) return { words: record.names.get(id)!, href: record.href(client, id) };
    if (isClientRow(entry.object_type) && client !== null) return { words: clientNames.get(client)!, href: `/clients/${client}` };
    const place = auditPlace(entry.object_type, client);
    const words = [aboutWords(entry.object_type, sides), !place && entry.object_id && `#${entry.object_id}`].filter(Boolean).join(" ");
    return { words, href: place };
  };
  const filters = { member, client: client && String(client), area: area === "all" ? null : area, from, to };
  const href = (pageNumber: number) => {
    const search = new URLSearchParams(Object.entries({ ...filters, page: pageNumber > 1 ? String(pageNumber) : null }).filter((e): e is [string, string] => !!e[1]));
    return `/agency/audit${search.size ? `?${search}` : ""}`;
  };
  const filtered = Object.values(filters).some(Boolean);
  const now = new Date();

  const columns: DataColumn<Entry>[] = [
    {
      header: "What happened",
      phone: "title",
      // the sentence only (no dotted code on screen, Task 98-4c); the code stays in data-code for whoever maintains the app (fix round 1, N2:
      // no title tooltip, which reaches neither keyboard nor touch)
      cell: (entry) => <span data-code={entry.action} className="font-semibold">{auditLabel(entry.action)}</span>,
    },
    { header: "Time", phone: "aside", className: "whitespace-nowrap text-muted-foreground", cell: (entry) => auditTime(entry.created_at) },
    { header: "Who", phone: "meta", className: "[overflow-wrap:anywhere] max-md:font-normal", cell: (entry) => who(entry.actor_user_id) },
    {
      header: "Client",
      phone: "meta",
      className: "[overflow-wrap:anywhere] max-md:font-normal",
      cell: (entry) => (entry.client_id === null ? "None" : (clientNames.get(entry.client_id) ?? "Deleted client")),
    },
    {
      header: "About",
      phone: "below",
      className: "[overflow-wrap:anywhere]",
      cell: (entry) => {
        const { words, href: to } = about(entry);
        // Settings-area rows only: a team row's before and after hold ids, which the Who and About columns already name.
        const changes = SETTINGS_ACTION.test(entry.action) ? auditDiff(entry.before, entry.after, who) : [];
        return (
          <div className="flex flex-col gap-0.5">
            {to ? <AppLink href={to}>{words}</AppLink> : <span className="text-muted-foreground">{words}</span>}
            {changes.length > 0 && (
              <details>
                <summary className="w-fit cursor-pointer rounded-sm py-0.5 text-sm">Show changes</summary>
                <ul className="mt-1 flex flex-col gap-0.5 text-sm">
                  {changes.map((change) => (
                    <li key={change.field} className="[overflow-wrap:anywhere]">
                      {change.field}: {change.from || "(empty)"} → {change.to || "(empty)"}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title="Audit log" intro={INTRO} meta="Times are in UTC." />
      <FilterForm action="/agency/audit" label="Filter the audit log" filtered={filtered} quiet={shown.length === 0} className="card p-4">
        <SelectField label="Who" id="member" defaultValue={member ?? ""}>
          <option value="">Anyone</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>{m.email}</option>
          ))}
        </SelectField>
        <SelectField label="Client" id="client" defaultValue={client ? String(client) : ""}>
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </SelectField>
        <SelectField label="Area" id="area" defaultValue={area}>
          {Object.entries(AREAS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </SelectField>
        <TextField label="From (UTC)" id="from" type="date" defaultValue={from ?? ""} />
        <TextField label="To (UTC)" id="to" type="date" defaultValue={to ?? ""} />
      </FilterForm>

      {shown.length === 0 ? (
        <EmptyState icon={ScrollText} title={filtered ? "No entries match these filters" : "No entries yet"}>
          Changes to the team and to client settings show here.
        </EmptyState>
      ) : (
        <DataList caption="Audit log entries" rows={shown} rowKey={(entry) => entry.id} columns={columns} group={(entry) => auditDay(entry.created_at, now)} />
      )}
      {(page > 0 || found.length > PER_PAGE) && (
        <nav aria-label="Audit log pages" className="flex gap-4 text-sm">
          {page > 0 && <AppLink href={href(page)}>Newer entries</AppLink>}
          {found.length > PER_PAGE && <AppLink href={href(page + 2)}>Older entries</AppLink>}
        </nav>
      )}
    </div>
  );
}

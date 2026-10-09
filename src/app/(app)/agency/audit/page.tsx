import { Building2, ScrollText } from "lucide-react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { auditDiff } from "@/lib/audit/diff";
import { auditLabel, SETTINGS_ACTION, TEAM_ACTION } from "@/lib/audit/labels";
import { getMemberRoles, rows } from "@/lib/data/load";
import { getAgencyTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays } from "@/lib/time";

export const metadata = { title: "Audit log" };

const PER_PAGE = 50;
// A27: All (every action, so rows of later features show too), Team and Settings. Tasks 21, 35 and 32 add Contacts, Exports and Bulk.
const AREAS = { all: "All", team: "Team", settings: "Settings" } as const;
type Area = keyof typeof AREAS;

const param = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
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
  const administered = (await getMemberRoles()).filter((m) => m.role === "owner" || m.role === "admin");
  if (administered.length === 0) notFound();
  if (administered.length > 1)
    return (
      <div className="flex flex-col gap-6">
        <h1 className="page-title">Audit log</h1>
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

  const emails = new Map(members.map((m) => [m.userId, m.email]));
  const clientNames = new Map(clients.map((c) => [c.id, c.name]));
  const who = (id: string | null) => (id === null ? "System" : (emails.get(id) ?? "Former member"));
  // A team row names the member it is about, a grant row the member and the grant (object_id is their user id); any other row its table
  // and id.
  const object = (entry: (typeof found)[number]) => {
    const subject = [entry.after, entry.before].find((side) => side && typeof side === "object" && !Array.isArray(side) && typeof side.user_id === "string");
    if (entry.object_type === "agency_members" && subject) return who((subject as { user_id: string }).user_id);
    const grant = [entry.after, entry.before].find((side) => side && typeof side === "object" && !Array.isArray(side) && typeof side.grant === "string");
    if (entry.object_type === "client_grant" && entry.object_id && grant) return `${who(entry.object_id)} (${(grant as { grant: string }).grant})`;
    return [entry.object_type?.replaceAll("_", " "), entry.object_id && `#${entry.object_id}`].filter(Boolean).join(" ");
  };
  const filters = { member, client: client && String(client), area: area === "all" ? null : area, from, to };
  const href = (pageNumber: number) => {
    const search = new URLSearchParams(Object.entries({ ...filters, page: pageNumber > 1 ? String(pageNumber) : null }).filter((e): e is [string, string] => !!e[1]));
    return `/agency/audit${search.size ? `?${search}` : ""}`;
  };
  const filtered = Object.values(filters).some(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Audit log</h1>
        <p className="meta">Who changed the team and client settings, and when. Times are in UTC.</p>
      </div>
      <form aria-label="Filter the audit log" action="/agency/audit" method="get" className="flex flex-wrap items-end gap-3">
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
        <Button type="submit" variant="secondary">Apply</Button>
        {filtered && <AppLink href="/agency/audit" className="self-center text-sm">Clear filters</AppLink>}
      </form>

      {found.length === 0 ? (
        <EmptyState icon={ScrollText} title={filtered ? "No entries match these filters" : "No entries yet"}>
          Changes to the team and to client settings show here.
        </EmptyState>
      ) : (
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Audit log entries</caption>
            <thead>
              <tr>
                {["Time", "Who", "Action", "Client", "About", "Changes"].map((heading) => (
                  <th key={heading} scope="col">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {found.slice(0, PER_PAGE).map((entry) => {
                // Settings-area rows only: a team row's before and after hold ids, which the Who and About columns already name.
                const changes = SETTINGS_ACTION.test(entry.action) ? auditDiff(entry.before, entry.after) : [];
                return (
                  <tr key={entry.id}>
                    <td className="whitespace-nowrap">{formatDateTime(entry.created_at, "UTC")}</td>
                    <td className="[overflow-wrap:anywhere]">{who(entry.actor_user_id)}</td>
                    <td>
                      <span className="block">{auditLabel(entry.action)}</span>
                      <code className="text-xs text-muted-foreground">{entry.action}</code>
                    </td>
                    <td className="[overflow-wrap:anywhere]">{entry.client_id === null ? "None" : (clientNames.get(entry.client_id) ?? "Deleted client")}</td>
                    <td className="[overflow-wrap:anywhere]">{object(entry)}</td>
                    <td>
                      {changes.length > 0 && (
                        <details>
                          <summary className="cursor-pointer rounded-sm py-0.5 text-sm">Show changes</summary>
                          <ul className="mt-1 flex flex-col gap-0.5 text-sm">
                            {changes.map((change) => (
                              <li key={change.field} className="[overflow-wrap:anywhere]">
                                {change.field}: {change.from || "(empty)"} → {change.to || "(empty)"}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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

import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { type Draft, NewRun } from "@/components/prospecting/new-run";
import { getClient, getClientPowers, param, parseId, rows } from "@/lib/data/load";
import { AREAS, areaChoices } from "@/lib/outreach/areas";
import { cappedMode, type EmailMode } from "@/lib/outreach/review-rules";
import { loadRun } from "@/lib/outreach/screens";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "New run" };
// the preview reads up to 50 sites (45 s at most) and Start kicks the run's first find call after the answer
export const maxDuration = 120;

// New run (Task R6a-7; the mock design/mocks/r6/new-run.html): a new prospecting run, or a draft's setup again (?run=<id>, which each step's
// save writes into the address). Trifecta's own account only (layout.tsx). Task R6b-4: ?from=<id> is Duplicate run (carry C231): a new draft
// with that run's settings, saved at its first Next; the account's email mode is the ceiling over the run's (Screen decision 6, carry C228).
const copyName = (name: string) => `${name} (copy)`.slice(0, 100);
export default async function NewRunPage({ params, searchParams }: PageProps<"/clients/[clientId]/prospecting/new">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const runParam = Number(param(query.run));
  const fromParam = Number(param(query.from));
  const supabase = await createServerSupabase();
  const [client, powers, workflows, calendars, states, run, from, settings] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("workflows").select("id, name, key").eq("client_id", clientId).is("deleted_at", null).contains("trigger_kinds", ["manual"]).order("name"),
    supabase.from("calendars").select("id, name").eq("client_id", clientId).order("name"),
    supabase.rpc("outbound_state_settings", { p_client_id: clientId }),
    Number.isSafeInteger(runParam) && runParam > 0 ? loadRun(supabase, clientId, runParam) : Promise.resolve(null),
    Number.isSafeInteger(fromParam) && fromParam > 0 ? loadRun(supabase, clientId, fromParam) : Promise.resolve(null),
    supabase.from("messaging_settings").select("outreach_email_mode").eq("client_id", clientId).maybeSingle(),
  ]);
  if (settings.error) throw new Error(`could not load the account's email mode (${settings.error.code})`);
  const ceiling = ((settings.data as { outreach_email_mode: EmailMode } | null)?.outreach_email_mode ?? "by_hand") as EmailMode;
  const copied = run ?? from; // the run itself, or the one Duplicate copies (no id: a new run)
  const texas = (states.data as { texas_prospecting?: boolean } | null)?.texas_prospecting === true;
  const flows = rows(workflows, "load the workflows") as { id: number; name: string; key: string | null }[];
  const draft: Draft = copied
    ? {
        id: run ? run.id : null, name: run ? copied.name : copyName(copied.name), trades: copied.trades, areas: (copied.coverage_plan?.areas ?? []) as Draft["areas"],
        sources: copied.sources as Draft["sources"], weeklyTarget: copied.weekly_target, minStrength: copied.min_strength,
        emailMode: cappedMode(ceiling, copied.email_mode as EmailMode), dailyCap: copied.daily_cap, workflowId: copied.workflow_id, calendarId: copied.calendar_id,
        // an end day already past is not copied: the new run would end at once
        endsOn: run || (copied.ends_on && copied.ends_on > localDate(new Date(), client.timezone)) ? copied.ends_on : null,
      }
    : {
        id: null, name: "", trades: [], areas: [], sources: ["overture", "state_record"], weeklyTarget: null, minStrength: 3, emailMode: cappedMode(ceiling, "by_hand"), dailyCap: null,
        workflowId: flows.find((w) => w.key === "prospecting_3")?.id ?? null, calendarId: null, endsOn: null,
      };
  const header = (
    <PageHeader
      back={{ href: `/clients/${clientId}/prospecting`, label: "Prospecting" }}
      title="New run"
      intro="A run finds local businesses every weekday and writes each one's first email. You approve every email before it goes."
    />
  );
  // a run that started has its own page (Start's refresh lands here a moment before it moves there)
  if (run && run.status !== "draft" && run.status !== "review") {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <p className="card p-5 text-sm">
          {run.name} has started. <Link href={`/clients/${clientId}/prospecting/runs/${run.id}`} className="underline underline-offset-4">Open its page</Link>.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {header}
      <NewRun
        clientId={clientId}
        draft={draft}
        choices={areaChoices(texas)}
        areas={[...AREAS]}
        workflows={flows.map(({ id, name }) => ({ id, name }))}
        calendars={(rows(calendars, "load the calendars") as { id: number; name: string }[])}
        canStart={powers.admin}
        texas={texas}
        ceiling={ceiling}
      />
    </div>
  );
}

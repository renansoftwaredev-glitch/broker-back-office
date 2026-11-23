import "server-only";
import { cookies } from "next/headers";
import { countNeedsAttention } from "@/lib/automation/attention";
import { twilioOff } from "@/lib/automation/content";
import { clientFacts } from "@/lib/automation/load";
import { getUserId, type MemberRole, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { agencyChecklist, type ClientFacts, clientChecklist, gettingStartedCookie, isHidden } from "./checklist";

const filled = (value: string | null | undefined) => !!value && value.trim() !== "";
// The pack's lead workflow, which the last step opens when the client has it (the ready-made "Speed to lead").
const LEAD_WORKFLOW = "speed_to_lead";

// What Home adds to the dashboard (Task 96d): the Getting started checklist from the client's own data, whether this user hid it, the deals
// waiting on them and the workflows needing attention. Read through row-level security, each source once (review M9); nothing new is stored.
export async function loadHome(clientId: number, packKey: string | null) {
  const supabase = await createServerSupabase();
  const userId = await getUserId();
  const factsRead = clientFacts(supabase, clientId);
  // the list's "Needs attention" count starts with the reads below, on the sending facts read here (EN205)
  const [facts, contacts, workflowRows, mine, jar, attention] = await Promise.all([
    factsRead,
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("client_id", clientId),
    supabase.from("workflows").select("id, key, name, enabled").eq("client_id", clientId).is("deleted_at", null).order("id"),
    supabase.from("opportunities").select("id", { count: "exact", head: true }).match({ client_id: clientId, owner_user_id: userId, status: "open" }),
    cookies(),
    countNeedsAttention(clientId, { supabase, facts: factsRead }),
  ]);
  const workflows = rows(workflowRows, "load the workflows");
  const lead = workflows.find((w) => w.key === LEAD_WORKFLOW);
  const checklistFacts: ClientFacts = {
    business: filled(facts.context.location?.phone) && filled(facts.context.location?.address),
    contacts: row({ data: contacts.count, error: contacts.error }, "count the contacts") ?? 0,
    texting: facts.status.sms,
    email: facts.status.email,
    workflowOn: workflows.some((w) => w.enabled),
    leadWorkflow: lead ? { id: lead.id, name: lead.name } : null,
    ghlOnly: twilioOff(packKey), // credit repair: Twilio's card is hidden, its texts go through GoHighLevel only (Ruling EN962: funding may use Twilio)
  };
  return {
    checklist: clientChecklist(clientId, checklistFacts),
    hidden: isHidden(jar.get(gettingStartedCookie(clientId))?.value, userId),
    dealsMine: row({ data: mine.count, error: mine.error }, "count your deals") ?? 0,
    attention,
  };
}

// HQ's "Get the agency ready" (Task 96d), for owners and admins (the agency they own, else the one they administer): the plans and prices
// saved, a second member, a first client, and a client chosen to send the agency's alert emails. null for anyone else. `clients` may still
// be loading (HQ's list): the three reads here start without waiting for it.
export async function loadAgencyChecklist(roles: MemberRole[], clientList: { client_id: number }[] | Promise<{ client_id: number }[]>) {
  const mine = roles.find((m) => m.role === "owner") ?? roles.find((m) => m.role === "admin");
  if (!mine) return null;
  const supabase = await createServerSupabase();
  const [offer, team, agency, clients] = await Promise.all([
    supabase.from("agency_offer").select("agency_id").eq("agency_id", mine.agency_id).maybeSingle(),
    supabase.from("agency_members").select("user_id", { count: "exact", head: true }).eq("agency_id", mine.agency_id),
    supabase.from("agencies").select("alert_client_id").eq("id", mine.agency_id).maybeSingle(),
    clientList,
  ]);
  return agencyChecklist({
    offer: row(offer, "load the plans and prices") !== null,
    team: row({ data: team.count, error: team.error }, "count the team") ?? 0,
    clients: clients.length,
    firstClientId: clients[0]?.client_id ?? null,
    alerts: (row(agency, "load the agency")?.alert_client_id ?? null) !== null,
  });
}

// Test-only fixtures for Task R6b-4's specs (To review, the structured editor, LinkedIn notes, the voice, Start win-back), written as the
// superuser on the LOCAL database (localQuery). Never import from app code. Kept apart from users.ts so lane 1's edits there never meet these.
import { createHash } from "node:crypto";
import { localQuery } from "./helpers";

// a SQL string literal (E'' so a line break is \n, never a raw line in a command argument)
const lit = (v: string) => `E'${v.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'`;
const userOf = (email: string) => `(select u.id from auth.users u where u.email = ${lit(email)})`;

/** A prospecting run of the account (a draft: no job picks it up), made by its owner, who sends its emails. */
export function seedReviewRun(clientId: number, ownerEmail: string): number {
  return localQuery<{ id: number }>(`insert into public.outbound_runs (client_id, kind, name, trades, coverage_plan, created_by)
    values (${Number(clientId)}, 'prospecting', 'E2E Review run', '{hvac}', '{"areas":[{"key":"glades-county-fl","name":"Glades County","state":"FL"}],"current":0}', ${userOf(ownerEmail)})
    returning id`)[0]!.id;
}

export type SeededDraft = { leadId: number; checkId: number; findingId: number; subject: string; body: string };
const UNAVAILABLE = "The Fact check could not run, so this email cannot be approved yet. Save it to check it again.";

/**
 * A Ready lead with its contact, a light check that found no way to book online, and its first email as the writer would have saved it
 * (outreach_check_save): a greeting, one sentence bound to the finding, the close, under the site subject; its Fact check `fact`. `edited`:
 * a person (this email) saved this revision. `findingAge`: how long ago the site was read (fix round 1, EN467 B4: over 30 days is stale).
 */
export function seedReviewDraft(clientId: number, runId: number, ownerEmail: string, name: string, firstName: string,
  fact: "supported" | "unsupported" | "unavailable", edited?: string, findingAge = "1 hour"): SeededDraft {
  const c = Number(clientId);
  const domain = `${name.toLowerCase().replace(/[^a-z]+/g, "-")}.example`;
  const [made] = localQuery<{ lead_id: number; finding_id: number }>(`
    with co as (insert into public.companies (client_id, name, domain) values (${c}, ${lit(name)}, ${lit(domain)}) returning id),
    k as (insert into public.contacts (client_id, first_name, email, company_id) select ${c}, ${lit(firstName)}, ${lit(`office@${domain}`)}, co.id from co returning id),
    l as (insert into public.outbound_leads (client_id, run_id, company_id, company_created_by_finder, contact_id, contact_created_by_finder, state, email, strength, tier)
          select ${c}, ${Number(runId)}, co.id, true, k.id, true, 'ready', ${lit(`office@${domain}`)}, 3, 'no_booking' from co, k returning id),
    f as (insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, attribution)
          select ${c}, l.id, v.kind, v.value::jsonb, v.source, v.credit from l cross join (values
            ('trade', '{"label": "Trade", "trade": "hvac"}', 'overture', 'Data from Meta, Microsoft'),
            ('location', '{"label": "Location", "city": "Moore Haven", "county": null, "state": "FL"}', 'overture', 'Data from Meta, Microsoft'),
            ('website', ${lit(JSON.stringify({ label: "Website", url: `https://${domain}/` }))}, 'site', null)) v (kind, value, source, credit) returning id),
    a as (insert into public.business_audits (client_id, company_id, url, mode, status) select ${c}, co.id, ${lit(`https://${domain}/`)}, 'light', 'auto_done' from co returning id),
    e as (insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
          select ${c}, a.id, 'booking', 'pages_read', array[${lit(`https://${domain}/`)}], now() from a returning id),
    n as (insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
          select ${c}, a.id, co.id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online on the pages we read.', array[e.id], now() - ${lit(findingAge)}::interval
          from a, co, e returning id)
    select l.id as lead_id, n.id as finding_id from l, n`);
  const { lead_id: leadId, finding_id: findingId } = made!;
  const structure = {
    subject: { phrase: "subject_site", slots: [{ name: "business_name", value: name }] },
    sentences: [
      { phrase: "greet_team", slots: [{ name: "business_name", value: name }] },
      { text: "Your site has no way to book online.", facts: [`finding:${findingId}`] },
      { phrase: "close_reply", slots: [] },
    ],
  };
  const subject = `About the ${name} website`;
  const body = `Hi ${name} team,\n\nYour site has no way to book online.\n\nIf it would help, just reply to this email.`;
  const sha = createHash("sha256").update(`${subject}\n\n${body}`, "utf8").digest("hex");
  // unsupported: one reason on sentence 2 (its "Remove the sentence" beside it, B16) and one on the email as a whole
  const reasons = fact === "unsupported" ? ["Sentence 2: The sheet does not say the site was read this week.", "The email as a whole: Nothing on the sheet says customers book somewhere else."]
    : fact === "unavailable" ? [UNAVAILABLE] : [];
  const [check] = localQuery<{ id: number }>(`select public.outreach_check_save(${c}, ${leadId}, 'draft', 1, null, null, null, null, '${sha}', ${lit(JSON.stringify(structure))}::jsonb,
    'Trifecta', ${userOf(ownerEmail)}, null, 'passed', '[]'::jsonb, '${fact}', ${lit(JSON.stringify(reasons))}::jsonb, ${lit(subject)}, ${lit(body)}) as id`);
  if (edited) localQuery(`update public.outreach_checks set edited_by = ${userOf(edited)} where id = ${check!.id} returning id`);
  return { leadId, checkId: check!.id, findingId, subject, body };
}

/** A lead's draft revisions, oldest first: the structure, who edited it, whether it was approved and whether it is the newest. */
export function revisionsOf(leadId: number): { revision: number; structure: { sentences: { text?: string; facts?: string[] }[] }; edited_by: string | null; approved: boolean; newest: boolean }[] {
  return localQuery(`select revision, structure, edited_by::text as edited_by, approved_at is not null as approved, superseded_by is null as newest
    from public.outreach_checks where lead_id = ${Number(leadId)} order by revision`);
}
export function userIdOf(email: string): string {
  return localQuery<{ id: string }>(`select id::text as id from auth.users where email = ${lit(email)}`)[0]!.id;
}
export function voiceOf(clientId: number): unknown {
  return localQuery<{ outreach_voice: unknown }>(`select outreach_voice from public.messaging_settings where client_id = ${Number(clientId)}`)[0]?.outreach_voice ?? null;
}
export function noteOf(leadId: number): { note: string; passed: boolean; profile_url: string; sent: boolean; reply_note: string | null } | undefined {
  return localQuery<{ note: string; passed: boolean; profile_url: string; sent: boolean; reply_note: string | null }>(
    `select note, passed, profile_url, sent_at is not null as sent, reply_note from public.linkedin_notes where lead_id = ${Number(leadId)}`)[0];
}
export function winbackJobs(clientId: number): { total: number; selection_label: string }[] {
  return localQuery(`select total, selection_label from public.enrollment_jobs where client_id = ${Number(clientId)} order by id`);
}

"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { RULE_KINDS, type RuleRow, rulesFromFields } from "@/lib/grants/rule-form";
import { reviewSentences, reviewSources } from "@/lib/grants/sentences";
import { isDeadlineZone, zonedInstant } from "@/lib/grants/time";
import { requireModule } from "@/lib/plans/entitlements";
import { localDate } from "@/lib/time";
import { attempt, begin, blankText, dbFailure, fail, invalid, isDay, recordId, requireClientAdmin, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 22 (spec §4.4, §7.1, §8, §9.8; R2, F2; rulings T13-l, T22-a): the requirement review. Any member of the agency
// prepares it: each official source is read in full or could not be got (with the reason), each sentence of the funder's eligibility text
// becomes a staff rule (pending until an owner or admin decides it) or "no requirement" with its quote, and the funder's stated deadline is
// recorded with its zone and citation. It is complete only when every source is read and every sentence is resolved. An owner or admin
// decides each staff rule (a note is needed to reject; the rule's author reads it) and then approves the review; the database refuses while
// official documents are missing (GR007), a staff rule waits (GR012) or the grant changed since the save (GR013), in CODE_MESSAGES' words.
// Approval queues the re-check of every open application on the grant (the database's trigger). The sentences and sources are the
// record's own: the action derives them as the page does and refuses a page that no longer matches.

const GRANT_NOT_FOUND = "This grant was not found. Open the Grant Finder again.";
const CHANGED = "This grant's eligibility text or sources changed since the page loaded. Open the requirement review again.";
const REVIEW_NOT_FOUND = "This requirement review was not found. Open the Review page again.";
const RULE_NOT_FOUND = "This rule was not found. Open the Review page again.";

async function clientOf(supabase: Supabase, clientId: number): Promise<{ agency_id: number; timezone: string }> {
  await requireModule(clientId, "grant_desk");
  const { data, error } = await supabase.from("clients").select("agency_id, timezone").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail(GRANT_NOT_FOUND);
  return data;
}

// One rule row's identity: its quote, kind and parameters (keys in order), so a save sent again adds only the rows still missing (fix round
// 1, Minor 1: a cost-share sentence is two rows, and a save that stopped between them gets its second row on the next one)
const sorted = (v: unknown): unknown =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
const rowKey = (quote: string, kind: string, rule: unknown) => JSON.stringify([quote, kind, sorted(rule)]);

const text = (max: number) => z.string().max(max, `Use ${max} characters or fewer`).default("");
const reviewSchema = z.object({
  client_id: recordId(),
  opportunity_id: recordId(),
  sources: z.array(z.object({ index: z.int().min(0), url: z.string().nullable(), state: z.enum(["unread", "read", "missing"]), retrieved_on: text(10), reason: text(500) })).max(500),
  sentences: z.array(z.object({
    index: z.int().min(0),
    quote: z.string().max(5000),
    resolution: z.enum(["open", "rule", "none"]),
    kind: z.enum(RULE_KINDS).optional(),
    severity: z.enum(["hard", "adjustable"]).default("hard"),
    fields: z.record(z.string(), z.string().max(500)).default({}),
    source: z.int().min(0).default(0),
    section: text(300),
  })).max(2000),
  outcome_note: blankText(2000),
  deadline: z.object({ date: text(10), time: text(5), tz: text(64), quote: text(1000), url: text(2000) }),
});
export type RequirementReviewInput = z.input<typeof reviewSchema>;

const httpsUrl = (v: string) => /^https:\/\/\S+$/.test(v) && URL.canParse(v);

/**
 * Saves the agency's requirement review of the grant's current version (see the top of this file): new staff rules first, then the review,
 * which asks its owners and admins for approval (the database tells them). Saving again replaces the review and asks for approval again.
 */
export async function saveRequirementReview(input: RequirementReviewInput): Promise<ActionResult<{ review_id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(reviewSchema, input);
    const client = await clientOf(supabase, d.client_id);
    const agencyId = client.agency_id;
    const today = localDate(new Date(), client.timezone);
    const { data: record, error } = await supabase.from("grant_opportunities").select("id, official_url, additional_info_url, attachments, eligibility_text")
      .eq("id", d.opportunity_id).or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`).maybeSingle();
    if (error) throw dbFailure(error, "read the grant");
    if (!record) throw fail(GRANT_NOT_FOUND);
    const sources = reviewSources(record);
    const sentences = reviewSentences(record.eligibility_text);
    // each source and sentence once (fix round 1, Minor 2: a source sent twice would count as two read), each the record's own
    const once = (indexes: number[]) => new Set(indexes).size === indexes.length;
    if (!once(d.sources.map((s) => s.index)) || !once(d.sentences.map((s) => s.index))) throw fail(CHANGED);
    if (d.sources.some((s) => sources[s.index]?.url !== s.url) || d.sentences.some((s) => sentences[s.index] !== s.quote)) throw fail(CHANGED);

    const errors: Record<string, string> = {};
    const read: { url: string | null; name: string; retrieved_on: string }[] = [];
    const missing: { url: string | null; name: string; reason: string }[] = [];
    for (const s of d.sources) {
      const source = sources[s.index]!;
      if (s.state === "read") {
        // a day in the client's time zone, today at the latest (fix round 1, Minor 5)
        if (!isDay(s.retrieved_on.trim()) || s.retrieved_on.trim() > today) errors[`sources.${s.index}.retrieved_on`] = "Enter the day you read it: today or earlier";
        else read.push({ url: source.url, name: source.name, retrieved_on: s.retrieved_on.trim() });
      } else if (s.state === "missing") {
        if (!s.reason.trim()) errors[`sources.${s.index}.reason`] = "Say why it could not be got";
        else missing.push({ url: source.url, name: source.name, reason: s.reason.trim() });
      }
    }

    // a sentence a rule of this agency already quotes (not a rejected one) is resolved by that rule
    const { data: rules, error: rulesError } = await supabase.from("grant_requirements").select("requirement_text, kind, rule, review_state")
      .eq("opportunity_id", record.id).eq("owner_agency_id", agencyId).eq("origin", "staff");
    if (rulesError) throw dbFailure(rulesError, "read the grant's rules");
    const live = (rules ?? []).filter((r) => r.review_state !== "rejected");
    const quoted = new Set(live.map((r) => r.requirement_text));
    const kept = new Set(live.map((r) => rowKey(r.requirement_text, r.kind, r.rule)));
    const adding: { quote: string; rows: RuleRow[]; citation_url: string; section: string }[] = [];
    const none: { quote: string }[] = [];
    for (const s of d.sentences) {
      if (s.resolution === "none") none.push({ quote: s.quote });
      if (s.resolution !== "rule") continue;
      const at = `sentences.${s.index}`;
      const built = s.kind ? rulesFromFields(s.kind, s.fields, s.severity) : { rows: [], errors: { kind: "Choose what the sentence requires" } };
      for (const [field, message] of Object.entries(built.errors)) errors[`${at}.${field}`] = message;
      const cite = sources[s.source]?.link;
      if (!cite) errors[`${at}.source`] = "Choose a source with a secure (https) address";
      if (!s.section.trim()) errors[`${at}.section`] = "Enter where it says so, such as Section C.1, page 12";
      if (built.rows.length > 0 && cite && s.section.trim()) adding.push({ quote: s.quote, rows: built.rows, citation_url: cite, section: s.section.trim() });
    }

    // F2: the funder's stated deadline, all of it or none; a time only with its zone
    const dl = Object.fromEntries(Object.entries(d.deadline).map(([k, v]) => [k, v.trim()])) as typeof d.deadline;
    let deadline: { deadline_at: string; deadline_tz: string; deadline_citation: { quote: string; url: string } } | null = null;
    if (Object.values(dl).some(Boolean)) {
      if (!isDay(dl.date) || dl.date >= "2200-01-01") errors["deadline.date"] = "Enter the deadline's date";
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dl.time)) errors["deadline.time"] = "Enter the deadline's time, such as 17:00";
      if (!isDeadlineZone(dl.tz)) errors["deadline.tz"] = "Choose the time zone the funder states the time in";
      if (!dl.quote) errors["deadline.quote"] = "Quote the funder's words about the deadline";
      if (!httpsUrl(dl.url)) errors["deadline.url"] = "Use the address of the page that says it, starting with https://";
      if (!Object.keys(errors).some((k) => k.startsWith("deadline."))) {
        deadline = { deadline_at: zonedInstant(dl.date, dl.time, dl.tz).toISOString(), deadline_tz: dl.tz, deadline_citation: { quote: dl.quote, url: dl.url } };
      }
    }
    if (Object.keys(errors).length > 0) throw invalid(errors);

    for (const a of adding) {
      for (const row of a.rows) {
        if (kept.has(rowKey(a.quote, row.kind, row.rule))) continue; // saved already: never twice
        const { error: addError } = await supabase.rpc("grant_requirement_add", {
          p_opportunity_id: record.id,
          p: { agency_id: agencyId, kind: row.kind, rule: row.rule as Json, requirement_text: a.quote, citation_url: a.citation_url, citation_section: a.section, severity: row.severity },
        });
        if (addError?.code === "42501") throw fail(GRANT_NOT_FOUND);
        if (addError) throw dbFailure(addError, "save a rule");
      }
      quoted.add(a.quote);
    }

    const noneQuotes = new Set(none.map((n) => n.quote));
    const resolved = sentences.every((s) => quoted.has(s) || noneQuotes.has(s));
    const complete = resolved && missing.length === 0 && read.length === sources.length;
    const { data: id, error: saveError } = await supabase.rpc("grant_requirement_review_save", {
      p: {
        agency_id: agencyId,
        opportunity_id: record.id,
        sources_read: read,
        missing_sources: missing,
        no_requirement: none,
        eligibility_text_resolved: resolved,
        outcome: complete ? "complete" : "incomplete",
        outcome_note: d.outcome_note,
        deadline_at: deadline?.deadline_at ?? null,
        deadline_tz: deadline?.deadline_tz ?? null,
        deadline_citation: deadline?.deadline_citation ?? null,
      },
    });
    if (saveError?.code === "42501") throw fail(GRANT_NOT_FOUND);
    if (saveError) throw dbFailure(saveError, "save the requirement review");
    refresh();
    return { ok: true, data: { review_id: id } };
  });
}

const approveSchema = z.object({ client_id: recordId(), review_id: recordId() });

/** An owner's or admin's approval of a requirement review (spec §9.8); every open application on the grant is checked again. */
export async function approveRequirementReview(input: z.input<typeof approveSchema>): Promise<ActionResult<{ review_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(approveSchema, input);
    await clientOf(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("grant_requirement_review_approve", { p_id: data.review_id });
    if (error?.code === "42501") throw fail(REVIEW_NOT_FOUND);
    if (error) throw dbFailure(error, "approve the requirement review"); // GR007, GR012 and GR013 read as CODE_MESSAGES says
    refresh();
    return { ok: true, data: { review_id: data.review_id } };
  });
}

const decideSchema = z.object({ client_id: recordId(), rule_id: recordId(), approve: z.boolean(), note: blankText(2000) });

/** An owner's or admin's decision on one staff rule (ruling T13-l). A rejection needs its note, which the rule's author reads (T22-a). */
export async function decideRule(input: z.input<typeof decideSchema>): Promise<ActionResult<{ rule_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(decideSchema, input);
    if (!data.approve && !data.note) throw invalid({ note: "Say why the rule is rejected. Its author reads it." });
    await clientOf(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("grant_requirement_decide", { p_id: data.rule_id, p_approve: data.approve, p_note: data.note as string });
    if (error?.code === "42501") throw fail(RULE_NOT_FOUND);
    if (error?.code === "22023") throw fail("This rule was decided already. Reload the page to see it.");
    if (error) throw dbFailure(error, "decide the rule");
    refresh();
    return { ok: true, data: { rule_id: data.rule_id } };
  });
}

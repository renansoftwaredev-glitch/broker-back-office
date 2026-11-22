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
// recorded with its zone and citation. A requirement the other sources state (the funding announcement, an attachment, the linked page)
// is added as a staff rule with its quote and its source (fix wave A, F-A2). The database decides whether the review is complete (F-A5):
// the action sends the version the page showed and every sentence of the text, never its own verdict; a version no longer current reads as
// "changed since the page loaded". An owner or admin decides each staff rule (a note is needed to reject; the rule's author reads it) and
// then approves the review; the database refuses while official documents are missing or the record was never read in full (GR007), a
// staff rule waits (GR012) or the grant changed since the save (GR013), in CODE_MESSAGES' words. Approval, a staff rule added or decided and
// an approved review saved again queue the re-check of every open application on the grant (the database's triggers). The sentences and
// sources are the record's own: the action derives them as the page does and refuses a page that no longer matches.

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
const ruleFields = {
  kind: z.enum(RULE_KINDS).optional(),
  severity: z.enum(["hard", "adjustable"]).default("hard"),
  fields: z.record(z.string(), z.string().max(500)).default({}),
  source: z.int().min(0).default(0),
  section: text(300),
};
const reviewSchema = z.object({
  client_id: recordId(),
  opportunity_id: recordId(),
  content_hash: z.string().min(1).max(200), // the version the page showed (F-A5)
  sources: z.array(z.object({ index: z.int().min(0), url: z.string().nullable(), state: z.enum(["unread", "read", "missing"]), retrieved_on: text(10), reason: text(500) })).max(500),
  sentences: z.array(z.object({
    index: z.int().min(0),
    quote: z.string().max(5000),
    resolution: z.enum(["open", "rule", "none"]),
    ...ruleFields,
  })).max(2000),
  // F-A2 (C-2): requirements the other sources state, each quoted from the source it names
  extra: z.array(z.object({ quote: text(5000), ...ruleFields })).max(50).default([]),
  outcome_note: blankText(2000),
  deadline: z.object({ date: text(10), time: text(5), tz: text(64), quote: text(1000), url: text(2000) }),
});
export type RequirementReviewInput = z.input<typeof reviewSchema>;

const httpsUrl = (v: string) => /^https:\/\/\S+$/.test(v) && URL.canParse(v);

/**
 * Saves the agency's requirement review of the grant's current version (see the top of this file): new staff rules first, then the review,
 * which asks its owners and admins for approval (the database tells them). Saving again replaces the review and asks for approval again. A
 * requirement from another source that a rule drafted from the funder research states already is not added again (Task 26b).
 */
export async function saveRequirementReview(input: RequirementReviewInput): Promise<ActionResult<{ review_id: number; drafted?: number }>> {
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

    // the agency's live staff and drafted rules on the grant, so a save sent again adds only the rows still missing (the database decides what
    // they resolve). Task 26b (M-7): a requirement from another source that a drafted rule states already is not added beside it. A
    // sentence's rule is still added: the database resolves a sentence only by a staff rule (task-25-review.md §5), so skipping it would
    // leave the sentence open for good.
    const { data: rules, error: rulesError } = await supabase.from("grant_requirements").select("requirement_text, kind, rule, review_state, origin")
      .eq("opportunity_id", record.id).eq("owner_agency_id", agencyId).in("origin", ["staff", "document_extract"]);
    if (rulesError) throw dbFailure(rulesError, "read the grant's rules");
    const live = (rules ?? []).filter((r) => r.review_state !== "rejected");
    const kept = new Set(live.filter((r) => r.origin === "staff").map((r) => rowKey(r.requirement_text, r.kind, r.rule)));
    const drafted = new Set(live.filter((r) => r.origin === "document_extract").map((r) => rowKey(r.requirement_text, r.kind, r.rule)));
    const adding: { quote: string; rows: RuleRow[]; citation_url: string; section: string; extra: boolean }[] = [];
    const none: { quote: string }[] = [];
    const ruleOf = (at: string, quote: string, s: (typeof d.extra)[number], what: string) => {
      const built = s.kind ? rulesFromFields(s.kind, s.fields, s.severity) : { rows: [], errors: { kind: `Choose what the ${what} requires` } };
      for (const [field, message] of Object.entries(built.errors)) errors[`${at}.${field}`] = message;
      const cite = sources[s.source]?.link;
      if (!cite) errors[`${at}.source`] = "Choose a source with a secure (https) address";
      if (!s.section.trim()) errors[`${at}.section`] = "Enter where it says so, such as Section C.1, page 12";
      if (built.rows.length > 0 && cite && s.section.trim() && quote) adding.push({ quote, rows: built.rows, citation_url: cite, section: s.section.trim(), extra: at.startsWith("extra.") });
    };
    for (const s of d.sentences) {
      if (s.resolution === "none") none.push({ quote: s.quote });
      if (s.resolution === "rule") ruleOf(`sentences.${s.index}`, s.quote, s, "sentence");
    }
    d.extra.forEach((x, i) => {
      const quote = x.quote.trim();
      if (!quote) errors[`extra.${i}.quote`] = "Quote the requirement as the source states it";
      ruleOf(`extra.${i}`, quote, x, "requirement");
    });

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

    // Task 28c (task-26b-review.md M-4): requirements, not rows: one a drafted rule states (in part), with no row of it added now
    let alreadyDrafted = 0;
    for (const a of adding) {
      let stated = false;
      let added = false;
      for (const row of a.rows) {
        const key = rowKey(a.quote, row.kind, row.rule);
        if (kept.has(key)) continue; // saved already: never twice
        if (a.extra && drafted.has(key)) { // the funder research's drafted rule states it (M-7)
          stated = true;
          continue;
        }
        added = true;
        const { error: addError } = await supabase.rpc("grant_requirement_add", {
          p_opportunity_id: record.id,
          p: { agency_id: agencyId, kind: row.kind, rule: row.rule as Json, requirement_text: a.quote, citation_url: a.citation_url, citation_section: a.section, severity: row.severity },
        });
        if (addError?.code === "42501") throw fail(GRANT_NOT_FOUND);
        if (addError?.code === "23505") continue; // a save sent twice at once: the other one added it
        if (addError) throw dbFailure(addError, "save a rule");
      }
      if (stated && !added) alreadyDrafted++;
    }

    // the database decides whether the review is complete (F-A5): it is sent every sentence of the text and the version the page showed
    const { data: id, error: saveError } = await supabase.rpc("grant_requirement_review_save", {
      p: {
        agency_id: agencyId,
        opportunity_id: record.id,
        content_hash: d.content_hash,
        sources_read: read,
        missing_sources: missing,
        no_requirement: none,
        sentences,
        outcome_note: d.outcome_note,
        deadline_at: deadline?.deadline_at ?? null,
        deadline_tz: deadline?.deadline_tz ?? null,
        deadline_citation: deadline?.deadline_citation ?? null,
      },
    });
    if (saveError?.code === "42501") throw fail(GRANT_NOT_FOUND);
    if (saveError?.code === "GR013") throw fail(CHANGED);
    if (saveError) throw dbFailure(saveError, "save the requirement review"); // GR007 for a record never read in full (F-A1)
    refresh();
    // drafted: how many requirements from other sources were not added because a drafted rule states them (said beside "Saved")
    return { ok: true, data: { review_id: id, ...(alreadyDrafted > 0 ? { drafted: alreadyDrafted } : {}) } };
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

/**
 * An owner's or admin's decision on one staff rule (ruling T13-l), or one drafted from the funder research (Task 26b). A rejection needs its
 * note, which a staff rule's author reads (T22-a); a drafted rule keeps it, as no person wrote it. Task 28c (task-26b-review.md M-1, M-2):
 * the words ask why and promise no reader, as a drafted rule has none; the note is a rejection's, so an approval stores none.
 */
export async function decideRule(input: z.input<typeof decideSchema>): Promise<ActionResult<{ rule_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(decideSchema, input);
    if (!data.approve && !data.note) throw invalid({ note: "Say why the rule is rejected." });
    await clientOf(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("grant_requirement_decide", { p_id: data.rule_id, p_approve: data.approve, p_note: data.approve ? "" : (data.note as string) });
    if (error?.code === "42501") throw fail(RULE_NOT_FOUND);
    if (error?.code === "22023") throw fail("This rule was decided already. Reload the page to see it.");
    if (error) throw dbFailure(error, "decide the rule");
    refresh();
    return { ok: true, data: { rule_id: data.rule_id } };
  });
}

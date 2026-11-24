"use server";

// Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decisions 2 and 4; EN428 C5, C23; carry C215): the
// structured editor's Rules check as the person types and its Save (H5, a new revision, the Fact check on save), Add a fact, the LinkedIn
// note's check, Save, Mark sent and Log reply, and the writing voice. Zod first; then the member's own session opens the draft
// (outreach_draft_revise: membership, aal2, Trifecta's own account) or reads the lead (row-level security) before the lead's context is read
// through scopedDb; the definers check the member again. Approve is prospecting.ts's approveFirstEmails (outreach_draft_approve), for any
// draft. Answers are words (CODE_MESSAGES); nothing here logs a draft's words.
import { refresh } from "next/cache";
import { z } from "zod";
import { aiOffCode } from "@/lib/ai/activity-words";
import { AiError } from "@/lib/ai/step";
import { DbError } from "@/lib/automation/errors";
import { OutreachDraftError, reviseOutreachDraft } from "@/lib/automation/outreach-draft";
import { checkDraftEdit, checkNote, NOTE_MAX, type NoteProblem, noteContext, saveNote } from "@/lib/outreach/review";
import type { RuleProblem } from "@/lib/outreach/rules-check";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

const MAX_JSON = 20_000; // outreach_checks.structure's own limit
const structure = z.unknown().refine((v) => v !== undefined && JSON.stringify(v).length <= MAX_JSON, "This draft is too long to save.");
const draftSchema = z.object({ clientId: recordId(), checkId: recordId(), structure });
const CHANGED = "This draft changed since you opened it. Reload to see the newest.";

// A refusal from opening, checking or saving a draft, in words
function refused(error: unknown, what: string): never {
  // AIO-1 fix round 1 (review L4): AI, or the Outreach checks job, turned off says so and where to turn it back on
  if ((error instanceof OutreachDraftError || error instanceof AiError) && aiOffCode(error.code)) {
    throw fail(CODE_MESSAGES[error.code === "AI_OFF" ? "AI001" : error.code]!);
  }
  if (error instanceof OutreachDraftError) {
    if (error.code === "STRUCTURE") throw fail("Each sentence needs its words, and the subject a line or a library choice.");
    if (error.code === "NO_CONTACT") throw fail("This lead has no contact yet, so its email cannot be written.");
    throw fail(`Could not ${what}. Please try again.`);
  }
  if (error instanceof DbError) {
    if (error.code === "55000") throw fail(CHANGED);
    throw dbFailure(error, what);
  }
  throw error;
}

/** The Rules check of the draft as it now reads (nothing saved, no Fact check): its problems, each at its line, and the footer. */
export async function checkDraft(input: z.input<typeof draftSchema>): Promise<ActionResult<{ problems: RuleProblem[]; footer: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(draftSchema, input);
    try {
      return { ok: true, data: await checkDraftEdit(supabase, scopedDb(createAdminSupabase(), data.clientId), data.clientId, data.checkId, data.structure) };
    } catch (error) {
      refused(error, "check the draft");
    }
  });
}

/** Save (H5): the edit becomes the draft's next revision, checked again (the Fact check too), recorded as this person's edit. */
export async function saveDraft(input: z.input<typeof draftSchema>): Promise<ActionResult<{ checkId: number; problems: RuleProblem[] }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(draftSchema, input);
    try {
      const saved = await reviseOutreachDraft(supabase, scopedDb(createAdminSupabase(), data.clientId), { ...data, editedBy: userId });
      return { ok: true, data: { checkId: saved.checkId, problems: saved.rules } };
    } catch (error) {
      refused(error, "save the draft");
    }
  });
}

const oneLine = (max: number, message: string) => z.string().trim().min(1, message).max(max, `Use ${max} characters or fewer`).regex(/^[^\p{Cc}]*$/u, "One line only");
const factSchema = z.object({
  clientId: recordId(),
  leadId: recordId(),
  text: oneLine(300, "Say what you saw").pipe(z.string().min(3, "Say what you saw")),
  seenOn: z.iso.date({ error: "Choose the day you saw it" }),
  note: z.string().trim().max(1000, "Use 1,000 characters or fewer").optional(),
});

/** Add a fact: what a person saw, the day and how they know; it can then be bound to a sentence (source: a person on your team). */
export async function addLeadFact(input: z.input<typeof factSchema>): Promise<ActionResult<{ id: string; text: string; date: string; source: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(factSchema, input);
    const { data: id, error } = await supabase.rpc("lead_fact_add", { p_client_id: data.clientId, p_lead_id: data.leadId, p_text: data.text, p_seen_on: data.seenOn, p_note: (data.note || null) as string });
    if (error) {
      if (error.code === "22023") throw fail("Choose the day you saw it: today or a day in the last year, and say what you saw in one line.");
      throw dbFailure(error, "add the fact");
    }
    return { ok: true, data: { id: `fact:${id}`, text: data.text, date: data.seenOn, source: "A person on your team" } };
  });
}

// ---------------------------------------------------------------- LinkedIn notes

const noteSentence = z.union([
  z.strictObject({ phrase: z.string().regex(/^[a-z_]{1,40}$/), slots: z.array(z.strictObject({ name: z.string().max(40), value: z.string().max(200) })).max(6) }),
  z.strictObject({ text: z.string().max(600), facts: z.array(z.string().max(80)).max(10) }),
]);
const noteSchema = z.object({ clientId: recordId(), leadId: recordId(), sentences: z.array(noteSentence).min(1, "Add a sentence").max(10, "Use 10 sentences or fewer") });
const LINKEDIN = /^https:\/\/(www\.)?linkedin\.com\/(in|company)\/[A-Za-z0-9_%-]{1,100}\/?$/;
const saveNoteSchema = noteSchema.extend({
  profileUrl: z.string().trim().regex(LINKEDIN, "Paste the LinkedIn profile's link, for example https://www.linkedin.com/in/their-name"),
});

function noteRefused(error: unknown, what: string): never {
  const code = (error as { code?: string }).code;
  if (code === "NO_CONTACT") throw fail("This lead has no contact yet, so its note cannot be checked.");
  if (code === "55000") throw fail("This note was sent already, so it does not change.");
  if (error instanceof Error && code) throw dbFailure({ code, message: error.message }, what);
  throw error;
}

/** The note's Rules check as the person types (nothing saved, no Fact check) and how long it is. */
export async function checkLinkedInNote(input: z.input<typeof noteSchema>): Promise<ActionResult<{ problems: NoteProblem[]; length: number; max: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(noteSchema, input);
    try {
      const context = await noteContext(supabase, scopedDb(createAdminSupabase(), data.clientId), data.clientId, data.leadId);
      const checked = await checkNote(context, data.sentences);
      return { ok: true, data: { problems: checked.problems, length: checked.note.length, max: NOTE_MAX } };
    } catch (error) {
      noteRefused(error, "check the note");
    }
  });
}

/** Saves the lead's note with the profile link, checked here (Rules check, then the Fact check). */
export async function saveLinkedInNote(input: z.input<typeof saveNoteSchema>): Promise<ActionResult<{ noteId: number | null; problems: NoteProblem[] }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(saveNoteSchema, input);
    try {
      const saved = await saveNote(supabase, scopedDb(createAdminSupabase(), data.clientId), data.clientId, { leadId: data.leadId, profileUrl: data.profileUrl, sentences: data.sentences, userId });
      refresh();
      return { ok: true, data: saved };
    } catch (error) {
      noteRefused(error, "save the note");
    }
  });
}

const markSchema = z.discriminatedUnion("kind", [
  z.object({ clientId: recordId(), noteId: recordId(), kind: z.literal("sent") }),
  z.object({ clientId: recordId(), noteId: recordId(), kind: z.literal("reply"), reply: z.string().trim().min(1, "Say what they answered").max(1000, "Use 1,000 characters or fewer") }),
]);

/** Mark sent (the person sent it on LinkedIn themselves) or Log reply (what they answered). */
export async function markLinkedInNote(input: z.input<typeof markSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(markSchema, input);
    const { error } = await supabase.rpc("linkedin_note_mark", {
      p_client_id: data.clientId, p_note_id: data.noteId, p_kind: data.kind, p_reply: (data.kind === "reply" ? data.reply : null) as string,
    });
    if (error) {
      if (error.code === "55000") throw fail(data.kind === "sent" ? "This note was marked sent already. Reload to see it." : "A reply was logged already, or the note is not marked sent yet.");
      throw dbFailure(error, data.kind === "sent" ? "mark the note sent" : "log the reply");
    }
    refresh();
    return { ok: true, data: null };
  });
}

// ---------------------------------------------------------------- the writing voice (EN428 C23)

const line = z.string().trim().min(1).max(200, "Keep each line to 200 characters").regex(/^[^\p{Cc}]*$/u, "One line each");
const voiceSchema = z.object({
  clientId: recordId(),
  voice: z.object({
    samples: z.array(z.string().trim().min(20, "Each sample needs at least 20 characters").max(2000, "Keep each sample to 2,000 characters")).min(3, "Give at least 3 sample emails").max(5, "Give 5 sample emails or fewer"),
    do: z.array(line).max(10, "Use 10 lines or fewer"),
    dont: z.array(line).max(10, "Use 10 lines or fewer"),
  }).nullable(),
});

/** Saves the voice (3 to 5 sample emails, do and don't lines), or clears it (Reset, null). Owners and admins. */
export async function saveVoice(input: z.input<typeof voiceSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(voiceSchema, input);
    const { error } = await supabase.rpc("outreach_voice_save", { p_client_id: data.clientId, p_voice: data.voice as never });
    if (error) throw dbFailure(error, data.voice ? "save the voice" : "reset the voice");
    refresh();
    return { ok: true, data: null };
  });
}

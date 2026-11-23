// Task R6b-4 (spec "The structured editor", "Voice, LinkedIn"; EN428 C5, C23): the review screens' actions check their input first, act
// through the member's own session (the definers check them again) and answer in words. Save records the person as the editor; a draft
// that changed since it was opened says so; Add a fact is one line with its day; Mark sent waits for both checks (OB032); the voice is 3 to
// 5 samples, and Reset clears it.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ admin: true }) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: (admin: unknown, clientId: number) => ({ admin, clientId }) }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
const writer = vi.hoisted(() => ({ reviseOutreachDraft: vi.fn() }));
vi.mock("@/lib/automation/outreach-draft", async (original) => ({ ...(await original<typeof import("@/lib/automation/outreach-draft")>()), ...writer }));
const review = vi.hoisted(() => ({ checkDraftEdit: vi.fn(), saveNote: vi.fn(), noteContext: vi.fn(), checkNote: vi.fn() }));
vi.mock("@/lib/outreach/review", () => ({ ...review, NOTE_MAX: 300 }));

import { DbError } from "@/lib/automation/errors";
import { addLeadFact, checkDraft, markLinkedInNote, saveDraft, saveLinkedInNote, saveVoice } from "@/lib/actions/review";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  writer.reviseOutreachDraft.mockReset().mockResolvedValue({ checkId: 77, rules: [] });
  for (const f of Object.values(review)) f.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const structure = { subject: { phrase: "subject_site", slots: [] }, sentences: [{ text: "Your site has no way to book online.", facts: ["finding:1"] }] };

test("Save is the draft's next revision, recorded as the person's edit", async () => {
  expect(await saveDraft({ clientId: 7, checkId: 41, structure })).toEqual({ ok: true, data: { checkId: 77, problems: [] } });
  expect(writer.reviseOutreachDraft).toHaveBeenCalledWith(expect.anything(), { admin: { admin: true }, clientId: 7 }, { clientId: 7, checkId: 41, structure, editedBy: "user-1" });
});

test("a draft that changed since it was opened says so, in words", async () => {
  writer.reviseOutreachDraft.mockRejectedValue(new DbError("open the draft", "55000"));
  expect(await saveDraft({ clientId: 7, checkId: 41, structure })).toEqual({ ok: false, error: "This draft changed since you opened it. Reload to see the newest." });
  review.checkDraftEdit.mockRejectedValue(new DbError("open the draft", "42501"));
  expect(await checkDraft({ clientId: 7, checkId: 41, structure })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
});

// AIO-1 fix round 1 (review L4): AI turned off, or the Outreach checks job, says so and where to turn it back on, not "please try again"
test("a save refused because AI or its job is off says so, in words", async () => {
  const { OutreachDraftError } = await import("@/lib/automation/outreach-draft");
  const { AiError } = await import("@/lib/ai/step");
  writer.reviseOutreachDraft.mockRejectedValue(new OutreachDraftError("AI_OFF"));
  expect(await saveDraft({ clientId: 7, checkId: 41, structure })).toEqual({ ok: false, error: "AI is off for this client. An owner or admin can turn it back on in Settings, AI." });
  writer.reviseOutreachDraft.mockRejectedValue(new AiError("AI_JOB_OFF_OUTREACH"));
  expect(await saveDraft({ clientId: 7, checkId: 41, structure })).toEqual({ ok: false, error: 'The AI job "Outreach checks" is off for this client. An owner or admin can turn it back on in Settings, AI.' });
  writer.reviseOutreachDraft.mockRejectedValue(new OutreachDraftError("AI_JOB_OFF_OUTREACH"));
  expect(await saveDraft({ clientId: 7, checkId: 41, structure })).toEqual({ ok: false, error: 'The AI job "Outreach checks" is off for this client. An owner or admin can turn it back on in Settings, AI.' });
});

test("a draft too long to save is refused before anything runs", async () => {
  const long = { ...structure, sentences: Array.from({ length: 400 }, () => structure.sentences[0]) };
  expect((await saveDraft({ clientId: 7, checkId: 41, structure: long })).ok).toBe(false);
  expect(writer.reviseOutreachDraft).not.toHaveBeenCalled();
});

test("Add a fact: one line with the day; the new fact can then be bound", async () => {
  expect((await addLeadFact({ clientId: 7, leadId: 9, text: "Two\nlines", seenOn: "2026-10-27" })).ok).toBe(false);
  expect((await addLeadFact({ clientId: 7, leadId: 9, text: "Still no form", seenOn: "27/10/2026" })).ok).toBe(false);
  expect(fake.all("rpc.lead_fact_add")).toEqual([]);
  fake.ok("rpc.lead_fact_add", 5);
  expect(await addLeadFact({ clientId: 7, leadId: 9, text: " Still no form on the site. ", seenOn: "2026-10-27", note: "On a phone" })).toEqual({
    ok: true, data: { id: "fact:5", text: "Still no form on the site.", date: "2026-10-27", source: "A person on your team" },
  });
  expect(fake.one("rpc.lead_fact_add").payload).toEqual({ p_client_id: 7, p_lead_id: 9, p_text: "Still no form on the site.", p_seen_on: "2026-10-27", p_note: "On a phone" });
});

test("a LinkedIn note needs a LinkedIn profile link; Mark sent waits for both checks, in words", async () => {
  const note = { clientId: 7, leadId: 9, sentences: [{ text: "Your site has no way to book online.", facts: ["finding:1"] }] };
  expect((await saveLinkedInNote({ ...note, profileUrl: "https://example.com/in/maria" })).ok).toBe(false);
  expect(review.saveNote).not.toHaveBeenCalled();
  review.saveNote.mockResolvedValue({ noteId: 3, problems: [] });
  expect(await saveLinkedInNote({ ...note, profileUrl: "https://www.linkedin.com/in/maria" })).toEqual({ ok: true, data: { noteId: 3, problems: [] } });
  expect(review.saveNote).toHaveBeenCalledWith(expect.anything(), { admin: { admin: true }, clientId: 7 }, 7, { leadId: 9, profileUrl: "https://www.linkedin.com/in/maria", sentences: note.sentences, userId: "user-1" });

  fake.failOnce("rpc.linkedin_note_mark", failure("OB032"));
  expect(await markLinkedInNote({ clientId: 7, noteId: 3, kind: "sent" })).toEqual({ ok: false, error: "This note can be marked sent once it passes the Rules check and the Fact check." });
  expect((await markLinkedInNote({ clientId: 7, noteId: 3, kind: "reply", reply: "  " })).ok).toBe(false);
  expect(await markLinkedInNote({ clientId: 7, noteId: 3, kind: "reply", reply: "Sure, send it." })).toEqual({ ok: true, data: null });
  expect(fake.all("rpc.linkedin_note_mark").at(-1)!.payload).toEqual({ p_client_id: 7, p_note_id: 3, p_kind: "reply", p_reply: "Sure, send it." });
});

test("the voice is 3 to 5 samples with do and don't lines; Reset clears it; staff are told in words", async () => {
  const samples = ["Hi Pat, a quick note after reading your site.", "Thanks for writing back so quickly, Pat.", "Short note: we read your booking page today."];
  expect((await saveVoice({ clientId: 7, voice: { samples: samples.slice(0, 2), do: [], dont: [] } })).ok).toBe(false);
  expect((await saveVoice({ clientId: 7, voice: { samples, do: ["two\nlines"], dont: [] } })).ok).toBe(false);
  expect(fake.all("rpc.outreach_voice_save")).toEqual([]);
  expect(await saveVoice({ clientId: 7, voice: { samples, do: ["Short sentences"], dont: [] } })).toEqual({ ok: true, data: null });
  expect(await saveVoice({ clientId: 7, voice: null })).toEqual({ ok: true, data: null });
  expect(fake.all("rpc.outreach_voice_save").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_voice: { samples, do: ["Short sentences"], dont: [] } },
    { p_client_id: 7, p_voice: null },
  ]);
  fake.failOnce("rpc.outreach_voice_save", failure("CR007"));
  expect((await saveVoice({ clientId: 7, voice: null })).ok).toBe(false);
});

import { describe, expect, it } from "vitest";
import { TRANSCRIPT_MAX, transcriptText } from "@/lib/calls/transcript-text";
import { SUMMARY_LABELS, summaryLines, transcriptView } from "@/lib/calls/words";

// Task R4b-3: a call's transcript as stored (who said what, card numbers and SSNs removed) and as the thread shows it.
const s = (sentence_index: number, media_channel: number, transcript: string) => ({ sentence_index, media_channel, transcript });

describe("transcriptText", () => {
  it("a call in: channel one is the caller (Twilio's parent leg), channel two the team; in order, a speaker's run on one line", () => {
    const text = transcriptText([s(2, 2, "We can come Thursday."), s(0, 1, "Hi, the AC blows warm air."), s(1, 1, "Can someone come?"), s(3, 1, "Thursday works.")], "in");
    expect(text).toBe(["Contact: Hi, the AC blows warm air. Can someone come?", "Team: We can come Thursday.", "Contact: Thursday works."].join("\n"));
  });

  it("a call out: channel one is the person who placed it (ring-my-phone's cell or the browser), channel two the contact", () => {
    expect(transcriptText([s(0, 1, "Hi, it is Northside."), s(1, 2, "Oh hi.")], "out")).toBe("Team: Hi, it is Northside.\nContact: Oh hi.");
  });

  it("a voicemail has one channel: the caller", () => {
    expect(transcriptText([s(0, 1, "Call me back please.")], "in")).toBe("Contact: Call me back please.");
    expect(transcriptText([s(0, 0, "Channel zero.")], "in")).toBe("Contact: Channel zero.");
  });

  it("card numbers and SSNs are removed before anything is stored", () => {
    const text = transcriptText([s(0, 1, "My card is 4111 1111 1111 1111 and my social is 219-09-9999.")], "in");
    expect(text).not.toMatch(/4111|9999/);
    expect(text).toContain("[removed]");
  });

  it("nobody spoke: empty text; blank sentences are dropped", () => {
    expect(transcriptText([], "in")).toBe("");
    expect(transcriptText([s(0, 1, "  ")], "in")).toBe("");
  });

  it("a very long call is cut at a line, within the table's ceiling, and says so", () => {
    const long = Array.from({ length: 2_000 }, (_, i) => s(i, (i % 2) + 1, "word ".repeat(10).trim()));
    const text = transcriptText(long, "in");
    expect(text.length).toBeLessThanOrEqual(TRANSCRIPT_MAX);
    expect(text.endsWith("[The rest of the call is not shown.]")).toBe(true);
  });
});

describe("transcriptView", () => {
  const now = new Date("2026-10-18T18:00:00Z");
  const row = (over: Record<string, unknown>) => ({ status: "requested", body: null, summary: null, summary_skip: null, failure: null, created_at: "2026-10-18T17:55:00Z", updated_at: "2026-10-18T17:55:00Z", ...over });

  it("writing it out, then too late after 30 minutes [A]", () => {
    expect(transcriptView(row({}), now, "call")).toEqual({ kind: "pending", words: "Writing out the call. This takes a minute or two." });
    expect(transcriptView(row({}), now, "voicemail")).toMatchObject({ words: "Writing out the voicemail. This takes a minute or two." });
    expect(transcriptView(row({ created_at: "2026-10-18T17:20:00Z" }), now, "call")).toEqual({ kind: "failed", words: "The transcript did not arrive." });
  });

  it("a failure in words, never a code", () => {
    expect(transcriptView(row({ status: "failed", failure: "TWILIO_20404" }), now, "call")).toEqual({ kind: "failed", words: "The transcript could not be made." });
    expect(transcriptView(row({ status: "failed", failure: "TOO_SHORT" }), now, "call")).toEqual({ kind: "failed", words: "The recording is too short to write out." });
  });

  it("done: the summary's three lines, or why there is none, or that it is being written", () => {
    const done = transcriptView(row({ status: "done", body: "Contact: hi", summary: "A visit.\nThursday.\nText the booking." }), now, "call");
    expect(done).toMatchObject({ kind: "done", body: "Contact: hi", summary: ["A visit.", "Thursday.", "Text the booking."], why: null });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_PACK_EXCLUDED" }), now, "call")).toMatchObject({ why: "No AI summary: AI is off for funding and credit clients." });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_HEALTHCARE_EXCLUDED" }), now, "call")).toMatchObject({ why: "No AI summary: AI is off for healthcare clients." });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_ADDON_NEEDED" }), now, "call")).toMatchObject({ why: "No AI summary: this client's plan has no AI." });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_CAP_REACHED" }), now, "call")).toMatchObject({ why: "No AI summary: this month's AI spending cap is reached." });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_REPLIES_USED_UP" }), now, "call")).toMatchObject({ why: "No AI summary: this month's written replies are used up." });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_NOT_CONFIGURED" }), now, "call")).toMatchObject({ why: "No AI summary: AI is not set up yet." });
    expect(transcriptView(row({ status: "done", body: "", summary_skip: "NO_SPEECH" }), now, "call")).toMatchObject({ body: "", why: "Nobody spoke on this recording." });
    expect(transcriptView(row({ status: "done", body: "x", summary_skip: "AI_HTTP_529" }), now, "call")).toMatchObject({ why: "No AI summary: it could not be written for this call." });
    expect(transcriptView(row({ status: "done", body: "x", updated_at: "2026-10-18T17:59:00Z" }), now, "call")).toMatchObject({ why: null, summary: null, writing: true });
    expect(transcriptView(row({ status: "done", body: "x", updated_at: "2026-10-18T17:40:00Z" }), now, "call")).toMatchObject({ writing: false, why: "No AI summary: it could not be written for this call." });
  });

  it("the summary's labels and its lines", () => {
    expect(SUMMARY_LABELS).toEqual(["Wanted", "Agreed", "Next step"]);
    expect(summaryLines("a\nb\nc")).toEqual(["a", "b", "c"]);
    expect(summaryLines(null)).toBeNull();
  });
});

// Task R4b-3 (5): a call's transcript and summary never reach a customer: no placeholder names them, so no message can carry them
describe("workflow use", () => {
  it("no placeholder reads a call's transcript or summary", async () => {
    const { PLACEHOLDERS, renderText } = await import("@/lib/automation/placeholders");
    expect(Object.keys(PLACEHOLDERS).filter((key) => /transcript|summary/i.test(key))).toEqual([]);
    expect(renderText("Hi {{call.summary}}", {} as never)).toMatchObject({ ok: false, code: "UNKNOWN_PLACEHOLDER" });
  });
});

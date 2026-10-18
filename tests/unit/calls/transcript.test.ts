import { describe, expect, it } from "vitest";
import { TRANSCRIPT_MAX, transcriptText } from "@/lib/calls/transcript-text";
import { refreshWhile, SUMMARY_LABELS, settled, summaryLines, transcriptView } from "@/lib/calls/words";
import { afterEach, beforeEach, vi } from "vitest";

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

  // fix round 1, M-3: the parent leg is channel 1 (0 when Twilio numbers from 0), not the lowest channel that spoke
  it("a call in where only the team's channel spoke: still the team", () => {
    expect(transcriptText([s(0, 2, "Hello? Is anyone there?")], "in")).toBe("Team: Hello? Is anyone there?");
    expect(transcriptText([s(0, 1, "Hi."), s(1, 0, "Hello.")], "in")).toBe("Team: Hi.\nContact: Hello.");
  });

  // fix round 1, I-2: any other long number (a bank account, a routing number), in digits or said as words, is removed too
  it("runs of 8 or more digits or number words are removed; short numbers and amounts stay", () => {
    const t = (words: string) => transcriptText([s(0, 1, words)], "in");
    expect(t("Routing 071000013, account 4822019377.")).toBe("Contact: Routing [removed], account [removed].");
    expect(t("It is 4822 0193 77 or 4822-0193.77")).toBe("Contact: It is [removed] or [removed]");
    expect(t("My card is four one one one one one one one one one one one one one one one.")).toBe("Contact: My card is [removed].");
    expect(t("Social two one nine, zero nine, nine nine nine nine.")).toBe("Contact: Social [removed].");
    expect(t("Account oh four eight two two zero one nine three seven")).toBe("Contact: Account [removed]");
    expect(t("Between 8 and 10, it was $1,500, call 555-0111, on 10/18/2026.")).toBe("Contact: Between 8 and 10, it was $1,500, call 555-0111, on 10/18/2026.");
    expect(t("One two three four, I have five kids.")).toBe("Contact: One two three four, I have five kids.");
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

  // EN327: still being written until the sweep's window ends (24 h [A]); only then it did not arrive, with what to do instead
  it("writing it out, still being written after 30 minutes [A], and only after 24 hours [A] it did not arrive", () => {
    expect(transcriptView(row({}), now, "call")).toEqual({ kind: "pending", words: "Writing out the call. This takes a minute or two.", late: false });
    expect(transcriptView(row({}), now, "voicemail")).toMatchObject({ words: "Writing out the voicemail. This takes a minute or two." });
    expect(transcriptView(row({ created_at: "2026-10-18T17:20:00Z" }), now, "call")).toEqual({ kind: "pending", words: "The transcript is still being written.", late: true });
    expect(transcriptView(row({ created_at: "2026-10-17T18:30:00Z" }), now, "call")).toEqual({ kind: "pending", words: "The transcript is still being written.", late: true });
    expect(transcriptView(row({ created_at: "2026-10-17T17:59:00Z" }), now, "call")).toEqual({ kind: "failed", words: "The transcript did not arrive. Play the recording to hear the call." });
    expect(transcriptView(row({ created_at: "2026-10-17T17:59:00Z" }), now, "voicemail")).toMatchObject({ words: "The transcript did not arrive. Play the voicemail to hear it." });
  });

  it("a failure in words, never a code", () => {
    expect(transcriptView(row({ status: "failed", failure: "TWILIO_20404" }), now, "call")).toEqual({ kind: "failed", words: "The transcript could not be made. Play the recording to hear the call." });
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
    // the sweep tries a lost summary again for an hour [A]; only then it could not be written
    expect(transcriptView(row({ status: "done", body: "x", updated_at: "2026-10-18T17:55:00Z" }), now, "call")).toMatchObject({ writing: true, late: false });
    expect(transcriptView(row({ status: "done", body: "x", updated_at: "2026-10-18T17:10:00Z" }), now, "call")).toMatchObject({ writing: true, why: null, late: true });
    expect(transcriptView(row({ status: "done", body: "x", updated_at: "2026-10-18T16:59:00Z" }), now, "call")).toMatchObject({ writing: false, why: "No AI summary: it could not be written for this call." });
  });

  it("the summary's labels and its lines", () => {
    expect(SUMMARY_LABELS).toEqual(["Wanted", "Agreed", "Next step"]);
    expect(summaryLines("a\nb\nc")).toEqual(["a", "b", "c"]);
    expect(summaryLines(null)).toBeNull();
  });
});

// fix round 1, I-3: the notes refresh themselves while something is still coming, and stop once it has
describe("refreshWhile", () => {
  it("settled only when nothing more can arrive", () => {
    expect(settled({ kind: "pending", words: "x" })).toBe(false);
    expect(settled({ kind: "done", body: "x", summary: null, why: null, writing: true })).toBe(false);
    expect(settled({ kind: "done", body: "x", summary: ["a", "b", "c"], why: null, writing: false })).toBe(true);
    expect(settled({ kind: "failed", words: "x" })).toBe(true);
  });

});

// fix round 2, R-2: one timer per page, 20 s [A] early and 5 minutes [A] late, nothing while the tab is hidden and one look on return
describe("refreshWhile, shared", () => {
  const listeners = new Map<string, () => void>();
  const doc = { hidden: false, addEventListener: (type: string, fn: () => void) => listeners.set(type, fn), removeEventListener: (type: string) => listeners.delete(type) };
  beforeEach(() => {
    vi.useFakeTimers();
    doc.hidden = false;
    vi.stubGlobal("document", doc);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("three cards on a page: one refresh every 20 s; none once all three stop", () => {
    const refresh = vi.fn();
    const stops = [refreshWhile(refresh, false), refreshWhile(refresh, false), refreshWhile(refresh, false)];
    vi.advanceTimersByTime(19_999);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(40_001);
    expect(refresh).toHaveBeenCalledTimes(3);
    stops[0]!();
    stops[1]!();
    vi.advanceTimersByTime(20_000);
    expect(refresh).toHaveBeenCalledTimes(4);
    stops[2]!();
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(4);
    expect(listeners.size).toBe(0);
  });

  it("late notes look every 5 minutes; an early card joining makes it 20 s, and leaving makes it 5 minutes again", () => {
    const refresh = vi.fn();
    const stopLate = refreshWhile(refresh, true);
    vi.advanceTimersByTime(299_999);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    const stopEarly = refreshWhile(refresh, false);
    vi.advanceTimersByTime(20_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    stopEarly();
    vi.advanceTimersByTime(299_999);
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(3);
    stopLate();
  });

  it("a hidden tab never refreshes; it looks once when it is shown again", () => {
    const refresh = vi.fn();
    const stop = refreshWhile(refresh, false);
    doc.hidden = true;
    listeners.get("visibilitychange")!();
    vi.advanceTimersByTime(60_000);
    expect(refresh).not.toHaveBeenCalled();
    doc.hidden = false;
    listeners.get("visibilitychange")!();
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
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

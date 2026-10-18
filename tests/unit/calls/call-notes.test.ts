import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
import { CallNotes } from "@/components/call-notes";
import { Timeline } from "@/components/contact-sections";
import type { TranscriptView } from "@/lib/calls/words";

// Task R4b-3: what the thread and the contact's timeline show under a call with a recording or voicemail.
const html = (view: TranscriptView, noun: "call" | "voicemail" = "call") => renderToStaticMarkup(createElement(CallNotes, { view, noun, when: "4:12 PM" }));

describe("CallNotes", () => {
  test("the summary as three labelled lines, the transcript collapsed with who said what, and Copy", () => {
    const out = html({ kind: "done", body: "Contact: The AC blows <b>warm</b> air.\nTeam: Thursday works.", summary: ["A visit.", "Thursday.", "Text the booking."], why: null, writing: false });
    expect(out).toContain('aria-label="Call notes, 4:12 PM"'); // review M-5: one name per call
    expect(out).toContain("<h3");
    expect(out).toContain("AI summary");
    expect(out).toMatch(/<dt[^>]*>Wanted<\/dt><dd[^>]*>A visit\.<\/dd>/);
    expect(out).toMatch(/<dt[^>]*>Agreed<\/dt><dd[^>]*>Thursday\.<\/dd>/);
    expect(out).toMatch(/<dt[^>]*>Next step<\/dt><dd[^>]*>Text the booking\.<\/dd>/);
    expect(out).toMatch(/<details[^>]*>(?!.*\sopen)/); // collapsed
    expect(out).toContain("Transcript");
    expect(out).toContain("2 lines");
    expect(out).toContain('role="region" aria-label="Transcript of the call" tabindex="0"');
    expect(out).toMatch(/<b[^>]*>Contact:<\/b> The AC blows &lt;b&gt;warm&lt;\/b&gt; air\./); // text only, never markup
    expect(out).toContain(">Copy transcript</button>");
    expect(out).toContain('role="status"');
  });

  test("no summary: why, in words; still writing: a status; nobody spoke: no transcript", () => {
    expect(html({ kind: "done", body: "Contact: hi", summary: null, why: "No AI summary: AI is off for funding and credit clients.", writing: false })).toContain(
      "No AI summary: AI is off for funding and credit clients.",
    );
    expect(html({ kind: "done", body: "Contact: hi", summary: null, why: null, writing: true })).toMatch(/role="status"[^>]*>.*Writing the AI summary\./);
    const silent = html({ kind: "done", body: "", summary: null, why: "Nobody spoke on this recording.", writing: false }, "voicemail");
    expect(silent).toContain('aria-label="Voicemail notes, 4:12 PM"');
    expect(silent).not.toContain("<details");
  });

  test("writing it out is a polite status; a failure is plain words", () => {
    expect(html({ kind: "pending", words: "Writing out the voicemail. This takes a minute or two." }, "voicemail")).toMatch(/<p role="status"[^>]*>.*Writing out the voicemail\./);
    const failed = html({ kind: "failed", words: "The transcript could not be made." });
    expect(failed).toContain("The transcript could not be made.");
    expect(failed).not.toContain("role=");
  });

  test("the contact's timeline shows the notes under the call", () => {
    const out = renderToStaticMarkup(
      Timeline({
        activities: [{ id: 1, type: "call", body: { call_id: 6 }, created_at: "2026-10-13T15:00:00Z" }],
        timeZone: "America/Chicago",
        calls: new Map([
          [6, { direction: "in", status: null, answered: true, duration_seconds: 190, voicemail_seconds: null, voicemail: null, recording_seconds: 185, recording: "/clients/7/calls/6/voicemail?part=recording", notes: { view: { kind: "done", body: "Contact: hi", summary: ["a", "b", "c"], why: null, writing: false }, noun: "call" } }],
        ]),
      }),
    );
    expect(out).toContain("Call, 4 min, answered, recorded");
    expect(out).toContain("AI summary");
    expect(out).toContain("Copy transcript");
  });
});

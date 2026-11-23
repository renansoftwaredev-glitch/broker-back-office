// The Twilio card (engine Task 27): who bills the texts, the words for an account Twilio stopped, the two fields and Connect for owners and
// admins, words only for staff, and no card at all for credit-repair clients (their texts go through GoHighLevel only). Ruling EN962
// (F2-N): funding accounts connect Twilio as every other pack does.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { ConnectionsPanel } from "@/components/connections-panel";
import { NumberCallSettings } from "@/components/phone-number-settings";
import { CONNECTOR_CARDS } from "@/lib/automation/catalog";
import type { A2pStatus } from "@/lib/connectors/twilio/a2p-checks";

type Row = { provider: string; status: string; last_error_code: string | null };
const panel = (connections: Row[], opts: { admin?: boolean; packKey?: string; numbers?: string[]; a2p?: A2pStatus } = {}) =>
  renderToStaticMarkup(ConnectionsPanel({ facts: { connections, endpoints: [], numbers: opts.numbers, packKey: opts.packKey ?? "hvac", a2p: opts.a2p }, clientId: 7, admin: opts.admin ?? true }));
const card = (html: string) => {
  const start = html.search(/<h3[^>]*>Twilio texting<\/h3>/);
  return start < 0 ? "" : html.slice(start, html.indexOf("</li>", start));
};

describe("the Twilio card", () => {
  test("says who bills the texts and offers the two values and Connect to owners and admins", () => {
    const html = card(panel([]));
    expect(html).toContain("Not connected");
    expect(html).toContain("Texts and numbers are billed by Twilio to your Twilio account.");
    expect(html).toMatch(/<label[^>]*>Account SID<\/label>/);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*>/); // the Auth Token
    expect(html).toMatch(/<form[^>]*method="post"/);
    expect(html).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(html).not.toContain("Check again"); // nothing to check before a connection
  });

  test("staff read it in words: the state, the bill, the numbers; no field and no button", () => {
    const html = card(panel([{ provider: "twilio", status: "connected", last_error_code: null }], { admin: false, numbers: ["+13125550100"] }));
    expect(html).toContain("Connected");
    expect(html).toContain("Numbers texting through Trifecta: +13125550100");
    expect(html).not.toContain("<input");
    expect(html).not.toMatch(/<button[^>]*>(?!Details<)/);
  });

  test("an account Twilio stopped, or held for its business profile, says what to fix in words, never the code", () => {
    const stopped = card(panel([{ provider: "twilio", status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" }], { admin: false }));
    expect(stopped).toContain("Twilio stopped this account. Fix it in your Twilio Console, then press Check again.");
    expect(stopped).not.toContain("TWILIO_");
    const profile = card(panel([{ provider: "twilio", status: "invalid", last_error_code: "TWILIO_21608" }], { admin: false }));
    expect(profile).toContain("until its business profile is approved");
    const admin = card(panel([{ provider: "twilio", status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" }]));
    expect(admin).toMatch(/<button[^>]*>Check again<\/button>/);
    expect(admin).toMatch(/<button[^>]*>Disconnect<\/button>/);
    expect(admin).toMatch(/<button[^>]*>Connect again<\/button>/);
  });

  // Task 29: every member reads the A2P status in words; the form, the fees and Submit are for owners and admins only (a2p-form.tsx)
  test("staff see the A2P status in words and no Submit button", () => {
    const connected = [{ provider: "twilio", status: "connected", last_error_code: null }];
    expect(card(panel(connected, { admin: false, a2p: "submitted" }))).toContain(
      "Texting registration (A2P): Submitted: Twilio and the carriers are reviewing it. Texts wait until it is approved.",
    );
    expect(card(panel(connected, { admin: false }))).toContain("Texting registration (A2P): Not registered yet");
    const staff = card(panel(connected, { admin: false, a2p: "approved" }));
    expect(staff).toContain("Approved: texts can go out.");
    expect(staff).not.toMatch(/Submit|<button[^>]*>(?!Details<)/);
    expect(card(panel([], { admin: false }))).not.toContain("Texting registration"); // nothing to say before Twilio is connected
  });

  // Ruling EN962 (F2-N): funding accounts are Trifecta's own and text and call through Twilio; credit repair stays without it (paused)
  test("a funding client sees it with the two values and Connect; a credit-repair client never sees it", () => {
    const funding = card(panel([], { packKey: "funding" }));
    expect(funding).toContain("Not connected");
    expect(funding).toMatch(/<label[^>]*>Account SID<\/label>/);
    expect(funding).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(funding).not.toContain("does not use Twilio texting");
    // gate 2a refuses a funding client's missed-call text (its texts are about the client's own file), so the card does not promise one
    expect(funding).not.toContain("We text callers you miss");
    // fix round 1 (review I1): nor workflow texts, which gate 2a refuses there; it names what goes, and calls (Ruling EN968: the team's own texts)
    expect(funding).toContain("Sends your team&#x27;s own texts, status updates and appointment reminders, and makes and takes calls, from the client&#x27;s own Twilio account and numbers.");
    expect(funding).toContain("Shows when each text is delivered.");
    expect(funding).not.toContain("Sends workflow texts");
    expect(card(panel([]))).toContain("Sends workflow texts");
    expect(card(panel([]))).toContain("We text callers you miss");
    expect(card(panel([], { packKey: "credit-repair" }))).toBe("");
    expect(CONNECTOR_CARDS.find((c) => c.key === "twilio")).toMatchObject({
      hiddenForPacks: ["credit-repair"],
      afterDisconnect: "Disconnected. We deleted the saved Auth Token and asked Twilio to delete the key and app we made for calls in the browser. Change the Auth Token in your Twilio Console too.",
    });
  });
});

// Task 83: each number's call settings (a form for owners and admins, one sentence for everyone else), who bills the minutes, and the call
// lines of the contact's timeline with the voicemail's own address. Task R4b-4 (EN345): the settings moved to Settings, Phone numbers (one
// NumberCallSettings per number there); the Twilio card keeps who bills calls, the missed-call text and a link to the numbers.
describe("calls", () => {
  const calls = [
    { id: 4, e164: "+13125550188", voice_on: false, forward_to: [], ring_seconds: 20, voicemail_greeting: null, record_calls: false, record_notice: "This call may be recorded.", transcribe_calls: false },
    { id: 5, e164: "+13125550189", voice_on: true, forward_to: ["+13125550100", "+13125550101"], ring_seconds: 25, voicemail_greeting: "Hi", record_calls: true, record_notice: "This call may be recorded.", transcribe_calls: true },
  ];
  const settings = (admin: boolean, hipaa = false) => calls.map((n) => renderToStaticMarkup(NumberCallSettings({ clientId: 7, number: n, business: "Northside", hipaa, admin }))).join("");
  const twilioRow = (admin: boolean) =>
    card(renderToStaticMarkup(ConnectionsPanel({ facts: { connections: [{ provider: "twilio", status: "connected", last_error_code: null }], endpoints: [], packKey: "hvac", business: "Northside" }, clientId: 7, admin })));

  test("the Twilio card says who bills calls and what missed callers are texted, and links to the numbers; it holds no call settings", () => {
    for (const admin of [true, false]) {
      const html = twilioRow(admin);
      expect(html).toContain("Calls and voicemail are billed by Twilio to your Twilio account.");
      // Task 93: what the missed-call workflow texts
      expect(html).toContain("We text callers you miss: &quot;Sorry we missed your call at Northside. How can we help?&quot;");
      expect(html).toMatch(/<a[^>]*href="\/clients\/7\/settings\/phone-numbers"[^>]*>Manage phone numbers<\/a>/);
      expect(html).not.toContain("Save call settings");
      expect(html).not.toContain("Calls to +1312555018");
    }
  });

  test("owners and admins get one form per number, with the warning before the first switch-on", () => {
    const html = settings(true);
    // Task 93: recording per number (off by default) with what callers hear first
    expect(html.match(/name="calls_\d_record"/g)).toHaveLength(2);
    expect(html).toMatch(/name="calls_5_record"[^>]*checked=""/);
    expect(html).toContain("Callers hear &quot;This call may be recorded.&quot; first");
    expect(html.match(/<label[^>]*>What callers hear first<\/label>/g)).toHaveLength(2);
    expect(html.match(/<legend[^>]*>Calls to \+1312555018[89]<\/legend>/g)).toHaveLength(2);
    expect(html.match(/Calls to this number will come to Trifecta\. Whatever answered them before stops\./g)).toHaveLength(1); // only the one not on yet
    expect(html).toMatch(/<label[^>]*>Forward to, number 3<\/label>/);
    expect(html).toContain('value="+13125550101"');
    expect(html).toContain("You&#x27;ve reached Northside.");
    expect(html.match(/<button[^>]*>Save call settings<\/button>/g)).toHaveLength(2);
    // Task R4b-3 fix round 1 (EN325): each number's transcript switch, with who bills it and about how much
    expect(html.match(/name="calls_\d_transcribe"[^>]*\/>Write out recorded calls and voicemails<\/label>/g)).toHaveLength(2);
    expect(html).toMatch(/name="calls_5_transcribe"[^>]*checked=""/);
    expect(html).not.toMatch(/name="calls_4_transcribe"[^>]*checked=""/);
    expect(html).toContain("Twilio bills writing them out to your Twilio account, about $0.024 a minute.");
    expect(html).toContain("Recordings stay in your Twilio account and play on the contact&#x27;s page, like voicemails. Writing them out is set below.");
  });

  // re-review R-5: a healthcare client sees why the switch starts off
  test("a healthcare (hipaa) client's switch says when to turn it on; others do not see that line", () => {
    expect(settings(true, true).match(/Healthcare: turn this on only once your agreement with Twilio \(a BAA\) covers call transcripts\./g)).toHaveLength(2);
    expect(settings(true)).not.toContain("Healthcare: turn this on");
  });

  test("staff read the call settings in words, with no field and no button", () => {
    const html = settings(false);
    expect(html).toContain("Calls to +13125550188: not taken here.");
    expect(html).toContain(
      "Calls to +13125550189: taken here, ringing +13125550100, +13125550101 for 25 seconds, then voicemail with your own greeting. Calls are recorded; callers hear &quot;This call may be recorded.&quot; first. Recorded calls and voicemails are written out.",
    );
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<button");
  });

  test("the timeline reads a call in words and plays a voicemail from the app's own address", async () => {
    const { Timeline } = await import("@/components/contact-sections");
    const at = "2026-10-13T15:00:00Z";
    const html = renderToStaticMarkup(
      Timeline({
        activities: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ id: n, type: "call", body: { call_id: n }, created_at: at })),
        timeZone: "America/Chicago",
        calls: new Map([
          [1, { direction: "in", status: null, answered: true, duration_seconds: 170, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
          [2, { direction: "in", status: null, answered: false, duration_seconds: 61, voicemail_seconds: 42, voicemail: "/clients/7/calls/2/voicemail", recording_seconds: null, recording: null }],
          [3, { direction: "in", status: null, answered: false, duration_seconds: 4, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
          [4, { direction: "in", status: null, answered: true, duration_seconds: 45, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
          [6, { direction: "in", status: null, answered: true, duration_seconds: 190, voicemail_seconds: null, voicemail: null, recording_seconds: 185, recording: "/clients/7/calls/6/voicemail?part=recording" }],
          // Task R4b-1: calls out (ring-my-phone) are never missed calls
          [7, { direction: "out", status: "ended", answered: true, duration_seconds: 185, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
          [8, { direction: "out", status: "not_connected", answered: false, duration_seconds: 0, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
          [9, { direction: "out", status: "ended", answered: false, duration_seconds: 30, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
          [10, { direction: "out", status: "demo", answered: null, duration_seconds: null, voicemail_seconds: null, voicemail: null, recording_seconds: null, recording: null }],
        ]),
      }),
    );
    expect(html).toContain("Call, 3 min, answered");
    expect(html).toContain("Missed call, voicemail 0:42");
    expect(html).toContain('<audio controls="" preload="none" src="/clients/7/calls/2/voicemail" aria-label="Voicemail, 0:42"');
    expect(html).toContain(">Missed call<");
    expect(html).toContain("Call, 45 sec, answered");
    expect(html).toContain("Call older than 13 months");
    expect(html.match(/<audio/g)).toHaveLength(2);
    // Task 93: an answered call that was recorded plays through the same route
    expect(html).toContain("Call, 4 min, answered, recorded");
    expect(html).toContain('<audio controls="" preload="none" src="/clients/7/calls/6/voicemail?part=recording" aria-label="Call recording, 3:05"');
    expect(html).toContain(">Open the recording</a>");
    // review M4: the player shows no error words, so a plain link opens the same address, with a line on new voicemails
    expect(html).toContain('<a href="/clients/7/calls/2/voicemail"');
    expect(html).toContain(">Open the voicemail</a>");
    expect(html).toContain("A new voicemail can take a minute to be ready.");
    expect(html.match(/Open the voicemail/g)).toHaveLength(1);
    expect(html).toContain("Outgoing call, 4 min, answered");
    expect(html).toContain("Outgoing call, not connected");
    expect(html).toContain("Outgoing call, no answer");
    expect(html).toContain("Demo call: not called");
    expect(html.match(/>Missed call/g)).toHaveLength(2); // the two calls in only
  });
});

// Fix round 1 (I4, C01): a Twilio account still connected on a client whose pack hides Twilio (credit repair since Ruling EN962) shows its
// status and Disconnect only: every other Twilio control is refused for that pack, so none renders (and none loads its numbers or registration)
test("a connected Twilio on a credit-repair client offers Disconnect only; on a funding client, the whole card (EN962)", () => {
  const connected = [{ provider: "twilio", status: "connected", last_error_code: null }];
  const funding = card(panel(connected, { packKey: "funding", numbers: ["+13125550188"], a2p: "approved" }));
  for (const control of ["Check again", "Texting registration (A2P): Approved", "Numbers texting through Trifecta: +13125550188", "Manage phone numbers"])
    expect(funding, control).toContain(control);
  expect(funding).not.toContain("does not use Twilio texting");
  for (const packKey of ["credit-repair"]) {
    expect(card(panel([], { packKey })), packKey).toBe(""); // nothing connected: no row
    const html = card(panel(connected, { packKey, numbers: ["+13125550188"] }));
    expect(html, packKey).toContain("Connected");
    expect(html, packKey).toMatch(/<button[^>]*>Disconnect<\/button>/);
    expect(html.match(/<button[^>]*>Disconnect<\/button>/g), packKey).toHaveLength(1);
    for (const control of ["Account SID", "Auth Token", "Check again", "Connect again", "Use these numbers", "Find a number", "Area code", "Texting registration", "Numbers texting through Trifecta"])
      expect(html, `${packKey}: ${control}`).not.toContain(control);
    expect(html, packKey).toContain("This client&#x27;s industry pack does not use Twilio texting. Disconnect it to remove the access it still has.");
  }
});

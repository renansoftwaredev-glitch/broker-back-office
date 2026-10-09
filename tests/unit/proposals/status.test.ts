import { expect, test } from "vitest";
import { proposalStatus, sentMessage } from "@/lib/proposals/status";

const NOW = new Date("2026-10-10T12:00:00Z");
const sent = (over = {}) => ({
  versions: [
    { version: 1, sent_at: "2026-10-08T15:00:00Z", valid_until: "2026-11-07" },
    { version: 2, sent_at: "2026-10-09T15:00:00Z", valid_until: "2026-11-08" },
  ],
  visit_count: 3,
  link_expires_at: "2026-11-09T06:00:00Z",
  link_revoked_at: null,
  ...over,
});

test("no proposal, a draft, and a sent proposal with visits", () => {
  expect(proposalStatus(null, "America/Chicago", NOW)).toBe("No proposal yet.");
  expect(proposalStatus({ ...sent(), versions: [] }, "America/Chicago", NOW)).toBe("Draft, not sent yet.");
  expect(proposalStatus(sent(), "America/Chicago", NOW)).toBe("Sent v2 Oct 9, valid until Nov 8; opened 3 times");
});

test("one visit, none, a turned-off link and an expired one", () => {
  expect(proposalStatus(sent({ visit_count: 1 }), "America/Chicago", NOW)).toBe("Sent v2 Oct 9, valid until Nov 8; opened 1 time");
  expect(proposalStatus(sent({ visit_count: 0 }), "America/Chicago", NOW)).toBe("Sent v2 Oct 9, valid until Nov 8; not opened yet");
  expect(proposalStatus(sent({ link_revoked_at: "2026-10-10T00:00:00Z" }), "America/Chicago", NOW)).toMatch(/; link turned off$/);
  expect(proposalStatus(sent({ link_expires_at: "2026-10-10T11:59:59Z" }), "America/Chicago", NOW)).toMatch(/; link expired$/);
});

test("the latest version is the highest number, and the send day is the client's local day", () => {
  const late = { version: 3, sent_at: "2026-10-10T03:00:00Z", valid_until: "2026-11-09" }; // Oct 9, 10 pm in Chicago
  expect(proposalStatus(sent({ versions: [late, ...sent().versions] }), "America/Chicago", NOW)).toBe("Sent v3 Oct 9, valid until Nov 9; opened 3 times");
  expect(proposalStatus(sent({ versions: [late] }), "UTC", NOW)).toMatch(/^Sent v3 Oct 10,/);
});

test("after a send: the first send says which version (its new link shows below); a later one says what the shared link shows now, or that it is off", () => {
  expect(sentMessage(1, null)).toBe("Sent version 1.");
  expect(sentMessage(2, "on")).toBe("The link you already shared now shows version 2.");
  expect(sentMessage(3, "off")).toBe("Sent version 3. The prospect cannot open it until you make a new link.");
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SigningEvents } from "@/components/signing-events";

// C423 (Task F1-5a): an application signed inside the client's funding file records a `portal` event, not an email (funding spec §12).
test("the portal event reads as signed in the portal, with no email sent", () => {
  const html = renderToStaticMarkup(
    createElement(SigningEvents, { events: [{ kind: "portal", at: "2026-11-08T15:00:00Z", ip: null, user_agent: null, detail: null }], timeZone: "America/Chicago" }),
  );
  expect(html).toMatch(/<p class="font-medium">Signed in the portal, no email sent<\/p>/); // never the bare kind
});

// Task ES-2a (item 10): a copy recipient's and a deadline's events in words
test("copy and deadline events read in words, the deadline with its new day", () => {
  const at = "2026-11-22T15:00:00Z";
  const html = renderToStaticMarkup(
    createElement(SigningEvents, {
      events: [
        { kind: "copy_added", at, ip: null, user_agent: null, detail: { copy: 1 } },
        { kind: "copy_sent", at, ip: null, user_agent: null, detail: { copy: 1 } },
        { kind: "deadline_changed", at, ip: null, user_agent: null, detail: { to: "2026-12-01T05:59:00Z", revived: true } },
      ],
      timeZone: "America/Chicago",
    }),
  );
  for (const words of ["Added to get a copy", "Signed copy emailed", "Deadline changed"]) expect(html).toContain(words);
  expect(html).toMatch(/The link works until [^<]+, again after it had expired\./);
});

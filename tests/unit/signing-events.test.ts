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

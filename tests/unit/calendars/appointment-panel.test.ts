// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { AppointmentPanel } from "@/components/calendars/appointment-panel";
import type { BoardAppointment } from "@/lib/calendars/board";
import { SYSTEM_NAMES } from "@/lib/calendars/statuses";
import { DEMO_WORDS } from "@/lib/demo/words";

// Task DS-10 (C549): the Calendar panel's Cancel of a repeating visit offers to tell the contact (one message). On a typed demo client it
// tells no one: no Tell box, and the reason in its place. A held series has no Tell box on any client, so no reason either. The panel in a
// DOM, Cancel pressed as a person presses it.
vi.mock("@/lib/actions/calendars", () => ({ cancelAppointment: vi.fn(), changeSeries: vi.fn(), reassignAppointment: vi.fn(), saveAppointmentNotes: vi.fn(), startSeries: vi.fn() }));
vi.mock("@/lib/actions/appointments", () => ({ markAppointment: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const visit = (held: boolean): BoardAppointment => ({
  id: 5, title: "Diagnostic visit", status: "booked", statusName: "Booked", customStatus: null, startsAt: "2026-11-18T15:00:00Z", endsAt: "2026-11-18T16:00:00Z",
  day: "2026-11-18", startMin: 540, endMin: 600, when: "9:00 to 10:00 AM", minutes: 60, contact: { id: 3, name: "Dana Reyes", phone: "+16105550142", email: null },
  deal: null, calendar: { id: 9, name: "Visits", color: "blue" }, person: { userId: "u1", email: "pat@example.test" }, service: null, location: null, notes: null,
  cancelReason: null, booked: "Booked by Pat", canChange: true, canMove: true, google: null, payment: null, series: { id: 2, words: "Every week on Wednesday", problem: null, held },
  canRepeat: false, left: false, reassign: null,
});

// the panel of a repeating visit with its Cancel pressed: the cancel dialog's markup
async function cancelling(held: boolean, demo: boolean) {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const props = { a: visit(held), clientId: 7, statuses: { names: SYSTEM_NAMES, custom: [] }, business: "Comfort Air", zoneWords: "Eastern time", timeZone: "America/New_York",
    onClose: vi.fn(), onMove: vi.fn(), onCancelled: vi.fn(), say: vi.fn(), ...(demo && { demo: true }) };
  await act(async () => root!.render(createElement(AppointmentPanel, props)));
  const cancel = [...host.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!;
  await act(async () => cancel.click());
  const html = host.querySelector("dialog")?.outerHTML;
  if (!html) throw new Error("no cancel dialog");
  act(() => root?.unmount());
  root = null;
  host.remove();
  return html;
}

test("a plain client's series cancel offers to tell the contact", async () => {
  const html = await cancelling(false, false);
  expect(html).toContain("Tell Dana Reyes");
  expect(html).not.toContain(DEMO_WORDS.noLive);
});

test("a typed demo client's series cancel tells no one, and says why; a held series has neither", async () => {
  const html = await cancelling(false, true);
  expect(html).not.toContain("Tell Dana Reyes");
  expect(html).toContain(DEMO_WORDS.noLive);
  const held = await cancelling(true, true);
  expect(held).not.toContain("Tell Dana Reyes");
  expect(held).not.toContain(DEMO_WORDS.noLive);
});

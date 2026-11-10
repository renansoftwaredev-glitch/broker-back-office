import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/offers", () => ({ askClientForStip: vi.fn(), deleteStip: vi.fn(), saveStip: vi.fn() }));

import { StipsList } from "@/components/funding/stips-list";
import { textOf } from "../actions/fake-supabase";

// Task F1-10 fix round 1 (EN745, I1, C464): the lender's conditions under a submission on the funding deal page offer no Ask of their own:
// the Missing band's one press asks every condition not asked yet (one link, one email chain), so no condition starts a chain of its own.
// The list says where asking happens; Delete and Change stay.
const stips = [
  { id: 1, title: "A voided business check", requested_on: "2026-11-05", due_on: null, status: "requested", deletable: true },
  { id: 2, title: "A letter from your landlord", requested_on: "2026-11-05", due_on: null, status: "asked_of_client", deletable: false },
];
const html = renderToStaticMarkup(createElement(StipsList, { submissionId: 7, stips, names: { business: "Trifecta", firstName: "Dana" }, open: true, press: [1] }));

test("no condition has an Ask of its own: the list says to ask from the Missing band", () => {
  expect(html).not.toMatch(/Ask the client/);
  expect(textOf(html)).toContain("Ask Dana for these from Missing, at the top of the page: one press asks for every condition not asked yet.");
  expect(html).toMatch(/aria-label="Delete: A voided business check"/);
});

test("with no condition waiting to be asked, no line", () => {
  const asked = renderToStaticMarkup(createElement(StipsList, { submissionId: 7, stips: [stips[1]!], names: { business: "Trifecta", firstName: "Dana" }, open: true, press: [1] }));
  expect(textOf(asked)).not.toContain("from Missing");
});

// fix round 2 (EN747, N4): the line points to Missing's press only when that press holds one of these conditions (no press without a
// contact or on a closed deal; none for an item already on the link)
test("a condition the band's press does not hold: no line pointing to it", () => {
  for (const press of [[], [3]]) {
    const none = renderToStaticMarkup(createElement(StipsList, { submissionId: 7, stips, names: { business: "Trifecta", firstName: "Dana" }, open: true, press }));
    expect(textOf(none), JSON.stringify(press)).not.toContain("from Missing");
  }
});

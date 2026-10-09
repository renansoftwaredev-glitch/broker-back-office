import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

const roles = vi.hoisted(() => ({ list: [{ agency_id: 1, role: "owner" }] }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/data/load", () => ({ getMemberRoles: async () => roles.list }));

import OfferPage from "@/app/(app)/agency/offer/page";
import { OfferForm } from "@/components/offer-form";
import { DEFAULT_OFFER, toOfferForm } from "@/lib/proposals/offer";
import { offer } from "../../fixtures/proposal";
import { fake } from "../actions/fake-supabase";

// The page is an async server component: awaiting it gives the tree, read here without rendering the client form.
const text = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(text).join("") : typeof node === "string" ? node : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}
const NOTICE = "Your saved plans could not be read, so the defaults are shown.";

beforeEach(() => {
  fake.reset();
  roles.list = [{ agency_id: 1, role: "owner" }];
});

test("a stored offer that does not pass shows a notice above the defaults instead of loading them silently", async () => {
  fake.ok("agency_offer.select", { ...offer, faq: "nope" });
  const tree = await OfferPage();
  expect(text(tree)).toContain(`${NOTICE} Saving replaces them.`);
  expect(find(tree, OfferForm)?.props.values).toEqual(toOfferForm(DEFAULT_OFFER));
  // An admin reads the page and cannot save, so the notice stops at what is shown.
  roles.list = [{ agency_id: 1, role: "admin" }];
  const read = text(await OfferPage());
  expect(read).toContain(NOTICE);
  expect(read).not.toContain("Saving replaces them.");
});

test("no row yet, or a row that passes: no notice", async () => {
  fake.ok("agency_offer.select", null);
  expect(text(await OfferPage())).not.toContain(NOTICE);
  fake.ok("agency_offer.select", offer);
  const tree = await OfferPage();
  expect(text(tree)).not.toContain(NOTICE);
  expect(find(tree, OfferForm)?.props.values).toEqual(toOfferForm(offer));
});

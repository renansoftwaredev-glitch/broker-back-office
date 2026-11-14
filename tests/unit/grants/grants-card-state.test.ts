import { expect, it } from "vitest";
import { grantsCardState } from "@/components/grants/grants-card-state";

const base = { companyId: 4 as number | null, funding: true, hasModule: true, canStart: false, workspaceId: null as number | null };

it("links to the workspace, offers a start to owners and admins, and otherwise shows nothing", () => {
  expect(grantsCardState({ ...base, workspaceId: 9 })).toBe("link");
  expect(grantsCardState({ ...base, canStart: true })).toBe("start");
  expect(grantsCardState(base)).toBe("none");
});
it("shows nothing without a company, off the funding pack, or when the plan lacks the grant desk", () => {
  for (const off of [{ companyId: null }, { funding: false }, { hasModule: false }]) expect(grantsCardState({ ...base, workspaceId: 9, canStart: true, ...off })).toBe("none");
});

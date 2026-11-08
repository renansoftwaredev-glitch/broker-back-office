import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

// The /d/<token> page (Task F1-5a fix round 1, EN682 M7 (a)): it hands nothingAsked the portal's application and identity-number flags,
// so a link that asks only for those is never "Nothing to do here". The link's reads are lane 1's, stood in for here.
const reads = vi.hoisted(() => ({ application: false, details: false }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: () => ({}) }));
vi.mock("@/lib/vault/link", () => ({
  resolveDocumentLink: async () => ({ linkId: 1, clientId: 7, contactId: 3, opportunityId: 5, business: "Example Plumbing", timeZone: "America/Chicago" }),
  linkView: async () => ({ business: "Example Plumbing", documents: [], authorizations: [], offers: [] }),
  portalView: async () => ({
    source: "online_application",
    application: { asked: reads.application, signed: false, answers: {} },
    details: { asked: reads.details, done: false, onFile: { ssn: false, itin: false, dob: false, ein: false } },
    footer: null,
  }),
}));

import DocumentLinkPage from "@/app/(public)/d/[token]/page";
import { LinkPage } from "@/components/funding/link-page";

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}
const empty = async () => find(await DocumentLinkPage({ params: Promise.resolve({ token: "t".repeat(43) }) } as never), LinkPage)?.props.empty;

beforeEach(() => {
  reads.application = false;
  reads.details = false;
});

test("a link with no request, no offer, no application step and no identity numbers asks nothing", async () => expect(await empty()).toBe(true));

test("a link that asks only for the application, or only for the identity numbers, is not empty", async () => {
  reads.application = true;
  expect(await empty()).toBe(false);
  reads.application = false;
  reads.details = true;
  expect(await empty()).toBe(false);
});

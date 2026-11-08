import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

// The /d/<token> page (Task F1-5a fix round 1, EN682 M7 (a)): it hands nothingAsked the portal's application and identity-number flags,
// so a link that asks only for those is never "Nothing to do here". Task F1-5b: which page a link gets (the file view, today's page, the
// empty link) and the footer's funding parts (C431). The link's reads are lane 1's, stood in for here.
const FILE = {
  pipeline: "business_funding",
  stage: { key: "docs_needed", kind: "open" },
  stageOrder: [{ key: "docs_needed", kind: "open" }],
  status: "open",
  accepted: false,
  acceptedLender: null,
  sent: 0,
  firstSentAt: null,
  signedAt: null,
  itemsAcceptedAt: null,
  fundedOn: null,
};
const reads = vi.hoisted(() => ({
  application: false,
  signed: false,
  details: false,
  documents: [] as unknown[],
  pack: null as string | null,
  file: null as Record<string, unknown> | null,
  items: [] as unknown[],
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: () => ({}) }));
vi.mock("@/lib/vault/link", () => ({
  resolveDocumentLink: async () => ({ linkId: 1, clientId: 7, contactId: 3, opportunityId: 5, business: "Example Plumbing", timeZone: "America/Chicago" }),
  linkView: async () => ({ business: "Example Plumbing", documents: reads.documents, authorizations: [], offers: [] }),
  portalView: async () => ({
    source: "online_application",
    application: { asked: reads.application, signed: reads.signed, answers: { legal_name: "Brightline Plumbing LLC" } },
    details: { asked: reads.details, done: false, onFile: { ssn: false, itin: false, dob: false, ein: false } },
    footer: null,
    heldBoxes: [],
    pack: reads.pack,
    consents: { emailMarketing: { status: "granted", since: "2026-10-30T16:00:00Z" }, texts: null },
    specialist: { name: "Maya Castillo", phone: "+12125550139", email: null, hours: [] },
    logoUrl: null,
    privacyUrl: "https://example.com/privacy",
    file: reads.file,
    items: reads.items,
    signed: [],
  }),
}));

import DocumentLinkPage from "@/app/(public)/d/[token]/page";
import { BusinessBar } from "@/components/booking/business-bar";
import { LinkPage } from "@/components/funding/link-page";

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}
const render = async () => (await DocumentLinkPage({ params: Promise.resolve({ token: "t".repeat(43) }) } as never)) as ReactNode;
const linkPage = async () => find(await render(), LinkPage)?.props;
const empty = async () => (await linkPage())?.empty;
const NEEDED = { requestId: 1, title: "Bank statements", status: "needed", reason: null, plainText: false };

beforeEach(() => {
  reads.application = false;
  reads.signed = false;
  reads.details = false;
  reads.documents = [];
  reads.pack = null;
  reads.file = null;
  reads.items = [];
});

test("a link with no request, no offer, no application step and no identity numbers asks nothing", async () => expect(await empty()).toBe(true));

test("a link that asks only for the application, or only for the identity numbers, is not empty", async () => {
  reads.application = true;
  expect(await empty()).toBe(false);
  reads.application = false;
  reads.details = true;
  expect(await empty()).toBe(false);
});

test("a funding file on a funding pipeline gets the file view, under the business's own bar", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.documents = [NEEDED];
  const tree = await render();
  const props = find(tree, LinkPage)?.props;
  expect(props?.file).toBeTruthy();
  expect(find(tree, BusinessBar)?.props).toMatchObject({ business: "Example Plumbing", phone: "+12125550139", logoUrl: null });
  // a signed application shows the file view too
  reads.application = true;
  reads.signed = true;
  expect((await linkPage())?.file).toBeTruthy();
});

test("an unfinished application keeps today's page (F1-4 rebuilds it)", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.documents = [NEEDED];
  reads.application = true;
  expect((await linkPage())?.file ?? null).toBeNull();
});

test("the empty link stays F1-5a's page, and a file on a pipeline the route does not draw keeps today's page", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  expect(await linkPage()).toMatchObject({ empty: true });
  expect((await linkPage())?.file ?? null).toBeNull();
  reads.documents = [NEEDED];
  reads.file = { ...FILE, pipeline: "sales" };
  expect((await linkPage())?.file ?? null).toBeNull();
});

test("C431: only a funding link asks the funding question and offers Close my file; the privacy link shows on every link", async () => {
  reads.documents = [NEEDED];
  reads.file = FILE;
  reads.pack = "credit-repair";
  expect(await linkPage()).toMatchObject({ preferences: false, canClose: false, privacyUrl: "https://example.com/privacy" });
  expect((await linkPage())?.file ?? null).toBeNull();
  reads.pack = "funding";
  expect(await linkPage()).toMatchObject({ preferences: { emailMarketing: "granted", texts: null }, canClose: true, privacyUrl: "https://example.com/privacy" });
});

test("C431: Close my file only while the deal is open", async () => {
  reads.pack = "funding";
  reads.documents = [NEEDED];
  for (const status of ["won", "lost"]) {
    reads.file = { ...FILE, status };
    expect((await linkPage())?.canClose, status).toBe(false);
  }
  reads.file = null; // the deal is no longer the link contact's
  expect((await linkPage())?.canClose).toBe(false);
});

// fix round 1 (EN696, M2): once funded, no lender decides anything more: a lender's item is neither asked nor counted; Trifecta's stays
test("a funded file asks no lender's item: Still needed and the closing count keep Trifecta's only", async () => {
  const STIP = { requestId: 2, title: "A voided business check", status: "needed", reason: null, plainText: false };
  reads.pack = "funding";
  reads.documents = [NEEDED, STIP];
  reads.items = [
    { requestId: 1, itemKey: "bank_statements", dueOn: null, lender: null, fromLender: false },
    { requestId: 2, itemKey: "voided_check", dueOn: "2026-11-11", lender: "Bayview Revenue Partners", fromLender: true },
  ];
  reads.file = { ...FILE, status: "won", stage: { key: "funded", kind: "won" }, fundedOn: "2026-11-08" };
  const funded = await linkPage();
  expect((funded?.documents as { requestId: number }[]).map((d) => d.requestId)).toEqual([1]);
  expect((funded?.file as { groups: unknown[] }).groups).toEqual([{ title: "We still need", requestIds: [1] }]);
  reads.file = { ...FILE, status: "open", stage: { key: "closing", kind: "open" } }; // still open: the lender's item is asked
  expect(((await linkPage())?.documents as { requestId: number }[]).map((d) => d.requestId)).toEqual([1, 2]);
});

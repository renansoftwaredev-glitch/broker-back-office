import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { INTAKE_WORDS } from "@/lib/funding/intake";
import { textOf } from "../actions/fake-supabase";

// The public page of the online application, /apply/<booking slug> (Task F1-4, funding spec §11.1, §11.4, §11.5, §17.4, §20; EN662, C417,
// EN673 (5)): the intro and step 1 with one submit and no Save and finish later; "Check your email" for every submit, the same words
// whatever happened; too many tries; a page that is not a funding client's is the 404. The intake reads are lane 1's, stood in for here: the
// page reads nothing else (no service-role client, tests/unit/admin-client-guard.test.ts).
const reads = vi.hoisted(() => ({ page: true as boolean, footer: "Trifecta Funding LLC · 1 Main St, Chicago, IL 60601 · (312) 555-0100" as string | null }));
vi.mock("@/lib/funding/intake-server", () => ({
  intakePage: async () =>
    reads.page
      ? {
          business: "Trifecta Funding",
          summary: { lenders: 0, minMonths: null, maxMinMonths: null, minMonthlyRevenueCents: null, minScore: null, minMaxPositions: null, excludedStates: [], excludedIndustries: [] },
          footer: reads.footer,
        }
      : null,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh: () => {}, replace: () => {} }),
}));

import ApplyPage from "@/app/(public)/apply/[client]/page";

const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup((await ApplyPage({ params: Promise.resolve({ client: "trifecta-funding" }), searchParams: Promise.resolve(query) } as never)) as ReactNode);

beforeEach(() => {
  reads.page = true;
  reads.footer = "Trifecta Funding LLC · 1 Main St, Chicago, IL 60601 · (312) 555-0100";
});

test("the intro in §20's words, then step 1 About you: one form that posts to the send route, with its fields and the two optional boxes", async () => {
  const html = await render();
  const text = textOf(html);
  expect(html).toMatch(/<h1[^>]*>Apply for business funding<\/h1>/);
  expect(text).toContain(
    "One application for the lenders that fit your business. We chase the paperwork with them. You see every offer side by side, with what it costs, before you choose. Use it to grow, cover a gap or buy equipment.",
  );
  expect(html.match(/<form/g)).toHaveLength(1);
  expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/apply\/trifecta-funding\/send"|<form[^>]*action="\/apply\/trifecta-funding\/send"[^>]*method="post"/);
  for (const name of ["first_name", "last_name", "email", "phone", "ownership_percent", "texts", "marketing", "trap"]) expect(html, name).toContain(`name="${name}"`);
  for (const words of [INTAKE_WORDS.callLine, INTAKE_WORDS.texts, INTAKE_WORDS.marketing]) expect(text, words).toContain(words);
  // the optional boxes start unticked (§10: consent is asked, never assumed)
  for (const name of ["texts", "marketing"]) expect(html).not.toMatch(new RegExp(`<input[^>]*name="${name}"[^>]*checked`));
  // C417: one submit, and no Save and finish later on step 1
  expect(html.match(/type="submit"/g)).toHaveLength(1);
  expect(text).not.toContain("Save and finish later");
  // the side route: About you is the current step, Step 1 of 5 on a phone
  expect(html).toMatch(/aria-current="step"[^>]*>(?:(?!<\/li>)[\s\S])*About you/);
  expect(text).toContain("Step 1 of 5");
  expect(claimProblems(text)).toEqual([]);
});

test("the honeypot is hidden from people and assistive tech, and out of the tab order", async () => {
  const html = await render();
  const trap = html.match(/<div aria-hidden="true"[^>]*>(?:(?!<\/div>)[\s\S])*name="trap"(?:(?!<\/div>)[\s\S])*<\/div>/)?.[0] ?? "";
  expect(trap).toContain('tabindex="-1"');
  expect(trap.toLowerCase()).toContain('autocomplete="off"'); // React writes it autoComplete
});

test("the page's UTM values go with the form, each cut to 100 characters, and never anything else from the query", async () => {
  const html = await render({ utm_source: "google", utm_medium: "cpc", utm_campaign: "x".repeat(150), email: "someone@example.com" });
  expect(html).toMatch(/name="utm_source"[^>]*value="google"|value="google"[^>]*name="utm_source"/);
  expect(html).toMatch(/name="utm_medium"[^>]*value="cpc"|value="cpc"[^>]*name="utm_medium"/);
  expect(html).toContain(`value="${"x".repeat(100)}"`);
  expect(html).not.toContain("someone@example.com");
});

// fix round 1 (EN707, review M1): a tracking value the step's own schema refuses (it looks like a card or an SSN) is dropped, so it can never
// hold the form back with no field to mark
test("a UTM value that looks like a card or an SSN is dropped; the others go with the form", async () => {
  const html = await render({ utm_source: "google", utm_medium: "123-45-6789", utm_campaign: "4111111111111111" });
  expect(html).toMatch(/name="utm_source"[^>]*value="google"|value="google"[^>]*name="utm_source"/);
  expect(html).not.toContain("123-45-6789");
  expect(html).not.toContain("4111111111111111");
  expect(html).toMatch(/name="utm_campaign"[^>]*value=""|value=""[^>]*name="utm_campaign"/);
});

test("EN662, EN673 (5): after any submit the page says only Check your email, in the spec's words, with no form and no link onward", async () => {
  const html = await render({ sent: "1" });
  const text = textOf(html);
  expect(html).toMatch(/<h2[^>]*>Check your email<\/h2>/);
  expect(text).toContain("If we can continue your application, a link is on its way. It can take a few minutes, and it may land in spam.");
  expect(html).not.toContain("<form");
  expect(html).not.toContain("/d/");
});

test("§11.5: past the limit, too many tries and the number to call, which is the footer's; with no footer, try again later", async () => {
  const text = textOf(await render({ busy: "1" }));
  expect(text).toContain("Too many tries. Please try again in an hour, or call us at the number below.");
  expect(text).toContain("(312) 555-0100");
  reads.footer = null;
  const none = textOf(await render({ busy: "1" }));
  expect(none).toContain("Too many tries. Please try again in an hour.");
  expect(none).not.toContain("call us");
  expect(none).not.toContain("Check your email");
});

test("a page that is not a funding client's is the 404", async () => {
  reads.page = false;
  await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
});

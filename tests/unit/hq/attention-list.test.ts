import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AttentionList } from "@/components/attention-list";
import type { AttentionItem } from "@/lib/hq/attention";

const item = (n: number): AttentionItem => ({
  key: `k${n}`,
  kind: "no_leads",
  tone: "warning",
  who: `Client ${n}`,
  title: "No new leads",
  sentence: "No new lead in the last 60 days.",
  action: { label: "Open client", href: `/clients/${n}` },
});

// Task 98-1 fix I-3: HQ shows the first six lines; the rest wait behind a native "Show N more", and the heading counts them all.
test("Needs you shows its first lines and keeps the rest behind Show N more", () => {
  const html = renderToStaticMarkup(createElement(AttentionList, { id: "needs", title: "Needs you", items: [1, 2, 3, 4, 5, 6, 7, 8].map(item), empty: "Nothing.", limit: 6 }));
  const [shown, folded] = html.split("<details");
  expect(shown!.match(/<li /g)).toHaveLength(6);
  expect(folded!.match(/<li /g)).toHaveLength(2);
  expect(folded).toContain("Show 2 more");
  expect(html).toMatch(/Needs you<span[^>]*>8<\/span>/);
  // within the limit: no disclosure at all
  expect(renderToStaticMarkup(createElement(AttentionList, { id: "needs", title: "Needs you", items: [1, 2].map(item), empty: "Nothing.", limit: 6 }))).not.toContain("<details");
});

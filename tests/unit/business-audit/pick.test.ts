import { expect, test } from "vitest";
import { parsePage } from "@/lib/business-audit/parse";
import { pickPages } from "@/lib/business-audit/pick";

const home = (links: string[]) => parsePage("https://lumen.example/", links.map((href, i) => `<a href="${href}">Link ${i}</a>`).join(""));

test("pickPages keeps same-site pages, ranks booking and pricing first, drops queries and PDFs, and stops at 15", () => {
  const page = home([
    "/about", "/contact", "https://other.example/book", "/menu.pdf", "/gallery?page=2", "/blog/post-1", "/pricing", "/book-online",
    "https://www.lumen.example/team", "mailto:x@lumen.example", "/about#team", "/IMAGES/logo.PNG",
  ]);
  const picked = pickPages(page, ["https://lumen.example/services", "https://lumen.example/faq", "https://lumen.example/feed.xml"]);
  expect(picked).toEqual([
    "https://lumen.example/", // the home page first
    "https://lumen.example/book-online",
    "https://lumen.example/pricing",
    "https://lumen.example/services",
    "https://lumen.example/about",
    "https://www.lumen.example/team",
    "https://lumen.example/contact",
    "https://lumen.example/faq",
    "https://lumen.example/blog/post-1",
  ]);
  const many = home(Array.from({ length: 40 }, (_, i) => `/page-${i}`));
  expect(pickPages(many, [])).toHaveLength(15);
  expect(pickPages(many, [], 3)).toEqual(["https://lumen.example/", "https://lumen.example/page-0", "https://lumen.example/page-1"]);
});

test("a link's words count as well as its address", () => {
  const page = parsePage("https://lumen.example/", `<a href="/x1">Our story</a><a href="/x2">Schedule an appointment</a>`);
  expect(pickPages(page, [])).toEqual(["https://lumen.example/", "https://lumen.example/x2", "https://lumen.example/x1"]);
});

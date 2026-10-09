import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import PublicError from "@/app/(public)/error";

// A failed proposal load on /p/<token> lands here: plain words, one h1, and nothing from the link or the error.
const TOKEN = "Trifecta_proposal-link_fixture_token_000042";
const error = Object.assign(new Error(`could not load /p/${TOKEN}: permission denied for table proposals`), { digest: "1234567890" });
const markup = renderToStaticMarkup(createElement(PublicError, { error, retry: () => {} }));

test("the public error page says what happened in plain words, with one h1 and a way to try again", () => {
  expect(markup.match(/<h1/g)).toHaveLength(1);
  expect(markup).toContain(">This proposal could not be loaded</h1>");
  expect(markup).toContain("Try again in a minute. If it keeps failing, ask the person who sent it.");
  expect(markup).toMatch(/<button type="button"[^>]*>Try again<\/button>/);
});

test("it never shows the token, the error message or its digest", () => {
  for (const text of [TOKEN, "/p/", "permission denied", "1234567890"]) expect(markup, text).not.toContain(text);
});

test("it stays in the light theme: no dark variants, inside the public layout's light wrapper", () => {
  const source = readFileSync("src/app/(public)/error.tsx", "utf8");
  expect(source).not.toMatch(/dark:|useParams|usePathname/);
  expect(readFileSync("src/app/(public)/layout.tsx", "utf8")).toMatch(/data-proposal className="light /);
});

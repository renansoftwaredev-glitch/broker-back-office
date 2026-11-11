import { isValidElement, type ReactElement, type ReactNode } from "react";
import { expect, test, vi } from "vitest";

// Task QF-4 (QA-2 P9): the root layout reads no cookie. The dark class comes from a small inline script in <head>, with the request's nonce
// (the proxy's policy refuses an inline script without it), which reads the `theme` cookie before the first paint.
const request = vi.hoisted(() => ({ nonce: "abc123==" as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => {
    throw new Error("the root layout must not read cookies");
  },
  headers: async () => new Headers(request.nonce ? { "x-nonce": request.nonce } : {}),
}));
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "font-x" });
  return { Geist: font, Geist_Mono: font, Petrona: font };
});

import RootLayout from "@/app/layout";

function find(node: ReactNode, type: string): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}

// Runs the script's text against a stand-in document with the given cookie header; true when it set the dark class.
function runs(script: string, cookie: string): boolean {
  const classes = new Set<string>();
  const document = { cookie, documentElement: { classList: { add: (c: string) => classes.add(c) } } };
  new Function("document", script)(document);
  return classes.has("dark");
}

test("the root layout reads no cookie; the theme script carries the nonce and sets the dark class from the cookie only for exactly dark", async () => {
  const tree = await RootLayout({ children: "page" } as never);
  const html = find(tree, "html")!;
  expect(html.props.className).not.toMatch(/\bdark\b/);
  expect(html.props.suppressHydrationWarning).toBe(true); // the script changes the class before React hydrates
  const script = find(find(tree, "head")!.props.children as ReactNode, "script")!;
  expect(script.props.nonce).toBe("abc123==");
  const text = (script.props.dangerouslySetInnerHTML as { __html: string }).__html;
  expect(runs(text, "theme=dark")).toBe(true);
  expect(runs(text, "a=1; theme=dark; b=2")).toBe(true);
  for (const cookie of ["", "theme=light", "xtheme=dark", "theme=darker", 'theme="><script>x</script>']) expect(runs(text, cookie), cookie).toBe(false);
});

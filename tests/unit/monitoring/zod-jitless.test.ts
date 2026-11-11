import { expect, test, vi } from "vitest";

// Task QF-4 (QA-2 SC10): some pages' forms still bring zod to the browser. Its first object schema checks whether eval works with a caught
// `new Function("")`; the page's policy refuses eval and Firefox logs that refusal on every such page. zod's jitless setting skips the
// check. zod keeps its settings on a global it makes when it loads, so the browser's first script (instrumentation-client.ts) makes it first,
// jitless; this pins that zod reads that same global (a zod upgrade that moves it fails here).
test("the browser's first script makes zod jitless before zod loads, and zod's first schema then never tries eval", async () => {
  vi.resetModules();
  vi.stubGlobal("window", { addEventListener: () => {} });
  const made = vi.spyOn(globalThis, "Function");
  try {
    await import("@/instrumentation-client");
    const { z } = await import("zod");
    expect(z.config().jitless).toBe(true);
    z.object({ a: z.string() }).parse({ a: "x" });
    expect(made).not.toHaveBeenCalled();
  } finally {
    made.mockRestore();
    vi.unstubAllGlobals();
  }
});

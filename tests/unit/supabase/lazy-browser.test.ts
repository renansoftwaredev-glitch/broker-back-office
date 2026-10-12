import { afterEach, expect, test, vi } from "vitest";

// RO12: sign out, step-up and vault upload download the Supabase browser client on click. The components need a browser to click, so
// the shared loader is tested here: it hands over the factory, or null when the download fails, and the components then show
// OFFLINE_MESSAGE and re-enable their buttons.
afterEach(() => {
  vi.doUnmock("@/lib/supabase/browser");
  vi.resetModules();
});

test("the factory once the client downloads", async () => {
  const factory = () => ({});
  vi.doMock("@/lib/supabase/browser", () => ({ createBrowserSupabase: factory }));
  const { loadBrowserSupabase } = await import("@/lib/supabase/lazy-browser");
  expect(await loadBrowserSupabase()).toBe(factory);
});

test("null, never a thrown error, when the download fails", async () => {
  vi.doMock("@/lib/supabase/browser", () => {
    throw new TypeError("Failed to fetch dynamically imported module");
  });
  const { loadBrowserSupabase, OFFLINE_MESSAGE } = await import("@/lib/supabase/lazy-browser");
  expect(await loadBrowserSupabase()).toBeNull();
  expect(OFFLINE_MESSAGE).toBe("Could not reach the server. Check your connection and try again.");
});

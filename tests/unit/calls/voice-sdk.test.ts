import { afterEach, expect, test, vi } from "vitest";

// Task R4b-2: the dialer's SDK is loaded on demand (a call starts or the browser registers), never with the page. The e2e run puts a
// stand-in on the window (tests/e2e/voice-shim.ts); a production build never uses one, as the other mocks are refused in production.
class RealDevice {}
class ShimDevice {}
vi.mock("@twilio/voice-sdk", () => ({ Device: RealDevice }));

afterEach(() => {
  vi.unstubAllEnvs();
  delete (globalThis as { __voiceShim?: unknown }).__voiceShim;
});

test("outside production, the e2e stand-in is used when the page has one; else the SDK", async () => {
  const { loadDevice } = await import("@/lib/calls/voice-sdk");
  expect(await loadDevice()).toBe(RealDevice);
  (globalThis as { __voiceShim?: unknown }).__voiceShim = { Device: ShimDevice };
  expect(await loadDevice()).toBe(ShimDevice);
});

test("production never uses a stand-in, even one on the page", async () => {
  vi.stubEnv("NODE_ENV", "production");
  (globalThis as { __voiceShim?: unknown }).__voiceShim = { Device: ShimDevice };
  const { loadDevice } = await import("@/lib/calls/voice-sdk");
  expect(await loadDevice()).toBe(RealDevice);
});

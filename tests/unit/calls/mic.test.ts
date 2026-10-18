import { afterEach, expect, test, vi } from "vitest";
import { micProblem } from "@/lib/calls/mic";
import { MY_CALLS_WORDS } from "@/lib/calls/words";

// Task R4b-2: before a call in this browser (and when My calls turns it on), the microphone is asked for once and let go at once. A
// refusal says in words how to allow it; no microphone says so; either way the Call button then offers My phone.
const media = (getUserMedia: () => Promise<unknown>) => vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
afterEach(() => vi.unstubAllGlobals());

test("a microphone the browser gives is let go at once, and nothing is said", async () => {
  const stop = vi.fn();
  media(async () => ({ getTracks: () => [{ stop }, { stop }] }));
  expect(await micProblem()).toBeNull();
  expect(stop).toHaveBeenCalledTimes(2);
});

test("a refused microphone says how to allow it; none found, or no way to ask, says so", async () => {
  media(async () => Promise.reject(new DOMException("denied", "NotAllowedError")));
  expect(await micProblem()).toBe(MY_CALLS_WORDS.micBlocked);
  media(async () => Promise.reject(new DOMException("none", "NotFoundError")));
  expect(await micProblem()).toBe(MY_CALLS_WORDS.micMissing);
  vi.stubGlobal("navigator", {}); // not a secure page, or an old browser
  expect(await micProblem()).toBe(MY_CALLS_WORDS.micMissing);
});

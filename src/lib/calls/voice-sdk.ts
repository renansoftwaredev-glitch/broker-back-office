// Calls in the browser (Task R4b-2): the dialer's SDK (@twilio/voice-sdk), loaded with a dynamic import only when a call starts or the
// browser registers for calls in, so pages without calls never load it. The e2e run puts a stand-in on the window instead
// (tests/e2e/voice-shim.ts); a production build drops that branch (NODE_ENV is fixed at build time), so production never uses one.
import type { Device } from "@twilio/voice-sdk";

export type DeviceClass = typeof Device;

export async function loadDevice(): Promise<DeviceClass> {
  if (process.env.NODE_ENV !== "production") {
    const shim = (globalThis as { __voiceShim?: { Device: DeviceClass } }).__voiceShim;
    if (shim) return shim.Device;
  }
  return (await import("@twilio/voice-sdk")).Device;
}

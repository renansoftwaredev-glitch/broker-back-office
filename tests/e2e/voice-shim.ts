import type { BrowserContext } from "@playwright/test";

// Task R4b-2: a stand-in for the dialer's SDK (@twilio/voice-sdk), test-only. It is put on the page as window.__voiceShim before the app
// loads; src/lib/calls/voice-sdk.ts uses it outside production only (a production build never does). It records what the app asks of it
// in window.__voice.log, and window.__voice.ring() plays a call in on the registered Device, as Twilio would. Its microphone answers
// `mic`: a silent stream, or a refusal (NotAllowedError), so the browser's own prompt never shows.
export type VoiceLog = {
  tokens: string[];
  registered: number;
  destroyed: number;
  connects: Record<string, string>[];
  calls: { accepted: boolean; rejected: boolean; ignored: boolean; ended: boolean; muted: boolean; digits: string }[];
};

export async function installVoiceShim(context: BrowserContext, mic: "ok" | "denied" = "ok") {
  await context.addInitScript((micAnswer: "ok" | "denied") => {
    type Listener = (...args: unknown[]) => void;
    class Emitter {
      private listeners = new Map<string, Listener[]>();
      on(event: string, listener: Listener) {
        this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
        return this;
      }
      off(event: string, listener: Listener) {
        this.listeners.set(event, (this.listeners.get(event) ?? []).filter((l) => l !== listener));
        return this;
      }
      removeListener(event: string, listener: Listener) {
        return this.off(event, listener);
      }
      emit(event: string, ...args: unknown[]) {
        for (const listener of this.listeners.get(event) ?? []) listener(...args);
      }
    }
    const log = { tokens: [] as string[], registered: 0, destroyed: 0, connects: [] as Record<string, string>[], calls: [] as FakeCall[] };
    class FakeCall extends Emitter {
      parameters: Record<string, string>;
      customParameters: Map<string, string>;
      accepted = false;
      rejected = false;
      ignored = false;
      ended = false;
      muted = false;
      digits = "";
      constructor(parameters: Record<string, string>, custom: Record<string, string>) {
        super();
        this.parameters = parameters;
        this.customParameters = new Map(Object.entries(custom));
      }
      accept() {
        this.accepted = true;
        this.emit("accept", this);
      }
      reject() {
        this.rejected = true;
        this.emit("reject");
      }
      ignore() {
        this.ignored = true;
      }
      disconnect() {
        this.ended = true;
        this.emit("disconnect", this);
      }
      mute(shouldMute = true) {
        this.muted = shouldMute;
        this.emit("mute", shouldMute, this);
      }
      isMuted() {
        return this.muted;
      }
      sendDigits(digits: string) {
        this.digits += digits;
      }
      status() {
        return this.ended || this.rejected ? "closed" : this.accepted ? "open" : "pending";
      }
      // a Twilio error on this call (the SDK's TwilioError has a code); `close` ends it as the SDK does for one that ends the call
      fail(code: number, close = false) {
        if (close) this.ended = true;
        this.emit("error", { code, message: "a test error" });
      }
      toJSON() {
        return { accepted: this.accepted, rejected: this.rejected, ignored: this.ignored, ended: this.ended, muted: this.muted, digits: this.digits };
      }
    }
    const devices: FakeDevice[] = [];
    class FakeDevice extends Emitter {
      live = true;
      isRegistered = false;
      constructor(token: string) {
        super();
        log.tokens.push(token);
        devices.push(this);
      }
      async register() {
        this.isRegistered = true;
        log.registered += 1;
        this.emit("registered");
      }
      async unregister() {
        this.isRegistered = false;
      }
      destroy() {
        this.live = false;
        this.isRegistered = false;
        log.destroyed += 1;
      }
      updateToken(token: string) {
        log.tokens.push(token);
      }
      async connect({ params }: { params: Record<string, string> }) {
        log.connects.push(params);
        const call = new FakeCall({}, params);
        log.calls.push(call);
        return call;
      }
    }
    const w = window as unknown as Record<string, unknown>;
    w.__voiceShim = { Device: FakeDevice };
    w.__voice = {
      log,
      // the newest call the app made or took, as the SDK would act on it
      last: () => log.calls[log.calls.length - 1],
      // a call in on the registered Device (Twilio's <Client> leg): From the caller, the contact as a <Parameter>
      ring(from: string, contact: string | null, callSid: string) {
        const device = devices.filter((d) => d.live && d.isRegistered).pop();
        if (!device) return false;
        const call = new FakeCall({ From: from, CallSid: callSid, To: "client:me" }, contact ? { contact } : {});
        log.calls.push(call);
        device.emit("incoming", call);
        return true;
      },
    };
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = async () => {
        // window.__voice.micDelay: how long the microphone check takes, in ms (a permission prompt the person has not answered yet)
        await new Promise((done) => setTimeout(done, (w.__voice as { micDelay?: number }).micDelay ?? 0));
        if (micAnswer === "denied") throw new DOMException("Permission denied", "NotAllowedError");
        return new MediaStream();
      };
    }
  }, mic);
}

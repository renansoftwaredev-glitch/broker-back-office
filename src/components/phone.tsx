"use client";

import type { Call, Device } from "@twilio/voice-sdk";
import { Grid3x3, Mic, MicOff, PhoneOff } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";
import { browserCallFailed, type IncomingCaller, incomingCaller, voiceToken } from "@/lib/actions/calls";
import { micProblem } from "@/lib/calls/mic";
import { loadDevice } from "@/lib/calls/voice-sdk";
import { MY_CALLS_WORDS } from "@/lib/calls/words";

// Calls in this browser (Task R4b-2), held by the client's layout so a call survives moving between the client's pages. For a person who
// takes calls in the browser (Browser or Both) on a client that can call, the Device registers when the client opens: its token comes from
// voiceToken and is renewed before it ends (tokenWillExpire), and it is destroyed (unregistered) when the person leaves the client's pages
// or signs out. A call in shows a pop-up (an alertdialog, focus on Answer) with the caller, their contact card and open deal; answering in
// one tab stops the ring in the person's other tabs; Decline (and Escape) ignore the call, so only this ring stops (Ruling EN315). A call, in
// or out, shows the dialer: who, a timer that is not announced, Mute, Keypad and Hang up, and that leaving the client's pages ends the call
// (fix round 1, M-2). The SDK is loaded only then (loadDevice). The token stays in memory; it never goes into an address, storage or a log.
type Connect = { callId: number; key: string; label: string; onEnd?: () => void };
type PhoneApi = { available: boolean; connect: (call: Connect) => Promise<string | null> };
const PhoneContext = createContext<PhoneApi>({ available: false, connect: async () => MY_CALLS_WORDS.browserFailed });
/** The Call button's way to call in this browser; `available` is false outside a client's pages. */
export const usePhone = () => useContext(PhoneContext);

// (312) 555-0111 for a US or Canada number, else as Twilio gives it: no phone library on every client page
const spoken = (e164: string) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

type Live = { call: Call; label: string; since: number | null; muted: boolean };
type Ringing = { call: Call; from: string; contactId: number | null; card: IncomingCaller | null; problem: string; checking: boolean };
// The SDK's microphone errors (UserMediaErrors in @twilio/voice-sdk's errors): permission denied, and none could be had
const MIC_ERRORS: Record<number, string> = { 31401: MY_CALLS_WORDS.micBlocked, 31402: MY_CALLS_WORDS.micMissing };

export function PhoneProvider({ clientId, register, children }: { clientId: number; register: boolean; children: ReactNode }) {
  const device = useRef<Device | null>(null);
  const making = useRef<Promise<Device> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const ringingNow = useRef<Ringing | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [ringing, setRinging] = useState<Ringing | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    ringingNow.current = ringing;
  }, [ringing]);

  // a call in, out, or answered: the dialer follows it until it ends
  const follow = useCallback((call: Call, label: string, since: number | null, onEnd?: (accepted: boolean) => void) => {
    let accepted = since !== null;
    setLive({ call, label, since, muted: false });
    call.on("accept", () => {
      accepted = true;
      setLive((l) => (l?.call === call ? { ...l, since: l.since ?? Date.now() } : l));
    });
    call.on("mute", (muted: boolean) => setLive((l) => (l?.call === call ? { ...l, muted } : l)));
    let over = false;
    const end = (words = "Call ended.") => {
      if (over) return;
      over = true;
      setLive((l) => (l?.call === call ? null : l));
      setSaid(words);
      onEnd?.(accepted);
    };
    for (const event of ["disconnect", "cancel", "reject"]) call.on(event, () => end());
    // not every error ends a call (fix round 1, N-1): the dialer stays, with Hang up, unless the call is closed; a microphone error says why
    call.on("error", (error: { code?: number } | undefined) => {
      const mic = MIC_ERRORS[error?.code ?? 0];
      if (call.status() === "closed") end(mic ?? "Call ended.");
      else if (mic) setSaid(mic);
    });
  }, []);

  const incoming = useCallback(
    (call: Call) => {
      const from = call.parameters.From ?? "";
      const contactId = Number(call.customParameters.get("contact")) || null;
      const gone = () => setRinging((r) => (r?.call === call ? null : r));
      for (const event of ["cancel", "disconnect", "reject", "error"]) call.on(event, gone);
      setRinging({ call, from, contactId, card: null, problem: "", checking: false });
      setSaid(`Incoming call from ${spoken(from) || "an unknown number"}.`);
      if (contactId) {
        void incomingCaller({ clientId, contactId })
          .then((card) => card.ok && setRinging((r) => (r?.call === call ? { ...r, card: card.data } : r)))
          .catch(() => undefined); // the pop-up keeps the number
      }
    },
    [clientId],
  );

  // the one Device for this client, made on first need; the token is asked for again before it ends
  const ensure = useCallback((): Promise<Device> => {
    if (device.current) return Promise.resolve(device.current);
    const token = async () => {
      const answer = await voiceToken({ clientId });
      if (!answer.ok) throw new Error(answer.error);
      return answer.data.token;
    };
    making.current ??= (async () => {
      const [first, DeviceClass] = await Promise.all([token(), loadDevice()]);
      const made = new DeviceClass(first, { closeProtection: true });
      made.on("tokenWillExpire", () => void token().then((next) => made.updateToken(next), () => undefined));
      made.on("incoming", incoming);
      device.current = made;
      return made;
    })().finally(() => {
      making.current = null;
    });
    return making.current;
  }, [clientId, incoming]);

  useEffect(() => {
    let left = false;
    if (register) {
      // a Device still being made when this effect is left goes to the next one (React runs effects twice in development); it opens
      // nothing until it registers or calls
      ensure()
        .then((made) => (left ? undefined : made.register()))
        .catch(() => undefined); // not registered: calls in do not ring here; Call still tries and says why
    }
    return () => {
      left = true;
      device.current?.destroy(); // unregisters: leaving the client's pages, or signing out
      device.current = null;
    };
  }, [register, ensure]);

  // answering in one tab stops the ring in the person's other tabs on this client
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const tabs = new BroadcastChannel(`calls-in-${clientId}`);
    tabs.onmessage = (message: MessageEvent<string>) => {
      const r = ringingNow.current;
      if (r && r.call.parameters.CallSid === message.data) {
        r.call.ignore();
        setRinging(null);
      }
    };
    channel.current = tabs;
    return () => {
      tabs.close();
      channel.current = null;
    };
  }, [clientId]);

  const connect = useCallback(
    async ({ callId, key, label, onEnd }: Connect) => {
      // the call row exists: whatever stops the browser before Twilio connects it closes it, so it never reads "starting"
      const failed = () => browserCallFailed({ callId }).catch(() => undefined);
      try {
        const made = await ensure();
        const call = await made.connect({ params: { call: String(callId), k: key } });
        // the Call button's own line says "Calling …" (one region speaks, M-4), and is cleared when the call ends
        follow(call, label, null, (accepted) => {
          if (!accepted) void failed();
          onEnd?.();
        });
        return null;
      } catch {
        await failed(); // closed before "Call from my phone" shows (fix round 1, N-7)
        return MY_CALLS_WORDS.browserFailed;
      }
    },
    [ensure, follow],
  );

  async function answer() {
    const r = ringing;
    if (!r || r.checking) return; // Answer waits while the microphone is checked (re-review N-11)
    setRinging((now) => (now?.call === r.call ? { ...now, checking: true } : now));
    // a blocked or missing microphone is said in the pop-up, and the call keeps ringing for the others (fix round 1, N-2)
    const mic = await micProblem();
    if (mic) return setRinging((now) => (now?.call === r.call ? { ...now, problem: mic, checking: false } : now));
    if (ringingNow.current?.call !== r.call) return; // it stopped ringing meanwhile
    r.call.accept();
    channel.current?.postMessage(r.call.parameters.CallSid);
    setRinging(null);
    follow(r.call, r.card?.name ?? (spoken(r.from) || "Unknown caller"), Date.now());
  }
  // Ruling EN315: ignore, never reject, so colleagues and forward numbers keep ringing (whether one reject ends the whole Dial is not
  // documented)
  function decline() {
    if (!ringing) return;
    ringing.call.ignore();
    channel.current?.postMessage(ringing.call.parameters.CallSid); // the person's other tabs stop ringing too (re-review N-10)
    setRinging(null);
    setSaid(MY_CALLS_WORDS.declined);
  }

  return (
    <PhoneContext.Provider value={{ available: register, connect }}>
      {children}
      {/* only where calls can ring here: in the page before the first words, so they are announced (R4b-1 review N-5) */}
      {register && (
        <p role="status" className="sr-only">
          {said}
        </p>
      )}
      {ringing && <IncomingCall ringing={ringing} clientId={clientId} onAnswer={() => void answer()} onDecline={decline} />}
      {live && <Dialer live={live} />}
    </PhoneContext.Provider>
  );
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The call in progress: who, its time (role timer: never announced), Mute or Unmute, the Keypad (DTMF) and Hang up. Its height is measured
 *  into --dialer-h, so the page makes room for it and focus scrolls clear of it (fix round 1, M-7; globals.css). */
function Dialer({ live }: { live: Live }) {
  const [pad, setPad] = useState(false);
  const [now, setNow] = useState(0);
  const padId = useId();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty("--dialer-h", `${el.offsetHeight}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--dialer-h");
    };
  }, []);
  useEffect(() => {
    if (live.since === null) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [live.since]);
  const seconds = live.since === null || now === 0 ? 0 : Math.max(0, Math.floor((now - live.since) / 1000));
  return (
    <section
      ref={box}
      data-dialer
      aria-label="Call in this browser"
      className="fixed inset-x-4 bottom-4 z-40 max-h-[calc(100dvh-6rem)] max-md:[html:has([data-pinned-bar])_&]:bottom-[4.5rem] overflow-y-auto rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg sm:left-auto sm:w-80"
    >
      <p className="font-medium break-words">{live.label}</p>
      <p className="text-xs text-muted-foreground">
        {live.since === null ? "Calling…" : "On the call"} <span role="timer">{clock(seconds)}</span>
      </p>
      <p className="text-xs text-muted-foreground">{MY_CALLS_WORDS.leaveEnds}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => live.call.mute(!live.muted)}>
          {live.muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
          {live.muted ? "Unmute" : "Mute"}
        </Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={pad} aria-controls={padId} onClick={() => setPad(!pad)}>
          <Grid3x3 aria-hidden="true" />
          Keypad
        </Button>
        <Button type="button" size="sm" variant="destructive" onClick={() => live.call.disconnect()}>
          <PhoneOff aria-hidden="true" />
          Hang up
        </Button>
      </div>
      {pad && (
        <div id={padId} role="group" aria-label="Keypad" className="mt-3 grid grid-cols-3 gap-2">
          {DIGITS.map((digit) => (
            <Button key={digit} type="button" size="sm" variant="outline" onClick={() => live.call.sendDigits(digit)}>
              {digit}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

/** A call in: a modal alertdialog (focus trapped, on Answer; Escape declines; focus goes back where it was) with the caller's card. */
function IncomingCall({ ringing, clientId, onAnswer, onDecline }: { ringing: Ringing; clientId: number; onAnswer: () => void; onDecline: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const open = dialog.current;
    open?.showModal();
    answer.current?.focus();
    return () => {
      if (open?.open) open.close();
      if (before?.isConnected) before.focus();
    };
  }, []);
  const card = ringing.card;
  const number = spoken(card?.phone ?? ringing.from) || "Unknown number";
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        event.preventDefault();
        onDecline();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      <h2 id={titleId} className="section-title">
        Incoming call
      </h2>
      <div id={bodyId} className="mt-2 flex flex-col gap-1">
        <p className="text-lg font-semibold break-words">{card?.name ?? number}</p>
        {card?.name && <p className="text-sm">{number}</p>}
        {card && <p className="text-sm text-muted-foreground">{card.deal ? `Open deal: ${card.deal.name}${card.deal.stage ? `, ${card.deal.stage}` : ""}` : "No open deal."}</p>}
      </div>
      {ringing.problem && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {ringing.problem}
        </p>
      )}
      {card && (
        <p className="mt-2 text-sm">
          <AppLink href={`/clients/${clientId}/contacts/${card.contactId}`}>Open contact</AppLink>
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDecline}>
          Decline
        </Button>
        <Button ref={answer} type="button" onClick={onAnswer} aria-disabled={ringing.checking}>
          Answer
        </Button>
      </div>
    </dialog>
  );
}

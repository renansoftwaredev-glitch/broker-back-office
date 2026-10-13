"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setDnd } from "@/lib/actions/dnd";
import { confirmOffWords, type DndChannel, type DndSwitch } from "@/lib/contacts/dnd";

type Pending = { channels: DndChannel[]; words: string; from: string };

// The contact page's "Do not disturb" card (engine Task 28b): one switch for all channels and one each for texts, email and calls, each
// saying where it came from. One click turns a channel on or off; turning off a switch the contact set by opting out asks first, in plain
// words (EN128). Native checkboxes with the switch role, labels in words, the outcome in a live region.
export function ContactDnd({ contactId, switches, textsBlocked }: { contactId: number; switches: DndSwitch[]; textsBlocked: string | null }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  // the switches flipped here, until the page's data catches up (new switches from the server end them)
  const [shown, setShown] = useState<{ of: DndSwitch[]; on: Partial<Record<DndChannel, boolean>> }>({ of: switches, on: {} });
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pending) confirmRef.current?.focus();
  }, [pending]);

  const flipped = shown.of === switches ? shown.on : {};
  const on = (s: DndSwitch) => flipped[s.channel] ?? s.on;
  const allOn = switches.every(on);

  async function change(channels: DndChannel[], value: boolean, from: string) {
    if (pending) {
      setPending(null);
      document.getElementById(from)?.focus(); // the question's buttons go away: focus goes back to the switch
    }
    setShown({ of: switches, on: { ...flipped, ...Object.fromEntries(channels.map((c) => [c, value])) } });
    const done = await submit(() => setDnd(contactId, channels, value));
    if (done === null) return setShown({ of: switches, on: {} });
    const names = channels.length === switches.length ? "all channels" : switches.filter((s) => channels.includes(s.channel)).map((s) => s.label.toLowerCase()).join(" and ");
    setStatus(`Do not disturb is ${value ? "on" : "off"} for ${names}.`);
    router.refresh();
  }

  function flip(channels: DndChannel[], value: boolean, from: string) {
    if (busy) return; // one change at a time; the switch keeps its focus (a disabled one would drop it)
    const words = value ? null : confirmOffWords(switches.filter((s) => channels.includes(s.channel)));
    if (words) return setPending({ channels, words, from });
    void change(channels, value, from);
  }

  function cancel() {
    const from = pending?.from;
    setPending(null);
    if (from) document.getElementById(from)?.focus();
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event: FormEvent) => event.preventDefault()} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-3" aria-busy={busy}>
        <legend className="sr-only">Do not disturb</legend>
        <Toggle id="dnd-all" label="All channels" checked={allOn} onChange={(value) => flip(switches.map((s) => s.channel), value, "dnd-all")} />
        {switches.map((s) => (
          <Toggle key={s.channel} id={`dnd-${s.channel}`} label={s.label} checked={on(s)} from={s.from} onChange={(value) => flip([s.channel], value, `dnd-${s.channel}`)} />
        ))}
      </fieldset>
      {pending && (
        <div
          ref={confirmRef}
          tabIndex={-1}
          role="group"
          aria-labelledby="dnd-confirm-words"
          onKeyDown={(event) => event.key === "Escape" && cancel()}
          className="flex flex-col gap-3 rounded-md border border-destructive/50 p-3 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <p id="dnd-confirm-words" className="text-sm">{pending.words}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" onClick={() => void change(pending.channels, false, pending.from)}>Yes, turn it off</Button>
            <Button type="button" variant="outline" onClick={cancel}>Cancel</Button>
          </div>
        </div>
      )}
      {textsBlocked && !on(switches.find((s) => s.channel === "sms")!) && <p className="text-sm">{textsBlocked}</p>}
      <p role="status" className="min-h-5 text-sm">{status}</p>
      <FormError id="dnd-error" message={error} />
    </form>
  );
}

function Toggle({ id, label, checked, from, onChange }: { id: string; label: string; checked: boolean; from?: string | null; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="mt-0.5 size-5 shrink-0 accent-primary"
        checked={checked}
        aria-describedby={from ? `${id}-from` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <div className="flex min-w-0 flex-col">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {from && <span id={`${id}-from`} className="meta break-words">{from}</span>}
      </div>
    </div>
  );
}

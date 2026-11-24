"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setAiSwitch } from "@/lib/actions/ai-replies";

// Task AIO-1 B3: Settings, AI. One press turns all AI off for the client (every AI action stops: workflows' AI steps, suggested replies,
// Auto-pilot, call summaries, the receptionist, statement reading, the demo line and prospecting's AI) and one press turns it back on.
// Today's Auto-pilot switch and each conversation's pause stay as they are. Nothing is sent to the client's contacts about it.
export function AiSwitch({ clientId, off, offLine }: { clientId: number; off: boolean; offLine: string | null }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const press = async () => {
    setStatus("");
    if ((await submit(() => setAiSwitch({ clientId, on: off }))) === null) return;
    setStatus(off ? "AI is back on." : "AI is off. No AI runs for this client until it is turned back on.");
    router.refresh();
  };
  return (
    <section aria-labelledby="ai-switch-title" className="card flex max-w-2xl flex-col gap-3 p-5">
      <h3 id="ai-switch-title" className="section-title">{off ? "AI is off" : "AI is on"}</h3>
      <p className="meta max-w-prose">
        {off
          ? `${offLine ?? "AI is off for this client."} Nothing AI does runs until it is turned back on: workflow AI steps, suggested replies, Auto-pilot, call summaries, the receptionist, statement reading and the demo line.`
          : "Turning AI off stops everything AI does for this client at once: workflow AI steps, suggested replies, Auto-pilot, call summaries, the receptionist, statement reading and the demo line. Auto-pilot's own switch and each conversation's pause stay as they are."}
      </p>
      <div>
        <Button type="button" variant={off ? "default" : "destructive"} disabled={busy} onClick={press}>
          {off ? "Turn AI back on" : "Turn AI off"}
        </Button>
      </div>
      <FormError id="ai-switch-error" message={error} />
      <p role="status" className="meta min-h-5">{status}</p>
    </section>
  );
}

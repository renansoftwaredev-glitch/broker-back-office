"use client";

import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { saveVoice } from "@/lib/actions/review";

// The writing voice's form (Task R6b-4; spec "Voice"): 3 to 5 sample emails, up to 10 "do" and 10 "don't" lines (one per line), Save and
// Reset (asks first). Staff read it only.
type Voice = { samples: string[]; do: string[]; dont: string[] };
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

export function VoiceForm({ clientId, voice, admin }: { clientId: number; voice: Voice | null; admin: boolean }) {
  const [samples, setSamples] = useState<string[]>(voice?.samples ?? ["", "", ""]);
  const [dos, setDos] = useState((voice?.do ?? []).join("\n"));
  const [donts, setDonts] = useState((voice?.dont ?? []).join("\n"));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const confirm = useRef<HTMLDialogElement>(null);

  async function send(next: Voice | null) {
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      const result = await saveVoice({ clientId, voice: next });
      if (!result.ok) setError(result.fieldErrors ? Object.values(result.fieldErrors)[0] ?? result.error : result.error);
      else if (next) setStatus("Voice saved. New drafts are written in it.");
      else {
        setSamples(["", "", ""]);
        setDos("");
        setDonts("");
        setStatus("Voice reset. New drafts are written in the plain default voice.");
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  if (!admin) {
    return (
      <div className="flex flex-col gap-2 px-5 pb-5 text-sm max-md:px-4">
        {voice ? <p>{voice.samples.length} sample emails, {voice.do.length} do and {voice.dont.length} don&apos;t lines.</p> : <p>No voice yet: drafts use the plain default voice.</p>}
        <p className="meta">Owners and admins change the voice.</p>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void send({ samples, do: lines(dos), dont: lines(donts) }); }} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">Sample emails (3 to 5)</legend>
        {samples.map((sample, i) => (
          <div key={i} className="flex items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label htmlFor={`voice-sample-${i}`} className="text-sm">Sample {i + 1}</label>
              <textarea id={`voice-sample-${i}`} value={sample} maxLength={2000} onChange={(e) => setSamples((list) => list.map((s, at) => (at === i ? e.target.value : s)))}
                className={`min-h-24 py-2 ${control}`} />
            </div>
            {samples.length > 3 && (
              <Button type="button" variant="ghost" size="icon" className="mt-6" aria-label={`Remove sample ${i + 1}`} onClick={() => setSamples((list) => list.filter((_, at) => at !== i))}>
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
        ))}
        {samples.length < 5 && (
          <div><Button type="button" variant="outline" size="sm" onClick={() => setSamples((list) => [...list, ""])}><Plus aria-hidden="true" />Add a sample</Button></div>
        )}
      </fieldset>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="voice-do" className="text-sm font-medium">Do</label>
          <textarea id="voice-do" value={dos} onChange={(e) => setDos(e.target.value)} className={`min-h-20 py-2 ${control}`} aria-describedby="voice-lines-hint" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="voice-dont" className="text-sm font-medium">Don&apos;t</label>
          <textarea id="voice-dont" value={donts} onChange={(e) => setDonts(e.target.value)} className={`min-h-20 py-2 ${control}`} aria-describedby="voice-lines-hint" />
        </div>
      </div>
      <p id="voice-lines-hint" className="meta">One line each, up to 10. For example: Short sentences. No exclamation marks.</p>
      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="voice-error" message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>Save voice</Button>
        {voice && <Button type="button" variant="outline" disabled={busy} onClick={() => confirm.current?.showModal()}>Reset</Button>}
      </div>
      <dialog ref={confirm} aria-labelledby="voice-reset-title"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
        <h2 id="voice-reset-title" className="section-title">Reset the voice?</h2>
        <p className="mt-2 text-sm">The samples and lines are removed. New drafts are written in the plain default voice. Drafts already written stay as they are.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => confirm.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={async () => { confirm.current?.close(); await send(null); }}>Reset</Button>
        </div>
      </dialog>
    </form>
  );
}

"use client";

import { useState, useSyncExternalStore } from "react";

type Answer = { match: false } | { match: true; title: string; status: string; signers: number };
type State = { kind: "idle" } | { kind: "busy" } | { kind: "done"; answer: Answer; sha256: string } | { kind: "error"; words: string };

const MAX_BYTES = 50 * 1024 * 1024; // [A] the largest file the page hashes (a signed copy is at most about 11 MB)
const subscribeNothing = () => () => undefined;

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The Verify page's file check (Task ES-2a, item 2): the chosen file is hashed here with crypto.subtle.digest("SHA-256"), and only the hash
 * goes to /verify/check. Shown once the script runs; the paste form below it works without JavaScript.
 */
export function VerifyForm() {
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [state, setState] = useState<State>({ kind: "idle" });

  const check = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_BYTES) return setState({ kind: "error", words: "That file is too large to be a signed copy from here." });
    if (!globalThis.crypto?.subtle) return setState({ kind: "error", words: "This browser cannot work out a fingerprint on this connection. Paste the fingerprint below instead." });
    setState({ kind: "busy" });
    try {
      const sha256 = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
      const response = await fetch("/verify/check", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ sha256 }) });
      if (response.status === 429) return setState({ kind: "error", words: "Too many checks in a minute. Wait a minute, then try again." });
      if (!response.ok) return setState({ kind: "error", words: "The file could not be checked right now. Try again." });
      setState({ kind: "done", answer: (await response.json()) as Answer, sha256 });
    } catch {
      setState({ kind: "error", words: "The file could not be checked right now. Try again." });
    }
  };

  if (!ready) return <p className="text-sm">Checking a file needs JavaScript in your browser. You can paste the fingerprint below instead.</p>;
  return (
    <div className="card flex flex-col gap-3 p-4">
      <label htmlFor="verify-file" className="text-sm font-medium">
        The signed PDF
      </label>
      <input
        id="verify-file"
        type="file"
        accept="application/pdf,.pdf"
        className="min-h-11 text-base"
        onChange={(event) => void check(event.currentTarget.files?.[0])}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void check(event.dataTransfer.files[0]);
        }}
      />
      <div role="status" aria-live="polite" className="flex flex-col gap-1">
        {state.kind === "busy" && <p className="text-sm">Checking the file…</p>}
        {state.kind === "error" && <p className="text-sm font-medium text-destructive">{state.words}</p>}
        {state.kind === "done" &&
          (state.answer.match ? (
            <>
              <p className="font-medium">This file matches.</p>
              <p className="text-sm">{`It is the signed copy of "${state.answer.title}" (${state.answer.status === "signed" ? "signed" : state.answer.status}, ${state.answer.signers} ${state.answer.signers === 1 ? "signer" : "signers"}), exactly as it was sealed.`}</p>
            </>
          ) : (
            <>
              <p className="font-medium">No match.</p>
              <p className="text-sm">This file is not a signed copy made here. It may have been changed after it was signed, or it was signed somewhere else.</p>
            </>
          ))}
        {state.kind === "done" && <p className="meta font-mono break-all">{`SHA-256 ${state.sha256}`}</p>}
      </div>
    </div>
  );
}

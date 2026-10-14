"use client";

import { useEffect } from "react";
import { reportBrowserError } from "@/lib/monitoring/browser";

// Shown when a proposal page cannot load (the database or the network failed), inside the public layout's always-light wrapper. It never
// shows the link, the token or the error's text: the error is for the server log. retry() loads the page again (error.js in the Next docs).
// A browser error is reported scrubbed (no token, Task 89); one with a digest was recorded on the server.
export default function PublicError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    if (!error.digest) reportBrowserError(error);
  }, [error]);
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">This proposal could not be loaded</h1>
      <p className="mt-3">Try again in a minute. If it keeps failing, ask the person who sent it.</p>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-6 inline-flex min-h-9 items-center justify-center rounded-md border border-border bg-card px-4 text-sm font-medium shadow-xs hover:bg-accent"
      >
        Try again
      </button>
    </main>
  );
}

"use client";

import { LINK_COPY } from "@/lib/funding/link-copy";

// Shown when the document link cannot load (the database or the network failed), in the link's own words: the public error page speaks
// of a proposal. It never shows the link, the token or the error's text, which are for the server log.
export default function DocumentLinkError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">{LINK_COPY.loadFailed}</h1>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-6 inline-flex min-h-9 items-center justify-center rounded-md border border-border bg-card px-4 text-sm font-medium shadow-xs hover:bg-accent"
      >
        {LINK_COPY.tryAgain}
      </button>
    </main>
  );
}

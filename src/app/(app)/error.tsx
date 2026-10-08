"use client";

import { Button } from "@/components/ui/button";

// Shown when a page cannot load its data. The error text is not shown: it is for the server log.
// retry() fetches and renders the failed part again (see error.js in the Next docs).
export default function AppError({ retry }: { error: Error; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p>This page could not be loaded. Try again; if it keeps failing, sign in again.</p>
      <Button type="button" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}

"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { reportBrowserError } from "@/lib/monitoring/browser";

// Shown when a page cannot load its data. The error text is not shown: it is for the server log.
// retry() fetches and renders the failed part again (see error.js in the Next docs). A browser error is reported (scrubbed, Task 89); one
// with a digest came from the server, where onRequestError recorded it already.
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    if (!error.digest) reportBrowserError(error);
  }, [error]);
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <h1 className="page-title">Something went wrong</h1>
      <p>This page could not be loaded. Try again; if it keeps failing, sign in again.</p>
      <Button type="button" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}

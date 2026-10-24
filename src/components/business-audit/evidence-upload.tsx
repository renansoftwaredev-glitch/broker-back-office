"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { beginEvidenceUpload, evidenceFileUrl } from "@/lib/actions/business-audits";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";

// A person's screenshot for an audit (Audit Task 10; spec §4.4): straight from the browser into the audit's own folder of the private
// bucket with a signed upload (a Server Action body caps at 1 MB), then its path goes with the test or observation it proves. Internal only.

export const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024; // the bucket's own limit
const TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

/** The uploaded file's path, null when none was chosen, or what went wrong in words. */
export async function uploadScreenshot(clientId: number, auditId: number, file: File | null): Promise<{ path: string | null } | { error: string }> {
  if (!file || file.size === 0) return { path: null };
  if (file.size > SCREENSHOT_MAX_BYTES) return { error: "Use an image of 5 MB or less" };
  const mime = TYPES.find((t) => t === file.type);
  if (!mime) return { error: "Choose a PNG, JPEG or WebP image" };
  const begun = await beginEvidenceUpload({ clientId, auditId, mime });
  if (!begun.ok) return { error: begun.error };
  const createBrowserSupabase = await loadBrowserSupabase();
  if (!createBrowserSupabase) return { error: OFFLINE_MESSAGE };
  const sent = await createBrowserSupabase().storage.from("audit-evidence").uploadToSignedUrl(begun.data.path, begun.data.token, file, { contentType: mime, upsert: false });
  if (sent.error) return { error: "Could not upload the screenshot. Try again." };
  return { path: begun.data.path };
}

/** The optional screenshot field of a person-check form (the form reads it by its name). */
export function ScreenshotField({ id }: { id: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">Screenshot (optional)</label>
      <input id={id} name={id} type="file" accept={TYPES.join(",")} aria-describedby={`${id}-hint`} className="min-h-9 text-sm file:mr-3 file:min-h-8 file:rounded-md file:border file:bg-card file:px-3" />
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">PNG, JPEG or WebP, up to 5 MB. Kept on this audit only.</p>
    </div>
  );
}

/** "View screenshot": a one-minute address, opened in a new tab. */
export function ViewScreenshot({ clientId, evidenceId }: { clientId: number; evidenceId: number }) {
  const [error, setError] = useState<string | null>(null);
  async function open() {
    setError(null);
    const opened = window.open("", "_blank");
    const result = await evidenceFileUrl({ clientId, evidenceId });
    if (result.ok && opened) opened.location.href = result.data.url;
    else {
      opened?.close();
      setError(result.ok ? "Allow pop-ups to see the screenshot." : result.error);
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="button" variant="link" size="sm" className="h-6 px-0" onClick={open}>View screenshot</Button>
      {error && <span role="alert" className="text-destructive">{error}</span>}
    </span>
  );
}

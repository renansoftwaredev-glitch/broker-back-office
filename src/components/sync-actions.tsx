"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { cancelSyncJob } from "@/lib/actions/ghl";

// What can be done with one job in the list: cancel it while it is queued or running, and look at its errors.
export function JobActions({ jobId, active, errorsHref }: { jobId: number; active: boolean; errorsHref: string }) {
  const router = useRouter();
  const link = useRef<HTMLAnchorElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const { busy, error, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => cancelSyncJob(jobId)))) return;
    setAnnouncement(`Cancelled job ${jobId}.`);
    link.current?.focus(); // the Cancel button is gone now
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {active && (
        <form method="post" onSubmit={onSubmit}>
          <Button type="submit" variant="outline" size="sm" disabled={busy} aria-label={`Cancel job ${jobId}`}>
            Cancel
          </Button>
        </form>
      )}
      <AppLink ref={link} href={errorsHref} aria-label={`View errors of job ${jobId}`}>View errors</AppLink>
      <FormError id={`job-${jobId}-error`} message={error} />
      <span role="status" className="sr-only">{announcement}</span>
    </div>
  );
}

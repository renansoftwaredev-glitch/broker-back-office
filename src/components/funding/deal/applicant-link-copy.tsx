"use client";

import { Link2 } from "lucide-react";
import { useState } from "react";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { Button } from "@/components/ui/button";
import { copyApplicantLink } from "@/lib/actions/links";

// F2-B (funding F-2 spec §16, N6): on a demo client, which sends nothing, the Apply phase opens the applicant's own page by its link: a
// token of its own for the deal's open link that asks the application, shown once with Copy link, as the link panel shows a new link.
export function ApplicantLinkCopy({ opportunityId, first }: { opportunityId: number; first: string }) {
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function make() {
    setBusy(true);
    setError("");
    try {
      const made = await copyApplicantLink({ opportunity_id: opportunityId });
      if (made.ok) setPath(made.data.link);
      else setError(made.error);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (path) return <LinkShownOnce path={path} message={null} />;
  return (
    <div className="flex flex-col gap-1">
      <p className="meta">{`This is a demo client, so no email goes. Open ${first ? `${first}'s` : "the client's"} application with its link.`}</p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void make()} className="self-start max-md:h-11 max-md:w-full">
        <Link2 aria-hidden="true" />
        Get the link
      </Button>
      <p role="status" className="text-sm text-destructive empty:hidden">
        {error}
      </p>
    </div>
  );
}

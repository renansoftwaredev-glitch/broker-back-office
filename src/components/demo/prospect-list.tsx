"use client";

// Task DS-4 (demo-sprint-spec.md §2 D-b, §5 Flow A; EN812 M8): the demo line's prospects, the live one first. A prospect saved with its
// calendar offers Try it (DS-3's typed chat), Edit and, when another is live, Make live; one stopped after step 1 offers Finish setup only,
// so a booking never fails in front of a prospect. Make live switches the line back with nothing else changed. Task DS-5: a ready prospect
// also offers Full office (the thirteen parts since DS-6, /agency/demo/{id}).
import Link from "next/link";
import { useState } from "react";
import { FormError } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { makeProspectLive } from "@/lib/actions/demo-prospects";

export type ListedProspect = { id: number; name: string; trade: string; area: string | null; site: string | null; live: boolean; ready: boolean };

export function ProspectList({ prospects }: { prospects: ListedProspect[] }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function live(id: number) {
    setBusy(id);
    setError(null);
    try {
      const result = await makeProspectLive({ prospectId: id });
      if (!result.ok) setError(result.error);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    }
    setBusy(null);
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError id="demo-line-error" message={error} />
      <ul className="card flex flex-col" aria-label="Prospects">
        {prospects.map((p) => {
          const heading = `prospect-${p.id}`;
          return (
            <li key={p.id} className="flex flex-col gap-3 border-t px-5 py-4 first:border-t-0 md:flex-row md:items-center md:gap-6 max-md:px-4">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h2 id={heading} className="font-medium [overflow-wrap:anywhere]">{p.name}</h2>
                  {p.live ? <Chip tone="success" dot>Live</Chip> : p.ready ? <Chip dot>Not live</Chip> : <Chip tone="warning">Setup not finished</Chip>}
                </div>
                <p className="meta [overflow-wrap:anywhere]">{[p.trade, p.area, p.site].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {p.ready ? (
                  <>
                    <Link href={`/agency/demo/${p.id}/receptionist`} aria-describedby={heading} className={buttonVariants({ variant: p.live ? "default" : "outline", size: "sm" })}>
                      Try it
                    </Link>
                    <Link href={`/agency/demo/${p.id}`} aria-describedby={heading} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      Full office
                    </Link>
                    {!p.live && (
                      <Button variant="outline" size="sm" aria-describedby={heading} disabled={busy !== null} onClick={() => live(p.id)}>
                        {busy === p.id ? "Making live…" : "Make live"}
                      </Button>
                    )}
                    <Link href={`/agency/demo/${p.id}/edit`} aria-describedby={heading} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                      Edit
                    </Link>
                  </>
                ) : (
                  <Link href={`/agency/demo/${p.id}/edit`} aria-describedby={heading} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    Finish setup
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

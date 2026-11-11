"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { clientIdIn } from "@/lib/shell";

// The app's page not found, inside the shell (QA-1 G2, C16): the page header, one sentence, and the way back to Agency HQ and Clients. An
// address that names a client the user cannot see says so and who to ask (G1); a client that was deleted (owners cannot see it either, fix
// round 1 M1) or does not exist reads the same, so the page tells nobody which clients exist. `clientIds`: the clients the user can see, null when they could not be read (the plain sentence then).
export function NotFoundContent({ clientIds }: { clientIds: number[] | null }) {
  const id = clientIdIn(usePathname());
  const noAccess = id !== undefined && clientIds !== null && !clientIds.includes(id);
  return (
    <PageHeader
      title="We could not find that page"
      intro={
        noAccess
          ? "You do not have access to this client, or it was deleted. Ask an owner or admin of your agency."
          : "The link may be old or mistyped, or what it opened was deleted."
      }
      actions={
        <>
          <Link href="/hq" className={buttonVariants()}>
            Agency HQ
          </Link>
          <Link href="/clients" className={buttonVariants({ variant: "outline" })}>
            Clients
          </Link>
        </>
      }
    />
  );
}

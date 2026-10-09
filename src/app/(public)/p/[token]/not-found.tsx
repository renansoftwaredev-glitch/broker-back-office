import { DEAD_LINK_MESSAGE } from "@/lib/proposals/build";

// Every dead link reads the same (unknown, replaced, turned off or expired), so the page tells nobody which it was.
export default function ProposalNotFound() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">Link not active</h1>
      <p className="mt-3">{DEAD_LINK_MESSAGE}</p>
    </main>
  );
}

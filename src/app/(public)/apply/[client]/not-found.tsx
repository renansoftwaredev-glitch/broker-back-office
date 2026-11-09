import { LINK_COPY } from "@/lib/funding/link-copy";

// /apply/<slug> of no funding client (Task F1-4, funding spec §10): the same page whatever the slug was, naming nobody.
export default function ApplyNotFound() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">{LINK_COPY.applyGone}</h1>
    </main>
  );
}

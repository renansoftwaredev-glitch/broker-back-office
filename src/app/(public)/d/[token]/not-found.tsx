import { LINK_COPY } from "@/lib/funding/link-copy";

// Every dead link reads the same (unknown, turned off or expired), so the page tells nobody which it was, or whose.
export default function DocumentLinkNotFound() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">{LINK_COPY.notActive}</h1>
      <p className="mt-3">{LINK_COPY.unavailable}</p>
    </main>
  );
}

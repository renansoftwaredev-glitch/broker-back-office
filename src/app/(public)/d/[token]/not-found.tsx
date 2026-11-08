import { NewLinkRequest } from "@/components/funding/portal-footer";
import { LINK_COPY } from "@/lib/funding/link-copy";

// Every dead link reads the same (unknown, turned off or expired), so the page tells nobody which it was, or whose (funding spec §13.1).
// Email me a new link asks for one, which goes only to the email on file, and answers the same whether or not one was sent.
export default function DocumentLinkNotFound() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">{LINK_COPY.notActive}</h1>
      <NewLinkRequest />
    </main>
  );
}

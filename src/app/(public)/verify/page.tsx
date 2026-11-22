import type { Metadata } from "next";
import { buttonVariants } from "@/components/ui/button";
import { VerifyForm } from "@/components/verify-form";

export const metadata: Metadata = { title: { absolute: "Check a signed document" }, robots: { index: false, follow: false } };

// The Verify page (Task ES-2a, item 2): anyone holding a signed copy checks that it is the file that was signed and sealed. The file never
// leaves the device: the browser works out its SHA-256 and sends only that. Without JavaScript, the fingerprint from the signed-copy email
// can be pasted instead.
export default function VerifyPage() {
  return (
    <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-6 px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
      <div className="flex flex-col gap-2">
        <h1 className="page-title">Check a signed document</h1>
        <p>
          Choose the signed PDF to check that it is exactly the file that was signed. Your browser works out the file&apos;s SHA-256
          fingerprint and sends only that: the file itself never leaves your device.
        </p>
      </div>
      <VerifyForm />
      <section aria-labelledby="verify-paste" className="flex flex-col gap-3 border-t pt-6">
        <h2 id="verify-paste" className="section-title">
          Or paste the fingerprint
        </h2>
        <form method="post" action="/verify/check" className="flex flex-col gap-2">
          <label htmlFor="verify-sha" className="text-sm font-medium">
            SHA-256 fingerprint (from the email sent when everyone signed)
          </label>
          <input
            id="verify-sha"
            name="sha256"
            required
            minLength={64}
            maxLength={64}
            pattern="[0-9a-fA-F]{64}"
            autoComplete="off"
            spellCheck={false}
            className="min-h-11 rounded-md border border-border bg-card px-3 font-mono text-sm"
          />
          <button type="submit" className={buttonVariants({ variant: "outline", size: "lg" }) + " min-h-11 self-start px-5 text-base"}>
            Check the fingerprint
          </button>
        </form>
      </section>
      <p className="meta">
        A PDF reader&apos;s signature panel also shows whether a sealed copy changed after it was signed. A match tells you only the
        document&apos;s title, whether it was signed and by how many people.
      </p>
    </main>
  );
}

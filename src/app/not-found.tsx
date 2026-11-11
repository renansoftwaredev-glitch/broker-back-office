import type { Metadata } from "next";
import Image from "next/image";

export const metadata: Metadata = { title: "Page not found" };

// Any address no page answers (in the theme the cookie chose), and a notFound() outside the app's shell with no not-found of its own (a
// partner link that is not one, /partners/<unknown>, shown inside the public pages' always-light wrapper): the logo and the app's own words
// (QA-1 G2). The public token pages keep their own.
// Laid out as the sign-in pages are: the horizontal logo above a card, in a centered 400 px column.
export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col justify-center px-4 py-10">
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6">
        {/* sizes: the drawn width (32 px high), so the browser fetches a 128 or 256 px copy, not the 1153 px source. The white logo is for the
            dark theme, except inside the public pages' light wrapper ([data-proposal]), whose rule comes later and wins. */}
        <Image src="/brand/logo-horizontal-dark.png" alt="Trifecta" width={1153} height={288} sizes="128px" loading="eager" className="h-8 w-auto self-center dark:hidden [[data-proposal]_&]:block" />
        <Image src="/brand/logo-horizontal-white.png" alt="Trifecta" width={1153} height={288} sizes="128px" loading="eager" className="hidden h-8 w-auto self-center dark:block [[data-proposal]_&]:hidden" />
        <div className="card flex flex-col gap-3 p-6">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">We could not find that page</h1>
          <p className="text-[0.9375rem] leading-6 text-pretty text-muted-foreground">The link may be old or mistyped. Ask whoever sent it for a new one.</p>
        </div>
      </div>
    </main>
  );
}

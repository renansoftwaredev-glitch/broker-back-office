import type { Metadata } from "next";
import { BrandLogo } from "@/components/brand-logo";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: "Page not found" };

// Any address no page answers (in the theme the cookie chose), and a notFound() outside the app's shell with no not-found of its own (a
// partner link that is not one, /partners/<unknown>, shown inside the public pages' always-light wrapper): the logo and the app's own words
// (QA-1 G2). The public token pages keep their own.
// Laid out as the sign-in pages are: the copy's logo or name (broker P0 Task 9) above a card, in a centered 400 px column.
export default async function NotFound() {
  return (
    <main className="flex flex-1 flex-col justify-center px-4 py-10">
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6">
        <BrandLogo brand={await getBrand()} tone="light" className="self-center" />
        <div className="card flex flex-col gap-3 p-6">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">We could not find that page</h1>
          <p className="text-[0.9375rem] leading-6 text-pretty text-muted-foreground">The link may be old or mistyped. Ask whoever sent it for a new one.</p>
        </div>
      </div>
    </main>
  );
}

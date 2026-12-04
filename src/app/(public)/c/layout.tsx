import type { Metadata } from "next";
import { BrandLogo } from "@/components/brand-logo";
import { getBrand } from "@/lib/brand";

// The connect invite pages (engine Task 69): a client of an agency connects its own account from a link, with no sign-in. A centered
// column on the light page background, the copy's logo or name (broker P0 Task 9), then one card. Their own metadata, never indexed, and nothing in the
// title that names the business (a messaging app shows it in the link preview).
export const metadata: Metadata = {
  title: { absolute: "Connect your account" },
  description: "Connect your account without sharing a password.",
  robots: { index: false, follow: false },
};

export default async function InviteLayout({ children }: LayoutProps<"/c">) {
  return (
    <main className="flex min-h-dvh flex-col px-4 py-10 sm:justify-center sm:py-16">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-6">
        <BrandLogo brand={await getBrand()} tone="light" className="self-center" />
        <div className="card flex flex-col gap-5 p-6 [overflow-wrap:anywhere] sm:p-8">{children}</div>
      </div>
    </main>
  );
}

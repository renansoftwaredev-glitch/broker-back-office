import type { Metadata } from "next";
import Image from "next/image";

// The connect invite pages (engine Task 69): a client of an agency connects its own account from a link, with no sign-in. A centered
// column on the light page background, Trifecta's horizontal logo, then one card. Their own metadata, never indexed, and nothing in the
// title that names the business (a messaging app shows it in the link preview).
export const metadata: Metadata = {
  title: { absolute: "Connect your account" },
  description: "Connect your account without sharing a password.",
  robots: { index: false, follow: false },
};

export default function InviteLayout({ children }: LayoutProps<"/c">) {
  return (
    <main className="flex min-h-dvh flex-col px-4 py-10 sm:justify-center sm:py-16">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-6">
        {/* sizes: the drawn width (32 px high), so the browser fetches a 128 or 256 px copy, not the 1153 px source */}
        <Image src="/brand/logo-horizontal-dark.png" alt="Trifecta" width={1153} height={288} sizes="128px" loading="eager" className="h-8 w-auto self-center" />
        <div className="card flex flex-col gap-5 p-6 [overflow-wrap:anywhere] sm:p-8">{children}</div>
      </div>
    </main>
  );
}

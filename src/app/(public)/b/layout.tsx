import type { Metadata } from "next";

// The public booking pages (Task R5b-2): /b/<client>/<calendar> and the confirmation link /b/confirm/<token>. Never indexed unless the
// calendar's "Let search engines list this page" is on (its page says so in its own metadata); a page that is not available never is.
export const metadata: Metadata = { title: { absolute: "Book a time" }, robots: { index: false, follow: false } };

export default function BookingLayout({ children }: LayoutProps<"/b">) {
  return <div className="flex min-h-dvh flex-col">{children}</div>;
}

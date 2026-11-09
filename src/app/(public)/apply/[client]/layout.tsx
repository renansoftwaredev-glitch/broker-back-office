import type { Metadata } from "next";
import { LINK_COPY } from "@/lib/funding/link-copy";

// The online application's own metadata (Task F1-4), which its page and its 404 both get instead of the app's: the app's describes how it
// is built, and a link preview shows it. Never indexed (§11.5).
export const metadata: Metadata = {
  title: { absolute: LINK_COPY.applyTitle },
  robots: { index: false, follow: false },
};

export default function ApplyLayout({ children }: LayoutProps<"/apply/[client]">) {
  return children;
}

import type { Metadata } from "next";
import { LINK_COPY } from "@/lib/funding/link-copy";

// The document link's own metadata, which its page and its 404 both get instead of the app's (rule 12, FC31: the app's describes how it
// is built, and a messaging app shows it in the link preview). Never indexed.
export const metadata: Metadata = {
  title: { absolute: LINK_COPY.title },
  description: LINK_COPY.description,
  robots: { index: false, follow: false },
};

export default function DocumentLinkLayout({ children }: LayoutProps<"/d/[token]">) {
  return children;
}

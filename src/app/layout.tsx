import type { Metadata } from "next";
import { Geist, Geist_Mono, Petrona } from "next/font/google";
import { cookies } from "next/headers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Not preloaded: only the authenticator setup key and a revealed vault value use it, so other pages should not fetch it.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

const petrona = Petrona({
  variable: "--font-petrona",
  subsets: ["latin"],
  weight: ["500", "600"],
});

export const metadata: Metadata = {
  title: { default: "Trifecta", template: "%s · Trifecta" },
  description: "Client and contact management for your team.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The `theme` cookie only ever switches the class on or off; its value is never echoed into the page.
  const dark = (await cookies()).get("theme")?.value === "dark";
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${petrona.variable} h-full antialiased${dark ? " dark" : ""}`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

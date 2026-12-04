import type { Metadata } from "next";
import { Geist, Geist_Mono, Petrona } from "next/font/google";
import { headers } from "next/headers";
import { ThemeSync } from "@/components/theme-sync";
import { getBrand } from "@/lib/brand";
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

// Broker P0 Task 9: every tab names the copy's brand.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand();
  return { title: { default: brand.name, template: `%s · ${brand.name}` }, description: "Client and contact management for your team." };
}

// Task QF-4 (QA-2 P9): the theme before the first paint. The root layout reads no cookie; this script, in <head>, sets the dark class while
// the page is parsed, before the body is drawn. The `theme` cookie only ever switches the class on (exactly "dark"); its value is never
// echoed into the page.
const THEME_SCRIPT = `try{if(/(?:^|; )theme=dark(?:;|$)/.test(document.cookie))document.documentElement.classList.add("dark")}catch(e){}`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The proxy's nonce for this page (its policy runs no inline script without it). Every page renders per request anyway: the nonce needs
  // it (ruling EN782: security over a static /login).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // suppressHydrationWarning: the script adds the class before React hydrates, and React keeps it (it never sets the class again)
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${petrona.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* the browser hides a nonce from the DOM after load, so the hydrated attribute differs: expected */}
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeSync />
        {children}
      </body>
    </html>
  );
}

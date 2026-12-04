import { cn } from "cn";
import type { Brand } from "@/lib/brand";

// Broker P0 Task 9: the broker's logo, or its name in the heading face when it has none. tone: the surface it sits on ("dark": the ink
// sidebar; "light": the page background, whose text colour follows the theme).
export function BrandLogo({ brand, tone, className }: { brand: Brand; tone: "dark" | "light"; className?: string }) {
  if (brand.logoUrl) {
    // the broker's own address: next/image would need every logo host listed in remotePatterns
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={brand.logoUrl} alt={brand.name} className={cn("h-8 w-auto max-w-[200px] object-contain", className)} />;
  }
  return <span className={cn("font-heading text-lg leading-8 font-semibold", tone === "dark" ? "text-sidebar-foreground" : "text-foreground", className)}>{brand.name}</span>;
}

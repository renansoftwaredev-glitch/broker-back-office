import type { MetadataRoute } from "next";
import { getBrand } from "@/lib/brand";

// The web app manifest (engine Task 90): owners install the app on a phone from the browser. Colours are the light theme's --primary and
// --background tokens of globals.css as hex (tests/unit/design/manifest.test.ts checks they match). Broker P0 Task 9: the name is the copy's
// brand and the icon the neutral app icon, src/app/icon.svg. No service worker yet: push alerts come later.
const THEME_COLOR = "#172338";
const BACKGROUND_COLOR = "#f7f9fc";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brand = await getBrand();
  return {
    name: brand.name,
    short_name: brand.name,
    description: "Client and contact management for your team.",
    start_url: "/",
    display: "standalone",
    theme_color: THEME_COLOR,
    background_color: BACKGROUND_COLOR,
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}

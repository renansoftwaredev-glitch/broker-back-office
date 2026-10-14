import type { MetadataRoute } from "next";

// The web app manifest (engine Task 90): owners install the app on a phone from the browser. Colours are the light theme's --primary and
// --background tokens of globals.css as hex (tests/unit/design/manifest.test.ts checks they match). Icons are the Trifecta mark only. No
// service worker yet: push alerts come later.
const THEME_COLOR = "#172338";
const BACKGROUND_COLOR = "#f7f9fc";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Trifecta",
    short_name: "Trifecta",
    description: "Client and contact management for your team.",
    start_url: "/",
    display: "standalone",
    theme_color: THEME_COLOR,
    background_color: BACKGROUND_COLOR,
    icons: [
      { src: "/brand/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/app-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

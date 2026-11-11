"use client";

import { useLayoutEffect } from "react";

// Task QF-4 (QA-2 P9): the root layout's inline script sets the dark class while the page is parsed. When React builds <html> again from
// its JSX (next dev's Strict Mode remount, or a page whose render it had to redo in the browser, as a page not found), that class is
// dropped; this puts it back before the paint, from the same cookie (the Next docs' "Re-applying attributes in development").
export function ThemeSync() {
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", /(?:^|; )theme=dark(?:;|$)/.test(document.cookie));
  }, []);
  return null;
}

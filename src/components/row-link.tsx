"use client";

import Link from "next/link";
import { type ComponentProps, useState } from "react";

// A link in a list's row (Task QF-4, QA-2 P2): it prefetches its page on hover only, as the Next docs' "Hover-triggered prefetch". A <Link>
// prefetches when it scrolls into view, so a list made one server render per visible row (about 30 per contacts view). prefetch={null} is
// Next's default, turned on at the first hover or keyboard focus (fix round 1, Minor 10); a click without either still opens the page. Menus
// and tabs keep the plain Link.
export function RowLink({ onMouseEnter, onFocus, ...props }: ComponentProps<typeof Link>) {
  const [active, setActive] = useState(false);
  return (
    <Link
      {...props}
      prefetch={active ? null : false}
      onMouseEnter={(event) => {
        setActive(true);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        setActive(true);
        onFocus?.(event);
      }}
    />
  );
}

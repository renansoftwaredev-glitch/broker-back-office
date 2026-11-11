import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "cn";

// A text link: underlined (so it is not told apart by colour alone) with a visible keyboard focus. APP_LINK is its look, for a RowLink too.
export const APP_LINK = "rounded-sm underline underline-offset-4 hover:no-underline";
export function AppLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cn(APP_LINK, className)}
      {...props}
    />
  );
}

import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "cn";

// A text link: underlined (so it is not told apart by colour alone) with a visible keyboard focus.
export function AppLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cn("rounded-sm underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-3 focus-visible:ring-ring/50", className)}
      {...props}
    />
  );
}

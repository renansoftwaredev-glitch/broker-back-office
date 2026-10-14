import type { ComponentProps } from "react";

// A 24 px pill for a status or a setup state (Task 95, direction §4). It always carries words; colour is never the only signal. Every tone's
// text and fill are a pair in tests/unit/design/contrast.test.ts, in both themes.
const TONES = {
  neutral: "bg-secondary text-muted-foreground",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
  brand: "bg-brand-soft text-brand-strong",
  danger: "bg-destructive-soft text-destructive",
} as const;

export type ChipTone = keyof typeof TONES;

/** The chip's classes, for a button or link that looks like one (a setup chip that opens its list). */
export const chipClass = (tone: ChipTone = "neutral") =>
  `inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0 ${TONES[tone]}`;

/** `dot`: a small dot in the chip's colour before the words (On, Off, Draft). */
export function Chip({ tone = "neutral", dot = false, className = "", children, ...props }: ComponentProps<"span"> & { tone?: ChipTone; dot?: boolean }) {
  return (
    <span data-slot="chip" className={`${chipClass(tone)} ${className}`} {...props}>
      {dot && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

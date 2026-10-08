import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A 36 px icon tile, a one-line title (a paragraph, not a heading) and one sentence on how to fill the screen. */
export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div data-slot="empty-state" className="card flex flex-col items-center gap-1 px-6 py-10 text-center">
      <span className="mb-2 flex size-9 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <p className="font-medium">{title}</p>
      <p className="meta">{children}</p>
    </div>
  );
}

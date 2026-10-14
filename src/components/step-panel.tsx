"use client";

import { EllipsisVertical, Trash2, X } from "lucide-react";
import { type ReactNode, type RefObject, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { CardError, StepFields, useBuilder } from "@/components/step-card";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PanelMenuContainer } from "@/components/text-with-values";
import { StepIcon, stepToken } from "@/components/workflow-icons";
import type { WorkflowNode } from "@/lib/automation/definition";
import { stepLabel } from "@/lib/automation/describe";
import { formatCount } from "@/lib/format";

// The builder's side panel (Task 95g, direction §2.3): the fields of the step or trigger chosen on the flow, the test run or Add contacts.
// From 1100 px it sits beside the flow as a complementary region (not modal: the flow stays usable). Narrower, it is a modal sheet (a
// <dialog>). Escape or Close closes it, and the builder hands focus back to the card that opened it.

const WIDE = "(min-width: 1100px)";
const subscribe = (change: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
/** Whether the panel sits beside the flow (true on the server: nothing is open before a click). */
export const useWide = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );

export function SidePanel({ label, wide, onClose, children }: { label: string; wide: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!wide && !dialog.current?.open) dialog.current?.showModal();
  }, [wide]);
  if (wide)
    return (
      <aside
        id="step-panel"
        aria-label={label}
        className="flow-panel"
        // Escape from inside the panel (not from a menu it opened, whose popup sits elsewhere in the page)
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !event.currentTarget.contains(event.target as Node)) return;
          event.preventDefault();
          onClose();
        }}
      >
        {children}
      </aside>
    );
  return (
    <dialog
      ref={dialog}
      id="step-panel"
      aria-label={label}
      onClose={onClose}
      className="mx-0 mt-auto mb-0 max-h-[92dvh] [scroll-padding-block:5rem_4.5rem] w-full max-w-none flex-col overflow-y-auto overscroll-contain rounded-t-xl border-t bg-card p-0 text-card-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)] open:flex"
    >
      {/* its menus (Personalize, the step's ⋮) open inside it, or they would sit behind it (review I1) */}
      <PanelMenuContainer value={dialog}>{children}</PanelMenuContainer>
    </dialog>
  );
}

/** The panel's head: an icon, the title (it takes focus when the panel opens from a card), a line under it, its menu and Close. */
export function PanelHead({ icon, title, sub, headingRef, menu, onClose }: { icon?: ReactNode; title: string; sub?: string; headingRef: RefObject<HTMLHeadingElement | null>; menu?: ReactNode; onClose: () => void }) {
  return (
    <div className="sticky top-0 z-10 flex items-center gap-3 border-b bg-card px-5 py-4">
      {icon && (
        <span aria-hidden="true" className="flow-tile">
          {icon}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 ref={headingRef} tabIndex={-1} className="section-title rounded-sm outline-offset-2 [overflow-wrap:anywhere]">
          {title}
        </h2>
        {sub && <p className="meta">{sub}</p>}
      </div>
      {menu}
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Close the panel" title="Close the panel" onClick={onClose}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/** One step in the panel: its fields, its counts of the last 30 days, Move up and Move down in its menu, and Delete. */
export function StepPanel({
  node, position, total, canUp, canDown, headingRef, onMove, onDelete, onClose,
}: {
  node: WorkflowNode;
  position: number;
  total: number;
  canUp: boolean;
  canDown: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { counts, errors } = useBuilder();
  const menuContainer = useContext(PanelMenuContainer);
  const tally = counts[node.id] ?? { reached: 0, held: 0, failed: 0 };
  const label = stepLabel(node);
  return (
    <>
      <PanelHead
        icon={<StepIcon token={stepToken(node)} className="size-4" />}
        title={label}
        sub={`Step ${position} of ${total}`}
        headingRef={headingRef}
        onClose={onClose}
        menu={
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={`More for step ${position}`} title="More" className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
              <EllipsisVertical aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" container={menuContainer} className="w-48">
              <DropdownMenuItem disabled={!canUp} onClick={() => onMove(-1)}>
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canDown} onClick={() => onMove(1)}>
                Move down
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <div className="flex min-w-0 flex-col gap-5 px-5 py-5">
        <CardError id={`${node.id}-panel-error`} message={errors[node.id]} />
        <StepFields node={node} />
      </div>
      <div className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-between gap-2 border-t bg-card px-5 py-3.5">
        <p className="meta tabular-nums">
          Last 30 days: {formatCount(tally.reached)} reached · {formatCount(tally.held)} held · {formatCount(tally.failed)} failed
        </p>
        <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onDelete}>
          <Trash2 aria-hidden="true" />
          Delete<span className="sr-only"> step {position}</span>
        </Button>
      </div>
    </>
  );
}

"use client";

import { EllipsisVertical } from "lucide-react";
import Link from "next/link";
import { type Ref, useId, useRef } from "react";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** One action in a row's ⋮: a link (`href`), or `run`. `opens`: it opens a dialog or a form that takes focus, so the menu must not give
 * focus back to ⋮ as it closes (the dialog remembers ⋮ as what had focus, and gives it back on close). Destructive ones come last. */
export type RowMenuItem = { label: string; href?: string; run?: () => void; opens?: boolean; destructive?: boolean; disabled?: boolean };

// A row's rare and destructive actions (Task 98-4, audit S5): ⋮ with its items, so no Delete sits in a list row until the menu is opened.
// `label` names the button ("More actions for Northside Heating & Air"); `triggerRef` lets the row give focus back to ⋮ later.
export function RowMenu({ label, items, id, triggerRef, disabled = false }: { label: string; items: RowMenuItem[]; id?: string; triggerRef?: Ref<HTMLButtonElement>; disabled?: boolean }) {
  const ownId = useId();
  const triggerId = id ?? ownId;
  const handoff = useRef(false);
  const pick = (item: RowMenuItem) => {
    if (item.opens) {
      handoff.current = true;
      document.getElementById(triggerId)?.focus(); // what a dialog opened next remembers, so it gives focus back here
    }
    item.run?.();
  };
  const safe = items.filter((item) => !item.destructive);
  const risky = items.filter((item) => item.destructive);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        id={triggerId}
        ref={triggerRef}
        disabled={disabled}
        aria-label={label}
        title={label}
        className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
      >
        <EllipsisVertical aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-52 max-w-(--available-width)"
        finalFocus={() => {
          const keep = !handoff.current;
          handoff.current = false;
          return keep;
        }}
      >
        <DropdownMenuGroup>
          {safe.map((item) =>
            item.href ? (
              <DropdownMenuLinkItem key={item.label} render={<Link href={item.href} />}>
                {item.label}
              </DropdownMenuLinkItem>
            ) : (
              <DropdownMenuItem key={item.label} disabled={item.disabled} onClick={() => pick(item)}>
                {item.label}
              </DropdownMenuItem>
            ),
          )}
        </DropdownMenuGroup>
        {safe.length > 0 && risky.length > 0 && <DropdownMenuSeparator />}
        {risky.map((item) => (
          <DropdownMenuItem key={item.label} variant="destructive" disabled={item.disabled} onClick={() => pick(item)}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";

// The labels of custom fields that have no value, kept out of the way until asked for.
export function EmptyFields({ labels }: { labels: string[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className="flex flex-col gap-2">
      <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)} className="w-fit">
        {open ? "Hide empty fields" : `Show ${labels.length} empty ${labels.length === 1 ? "field" : "fields"}`}
      </Button>
      <dl id={listId} hidden={!open} className="grid grid-cols-[minmax(8rem,12rem)_1fr] gap-x-4 gap-y-2 text-sm">
        {labels.map((label) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>Not set</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

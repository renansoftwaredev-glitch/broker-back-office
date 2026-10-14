"use client";

import { CircleAlert, Search } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { GroupIcon } from "@/components/workflow-icons";
import { searchStepPicks } from "@/lib/automation/step-picker";

// The step picker (Task 95i, direction §2.4), also the builder's "what starts it" picker: a search field that drives a listbox (a combobox
// with aria-activedescendant, so focus stays in the field while ↑/↓ move through the choices), the choices by job with one sentence each
// and, for a step whose connection is missing, what to set up (it can still be added). "Often next" sits above as buttons. Enter adds the
// highlighted choice; Escape closes the panel it sits in (the builder hands focus back to the "+").

export type PickerItem = { id: string; title: string; does: string; group: string; need?: string | null; icon: ReactNode; also?: string };

export function Picker({
  label, items, groups, often = [], placeholder, onPick,
}: {
  label: string; // the listbox's name ("Steps to add")
  items: PickerItem[];
  groups: readonly string[];
  often?: PickerItem[];
  placeholder: string;
  onPick: (id: string) => void;
}) {
  const ids = useId();
  const field = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  // while searching, the group of the best match comes first (a title that holds the words before a sentence that does)
  const [found, shownGroups] = useMemo(() => {
    const matches = searchStepPicks(items, term);
    const order = term.trim() ? [...new Set(matches.map((item) => item.group))] : groups;
    return [order.flatMap((group) => matches.filter((item) => item.group === group)), order] as const;
  }, [items, groups, term]);
  const [active, setActive] = useState(0);
  const current = found[Math.min(active, found.length - 1)];
  const optionId = (id: string) => `${ids}-opt-${id.replace(/[^a-z0-9_-]/gi, "-")}`;

  // focus the search once the panel is open (as a sheet, the dialog opens in the same commit, after this component's own effects)
  useEffect(() => {
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (current) document.getElementById(optionId(current.id))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionId is derived from the stable useId
  }, [current?.id]);

  const keys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!found.length) return;
      const at = Math.min(active, found.length - 1);
      setActive(event.key === "ArrowDown" ? Math.min(at + 1, found.length - 1) : Math.max(at - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (current) onPick(current.id);
    }
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex flex-col gap-3 border-b px-5 pt-1 pb-4">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={field}
            id={`${ids}-search`}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${ids}-list`}
            aria-autocomplete="list"
            aria-activedescendant={current ? optionId(current.id) : undefined}
            aria-label={`Search ${label.toLowerCase()}`}
            aria-describedby={`${ids}-count`}
            autoComplete="off"
            spellCheck={false}
            maxLength={60}
            value={term}
            placeholder={placeholder}
            onChange={(event) => {
              setTerm(event.target.value);
              setActive(0);
            }}
            onKeyDown={keys}
            className="h-11 w-full rounded-md border border-input bg-card pr-3 pl-9 text-[0.9375rem] shadow-xs outline-offset-2 placeholder:text-muted-foreground"
          />
        </div>
        {often.length > 0 && !term.trim() && (
          <div role="group" aria-labelledby={`${ids}-often`} className="flex flex-wrap items-center gap-2">
            <span id={`${ids}-often`} className="meta">
              Often next:
            </span>
            {often.map((item) => (
              <button key={item.id} type="button" className="picker-often" onClick={() => onPick(item.id)}>
                {item.icon}
                {item.title}
              </button>
            ))}
          </div>
        )}
      </div>
      <p id={`${ids}-count`} aria-live="polite" className="sr-only">
        {term.trim() ? `${found.length} ${found.length === 1 ? "match" : "matches"}` : ""}
      </p>
      {found.length === 0 && <p className="meta px-5 py-4">Nothing matches. Try another word, like “text” or “wait”.</p>}
      <div id={`${ids}-list`} role="listbox" aria-label={label} className="flex flex-col gap-1 px-3 pt-3 pb-4">
        {shownGroups.map((group) => {
          const inGroup = found.filter((item) => item.group === group);
          if (!inGroup.length) return null;
          return (
            <div key={group} role="group" aria-label={group} className="flex flex-col pb-2">
              <div aria-hidden="true" className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">
                <GroupIcon group={group} className="size-3.5" />
                {group}
              </div>
              {inGroup.map((item) => {
                const chosen = item.id === current?.id;
                return (
                  <div
                    key={item.id}
                    id={optionId(item.id)}
                    role="option"
                    aria-selected={chosen}
                    aria-labelledby={`${optionId(item.id)}-t`}
                    aria-describedby={`${optionId(item.id)}-d${item.need ? ` ${optionId(item.id)}-n` : ""}`}
                    className="picker-option"
                    onPointerMove={() => !chosen && setActive(found.indexOf(item))}
                    onClick={() => onPick(item.id)}
                  >
                    <span aria-hidden="true" className="flow-tile size-8">
                      {item.icon}
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span id={`${optionId(item.id)}-t`} className="font-medium">
                        {item.title}
                      </span>
                      <span id={`${optionId(item.id)}-d`} className="text-[0.8125rem] leading-5 text-muted-foreground">
                        {item.does}
                      </span>
                      {item.need && (
                        <span id={`${optionId(item.id)}-n`} className="flex items-start gap-1.5 text-[0.8125rem] leading-5 font-medium text-warning">
                          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                          {item.need}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <p aria-hidden="true" className="picker-keys">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> to move
        </span>
        <span>
          <kbd>Enter</kbd> to add
        </span>
        <span>
          <kbd>Esc</kbd> to close
        </span>
      </p>
    </div>
  );
}

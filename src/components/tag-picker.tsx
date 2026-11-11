"use client";

import { X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { control, FormError } from "@/components/text-field";
import { tagKey, tagKeys, tagWords } from "@/lib/contacts/tags";
import { humanize } from "@/lib/format";
import { cn } from "@/lib/utils";

// The tag picker on Add and Edit contact (Task QF-2, QA-1 C1): the contact's tags as chips in words, each with its own Remove, and a field
// that lists the client's tags (its options and the tags its contacts carry) as you type. A combobox with manual selection (review I2): no
// option is active until ↑/↓ reaches one, and focus stays in the field. Enter adds the option reached, else the words typed (the tag with
// those words, or a new one); in an empty field with no option reached, Enter sends the form as in any other field. Escape closes the list.
// "Add new tag" adds what was typed, as a key. Each tag is sent as a hidden input named `id`; words still in the field when the form is sent
// go too (the field has the same name), so nothing typed is lost. The server stores every tag as a key (tagKeys).
export function TagPicker({ id, label, options, defaultValue = [], error }: {
  id: string;
  label: string;
  options: readonly string[]; // the client's tags: its options (keys), then the tags its contacts carry
  defaultValue?: readonly string[];
  error?: string | null;
}) {
  const ids = useId();
  const field = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<string[]>([...defaultValue]);
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // -1: no option reached with ↑/↓
  const [said, setSaid] = useState("");

  const words = tagWords(typed);
  const known = [...chosen, ...options]; // the chosen tags first, as the server keeps a contact's own tags first (review I3)
  const matches = options.filter((o) => !chosen.includes(o) && tagWords(o).includes(words));
  // a tag whose words are exactly what was typed comes first; a new tag is offered only when no tag has those words
  const choices = [
    ...matches.filter((o) => tagWords(o) === words),
    ...matches.filter((o) => tagWords(o) !== words),
    ...(words && !known.some((o) => tagWords(o) === words) ? [tagKey(typed)] : []),
  ];
  const isNew = (key: string) => !known.includes(key);
  const shown = open && choices.length > 0;
  const current = active < choices.length ? active : -1;
  const optionId = (n: number) => `${ids}-opt-${n}`;

  function add(key: string) {
    setChosen((now) => (now.includes(key) ? now : [...now, key]));
    setTyped("");
    setActive(-1);
    setSaid(`Added tag ${humanize(key)}.`);
  }
  function remove(key: string) {
    setChosen((now) => now.filter((t) => t !== key));
    setSaid(`Removed tag ${humanize(key)}.`);
    field.current?.focus(); // the button that was pressed is gone
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const last = choices.length - 1;
      if (last >= 0) setActive(event.key === "ArrowDown" ? (current < 0 ? 0 : Math.min(current + 1, last)) : current < 0 ? last : Math.max(current - 1, 0));
    } else if (event.key === "Enter" && shown && current >= 0) {
      event.preventDefault(); // adds the option reached, and keeps the form
      add(choices[current]!);
    } else if (event.key === "Enter" && words) {
      event.preventDefault(); // adds the words typed, and keeps the form
      const key = tagKeys([typed], known)[0];
      if (key) add(key);
    } else if (event.key === "Escape" && shown) {
      event.preventDefault();
      event.stopPropagation(); // closes the list only, never the panel the form sits in
      setOpen(false);
    }
  }

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {chosen.length > 0 && (
        <ul aria-label={`${label} chosen`} className="flex flex-wrap gap-1.5">
          {chosen.map((tag) => (
            <li key={tag} className="inline-flex h-7 items-center gap-0.5 rounded-full border bg-secondary pr-0.5 pl-2.5 text-sm">
              <input type="hidden" name={id} value={tag} />
              <span className="[overflow-wrap:anywhere]">{humanize(tag)}</span>
              <button
                type="button"
                aria-label={`Remove tag ${humanize(tag)}`}
                onClick={() => remove(tag)}
                className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <input
          ref={field}
          id={id}
          name={id}
          type="text"
          role="combobox"
          aria-expanded={shown}
          aria-controls={`${ids}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown && current >= 0 ? optionId(current) : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={[error ? `${id}-error` : "", `${id}-hint`].filter(Boolean).join(" ")}
          autoComplete="off"
          spellCheck={false}
          maxLength={50}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          className={cn("h-9 w-full", control)}
        />
        <ul
          id={`${ids}-list`}
          role="listbox"
          aria-label={`${label} to add`}
          hidden={!shown}
          className="absolute top-full left-0 z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {choices.map((key, n) => (
            <li
              key={key}
              id={optionId(n)}
              role="option"
              aria-selected={n === current}
              // keeps focus in the field: the press adds, the field stays the combobox
              onMouseDown={(event) => {
                event.preventDefault();
                add(key);
              }}
              className={cn("cursor-pointer rounded-sm px-2.5 py-1.5 text-sm [overflow-wrap:anywhere] hover:bg-accent", n === current && "bg-accent")}
            >
              {isNew(key) ? `Add new tag “${humanize(key)}”` : humanize(key)}
            </li>
          ))}
        </ul>
      </div>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        Type to find one of this client&rsquo;s tags, or to add a new one.
      </p>
      <FormError id={`${id}-error`} message={error ?? null} />
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

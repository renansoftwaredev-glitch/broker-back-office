"use client";

import { Delete, Grid3x3, Phone, Search, UserPlus } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { cn } from "cn";
import { AppLink } from "@/components/app-link";
import { CallButton } from "@/components/calls";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type Dialed, dialNumber } from "@/lib/actions/calls";
import { searchContacts } from "@/lib/actions/contacts";
import type { CallReady } from "@/lib/calls/ready";
import { dialE164, missingWords, spokenNumber } from "@/lib/calls/words";
import type { ContactListRow } from "@/lib/contacts/search";

// The top bar's phone button (Task R4b-4, Ruling EN344), on a client's pages: it opens "Make a call", where the person searches the client's
// contacts (name, phone or email: searchContacts, their own session) and presses Call on one, or types a number (the keyboard or the
// keypad). A typed number is called only as a contact of the client: dialNumber finds the contact with that number, or asks "Add … as a
// new contact and call?" and makes one (source Dialer); then the call runs as any Call press (CallButton: My phone, This browser or Both;
// the PhoneProvider's dialer shows a browser call). When calling is not set up the panel says what is missing (missingWords). The client's
// layout renders this inside its PhoneProvider and puts it into the top bar's slot (a portal), so a browser call can start from here.
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const SHOWN = 5; // [A] contacts listed for a search
const WAIT_MS = 250; // [A] a search starts this long after the last key

export function TopBarDialer(props: { clientId: number; ready: CallReady; admin: boolean }) {
  // the slot top-bar.tsx draws; none on the server, so the button appears once the page is hydrated
  const slot = useSyncExternalStore(
    () => () => undefined,
    () => document.querySelector<HTMLElement>('[data-slot="top-bar-phone"]'),
    () => null,
  );
  return slot ? createPortal(<DialerButton {...props} />, slot) : null;
}

function DialerButton({ clientId, ready, admin }: { clientId: number; ready: CallReady; admin: boolean }) {
  const titleId = useId();
  const field = useRef<HTMLInputElement>(null);
  const missing = missingWords(ready, admin);
  return (
    <Popover>
      {/* Ruling EN351: green, the success colour, with the page's light text on it (contrast.test.ts checks both themes) */}
      <PopoverTrigger
        aria-label="Make a call"
        className={cn(
          buttonVariants({ size: "sm" }),
          "bg-success text-primary-foreground not-disabled:hover:bg-success/90 dark:not-disabled:hover:bg-success/90 aria-expanded:bg-success/90 max-md:size-9 max-md:px-0",
        )}
      >
        <Phone aria-hidden="true" className="size-4" />
        <span className="max-lg:sr-only">Call</span>
      </PopoverTrigger>
      <PopoverContent align="end" aria-labelledby={titleId} initialFocus={missing ? true : field} className="w-[min(22rem,calc(100vw-2rem))] gap-3 p-4">
        <h2 id={titleId} className="text-[0.9375rem] font-semibold">
          Make a call
        </h2>
        {missing ? (
          <p className="rounded-md border bg-surface-2 p-3 text-sm">
            {missing.words} {missing.link && <AppLink href={`/clients/${clientId}/settings/${missing.link.slug}`}>{missing.link.text}</AppLink>}
            {missing.link && "."}
          </p>
        ) : (
          <DialPanel clientId={clientId} ready={ready} admin={admin} field={field} />
        )}
      </PopoverContent>
    </Popover>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "0"];

function DialPanel({ clientId, ready, admin, field }: { clientId: number; ready: CallReady; admin: boolean; field: React.RefObject<HTMLInputElement | null> }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; contacts: ContactListRow[] } | null>(null);
  const [pad, setPad] = useState(false);
  const [dialed, setDialed] = useState<Dialed | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const padId = useId();
  const ids = useId();
  const yes = useRef<HTMLButtonElement>(null);
  const asking = !!dialed && "ask" in dialed;
  useEffect(() => {
    if (asking) yes.current?.focus(); // the question takes focus on its yes, so the keyboard answers it at once
  }, [asking]);
  const number = dialE164(q, ready.abroad); // Task C174 (C169): the client's "Allow calls to other countries"
  const term = q.trim();
  const searching = term.length >= 2; // search_contacts matches names, emails and 3 or more digits of a phone

  // the client's contacts for the words typed, the newest search only
  useEffect(() => {
    if (!searching) return;
    let live = true;
    const wait = setTimeout(() => {
      searchContacts(clientId, term, "", 0).then(
        (result) => live && (result.ok ? setFound({ q: term, contacts: result.data.contacts.slice(0, SHOWN) }) : setProblem(result.error)),
        () => live && setProblem(OFFLINE),
      );
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [clientId, term, searching]);

  function type(next: string) {
    setQ(next);
    setDialed(null);
    setProblem("");
  }

  async function dial(create = false) {
    if (busy || !number) return;
    setBusy(true);
    setProblem("");
    try {
      const result = await dialNumber({ clientId, number: q, create });
      if (result.ok) setDialed(result.data);
      else setProblem(result.error);
    } catch {
      setProblem(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  const contacts = searching && found?.q === term ? found.contacts : null;
  // fix round 1, m6: what changed, said once to screen readers (results arrive later; a keypad press keeps focus on the key)
  const heard = [
    number ? `${spokenNumber(number)}, ready to call.` : "",
    contacts ? (contacts.length === 0 ? "No contact matches." : `${contacts.length} ${contacts.length === 1 ? "contact" : "contacts"} found.`) : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${ids}-q`} className="text-[0.8125rem] font-medium">
          Search contacts or type a number
        </label>
        <div className="flex gap-2">
          <span className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={field}
              id={`${ids}-q`}
              type="search"
              inputMode={pad ? "tel" : "text"}
              autoComplete="off"
              maxLength={100}
              placeholder="Name, phone or email"
              value={q}
              onChange={(event) => type(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && number) {
                  event.preventDefault();
                  void dial();
                }
              }}
              className="h-9 w-full rounded-md border border-input bg-card pr-2 pl-8 text-sm tabular-nums"
            />
          </span>
          <Button type="button" variant="outline" size="icon" aria-label="Keypad" aria-expanded={pad} aria-controls={padId} onClick={() => setPad(!pad)}>
            <Grid3x3 aria-hidden="true" />
          </Button>
        </div>
      </div>

      {pad && (
        <div id={padId} role="group" aria-label="Keypad" className="grid grid-cols-3 gap-2">
          {KEYS.map((key) => (
            <Button key={key} type="button" variant="outline" className="h-11 text-base tabular-nums" aria-label={key === "+" ? "Plus" : undefined} onClick={() => type(q + key)}>
              {key}
            </Button>
          ))}
          <Button type="button" variant="outline" className="h-11" aria-label="Delete the last digit" onClick={() => type(q.slice(0, -1))} aria-disabled={!q}>
            <Delete aria-hidden="true" />
          </Button>
        </div>
      )}

      {contacts && (
        <ul aria-label="Contacts found" className="flex flex-col rounded-md border">
          {contacts.length === 0 && <li className="p-3 text-sm text-muted-foreground">No contact matches.</li>}
          {contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t px-3 py-2 first:border-t-0">
              <span className="min-w-0">
                <span className="block truncate font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground tabular-nums">{[c.phone || "No phone", c.email].filter(Boolean).join(" · ")}</span>
              </span>
              {c.phone && <CallButton clientId={clientId} contactId={c.id} phone={c.phone} ready={ready} admin={admin} />}
            </li>
          ))}
        </ul>
      )}

      {/* kept while the question shows: removing the focused button would send focus to the panel instead of the question's yes */}
      {number && !(dialed && "contactId" in dialed) && (
        <Button type="button" className="h-10 w-full" onClick={() => void dial()} aria-disabled={busy}>
          <Phone aria-hidden="true" />
          Call {spokenNumber(number)}
        </Button>
      )}

      {dialed && "ask" in dialed && (
        <div role="group" aria-labelledby={`${ids}-ask`} className="flex flex-col gap-2 rounded-md border bg-surface-2 p-3">
          <p id={`${ids}-ask`} className="text-sm font-medium">
            Add {dialed.phone} as a new contact and call?
          </p>
          <p className="text-xs text-muted-foreground">The contact is saved with the source Dialer. You can add a name after the call.</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={yes} type="button" size="sm" onClick={() => void dial(true)} aria-disabled={busy}>
              <UserPlus aria-hidden="true" />
              Add and call
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setDialed(null);
                field.current?.focus();
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {dialed && "contactId" in dialed && (
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-md border px-3 py-2">
          <span className="min-w-0">
            <span className="block truncate font-medium">{dialed.name}</span>
            <span className="block text-xs text-muted-foreground tabular-nums">{dialed.phone}</span>
          </span>
          <CallButton key={dialed.contactId} clientId={clientId} contactId={dialed.contactId} phone={dialed.phone} ready={ready} admin={admin} start />
        </div>
      )}

      <p role="status" className="sr-only">
        {heard}
      </p>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

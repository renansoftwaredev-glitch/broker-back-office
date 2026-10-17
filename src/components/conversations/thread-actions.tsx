"use client";

import { Archive, ArchiveRestore, EllipsisVertical, FileDown, MailOpen, Star, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { DetailsButton } from "@/components/conversations/details";
import { leaveThread } from "@/components/conversations/thread-focus";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { archiveConversation, markConversationRead, markConversationUnread, starConversation } from "@/lib/actions/conversations";
import type { ActionResult } from "@/lib/actions/result";
import { CONVERSATIONS_CHANGED } from "@/lib/conversations/words";

// The thread's header actions (Task R4a-1): Star (each person's own), Mark unread, Archive (or Bring back), Open contact, and Details below
// 1280 px. Opening a thread marks it read once (GHL: one shared count), up to the inbound events the page showed (`seen`, Ruling EN261);
// Mark unread and Archive then close it, back to the list. The page keys this by conversation, so nothing carries over from the last one.
// While a change is on its way the buttons stay where they are, focusable, marked aria-disabled, and ignore presses (review L5).
// Each change tells the list and the sidebar's badge ("conversations:changed"); the page refreshes itself (the actions call refresh).
// Task R4a-3: a text that comes in while the thread is open and in view (a live update brings it, with a higher `seen`) is marked read too,
// up to what the page now shows. "More" holds Export conversation (CSV): a POST from a form here, so the conversation is in the body, never
// in an address.
const told = (id: number, unread: number) => window.dispatchEvent(new CustomEvent(CONVERSATIONS_CHANGED, { detail: { id, unread } }));

export function ThreadActions({ id, unread, seen, starred, archived, contactHref, listHref, exportHref }: {
  id: number;
  unread: number;
  seen: number;
  starred: boolean;
  archived: boolean;
  contactHref: string;
  listHref: string;
  exportHref: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [star, setStar] = useState(starred);
  const exportForm = useRef<HTMLFormElement>(null);

  // once per opened conversation, and again when a live update shows a new inbound text or call (`seen` grew) while the page is in view;
  // never on a refresh that brings nothing new in (Mark unread keeps `seen`): only an unread one is written to
  const opened = useRef(false);
  useEffect(() => {
    const later = opened.current; // a live update, not the opening (which marks it read even in a tab opened in the background, as before)
    opened.current = true;
    if (unread === 0 || (later && document.visibilityState !== "visible")) return;
    void markConversationRead({ id, seen }).then((result) => result.ok && told(id, result.data.unread));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a refresh with a new unread count but nothing new seen is not a new opening
  }, [id, seen]);

  async function run(action: () => Promise<ActionResult<null>>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const result = await action();
    setBusy(false);
    if (!result.ok) return setProblem(result.error);
    after?.();
  }

  const icon = cn(buttonVariants({ variant: "ghost", size: "icon" }));
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Tip words={star ? "Starred" : "Star"}>
        <button
          type="button"
          className={cn(icon, star && "text-brand-strong [&_svg]:fill-current")}
          aria-pressed={star}
          aria-label="Star"
          aria-disabled={busy || undefined}
          onClick={() => run(() => starConversation({ id, on: !star }), () => setStar(!star))}
        >
          <Star aria-hidden="true" />
        </button>
      </Tip>
      <Tip words="Mark unread">
        <button
          type="button"
          className={icon}
          aria-label="Mark unread"
          aria-disabled={busy || undefined}
          onClick={() =>
            run(
              () => markConversationUnread({ id }),
              () => {
                told(id, 1);
                leaveThread(id, "Marked unread.");
                router.push(listHref);
              },
            )
          }
        >
          <MailOpen aria-hidden="true" />
        </button>
      </Tip>
      <Tip words={archived ? "Bring back" : "Archive"}>
        <button
          type="button"
          className={icon}
          aria-label={archived ? "Bring back" : "Archive"}
          aria-disabled={busy || undefined}
          onClick={() =>
            run(
              () => archiveConversation({ id, on: !archived }),
              () => {
                leaveThread(id, archived ? "Brought back to the inbox." : "Archived. Show archived lists it.");
                router.push(listHref);
              },
            )
          }
        >
          {archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
        </button>
      </Tip>
      <Tip words="Open contact">
        <Link href={contactHref} className={icon} aria-label="Open contact">
          <UserRound aria-hidden="true" />
        </Link>
      </Tip>
      <DropdownMenu>
        <Tip words="More">
          <DropdownMenuTrigger className={icon} aria-label="More for this conversation">
            <EllipsisVertical aria-hidden="true" />
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onClick={() => exportForm.current?.requestSubmit()}>
            <FileDown aria-hidden="true" />
            Export conversation (CSV)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* the download: the page stays, the browser saves the file */}
      <form ref={exportForm} method="post" action={exportHref} hidden>
        <input type="hidden" name="c" value={id} />
      </form>
      <DetailsButton />
      {problem && (
        <p role="alert" className="basis-full text-right text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

function Tip({ words, children }: { words: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  );
}

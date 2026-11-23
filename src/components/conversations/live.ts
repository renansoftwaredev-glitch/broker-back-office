"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { loadBrowserSupabase } from "@/lib/supabase/lazy-browser";

// Live updates in the inbox (Task R4a-3, Ruling EN266): one Realtime subscription to the client's conversations (postgres_changes on
// public.conversations filtered client_id=eq.<id>; row-level security sends each member only the clients they reach). A conversation row
// changes on every text, email and call, so one subscription covers the list and the open thread.
// - The member's own token is set before joining: a channel that joins with the publishable key alone is refused by the database
//   ("invalid column for filter": anon reads no conversation) and hears nothing. supabase-js keeps the token current after that.
// - Each time the database confirms the subscription ("Subscribed to PostgreSQL": the first join, and every rejoin after the socket
//   dropped) `changed("all")` asks the list to read everything once, because what changed while it was not listening was never heard
//   (fix round 1, I-3). Cost: one more refresh per inbox opened and per reconnect.
// - Other changes come to `changed` as rows, at most once every 500 ms [A] (the first change starts the wait, later ones join it), so a
//   busy client does not refresh the page on every row.
// - When Realtime cannot connect or the browser client cannot load, nothing happens: the page works as it did, with no message.
// - Unsubscribed when the inbox unmounts or the client changes. `live` says whether changes are being heard (data-live="on" on the list).
const WAIT_MS = 500;

/** The columns of a changed conversation the list compares with what it shows. C600: Realtime sends only the columns a member may read,
 *  never the preview (its words come through conversation_previews), so a change is known by updated_at. */
export type LiveRow = { id: number; unread: number; last_at: string; inbound_seq: number; updated_at: string; archived_at: string | null };

/** Whether the list already shows this changed row (a person's own action, which refreshed the page): the same unread count, time, inbound
 *  count and updated_at, so a change only the preview shows (a call's line once it ends) still reads the page again (C600 fix round 1, M4).
 *  A row that belongs out of this view (archived or not) counts as shown when the list does not hold it. */
export function liveRowShown(row: { unread: number; lastAt: string; inboundSeq: number; updatedAt: string } | undefined, r: LiveRow, archivedTab: boolean): boolean {
  if ((r.archived_at !== null) !== archivedTab) return !row; // it belongs out of this view
  return !!row && row.unread === r.unread && Date.parse(row.lastAt) === Date.parse(r.last_at) && row.inboundSeq === r.inbound_seq && Date.parse(row.updatedAt) === Date.parse(r.updated_at);
}
/** Rows that changed, or "all": the subscription (re)started and anything may have changed meanwhile. */
export type LiveChange = LiveRow[] | "all";
type Listener = { changed: (change: LiveChange) => void; live: (on: boolean) => void };
// What the subscription uses of the browser's Supabase client (a fake in tests/unit/conversations/live.test.ts)
type Channel = {
  on: (type: string, filter: object, callback: (payload: never) => void) => Channel;
  subscribe: (callback: (status: string) => void) => unknown;
};
export type LiveClient = {
  auth: { getSession: () => Promise<{ data: { session: { access_token: string } | null } }> };
  realtime: { setAuth: (token: string) => Promise<unknown> | unknown };
  channel: (name: string) => Channel;
  removeChannel: (channel: never) => Promise<unknown>;
};

/** Subscribes to the client's conversations; returns the function that stops it. Never throws. */
export function watchConversations(supabase: LiveClient, clientId: number, { changed, live }: Listener): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rows: LiveRow[] = [];
  let channel: Channel | null = null;
  void (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (stopped || !data.session) return;
      await supabase.realtime.setAuth(data.session.access_token);
      if (stopped) return;
      channel = supabase
        .channel(`inbox:${clientId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: `client_id=eq.${clientId}` }, (payload: { new?: object }) => {
          if (stopped) return;
          if (payload.new && "id" in payload.new) rows.push(payload.new as LiveRow);
          if (timer !== undefined) return; // a refresh is already on its way
          timer = setTimeout(() => {
            timer = undefined;
            const heard = rows;
            rows = [];
            if (!stopped) changed(heard);
          }, WAIT_MS);
        })
        .on("system", {}, (payload: { extension?: string; status?: string }) => {
          if (stopped || payload?.extension !== "postgres_changes") return;
          const ok = payload.status === "ok";
          live(ok);
          if (ok) changed("all"); // (re)subscribed: read everything once (I-3)
        });
      channel.subscribe((status) => {
        if (!stopped && status !== "SUBSCRIBED") live(false);
      });
    } catch {
      // no live updates: the page refreshes as it did before
    }
  })();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (channel) void supabase.removeChannel(channel as never);
  };
}

// What changedSince reads with the browser's Supabase client
type Reader = {
  from: (table: "conversations") => {
    select: (columns: "id") => {
      eq: (column: "client_id", value: number) => { gt: (column: "updated_at", value: string) => { limit: (n: number) => PromiseLike<{ data: unknown[] | null; error: unknown }> } };
    };
  };
};

/** Whether any of the client's conversations changed after `since` (the page's drawing time, the database's clock). One small read under
 *  row-level security, so a (re)subscription reads the whole page again only when something changed meanwhile; unanswered counts as
 *  yes (gate finding, fix round 1: a full refresh on every inbox opened slowed the inbox). */
export async function changedSince(supabase: Reader, clientId: number, since: string): Promise<boolean> {
  const { data, error } = await supabase.from("conversations").select("id").eq("client_id", clientId).gt("updated_at", since).limit(1);
  return error !== null || !data || data.length > 0;
}

/** The browser's Supabase client, as the live updates use it (null when it cannot load). */
export async function liveClient(): Promise<(LiveClient & Reader) | null> {
  const make = await loadBrowserSupabase();
  return make ? (make() as unknown as LiveClient & Reader) : null;
}

export function useLiveConversations(clientId: number, changed: (change: LiveChange) => void): boolean {
  const onChange = useEffectEvent(changed);
  const [live, setLive] = useState(false);
  useEffect(() => {
    let gone = false;
    let stop = () => {};
    void liveClient().then(
      (supabase) => {
        if (!supabase || gone) return;
        stop = watchConversations(supabase, clientId, { changed: (change) => onChange(change), live: (on) => !gone && setLive(on) });
      },
      () => {}, // the browser client could not be made: no live updates
    );
    return () => {
      gone = true;
      stop();
      setLive(false);
    };
  }, [clientId]);
  return live;
}

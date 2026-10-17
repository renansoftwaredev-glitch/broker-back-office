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

/** The columns of a changed conversation the list compares with what it shows. */
export type LiveRow = { id: number; unread: number; last_at: string; inbound_seq: number; preview: string; archived_at: string | null };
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

export function useLiveConversations(clientId: number, changed: (change: LiveChange) => void): boolean {
  const onChange = useEffectEvent(changed);
  const [live, setLive] = useState(false);
  useEffect(() => {
    let gone = false;
    let stop = () => {};
    void loadBrowserSupabase().then((make) => {
      if (!make || gone) return;
      try {
        stop = watchConversations(make() as unknown as LiveClient, clientId, { changed: (change) => onChange(change), live: (on) => !gone && setLive(on) });
      } catch {
        // the browser client could not be made: no live updates
      }
    });
    return () => {
      gone = true;
      stop();
      setLive(false);
    };
  }, [clientId]);
  return live;
}

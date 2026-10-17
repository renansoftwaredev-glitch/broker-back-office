"use client";

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useEffectEvent, useState } from "react";
import { loadBrowserSupabase } from "@/lib/supabase/lazy-browser";

// Live updates in the inbox (Task R4a-3, Ruling EN266): one Realtime subscription to the client's conversations (postgres_changes on
// public.conversations filtered client_id=eq.<id>; row-level security sends each member only the clients they reach). A conversation row
// changes on every text, email and call, so one subscription covers the list and the open thread. `changed` gets the rows that changed,
// at most once every 500 ms [A] (the first change starts the wait, later ones join it), so a busy client does not refresh the page on
// every row. When Realtime cannot connect (or the browser client cannot load), nothing happens: the page works as it did, with no
// message. Unsubscribed when the inbox unmounts or the client changes. Returns whether changes are being received: from the database's
// "Subscribed to PostgreSQL", which can come seconds after the channel joins (the list marks itself data-live="on").
// ponytail: a change made between the page's render and that moment is not heard; the next change or any action brings it.
const WAIT_MS = 500;

/** The columns of a changed conversation the list compares with what it shows. */
export type LiveRow = { id: number; unread: number; last_at: string; inbound_seq: number; preview: string; archived_at: string | null };

export function useLiveConversations(clientId: number, changed: (rows: LiveRow[]) => void): boolean {
  const onChange = useEffectEvent(changed);
  const [live, setLive] = useState(false);
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rows: LiveRow[] = [];
    let supabase: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;
    void loadBrowserSupabase().then(async (make) => {
      if (!make || gone) return;
      try {
        supabase = make() as unknown as SupabaseClient;
        // the member's own token before joining: a channel that joins with the publishable key alone is refused by the database ("invalid
        // column for filter", anon reads no conversation) and hears nothing; supabase-js keeps the token current after that
        const { data } = await supabase.auth.getSession();
        if (gone || !data.session) return;
        await supabase.realtime.setAuth(data.session.access_token);
        if (gone) return;
        channel = supabase
          .channel(`inbox:${clientId}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: `client_id=eq.${clientId}` }, (payload) => {
            if (payload.new && "id" in payload.new) rows.push(payload.new as LiveRow);
            if (timer !== undefined) return; // a refresh is already on its way
            timer = setTimeout(() => {
              timer = undefined;
              const heard = rows;
              rows = [];
              if (!gone) onChange(heard);
            }, WAIT_MS);
          })
          .on("system", {}, (payload: { extension?: string; status?: string }) => {
            if (!gone && payload?.extension === "postgres_changes") setLive(payload.status === "ok");
          })
          .subscribe((status) => {
            if (!gone && status !== "SUBSCRIBED") setLive(false);
          });
      } catch {
        // no live updates: the page refreshes as it did before
      }
    });
    return () => {
      gone = true;
      clearTimeout(timer);
      setLive(false);
      if (supabase && channel) void supabase.removeChannel(channel);
    };
  }, [clientId]);
  return live;
}

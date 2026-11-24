import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesInsert, TablesUpdate } from "@/lib/database.types";

// The sync code runs with the service role, which row-level security does not limit. scopedDb is its replacement
// for that limit: every operation is tied to one client, so a bug in the sync cannot read or change another client's
// rows. Sync code gets its database through scopedDb and never calls admin.from() itself.

type Tables = Database["public"]["Tables"];
/** The tables that have a client_id column (all of them except agencies, agency_members, clients and packs). */
export type ScopedTable = { [T in keyof Tables]: Tables[T]["Row"] extends { client_id: number } ? T : never }[keyof Tables];

type Functions = Database["public"]["Functions"];
/** The database functions that take the client as `p_client_id` (the ones scopedDb can call for you). */
export type ScopedFunction = { [F in keyof Functions]: Functions[F]["Args"] extends { p_client_id: number } ? F : never }[keyof Functions];

// A row to insert: client_id is set here, so the caller leaves it out (one it gives anyway is replaced).
type NewRow<T extends ScopedTable> = Omit<TablesInsert<T>, "client_id"> & { client_id?: number };
type Changes<T extends ScopedTable> = Omit<TablesUpdate<T>, "client_id"> & { client_id?: number };

// The schema without its views: ReturnType of from() takes its last overload, the views', which is loose only while there is no view
// (grants writer Task 14 added the first, grant_budget_totals).
type NoViews = Omit<Database, "public"> & { public: Omit<Database["public"], "Views"> & { Views: { [_ in never]: never } } };

export function scopedDb(admin: SupabaseClient<Database>, clientId: number) {
  // The builders are typed per table; with the table chosen by the caller they are used loosely inside and typed
  // again on the way out.
  const table = (name: ScopedTable) => admin.from(name) as unknown as ReturnType<SupabaseClient<NoViews>["from"]>;
  const withClient = <R extends { client_id?: number }>(rows: R | R[]) =>
    (Array.isArray(rows) ? rows : [rows]).map((row) => ({ ...row, client_id: clientId }));

  return {
    /**
     * Rows of this client. Chain further filters, order and limit as usual.
     * ponytail: the rows come back untyped (any). Typing them by table name and column list makes tsc run out of memory;
     * the caller (the sync store) gives them a type. Table names and the row shapes passed to insert/upsert/update are checked.
     */
    select: <T extends ScopedTable>(name: T, columns: string) =>
      table(name).select(columns).eq("client_id", clientId) as unknown as ReturnType<ReturnType<typeof table>["select"]>,

    /** Inserts rows with client_id set to this client. */
    insert: <T extends ScopedTable>(name: T, rows: NewRow<T> | NewRow<T>[]) =>
      table(name).insert(withClient(rows) as never),

    /**
     * Inserts or updates rows with client_id set to this client. `onConflict` is required and must name client_id:
     * a conflict key without it could match, and so overwrite, a row of another client. Throws otherwise.
     */
    upsert: <T extends ScopedTable>(name: T, rows: NewRow<T> | NewRow<T>[], options: { onConflict: string; ignoreDuplicates?: boolean }) => {
      if (typeof options?.onConflict !== "string") throw new Error("scopedDb.upsert needs options.onConflict");
      if (!options.onConflict.split(",").some((column) => column.trim() === "client_id")) {
        throw new Error("scopedDb.upsert: onConflict must include client_id");
      }
      return table(name).upsert(withClient(rows) as never, options);
    },

    /** Updates this client's rows. A client_id in `values` is dropped: a row never moves to another client. */
    update: <T extends ScopedTable>(name: T, values: Changes<T>) => {
      const rest: Record<string, unknown> = { ...values };
      delete rest.client_id;
      return table(name).update(rest as never).eq("client_id", clientId);
    },

    /**
     * Calls a database function of this client. `p_client_id` is set here, so the caller leaves it out (one it gives anyway is
     * replaced). Only functions that take a `p_client_id` can be called; the function itself must check that it is for that client.
     */
    rpc: async <F extends ScopedFunction>(name: F, args: Omit<Functions[F]["Args"], "p_client_id">) => {
      const { data, error } = await admin.rpc(name, { ...args, p_client_id: clientId } as never);
      return { data: data as Functions[F]["Returns"] | null, error };
    },

    /** Deletes this client's rows; chain a filter to narrow it down. */
    delete: <T extends ScopedTable>(name: T) => table(name).delete().eq("client_id", clientId),
  };
}

export type ScopedDb = ReturnType<typeof scopedDb>;

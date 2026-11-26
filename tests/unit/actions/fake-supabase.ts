// A stand-in for the Supabase client the actions get from createServerSupabase.
// Every query is recorded; its result is whatever the test registered for "<table>.<operation>"
// (operation = select, insert, update, upsert or delete) or "rpc.<function name>".
// Filters (.eq, .in, .order, ...) are recorded and otherwise ignored: the test decides what comes back.

export type DbError = { code?: string; message?: string; hint?: string | null };
export type Result = { data: unknown; error: DbError | null; count?: number };
export type Call = { key: string; payload?: unknown; options?: unknown; filters: unknown[][] };

const WRITES = new Set(["insert", "update", "upsert", "delete"]);

// Exported so a test that needs two clients at once (the signed-in user's and the service role's) can make a second one.
export class FakeSupabase {
  user: { id: string } | null = { id: "user-1" };
  aal = "aal2"; // Task SEC-1: the session's assurance level in its claims (begin() asks for aal2)
  calls: Call[] = [];
  private results = new Map<string, Result>();
  private queued = new Map<string, Result[]>();

  reset() {
    this.user = { id: "user-1" };
    this.aal = "aal2";
    this.calls = [];
    this.results.clear();
    this.queued.clear();
  }

  /** The query for `key` succeeds with `data`. */
  ok(key: string, data: unknown) {
    this.results.set(key, { data, error: null });
  }

  /** The next query for `key` succeeds with `data`, then the one after it, and so on; once these run out, `ok` applies. */
  okOnce(key: string, data: unknown) {
    this.queued.set(key, [...(this.queued.get(key) ?? []), { data, error: null }]);
  }

  /** The next query for `key` fails with a database error; queued with okOnce's, in order. */
  failOnce(key: string, error: DbError) {
    this.queued.set(key, [...(this.queued.get(key) ?? []), { data: null, error }]);
  }

  /** The client's plan answers as an own account with every module on (made after the plans migration, so the launch backfill did not do it). */
  allModulesOn(clientId: number) {
    this.ok("rpc.client_entitlements", [{ client_id: clientId, all_modules: true, modules: [], usage: {} }]);
  }

  /** The query for `key` is a count query ({ count: "exact", head: true }) that finds `count` rows. */
  count(key: string, count: number) {
    this.results.set(key, { data: null, error: null, count });
  }

  /** The query for `key` fails with a database error. */
  fail(key: string, error: DbError) {
    this.results.set(key, { data: null, error });
  }

  /** Every recorded call for `key`, oldest first. */
  all(key: string): Call[] {
    return this.calls.filter((c) => c.key === key);
  }

  /** The only call for `key`; throws when there is none or several. */
  one(key: string): Call {
    const calls = this.all(key);
    if (calls.length !== 1) throw new Error(`expected one ${key} call, got ${calls.length}`);
    return calls[0]!;
  }

  private run(call: Call): Promise<Result> {
    this.calls.push(call);
    return Promise.resolve(this.queued.get(call.key)?.shift() ?? this.results.get(call.key) ?? { data: null, error: null });
  }

  // A query builder: every method records itself on `call` (a write also names the call), and awaiting it runs the call.
  private query(table: string | null, call: Call) {
    const query: unknown = new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (typeof prop === "symbol") return undefined;
          if (prop === "then") {
            return (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => this.run(call).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            if (table && WRITES.has(prop)) {
              call.key = `${table}.${prop}`;
              call.payload = args[0];
              call.options = args[1]; // upsert's { onConflict }
            } else if (prop !== "select") {
              call.filters.push([prop, ...args]); // .select() only picks columns, or the returned rows after a write
            }
            return query;
          };
        },
      },
    );
    return query;
  }

  from(table: string) {
    return this.query(table, { key: `${table}.select`, filters: [] });
  }

  // rpc results can be chained too (.order, .range, ...); those land in `filters` like any other.
  rpc(name: string, args: unknown) {
    return this.query(null, { key: `rpc.${name}`, payload: args, filters: [] });
  }

  client() {
    return {
      auth: {
        getUser: async () => ({ data: { user: this.user } }),
        getClaims: async () => ({ data: this.user ? { claims: { sub: this.user.id, aal: this.aal } } : null }),
      },
      from: (table: string) => this.from(table),
      rpc: (name: string, args: unknown) => this.rpc(name, args),
    };
  }
}

export const fake = new FakeSupabase();

/** A database error as the actions see it: the raw text must never reach the user. */
export const failure = (code: string, message = `raw database text for ${code}`) => ({ code, message });

/** The text of some markup: tags dropped, entities read, white space collapsed. */
export const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");

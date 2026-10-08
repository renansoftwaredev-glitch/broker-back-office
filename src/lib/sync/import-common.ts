import type { GhlClient } from "@/lib/ghl/client";
import type { SyncMode } from "./cursor";
import { PAGE_SIZE, type Outcome } from "./export-common";
import type { PageRow, PageTable, RecordType, SyncStore } from "./store";

// Shared by the import's phases (import-setup.ts, import-contacts.ts, import-records.ts) and its driver (import.ts).

/**
 * The part of the GHL client the import may use. It is a list on purpose: it holds reads only, so the import cannot change
 * or create anything in GHL.
 */
export type ImportGhl = Pick<GhlClient, "listCustomFields" | "listPipelines" | "searchContacts" | "searchOpportunities" | "listTasks" | "listNotes">;

export type ImportCtx = { ghl: ImportGhl; store: SyncStore; mode: SyncMode };

/**
 * One phase of the import: where its records come from and what to do with one. The driver walks the pages, counts, checks the
 * deadline before every record and keeps the cursor, so a phase only reads and handles.
 */
export type Phase<T> = {
  /** What a record of this phase is called in sync_errors. */
  type: RecordType;
  /** One page of records after `page` (null: the first page), and the page that follows it (null: this was the last). */
  read(page: string | null): Promise<{ items: T[]; next: string | null }>;
  /** The id a failed record is reported under (its GHL id). */
  id(item: T): string;
  /** What happened to the record; a record that holds several (a contact's tasks and notes) answers with one outcome each. */
  handle(item: T): Promise<Outcome | Outcome[]>;
};

/** Every row of a local table (read a page at a time). */
export async function readAll<T extends PageTable>(store: SyncStore, table: T): Promise<PageRow<T>[]> {
  const all: PageRow<T>[] = [];
  let after: number | null = null;
  for (;;) {
    const rows: PageRow<T>[] = await store.page(table, after, PAGE_SIZE);
    all.push(...rows);
    if (rows.length < PAGE_SIZE) return all;
    after = rows[rows.length - 1]!.id;
  }
}

/** A name as a key: lower case, ASCII, words joined by "_" ("Café Ñandú!" is "cafe_nandu"). `fallback` when nothing is left. */
export function slug(name: string, fallback: string): string {
  const key = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return key || fallback;
}

/** `base`, or `base_2`, `base_3`, ... — the first one not in `taken`. The caller adds the one it uses. */
export function freeKey(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** An ISO time for a date GHL sent, or null when there is none or it is not a date. */
export function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

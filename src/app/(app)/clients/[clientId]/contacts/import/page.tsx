"use client";

import { useParams } from "next/navigation";
import Papa from "papaparse";
import { type ChangeEvent, useEffect, useMemo, useState } from "react";
import { control } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { importCsvChunk } from "@/lib/actions/import";
import { formatCount } from "@/lib/format";
import type { ImportRow } from "@/lib/contacts/prepare-import";
import { createBrowserSupabase } from "@/lib/supabase/browser";

const CHUNK_SIZE = 500;
const PREVIEW_ROWS = 20;

type Target = { value: string; label: string; list?: boolean; required?: boolean };
type Warning = { row: number; message: string };
type Result = { created: number; updated: number; warnings: Warning[]; processed: number; error: string | null };

const BASE_TARGETS: Target[] = [
  { value: "first_name", label: "First name" },
  { value: "last_name", label: "Last name" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "source", label: "Source" },
  { value: "tags", label: "Tags", list: true },
];

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const splitList = (text: string) => text.split(/[,;]/).map((part) => part.trim()).filter(Boolean);

export default function ImportContactsPage() {
  const clientId = Number(useParams<{ clientId: string }>().clientId);
  const [fields, setFields] = useState<Target[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [records, setRecords] = useState<Record<string, string>[]>([]);
  const [chosen, setChosen] = useState<Record<string, string>>({}); // column -> target the user picked ("" = skip)
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  // The client's contact custom fields are extra mapping targets.
  useEffect(() => {
    let current = true;
    createBrowserSupabase()
      .from("field_definitions")
      .select("key, label, type, required")
      .eq("client_id", clientId)
      .eq("object", "contact")
      .order("position")
      .then(({ data, error }) => {
        if (!current) return;
        if (error) return setMessage("Could not load this client's custom fields. Reload the page to try again.");
        setFields((data ?? []).map((def) => ({ value: `custom:${def.key}`, label: def.label, list: def.type === "multi-select", required: def.required })));
      });
    return () => {
      current = false;
    };
  }, [clientId]);

  const targets = useMemo(() => [...BASE_TARGETS, ...fields], [fields]);
  // A column named like a target ("Email", "first_name") is mapped to it until the user picks something else.
  const mapping = useMemo(() => {
    const guess = (header: string) =>
      targets.find((t) => squash(t.value.replace(/^custom:/, "")) === squash(header) || squash(t.label) === squash(header))?.value ?? "";
    return Object.fromEntries(headers.map((header) => [header, chosen[header] ?? guess(header)]));
  }, [headers, chosen, targets]);
  const mapped = headers.filter((header) => mapping[header]);
  // Required custom fields only matter for rows that create a contact; the rest of the rows still update.
  const unmappedRequired = fields.filter((t) => t.required && !mapped.some((header) => mapping[header] === t.value));

  function toImportRow(record: Record<string, string>): ImportRow {
    const row: ImportRow = {};
    const tags: string[] = [];
    const custom: Record<string, unknown> = {};
    for (const header of mapped) {
      const value = (record[header] ?? "").trim();
      const target = targets.find((t) => t.value === mapping[header]);
      if (!value || !target) continue;
      if (target.value === "tags") tags.push(...splitList(value));
      else if (target.value.startsWith("custom:")) custom[target.value.slice(7)] = target.list ? splitList(value) : value;
      else row[target.value as "first_name" | "last_name" | "email" | "phone" | "source"] = value;
    }
    return { ...row, tags, custom };
  }

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setResult(null);
    setMessage(null);
    setHeaders([]);
    setRecords([]);
    setChosen({});
    if (!file) return;
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: ({ data, meta }) => {
        if (!meta.fields?.length || data.length === 0) return setMessage("No rows found in this file.");
        setHeaders(meta.fields);
        setRecords(data);
      },
      error: () => setMessage("Could not read this file."),
    });
  }

  async function runImport() {
    setBusy(true);
    setMessage(null);
    setResult(null);
    setDone(0);
    const total: Result = { created: 0, updated: 0, warnings: [], processed: 0, error: null };
    try {
      // One chunk at a time, in order, so rows of a later chunk match contacts the earlier ones created.
      for (let start = 0; start < records.length; start += CHUNK_SIZE) {
        const chunk = records.slice(start, start + CHUNK_SIZE);
        const response = await importCsvChunk(clientId, chunk.map(toImportRow));
        if (!response.ok) {
          total.error = response.error;
          break;
        }
        total.created += response.data.created;
        total.updated += response.data.updated;
        // The action numbers rows within its chunk; the summary numbers them within the file.
        total.warnings.push(...response.data.warnings.map((w) => ({ ...w, row: w.row + start })));
        total.processed = start + chunk.length;
        setDone(total.processed);
      }
    } catch {
      total.error = "Could not reach the server. Check your connection and try again.";
    }
    setResult(total);
    setBusy(false);
  }

  return (
    <div className="flex w-full max-w-4xl flex-col gap-6">
      <h1 className="page-title">Import contacts from CSV</h1>

      <div className="card flex flex-col gap-2 p-5">
        <label htmlFor="csv-file" className="font-medium">CSV file</label>
        <input id="csv-file" type="file" accept=".csv,text/csv" onChange={onFile} disabled={busy} />
        <p className="text-sm text-muted-foreground">
          The first row must hold the column names. A contact whose email (or, failing that, phone) is already in this client is updated:
          empty name, email, phone and source fields are filled, tags are added, and values for mapped custom fields replace the existing
          ones. Tags and multi-select fields take values separated by a comma or semicolon.
        </p>
      </div>

      {message && <p role="alert" className="text-destructive">{message}</p>}

      {headers.length > 0 && (
        <>
          <section aria-labelledby="mapping-heading" className="card flex flex-col gap-3 p-5">
            <h2 id="mapping-heading" className="section-title">Match columns to contact fields</h2>
            {headers.map((header, index) => (
              <div key={header} className="flex flex-wrap items-center gap-2">
                <label htmlFor={`map-${index}`} className="w-64 break-words">
                  {header}
                  <span className="block text-sm text-muted-foreground">e.g. {records[0]?.[header] || "(empty)"}</span>
                </label>
                <select
                  id={`map-${index}`}
                  className={`h-9 ${control}`}
                  value={mapping[header]}
                  disabled={busy}
                  onChange={(event) => setChosen({ ...chosen, [header]: event.target.value })}
                >
                  <option value="">Do not import</option>
                  {targets.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}{t.required ? " (required for new contacts)" : ""}</option>
                  ))}
                </select>
              </div>
            ))}
          </section>

          {unmappedRequired.length > 0 && (
            <p role="status">
              No column is matched to {unmappedRequired.map((t) => t.label).join(", ")}, which {unmappedRequired.length === 1 ? "is" : "are"} required.
              Rows that would create a new contact will be skipped; rows that match an existing contact are still updated.
            </p>
          )}

          <section aria-labelledby="preview-heading" className="card flex min-w-0 flex-col gap-2 p-5">
            <h2 id="preview-heading" className="section-title">Preview</h2>
            {mapped.length === 0 ? (
              <p>Choose at least one column to import.</p>
            ) : (
              <div className="-mx-5 overflow-x-auto">
                <table className="data-table">
                  <caption className="meta mb-1 px-5 text-left">
                    First {Math.min(PREVIEW_ROWS, records.length)} of {formatCount(records.length)} rows
                  </caption>
                  <thead>
                    <tr>
                      {mapped.map((header) => (
                        <th key={header} scope="col">
                          {targets.find((t) => t.value === mapping[header])?.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {records.slice(0, PREVIEW_ROWS).map((record, index) => (
                      <tr key={index}>
                        {mapped.map((header) => (
                          <td key={header}>{record[header]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="flex items-center gap-4">
            <Button type="button" onClick={runImport} disabled={busy || mapped.length === 0}>
              {busy ? "Importing…" : `Import ${formatCount(records.length)} rows`}
            </Button>
            {busy && (
              <>
                <progress value={done} max={records.length} aria-label="Import progress" />
                <span aria-live="polite">{formatCount(done)} of {formatCount(records.length)} rows</span>
              </>
            )}
          </div>
        </>
      )}

      {result && (
        <section aria-labelledby="summary-heading" role="status" className="card flex flex-col gap-2 p-5">
          <h2 id="summary-heading" className="section-title">{result.error ? "Import stopped" : "Import finished"}</h2>
          {result.error && <p className="text-destructive">{result.error} {formatCount(result.processed)} of {formatCount(records.length)} rows were processed before this.</p>}
          <p>
            {formatCount(result.created)} created, {formatCount(result.updated)} updated
            {!result.error && `, ${formatCount(records.length - result.created - result.updated)} skipped`}.
          </p>
          {result.warnings.length > 0 && (
            <>
              <h3 className="font-medium">Warnings (row numbers do not count the header row)</h3>
              <ul className="list-disc pl-6 text-sm">
                {result.warnings.map((w, index) => (
                  <li key={index}>Row {w.row}: {w.message}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}

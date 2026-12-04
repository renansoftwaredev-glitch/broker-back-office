"use client";

import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext, sniffType, type VaultClass } from "@/lib/vault/files";

// Broker P1 Task 6 (spec 6.2, 6.4): one document upload on the agent's file page, the way the owner's link uploads (link-page.tsx): the
// type from the file's bytes, the size checked first, a fresh data key from the server, sealed here, straight to Storage, then the server
// checks it arrived. A refusal is shown next to this upload with Try again; the file and the other uploads are kept.
export function AgentUpload({ code, fileRef, requestId, label, csrf }: { code: string; fileRef: number; requestId: number | null; label: string; csrf: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = `upload-${requestId ?? "extra"}`;
  const base = `/partners/${code}/files/${fileRef}/upload`;

  async function post(path: string, body: object): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "x-csrf": csrf }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
    if (res?.ok && data) return { ok: true, data };
    return { ok: false, message: typeof data?.error === "string" && res?.status === 400 ? data.error : LINK_COPY.uploadFailed };
  }

  function stop(message: string) {
    setError(message);
    setStatus("");
    setBusy(false);
    input.current?.focus();
  }

  async function upload(file: File | undefined) {
    if (!file) return stop(LINK_COPY.uploadMissing);
    if (file.size === 0) return stop(LINK_COPY.uploadEmpty);
    if (file.size > LINK_MAX_FILE_BYTES) return stop(LINK_COPY.uploadSize);
    const mime = sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    if (!mime) return stop(LINK_COPY.uploadType);
    setStatus(LINK_COPY.uploading);
    const begun = await post(base, { requestId, mime, size: file.size });
    if (!begun.ok) return stop(begun.message);
    const { documentId, class: cls, url, key } = begun.data as { documentId: number; class: VaultClass; url: string; key: string };
    const sealed = await seal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), documentContext(documentId, cls));
    const sent = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "Cache-Control": "max-age=0", "x-upsert": "false" },
      body: sealed as Uint8Array<ArrayBuffer>,
    }).catch(() => null);
    if (!sent?.ok) return stop(LINK_COPY.uploadFailed);
    const done = await post(`${base}/${documentId}`, {});
    if (!done.ok) return stop(done.message);
    setBusy(false);
    setStatus(LINK_COPY.uploaded);
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await upload(input.current?.files?.[0]);
    } catch {
      stop(LINK_COPY.uploadFailed);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input ref={input} id={id} type="file" accept="application/pdf,image/jpeg,image/png,image/heic" className="text-sm" aria-describedby={`${id}-status`} />
      <Button type="submit" size="sm" variant="outline" disabled={busy}>
        <Upload aria-hidden="true" />
        {error ? "Try again" : "Upload"}
      </Button>
      <p id={`${id}-status`} role={error ? "alert" : "status"} className={`w-full text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
        {error ?? status}
      </p>
    </form>
  );
}

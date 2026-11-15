"use client";

import { useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { type VaultItem, VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { Button } from "@/components/ui/button";
import { NOT_ON_FILE, type PackAnswer, PROGRAM_WORDS } from "@/lib/funding/lenders";

const masked = (last4: string) => (last4 ? `•••• ${last4}` : "••••");
const BROKER_PROFILE = "broker profile";

// "Not on file yet — add it on the broker profile", with the profile as a link.
function OnProfile({ clientId, words }: { clientId: number; words: string }) {
  return (
    <span>
      {words.slice(0, words.lastIndexOf(BROKER_PROFILE))}
      <AppLink href={`/clients/${clientId}/funding/profile`}>{BROKER_PROFILE}</AppLink>
    </span>
  );
}

// A program's application pack (Funding Task 22, spec §5.2): each question it is known to ask, with its answer and a Copy button; a vault
// answer masked, revealed only through the vault's open (a reason, MFA in the last 5 minutes, logged), its Copy inside that dialog; the
// broker kit as one download per file, each its own logged open, and no zip. Revealing and downloading show only to those who may open
// vault items (`canOpen`).
export function ApplicationPack({
  clientId,
  programKey,
  answers,
  kit,
  canOpen,
}: {
  clientId: number;
  programKey: string;
  answers: PackAnswer[];
  kit: { id: number; file_name: string }[];
  canOpen: boolean;
}) {
  const [item, setItem] = useState<VaultItem | null>(null);
  const [copied, setCopied] = useState("");
  const scans = useScanStatuses(kit.map((f) => f.id)); // fix wave B: a grant document's malware check
  const opener = useRef<HTMLElement | null>(null);
  const show = (next: VaultItem) => (event: { currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
    setItem(next);
  };
  const close = () => {
    setItem(null);
    opener.current?.focus();
  };
  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`Copied: ${label}.`);
    } catch {
      setCopied("Could not copy. Select the answer and copy it.");
    }
  }

  const asked = answers.filter((a) => a.kind === "kit").map((a) => a.label);
  const listed = answers.filter((a) => a.kind !== "kit");
  const heading = `program-${programKey}-pack`;

  // the region is named with its program as well ("Kapitus Sales Partner Application pack"), so two packs are not two landmarks of one name
  return (
    <section aria-labelledby={`program-${programKey}-name ${heading}`} className="flex flex-col gap-3 border-t pt-3">
      <h4 id={heading} className="font-medium">
        {PROGRAM_WORDS.pack}
      </h4>
      {listed.length > 0 && (
        <ul className="flex flex-col gap-3">
          {listed.map((a) => (
            <li key={a.key} className="flex flex-col gap-1 text-sm">
              <span className="font-medium">{a.label}</span>
              {a.kind === "missing" ? (
                <OnProfile clientId={clientId} words={NOT_ON_FILE} />
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="break-words">{a.kind === "text" ? a.text : masked(a.last4)}</span>
                  <span className="meta">{a.from}</span>
                  {a.kind === "text" && (
                    <Button type="button" variant="outline" size="sm" aria-label={`Copy ${a.label}`} onClick={() => void copy(a.label, a.text)}>
                      Copy
                    </Button>
                  )}
                  {a.kind === "vault" && canOpen && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Reveal ${a.label}`}
                      onClick={show({ kind: "value", id: a.valueId, name: a.label, lastFour: a.lastFour, copy: true, defaultReason: "submission" })}
                    >
                      Reveal
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {asked.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            {PROGRAM_WORDS.kitAsked}: {asked.join(", ")}
          </p>
          {kit.length === 0 ? (
            <OnProfile clientId={clientId} words={PROGRAM_WORDS.noKit} />
          ) : (
            <>
              <p className="meta">{PROGRAM_WORDS.kitFiles}</p>
              <ul className="flex flex-col gap-2">
                {kit.map((file) => (
                  <li key={file.id} className="flex flex-wrap items-center gap-3">
                    <span className="break-all">{file.file_name}</span>
                    <ScanChip scan={scans[file.id]} />
                    {canOpen && (
                      <Button type="button" variant="outline" size="sm" aria-label={`Download ${file.file_name}`} onClick={show({ kind: "document", id: file.id, name: file.file_name, defaultReason: "submission" })}>
                        Download
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <p role="status" className="meta min-h-5">
        {copied}
      </p>
      {item && <VaultOpenDialog key={`${item.kind}-${item.id}`} item={item} onClose={close} />}
    </section>
  );
}

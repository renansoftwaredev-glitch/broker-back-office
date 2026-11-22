"use client";

import { useEffect, useRef, useState } from "react";

const WAIT_MS = 700; // [A] how long after the last key the check runs
const LONG = "Too long to print in its box on the document. Shorten it.";

/**
 * Task ES-2a (item 4): where JavaScript runs, a moment after the signer stops typing, asks the link's fit route whether this signer's own
 * entries print in their boxes at 6 pt or more. An entry that would not is marked (aria-invalid, its own browser message, and the words
 * below), so "Sign and agree" says why before anything is sent. Without JavaScript, or when the check cannot be reached, nothing is marked
 * and the sign post refuses what does not fit (FIT). Fix round 2 (I2): the name never refuses (it prints smaller, then cut), so it is not asked.
 */
export function FitCheck() {
  const anchor = useRef<HTMLSpanElement>(null);
  const [words, setWords] = useState<string[]>([]);

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asked = 0;
    const entries = () => [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[name^='field-'], textarea[name^='field-']")].filter((el) => el.type !== "checkbox");
    const check = async () => {
      const ask = ++asked;
      const body = new FormData();
      for (const el of entries()) body.set(el.name, el.value);
      try {
        const response = await fetch(`${window.location.pathname.replace(/\/$/, "")}/fit`, { method: "POST", body, headers: { Accept: "application/json" } });
        if (!response.ok || ask !== asked) return;
        const answer = (await response.json()) as { long?: number[] };
        const long = new Set((answer.long ?? []).map(String));
        const found: string[] = [];
        for (const el of entries()) {
          const bad = long.has(el.name.slice(6));
          el.setCustomValidity(bad ? LONG : "");
          if (bad) el.setAttribute("aria-invalid", "true");
          else el.removeAttribute("aria-invalid");
          if (bad) found.push(`${el.labels?.[0]?.textContent?.trim() || "An entry"}: ${LONG}`);
        }
        setWords(found);
      } catch {
        // the check is a help only: the sign post checks again
      }
    };
    const typed = (event: Event) => {
      const el = event.target;
      // an entry (fix round 2, I2: the name and the signing method no longer change what is checked)
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !el.name.startsWith("field-")) return;
      clearTimeout(timer);
      timer = setTimeout(() => void check(), WAIT_MS);
    };
    form.addEventListener("input", typed);
    return () => {
      clearTimeout(timer);
      form.removeEventListener("input", typed);
    };
  }, []);

  return (
    <span ref={anchor} role="status" aria-live="polite" className="text-sm font-medium text-destructive">
      {words.map((w) => (
        <span key={w} className="block">
          {w}
        </span>
      ))}
    </span>
  );
}

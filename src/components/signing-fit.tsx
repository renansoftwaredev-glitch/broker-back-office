"use client";

import { useEffect, useRef, useState } from "react";

const WAIT_MS = 700; // [A] how long after the last key the check runs
const LONG = "Too long to print in its box on the document. Shorten it.";
const LONG_NAME = "Your name is too long to print in its box on the document. Type a shorter form of it, for example without a middle name.";

/**
 * Task ES-2a (item 4): where JavaScript runs, a moment after the signer stops typing, asks the link's fit route whether the name and this
 * signer's own entries print in their boxes at 6 pt or more. An entry that would not is marked (aria-invalid, its own browser message, and
 * the words below), so "Sign and agree" says why before anything is sent. Without JavaScript, or when the check cannot be reached, nothing
 * is marked and the sign post refuses what does not fit (FIT, FIT_NAME).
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
      for (const name of ["name", "method"]) body.set(name, String(new FormData(form).get(name) ?? ""));
      for (const el of entries()) body.set(el.name, el.value);
      try {
        const response = await fetch(`${window.location.pathname.replace(/\/$/, "")}/fit`, { method: "POST", body, headers: { Accept: "application/json" } });
        if (!response.ok || ask !== asked) return;
        const answer = (await response.json()) as { long?: number[]; name?: boolean };
        const long = new Set((answer.long ?? []).map(String));
        const found: string[] = [];
        for (const el of entries()) {
          const bad = long.has(el.name.slice(6));
          el.setCustomValidity(bad ? LONG : "");
          if (bad) el.setAttribute("aria-invalid", "true");
          else el.removeAttribute("aria-invalid");
          if (bad) found.push(`${el.labels?.[0]?.textContent?.trim() || "An entry"}: ${LONG}`);
        }
        const name = form.elements.namedItem("name");
        if (name instanceof HTMLInputElement) {
          name.setCustomValidity(answer.name ? LONG_NAME : "");
          if (answer.name) name.setAttribute("aria-invalid", "true");
          else name.removeAttribute("aria-invalid");
          if (answer.name) found.unshift(LONG_NAME);
        }
        setWords(found);
      } catch {
        // the check is a help only: the sign post checks again
      }
    };
    const typed = (event: Event) => {
      const el = event.target;
      // the name, an entry, or the signing method (ES-2a fix round 1, item 9: Draw instead and Type instead change what prints)
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !(el.name === "name" || el.name === "method" || el.name.startsWith("field-"))) return;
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

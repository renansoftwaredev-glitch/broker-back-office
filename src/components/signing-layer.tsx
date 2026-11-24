"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PdfPages } from "@/components/pdf-pages";
import type { FilledField, SignerField } from "@/components/signing-fields-form";
import { buttonVariants } from "@/components/ui/button";
import { fieldName, FILLED_KINDS, initialsOf } from "@/lib/signing/fields";
import { finishLines, type FormState, hasSignature, type LayerField, leftToDo, leftWords, PRESSED_KINDS, type Todo } from "@/lib/signing/layer";

// The signer page's layer (Task ES-2b, item 1): where JavaScript runs, on top of the sign form, which is unchanged and signs without it (and
// with a screen reader, as before). At every width it draws the pages with the signer's own fields on them (a phone too; a page with no
// fields keeps leading with Open the document); says how many things are left and takes the signer to the next with one press; places the
// signer's one signature (their typed name or drawing) in each signature and initials box with a press of its own, never silently; lists
// what will be signed in a Finish dialog before anything is sent; warns before leaving with entries not sent; and turns the button off while
// it sends. Everything it adds is also in the form below in words; the server checks everything again. Fix round 1 (correctness 1, 2): a
// press is asked only once the pages are drawn (while they load, or when they cannot be shown, the signature goes in each box when the
// signer signs, as without JavaScript: signing never waits on them); the bar's Next does the press when the next thing is a box (one press
// a box, said each time); and every Sign here box is at least 44 by 44 px to press, its words never cut off.

const subscribeNothing = () => () => undefined;
const place = (f: { x: number; y: number; w: number; h: number }) => ({ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
// a box to press: centred on its place, at least 44 by 44 px (WCAG 2.5.8), so a small initials box on a phone still takes a finger
const target = (f: { x: number; y: number; w: number; h: number }) => ({
  left: `${(f.x + f.w / 2) * 100}%`,
  top: `${(f.y + f.h / 2) * 100}%`,
  width: `max(${f.w * 100}%, 44px)`,
  height: `max(${f.h * 100}%, 44px)`,
  transform: "translate(-50%, -50%)",
});
const today = () => new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(new Date());

// the form's state as the layer reads it, from the form's own controls (so it is always what will be posted)
function readForm(form: HTMLFormElement, fields: readonly SignerField[], placed: ReadonlySet<number>): FormState {
  const values: FormState["values"] = {};
  for (const f of fields) {
    if (!FILLED_KINDS.includes(f.kind) || f.prefill) continue;
    const controls = form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[name="field-${f.id}"]`);
    if (f.kind === "checkbox") values[f.id] = (controls[0] as HTMLInputElement | undefined)?.checked ?? false;
    else if (f.kind === "radio") values[f.id] = [...controls].find((c) => (c as HTMLInputElement).checked)?.value ?? "";
    else values[f.id] = controls[0]?.value ?? "";
  }
  const named = (name: string) => form.elements.namedItem(name) as HTMLInputElement | null;
  return {
    values,
    placed,
    consent: named("consent")?.checked ?? true,
    name: named("name")?.value ?? "",
    method: named("method")?.value === "drawn" ? "drawn" : "typed",
    drawn: !!named("signature")?.value,
  };
}

export function SigningLayer({ src, fields, filled }: { src: string | null; fields: SignerField[]; filled: FilledField[] }) {
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const anchor = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [placed, setPlaced] = useState<ReadonlySet<number>>(new Set());
  const [state, setState] = useState<FormState | null>(null);
  const [said, setSaid] = useState("");
  const [sending, setSending] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [drawn, setDrawn] = useState(false); // the pages are drawn: only then is a press asked on a box
  const confirmed = useRef(false);
  const own = fields.filter((f) => !f.prefill);
  const layerFields: LayerField[] = own;
  const form = () => anchor.current?.closest("form") ?? null;

  // the form's state, read again on every entry
  useEffect(() => {
    const f = form();
    if (!f) return;
    const read = () => setState(readForm(f, fields, placed));
    read();
    f.addEventListener("input", read);
    f.addEventListener("change", read);
    return () => {
      f.removeEventListener("input", read);
      f.removeEventListener("change", read);
    };
  }, [fields, placed, ready]);

  // entries not sent: a warning before the page is left, unless the signer is sending a form of this page (signing, paper, decline)
  useEffect(() => {
    const f = form();
    if (!f) return;
    let dirty = false;
    let leaving = false;
    const typed = () => (dirty = true);
    // after the form's own handlers (bubbling): a post the layer held back (things left, the Finish dialog) is not one that leaves
    const submitting = (event: SubmitEvent) => (leaving = leaving || !event.defaultPrevented);
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty || leaving) return;
      event.preventDefault();
      event.returnValue = ""; // older browsers need it set to show the question
    };
    const back = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // the page came back from the browser's history: the button works again
      confirmed.current = false;
      leaving = false;
      setSending(false);
      f.querySelectorAll<HTMLButtonElement>('button[type="submit"]').forEach((b) => (b.disabled = false));
    };
    f.addEventListener("input", typed);
    document.addEventListener("submit", submitting);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pageshow", back);
    return () => {
      f.removeEventListener("input", typed);
      document.removeEventListener("submit", submitting);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pageshow", back);
    };
  }, [ready]);

  // the sign button: once confirmed it sends and turns off; before, what is left is shown, or the Finish dialog
  useEffect(() => {
    const f = form();
    if (!f) return;
    const onSubmit = (event: SubmitEvent) => {
      if (event.target !== f) return;
      if (confirmed.current) {
        setSending(true);
        f.querySelectorAll<HTMLButtonElement>('button[type="submit"]').forEach((b) => (b.disabled = true));
        return;
      }
      event.preventDefault();
      const now = readForm(f, fields, placed);
      const left = leftToDo(layerFields, now, { press: drawn });
      if (left.length > 0) {
        setSaid(`${leftWords(left.length)}: ${left.map((t) => t.words).join("; ")}.`);
        go(left[0]!);
        return;
      }
      setLines(finishLines(layerFields, now, { date: today() }));
      dialog.current?.showModal();
      dialog.current?.querySelector<HTMLButtonElement>("[data-confirm]")?.focus(); // Sign now; Go back and Esc close it
    };
    f.addEventListener("submit", onSubmit);
    return () => f.removeEventListener("submit", onSubmit);
  });

  if (!ready) return <div ref={anchor} hidden />;
  const left = state ? leftToDo(layerFields, state, { press: drawn }) : [];
  const signature = state ? hasSignature(state) : false;

  // takes the signer to a thing left to do: its box on the page, or its control in the form
  function go(todo: Todo) {
    const f = form();
    if (!f) return;
    const target =
      todo.key.startsWith("place-") ? document.getElementById(`layer-${todo.field}`)
      : todo.key.startsWith("field-") ? f.querySelector<HTMLElement>(`[name="field-${todo.field}"]`)
      : todo.key === "consent" ? (f.elements.namedItem("consent") as HTMLElement | null)
      : todo.key === "drawing" ? f.querySelector<HTMLElement>('canvas[aria-label="Signature drawing area"]')
      : (f.elements.namedItem("name") as HTMLElement | null);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    target?.focus({ preventScroll: true });
  }

  // a press on a box: places the signature there, or takes it out; how many things are left after it (null: nothing was placed)
  function press(f: SignerField): number | null {
    if (placed.has(f.id)) {
      setPlaced((p) => new Set([...p].filter((id) => id !== f.id)));
      setSaid(`Took your signature out of ${fieldName(f)}.`);
      return null;
    }
    if (!signature) {
      setSaid(state?.method === "drawn" && state.name.trim() ? "Draw your signature first, then press Sign here." : "Type your name first: it is your signature. Then press Sign here.");
      go({ key: state?.method === "drawn" && state.name.trim() ? "drawing" : "name", words: "" });
      return null;
    }
    const after = new Set([...placed, f.id]);
    setPlaced(after);
    const rest = state ? leftToDo(layerFields, { ...state, placed: after }, { press: drawn }).length : 0;
    setSaid(`Signed here: ${fieldName(f)}. ${leftWords(rest)}.`);
    return rest;
  }

  // the bar's Next: the next thing left; a box is pressed from here (on a phone its place may be small), one box a press, and shown; the
  // focus stays on Next, or goes to the sign button when nothing is left
  function next(todo: Todo) {
    const box = todo.key.startsWith("place-") ? own.find((f) => f.id === todo.field) : undefined;
    if (!box) return go(todo);
    document.getElementById(`layer-${box.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (press(box) === 0) form()?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
  }

  // what a placed box shows: the typed name, its initials, or the drawing
  const drawing = state?.method === "drawn" ? ((form()?.elements.namedItem("signature") as HTMLInputElement | null)?.value ?? "") : "";
  const shown = (f: SignerField) =>
    f.kind === "initials" ? initialsOf(state?.name ?? "") : drawing && f.kind === "signature" ? null : (state?.name ?? "").trim();

  return (
    <div ref={anchor} className="flex flex-col gap-3">
      {/* the bar keeps its height when Next comes and goes, so nothing below it moves under a finger or a pen */}
      <div className="sticky top-0 z-20 -mx-4 flex min-h-[3.75rem] flex-wrap items-center gap-3 border-b bg-card px-4 py-2 sm:min-h-12">
        <p className="text-sm font-medium" aria-live="polite">
          {sending ? "Signing… keep this page open." : leftWords(left.length)}
        </p>
        {!sending && left.length > 0 && (
          <button type="button" className={buttonVariants({ variant: "outline", size: "sm" }) + " min-h-11 sm:min-h-8"} onClick={() => next(left[0]!)}>
            {`Next: ${left[0]!.words}`}
          </button>
        )}
      </div>
      <p role="status" className="text-sm [overflow-wrap:anywhere]">
        {said}
      </p>
      {src && (fields.length > 0 || filled.length > 0) && (
        <section aria-labelledby="layer-pages" className="flex flex-col gap-2">
          <h2 id="layer-pages" className="text-sm font-medium">
            Your fields on the pages
          </h2>
          <p className="meta">
            {drawn
              ? "Press Sign here on each signature box to place your signature there. The boxes to fill in take you to them below."
              : "When you sign, your signature goes in each signature box. You can sign without the pages."}
          </p>
          <PdfPages
            src={src}
            onPages={() => setDrawn(true)}
            onRefused={() => setDrawn(false)}
            overlay={(page) => (
              <>
                {filled
                  .filter((f) => f.page === page)
                  .map((f) => (
                    // the list in the form says each value in words
                    <div key={`v${f.id}`} aria-hidden="true" className="absolute flex items-end overflow-hidden text-[10px] leading-tight text-black" style={place(f)}>
                      <span className="truncate bg-yellow-100 px-0.5">{f.value}</span>
                    </div>
                  ))}
                {own
                  .filter((f) => f.page === page)
                  .map((f) => {
                    const pressed = PRESSED_KINDS.includes(f.kind);
                    const done = pressed && placed.has(f.id);
                    const value = state?.values[f.id];
                    const words = done ? `${fieldName(f)}: signed. Press to take your signature out.` : `Sign here: ${fieldName(f)}`;
                    // an entry the signer types or ticks is a control in the form below (its label, the keyboard's and a screen reader's
                    // way); its box here only takes a pointer there
                    if (FILLED_KINDS.includes(f.kind)) {
                      return (
                        <div
                          key={f.id}
                          aria-hidden="true"
                          onClick={() => go({ key: `field-${f.id}`, words: "", field: f.id })}
                          className="absolute flex cursor-pointer items-end overflow-hidden border-2 border-primary bg-primary/10 text-[10px] leading-tight text-black hover:bg-primary/20"
                          style={place(f)}
                        >
                          <span className="truncate bg-primary px-1 text-primary-foreground">
                            {value === true ? "Ticked" : typeof value === "string" && value.trim() ? value : f.label?.trim() || "Fill in"}
                          </span>
                        </div>
                      );
                    }
                    if (!pressed) {
                      return (
                        <div key={f.id} aria-hidden="true" className="absolute flex items-end overflow-hidden border border-dashed border-primary bg-primary/5 px-0.5 text-[10px] leading-tight text-black" style={place(f)}>
                          <span className="truncate">{f.kind === "name" ? (state?.name ?? "") : f.kind === "date_signed" ? today() : ""}</span>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={f.id}
                        id={`layer-${f.id}`}
                        type="button"
                        aria-label={words}
                        aria-pressed={done}
                        onClick={() => press(f)}
                        className={`absolute flex items-center justify-center overflow-hidden border-2 text-center text-[10px] leading-tight text-black focus-visible:outline-3 focus-visible:outline-offset-2 ${
                          done ? "border-green-700 bg-green-50" : "border-primary bg-primary/10 hover:bg-primary/20"
                        }`}
                        style={target(f)}
                      >
                        {done && shown(f) === null && drawing ? (
                          // eslint-disable-next-line @next/next/no-img-element -- the drawing is this page's own data URL, never a file to optimise
                          <img src={drawing} alt="" className="max-h-full max-w-full object-contain" />
                        ) : done ? (
                          <span className="truncate font-serif text-xs italic">{shown(f)}</span>
                        ) : (
                          <span aria-hidden="true" className="bg-primary px-1 text-primary-foreground">
                            Sign here
                          </span>
                        )}
                      </button>
                    );
                  })}
              </>
            )}
          />
        </section>
      )}
      <dialog ref={dialog} aria-labelledby="layer-finish" aria-describedby="layer-finish-list" className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-lg border bg-card p-0 text-card-foreground backdrop:bg-black/50">
        <div className="flex flex-col gap-4 p-4">
          <h2 id="layer-finish" className="section-title">
            Check before you sign
          </h2>
          <ul id="layer-finish-list" className="flex list-disc flex-col gap-1 pl-5 text-sm [overflow-wrap:anywhere]">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="text-sm">By signing, you agree to use electronic records and signatures for this document.</p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              data-confirm
              className={buttonVariants({ size: "lg" }) + " min-h-11 px-5 text-base"}
              onClick={() => {
                confirmed.current = true;
                dialog.current?.close();
                form()?.requestSubmit();
              }}
            >
              Sign now
            </button>
            <button type="button" className={buttonVariants({ variant: "outline", size: "lg" }) + " min-h-11 px-5 text-base"} onClick={() => dialog.current?.close()}>
              Go back
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

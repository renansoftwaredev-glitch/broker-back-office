// Enter in a form's field as Chromium, Firefox and WebKit handle it (Task QF-6's probes; happy-dom has no implicit submission of its own):
// the keydown goes first, and the page may cancel it. Not cancelled, Enter in an <input> (a text field, a box, a choice) is the implicit
// submission, a click on the form's first submit button (none when it is disabled). Enter on a <select> submits nothing in any of the three.
// Returns whether the page cancelled the key, so a test sees both the cause and, through its action mocks, what would have been sent.
export function pressEnter(target: Element, composing = false): boolean {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: composing });
  target.dispatchEvent(event);
  if (event.defaultPrevented || composing || !(target instanceof HTMLInputElement) || !target.form) return event.defaultPrevented;
  const button = target.form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (button && !button.disabled) button.click();
  return false;
}

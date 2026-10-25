import { expect, test } from "vitest";
import { redact } from "@/lib/automation/redact";

// The signer link (/s/<token>, Task 84a) is masked like a document link: with a scheme, without one, or with %2F for a slash.
test("a signing link is redacted", () => {
  const token = "S".repeat(43);
  expect(redact(`Sign here: https://app.example.test/s/${token} today`)).toBe("Sign here: [signing link] today");
  expect(redact(`app.example.test/s/${token} and app.example.test%2Fs%2F${token}`)).toBe("[signing link] and [signing link]");
  expect(redact("see https://example.test/s/short")).toBe("see https://example.test/s/short");
});

// Task 36: the customer's estimate link (/e/<token>) is masked like the invoice link, so a stored copy never opens it.
test("an estimate link is redacted", () => {
  const token = "E".repeat(43);
  expect(redact(`Accept it here: https://app.example.test/e/${token}`)).toBe("Accept it here: [estimate link]");
  expect(redact(`app.example.test%2Fe%2F${token}`)).toBe("[estimate link]");
  expect(redact("see https://example.test/e/short")).toBe("see https://example.test/e/short");
});

// Task 92-3 (C120): a link encoded twice (%252F, as a form field or a redirect can carry it) or more is masked too, every kind, as SQL does.
test("a link encoded twice or more is redacted", () => {
  const token = "T".repeat(43);
  const kinds = { d: "[document link]", p: "[proposal link]", s: "[signing link]", i: "[invoice link]", e: "[estimate link]" };
  for (const [kind, words] of Object.entries(kinds)) {
    expect(redact(`app.example.test%252F${kind}%252F${token}`), kind).toBe(words);
    expect(redact(`login.test/?next=https%253A%252F%252Fapp.example.test%25252f${kind}%25252f${token}`), kind).toBe(`login.test/${words}`);
  }
  expect(redact(`app.example.test%252Fu%252FeyJjIjoxfQ.${token}`)).toBe("[unsubscribe link]");
  expect(redact(`app.example.test%252Fr%252FeyJjIjoxfQ.${token}`)).toBe("[review link]");
  expect(redact(`100%252 done, see %252Fd%252Fshort`)).toBe(`100%252 done, see %252Fd%252Fshort`); // no token: unchanged
});

// Task 92-3 (C119): a card or SSN written in another script's digits is masked like one in 0-9.
test("a number in another script's digits is redacted", () => {
  expect(redact("card ٤١١١ ١١١١ ١١١١ ١١١١ thanks")).toBe("card [removed] thanks"); // Arabic-Indic
  expect(redact("SSN १२३-४५-६७८९")).toBe("SSN [removed]"); // Devanagari
});

// Ruling EN233 (fix round 1): the customer's pay link (/pay/<body>.<tag>, Task 41) is masked like the invoice and estimate links, with a
// scheme, bare, with %2F or encoded twice or more.
test("a payment link is redacted", () => {
  const link = `TjEyMy5UMEFCQ0RFRjAxMjM0NTY3ODk.${"P".repeat(43)}`;
  expect(redact(`Pay here: https://app.example.test/pay/${link} thanks`)).toBe("Pay here: [payment link] thanks");
  expect(redact(`app.example.test/pay/${link}`)).toBe("[payment link]");
  expect(redact(`app.example.test%2Fpay%2F${link}`)).toBe("[payment link]");
  expect(redact(`login.test/?next=https%253A%252F%252Fapp.example.test%252Fpay%252F${link}`)).toBe("login.test/[payment link]");
  expect(redact("see https://example.test/pay/short.tag")).toBe("see https://example.test/pay/short.tag");
});

// Fix round 1 (m2): the part before a bare link is at most 253 characters (the longest host name), so a long value with no space or slash
// is read in linear time, not tried again from every character.
test("a long value with no space or slash is read quickly", () => {
  for (const filler of ["a".repeat(50_000), "%25".repeat(17_000)]) {
    const start = performance.now();
    expect(redact(filler)).toBe(filler);
    expect(performance.now() - start, filler.slice(0, 3)).toBeLessThan(1500);
  }
});

// Task 92-12 (C127): a link's part after its scheme is at most 255 characters, so a long run of "http://" with no space is not tried
// again from every "http://" to the end (1.1 s on 49 KB before).
test("a long run of http:// is read quickly", () => {
  const run = "http://".repeat(7_000);
  let start = performance.now();
  expect(redact(run)).toBe(run);
  expect(performance.now() - start).toBeLessThan(100);
  // with a link at its end, every link pattern runs: still linear, and the link is still redacted
  start = performance.now();
  expect(redact(`${run}https://app.example.test/d/${"S".repeat(43)}`)).toMatch(/http:\/\/\[document link\]$/);
  expect(performance.now() - start).toBeLessThan(1000);
});

// Fix round 1 (M3): the cap on each kind's own scheme pattern. A host of 255 is one scheme link; a host of 256 is past the cap, so the bare
// pattern takes the tail and leaves the start ("https://hhh"). Any one pattern without its cap (or with a larger one) takes all 256.
test("each kind's scheme link is capped at 255 characters before its marker", () => {
  const tag = "T".repeat(43);
  const kinds: [string, string, string][] = [
    ["d", tag, "[document link]"],
    ["p", tag, "[proposal link]"],
    ["s", tag, "[signing link]"],
    ["i", tag, "[invoice link]"],
    ["e", tag, "[estimate link]"],
    ["u", `eyJjIjoxfQ.${tag}`, "[unsubscribe link]"],
    ["r", `eyJjIjoxfQ.${tag}`, "[review link]"],
    ["pay", `TjEy.${tag}`, "[payment link]"],
    ["b/confirm", tag, "[confirmation link]"], // Task R5b-2 fix round 1 (R1)
    ["b/t", tag, "[booking link]"],
    ["b/reschedule", tag, "[reschedule link]"], // Task R5b-3
    ["b/cancel", tag, "[cancel link]"],
  ];
  for (const [kind, token, words] of kinds) {
    expect(redact(`https://${"h".repeat(255)}/${kind}/${token}`), `${kind} at 255`).toBe(words);
    expect(redact(`https://${"h".repeat(256)}/${kind}/${token}`), `${kind} at 256`).toBe(`https://hhh${words}`);
  }
});

// Task R5b-2 fix round 1 (R1, EN399): the booking page's confirmation link (/b/confirm/<token>) and the one-time link R5b-3 adds
// (/b/t/<token>) keep no token, as the SQL twin (supabase/tests/booking_page.test.sql); a calendar's public link stays as it is.
test("a confirmation link and a one-time booking link are redacted", () => {
  const t = (c: string) => c.repeat(43);
  expect(redact(`a https://x.test/b/confirm/${t("C")} b x.test/b/confirm/${t("D")} c x.test%2Fb%2Fconfirm%2F${t("E")} d login.test/?next=https%253A%252F%252Fx.test%252Fb%252Fconfirm%252F${t("F")} e x.test/b/confirm/short`)).toBe(
    "a [confirmation link] b [confirmation link] c [confirmation link] d login.test/[confirmation link] e x.test/b/confirm/short",
  );
  expect(redact(`a https://x.test/b/t/${t("C")} b x.test/b/t/${t("D")} c x.test%2Fb%2Ft%2F${t("E")} d login.test/?next=https%253A%252F%252Fx.test%252Fb%252Ft%252F${t("F")} e https://x.test/b/northside/diagnostic-visit`)).toBe(
    "a [booking link] b [booking link] c [booking link] d login.test/[booking link] e https://x.test/b/northside/diagnostic-visit",
  );
});

// Task R5b-3: a booking's reschedule and cancel links keep no token either, as the SQL twin (supabase/tests/booking_after.test.sql)
test("a reschedule link and a cancel link are redacted", () => {
  const t = (c: string) => c.repeat(43);
  for (const [kind, words] of [["reschedule", "[reschedule link]"], ["cancel", "[cancel link]"]] as const) {
    expect(redact(`a https://x.test/b/${kind}/${t("C")} b x.test/b/${kind}/${t("D")} c x.test%2Fb%2F${kind}%2F${t("E")} d login.test/?next=https%253A%252F%252Fx.test%252Fb%252F${kind}%252F${t("F")} e x.test/b/${kind}/short`)).toBe(
      `a ${words} b ${words} c ${words} d login.test/${words} e x.test/b/${kind}/short`,
    );
  }
});

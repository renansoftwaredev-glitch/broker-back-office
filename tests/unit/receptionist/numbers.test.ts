import { describe, expect, it } from "vitest";
import { cardScan, isCardRun, maskVoice, saidDigits } from "@/lib/receptionist/numbers";

// Task RXa-2 (spec rx-receptionist-spec.md §8.7, NI4): masking a caller's numbers, and card runs (length, first digits, Luhn last).

describe("maskVoice", () => {
  it("masks every run of 3 or more digits, with spaces, dashes or dots between them", () => {
    expect(maskVoice("my number is 415 555 1234")).toBe("my number is [number]");
    expect(maskVoice("call 415-555-1234 or 415.555.1234")).toBe("call [number] or [number]");
    expect(maskVoice("the code is 123")).toBe("the code is [number]");
    expect(maskVoice("zip 94110, unit 7")).toBe("zip [number], unit 7");
  });
  // Task RXc-2 fix round 1 (EN542 I1): every script's digits are digits (C119): a text's words go through maskVoice too (the gap writer)
  it("masks a run in any script's digits: full-width, Arabic-Indic, Devanagari", () => {
    expect(maskVoice("my number is ４１５ ５５５ １２３４")).toBe("my number is [number]");
    expect(maskVoice("call ٤١٥-٥٥٥-١٢٣٤")).toBe("call [number]");
    expect(maskVoice("code १२३, unit ७")).toBe("code [number], unit ७");
  });
  it("masks every run of 3 or more number words", () => {
    expect(maskVoice("it's four one five, five five five, one two three four")).toBe("it's [number]");
    expect(maskVoice("Oh one two")).toBe("[number]");
  });
  it("keeps times and short numbers readable", () => {
    expect(maskVoice("can you come at 2:30 or 10:30?")).toBe("can you come at 2:30 or 10:30?");
    expect(maskVoice("two or three units, 12 years old")).toBe("two or three units, 12 years old");
    expect(maskVoice("one two")).toBe("one two");
  });
});

// C392 (EN625 K2; fix round 1, EN626 m1): "oh" or O is a zero only as a word of its own, never the end of a word ("studio 5", "Ohio 43215")
describe("saidDigits: 'oh' or O as a zero", () => {
  it("reads oh or O next to a digit as a zero, and leaves a word that ends in o", () => {
    expect(saidDigits("my social is O 7 8 0 5 1 1 2 0")).toBe("my social is 07 8 0 5 1 1 2 0");
    expect(saidDigits("studio 5, Ohio 43215, Toledo 1")).toBe("studio 5, Ohio 43215, Toledo 1");
  });
});

describe("card runs (NI4)", () => {
  const scan = (...turns: string[]) => {
    let run = "";
    const cards: boolean[] = [];
    for (const turn of turns) {
      const r = cardScan(run, turn);
      run = r.run;
      cards.push(r.card);
    }
    return cards;
  };

  it("a card read in four parts, over four turns, is a card at the fourth", () => {
    expect(scan("4242", "4242", "4242", "4242")).toEqual([false, false, false, true]);
    expect(scan("my card is 4242 4242", "4242 4242")).toEqual([false, true]);
  });
  it("an Amex read 4-6-5, and number words", () => {
    expect(scan("3782", "822463", "10005")).toEqual([false, false, true]);
    expect(scan("five five five five five five five five five five five five four four four four")).toEqual([true]);
    expect(scan("4242 4242 4242 4242 is the card")).toEqual([true]); // the run ends at a word
  });
  it("each network's lengths and first digits, Luhn checked last", () => {
    for (const digits of ["4242424242424242", "4222222222222", "4000000000006", "378282246310005", "371449635398431", "340000000000009", "5555555555554444",
      "5100000000000008", "2223003122003222", "2221000000000009", "2720990000000007", "6011111111111117", "6500000000000002", "4000000000000000006"])
      expect(isCardRun(digits), digits).toBe(true);
    // Luhn fails
    expect(isCardRun("4242424242424241")).toBe(false);
    // Luhn passes, but no card has this length and these first digits
    for (const digits of ["360000000000004", "5000000000000009", "5655555555554443", "2220003122003225", "2721003122003229", "3530111333300000", "415555123494116", "5555555555554", "5555555555555555556",
      "42424242424242", "424242424242424242", "", "4242"])
      expect(isCardRun(digits), digits).toBe(false);
  });
  it("a phone number plus a zip, an address, a 10-digit serial and two phone numbers are not cards", () => {
    expect(scan("415 555 1234, 94116")).toEqual([false]); // 15 digits that pass Luhn, but not 34 or 37
    expect(scan("415 555 1234", "94110")).toEqual([false, false]);
    expect(scan("1234 Main Street, apartment 4242 4242")).toEqual([false]);
    expect(scan("the serial is 4242424242")).toEqual([false]);
    expect(scan("415 555 1234 and 415 555 9876")).toEqual([false]);
    expect(scan("4155551234 4155559876")).toEqual([false]); // one run of 20
  });
  it('"oh" is a zero only after another digit (m6)', () => {
    expect(scan("Oh 4242 4242 4242 4242")).toEqual([true]);
    expect(cardScan("", "four oh two")).toEqual({ card: false, run: "402" });
    expect(cardScan("", "oh, okay")).toEqual({ card: false, run: "" });
  });
  // fix round 7 of RXb-2 (EN576): D1 closed: every 13- to 19-digit stretch of a joined run is checked, so a card read straight into more
  // digits is caught; a plain 20-digit run, and two phone numbers read as one run, still are not
  it("a card read straight into more digits is caught, with or without a word between; a plain 20-digit run is not", () => {
    expect(scan("4242 4242 4242 4242 12 27")).toEqual([true]);
    expect(scan("4242 4242 4242 4242 expires 12 27")).toEqual([true]);
    expect(scan("4111 1111 1111 1111 12 Main Street")).toEqual([true]);
    expect(scan("12 4242-4242-4242-4242")).toEqual([true]); // a stretch that starts inside the run
    expect(scan("4242 4242", "4242 4242 12 27")).toEqual([false, true]); // across turns too
    expect(scan("1234 5678 9012 3456 7890")).toEqual([false]);
    expect(scan("4155551234 4155559876")).toEqual([false]);
  });
  it("any other word ends the run: digits a turn ends on carry over, a turn that starts with a word drops them", () => {
    expect(cardScan("", "my card is 4242 4242")).toEqual({ card: false, run: "42424242" });
    expect(cardScan("42424242", "thanks, 4242 4242")).toEqual({ card: false, run: "42424242" });
    expect(cardScan("42424242", "4242 4242 thanks")).toEqual({ card: true, run: "" });
    expect(cardScan("4242", "okay")).toEqual({ card: false, run: "" });
  });
});

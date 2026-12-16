import { describe, expect, it } from "vitest";
import { decodePunycode, encodePunycode, isPunycodeLabel } from "./punycode";

/** RFC 3492, section 7.1: sample strings as code points, and their Punycode. */
const RFC_SAMPLES: [string, number[], string][] = [
  [
    "(A) Arabic (Egyptian)",
    [
      0x0644, 0x064a, 0x0647, 0x0645, 0x0627, 0x0628, 0x062a, 0x0643, 0x0644, 0x0645, 0x0648,
      0x0634, 0x0639, 0x0631, 0x0628, 0x064a, 0x061f,
    ],
    "egbpdaj6bu4bxfgehfvwxn",
  ],
  [
    "(B) Chinese (simplified)",
    [0x4ed6, 0x4eec, 0x4e3a, 0x4ec0, 0x4e48, 0x4e0d, 0x8bf4, 0x4e2d, 0x6587],
    "ihqwcrb4cv8a8dqg056pqjye",
  ],
  [
    "(L) 3<nen>B<gumi><kinpachi><sensei>",
    [0x0033, 0x5e74, 0x0042, 0x7d44, 0x91d1, 0x516b, 0x5148, 0x751f],
    "3B-ww4c5e180e575a65lsy2b",
  ],
  [
    "(R) <sono><supiido><de>",
    [0x305d, 0x306e, 0x30b9, 0x30d4, 0x30fc, 0x30c9, 0x3067],
    "d9juau41awczczp",
  ],
];

describe("decodePunycode and encodePunycode", () => {
  it("match RFC 3492's sample strings both ways", () => {
    for (const [name, codePoints, encoded] of RFC_SAMPLES) {
      const decoded = String.fromCodePoint(...codePoints);
      expect(encodePunycode(decoded), name).toBe(encoded);
      expect(decodePunycode(encoded), name).toBe(decoded);
    }
  });

  it("encode basic code points as they are, then the delimiter", () => {
    // RFC 3492's sample (S).
    expect(encodePunycode("-> $1.00 <-")).toBe("-> $1.00 <--");
    expect(decodePunycode("abc-")).toBe("abc");
  });

  it("decode up to U+10FFFF", () => {
    expect(decodePunycode("dn32g")).toBe("\u{10ffff}");
    expect(encodePunycode("\u{10ffff}")).toBe("dn32g");
  });

  it("refuse what's malformed", () => {
    for (const encoded of [
      // A hyphen is no digit: only the last one delimits, and one at the start delimits nothing.
      "ab-cd",
      "-abc",
      // A digit at or over the threshold continues a delta, so ending on one cuts it short.
      "5",
      "99",
      // A delta too large for exact arithmetic.
      "9".repeat(40),
      // A code point past U+10FFFF, and a surrogate.
      "en32g",
      "ib9b",
      // A non-basic character before the delimiter, and one that isn't a digit.
      "ü-tda",
      "a.b",
    ]) {
      expect(decodePunycode(encoded), encoded).toBeNull();
    }
  });
});

describe("isPunycodeLabel", () => {
  it("takes valid IDNA labels", () => {
    for (const label of [
      "xn--mnchen-3ya", // münchen
      "xn--tda", // ü
      "xn--wgv71a119e", // 日本語
      "xn--r8jz45g", // 例え
      "xn--53h", // ☕
      "xn--9s9h", // 🦊
    ]) {
      expect(isPunycodeLabel(label), label).toBe(true);
    }
  });

  it("refuses a label without the prefix, and one that doesn't decode", () => {
    for (const label of ["mnchen-3ya", "xn--", "xn--ab-cd", `xn--${"9".repeat(40)}`, "xn--ib9b"]) {
      expect(isPunycodeLabel(label), label).toBe(false);
    }
  });

  it("refuses a label that decodes to plain ASCII", () => {
    // `abc-` decodes to `abc`: an ASCII label is never written with xn--.
    expect(decodePunycode("abc-")).toBe("abc");
    expect(isPunycodeLabel("xn--abc-")).toBe(false);
  });

  it("refuses another spelling of a valid label", () => {
    // Upper case digits decode the same, but the label is written in lower case.
    expect(decodePunycode("mnchen-3yA")).toBe("münchen");
    expect(isPunycodeLabel("xn--mnchen-3yA")).toBe(false);
  });

  it("refuses a label whose decoded name IDNA disallows", () => {
    for (const [label, decoded] of [
      // Starts with a combining mark (U+0AC0, a Gujarati vowel sign).
      ["xn--squntreview-xyz", "ીsquntreview"],
      // Control characters.
      ["xn--a", "\u0080"],
      ["xn--abc", decodePunycode("abc")],
      // A format character (zero width joiner), a no-break space, a line separator.
      ["xn--ab-m1t", "a‍b"],
      ["xn--ab-1ca", "a b"],
      ["xn--ab-x3t", "a b"],
      // Private use, and an unassigned code point.
      ["xn--x-ro7g", "x"],
      ["xn--tda68j", "ü͸"],
      // Upper case: IDNA maps it to lower case, so it's never in a label.
      ["xn--mnchen-psa", "mÜnchen"],
      // Not in NFC: e and a combining acute accent rather than é.
      ["xn--ecole-6ed", "école"],
      // Compatibility characters NFKC maps: a digit with a full stop, full width letters.
      ["xn--a-ecp", "a⒈"],
      ["xn--tda9921kdae", "ａｂｃü"],
    ] as const) {
      expect(decodePunycode(label.slice(4)), label).toBe(decoded);
      expect(isPunycodeLabel(label), label).toBe(false);
    }
  });
});

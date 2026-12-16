/**
 * Punycode (RFC 3492) and the IDNA checks on an `xn--` label we can make
 * without Unicode's mapping table: our own, so a host's `xn--` labels are
 * judged the same on every Node version (the URL parser's checks for them
 * have changed between releases). No Node APIs.
 */

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 0x80;
const DELIMITER = "-";
const MAX_CODE_POINT = 0x10ffff;
const ACE_PREFIX = "xn--";
const NON_ASCII = /[\u0080-\u{10ffff}]/u;
/** Controls, format characters, surrogates, private use, unassigned code points, and spaces. */
const DISALLOWED = /[\p{C}\p{Z}]/u;

/** A digit's value (`a`-`z` are 0-25, `0`-`9` are 26-35, either case), or -1. */
function digitValue(char: string): number {
  const code = char.charCodeAt(0);
  if (code >= 0x30 && code <= 0x39) return code - 22;
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  return -1;
}

/** A digit's lower case character. */
function digitChar(value: number): string {
  return String.fromCharCode(value < 26 ? value + 0x61 : value + 22);
}

/** The threshold for the digit at position `k`. */
function threshold(k: number, bias: number): number {
  if (k <= bias) return T_MIN;
  if (k >= bias + T_MAX) return T_MAX;
  return k - bias;
}

/** The bias adaptation function (RFC 3492, section 6.1). */
function adapt(delta: number, points: number, first: boolean): number {
  let scaled = first ? Math.floor(delta / DAMP) : Math.floor(delta / 2);
  scaled += Math.floor(scaled / points);
  let k = 0;
  while (scaled > ((BASE - T_MIN) * T_MAX) / 2) {
    scaled = Math.floor(scaled / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * scaled) / (scaled + SKEW));
}

function isSurrogate(codePoint: number): boolean {
  return codePoint >= 0xd800 && codePoint <= 0xdfff;
}

/**
 * Decodes a Punycode string (without `xn--`), or null when it's malformed: a
 * non-basic character before the last delimiter, a bad digit, a delta cut
 * short, an overflow, or a code point past U+10FFFF or a surrogate.
 */
export function decodePunycode(input: string): string | null {
  const delimiterAt = input.lastIndexOf(DELIMITER);
  const basic = delimiterAt > 0 ? input.slice(0, delimiterAt) : "";
  if (NON_ASCII.test(basic)) return null;
  const output = Array.from(basic, (char) => char.charCodeAt(0));
  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;
  let at = delimiterAt > 0 ? delimiterAt + 1 : 0;
  while (at < input.length) {
    const oldI = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (at >= input.length) return null;
      const digit = digitValue(input.charAt(at++));
      if (digit < 0 || digit > Math.floor((Number.MAX_SAFE_INTEGER - i) / w)) return null;
      i += digit * w;
      const t = threshold(k, bias);
      if (digit < t) break;
      if (w > Math.floor(Number.MAX_SAFE_INTEGER / (BASE - t))) return null;
      w *= BASE - t;
    }
    const length = output.length + 1;
    bias = adapt(i - oldI, length, oldI === 0);
    n += Math.floor(i / length);
    if (n > MAX_CODE_POINT || isSurrogate(n)) return null;
    i %= length;
    output.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...output);
}

/** Encodes a string as Punycode (without `xn--`), digits in lower case. */
export function encodePunycode(input: string): string {
  const codePoints = Array.from(input, (char) => char.codePointAt(0) ?? 0);
  const basic = codePoints.filter((codePoint) => codePoint < INITIAL_N);
  let output = String.fromCharCode(...basic);
  if (basic.length > 0) output += DELIMITER;
  let n = INITIAL_N;
  let delta = 0;
  let bias = INITIAL_BIAS;
  let handled = basic.length;
  while (handled < codePoints.length) {
    const m = Math.min(...codePoints.filter((codePoint) => codePoint >= n));
    delta += (m - n) * (handled + 1);
    n = m;
    for (const codePoint of codePoints) {
      if (codePoint < n) delta++;
      if (codePoint !== n) continue;
      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = threshold(k, bias);
        if (q < t) break;
        output += digitChar(t + ((q - t) % (BASE - t)));
        q = Math.floor((q - t) / (BASE - t));
      }
      output += digitChar(q);
      bias = adapt(delta, handled + 1, handled === basic.length);
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return output;
}

/**
 * Whether a decoded label passes the IDNA (UTS 46) checks we can make without
 * its mapping table: it holds a non-ASCII character, doesn't start with a
 * combining mark, has nothing `DISALLOWED`, and is already lower case and in
 * NFKC (so nothing in it would be mapped, which also means NFC).
 */
function isValidUnicodeLabel(label: string): boolean {
  return (
    NON_ASCII.test(label) &&
    !/^\p{M}/u.test(label) &&
    !DISALLOWED.test(label) &&
    label.toLowerCase() === label &&
    label.normalize("NFKC") === label
  );
}

/**
 * Whether an `xn--` label is a valid IDNA one: it decodes, the result passes
 * `isValidUnicodeLabel`, and encoding it gives back exactly this label (so no
 * other spelling of the same name).
 */
export function isPunycodeLabel(label: string): boolean {
  if (!label.startsWith(ACE_PREFIX)) return false;
  const encoded = label.slice(ACE_PREFIX.length);
  const decoded = decodePunycode(encoded);
  return decoded !== null && isValidUnicodeLabel(decoded) && encodePunycode(decoded) === encoded;
}

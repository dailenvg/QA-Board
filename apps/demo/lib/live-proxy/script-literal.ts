/**
 * A value as a JavaScript literal that can't close the inline `<script>` it
 * sits in: JSON with `<` and the two line separators escaped.
 */
export function scriptLiteral(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

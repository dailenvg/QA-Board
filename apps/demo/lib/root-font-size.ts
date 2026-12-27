/** The page's text size in px (1rem), which the person's own text size setting raises. */
export function rootFontSize(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

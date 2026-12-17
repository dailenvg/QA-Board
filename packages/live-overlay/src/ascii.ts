/** Lower-cases A-Z only, as the HTML spec's keyword matches do (`toLowerCase` maps more than that). */
export function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}

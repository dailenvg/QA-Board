/**
 * What a reaction toggle that didn't stick says (U13, §7.7). Members get `network` (with Retry)
 * or `unavailable`; the guest's refusals join in 4b.
 */
export const REACTION_ERROR = {
  /** W10: no answer, or a server error; worded by what the toggle tried. */
  network: (on: boolean) => (on ? "Couldn't add your reaction." : "Couldn't remove your reaction."),
  /** W19: refused for any other reason. Mirrors the workspace store's own "unavailable". */
  unavailable: "Your reaction didn't save. Reload the page and try again.",
} as const;

/** W11: the network toast's action, which sends the intended state again. */
export const REACTION_RETRY = "Retry";

/** The toast for a refused toggle: `network` for no answer or a 5xx, else `unavailable`. */
export function reactionRefusal(status: number, on: boolean): string {
  return status === 0 || status >= 500 ? REACTION_ERROR.network(on) : REACTION_ERROR.unavailable;
}

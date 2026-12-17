import { boot } from "./boot";

/**
 * The live overlay's entry: a classic script the proxy puts at the top of
 * every page's <head>, right after the page config, so it runs before any of
 * the site's own scripts (D30). Nothing here may break the site: a failure
 * is logged and the page carries on.
 */
try {
  boot(window);
} catch (error) {
  console.error("Squint: the live overlay didn't start", error);
}

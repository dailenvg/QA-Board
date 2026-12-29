import { afterEach, describe, expect, it, vi } from "vitest";
import { BLANK, embedImages } from "./screenshot-files";

const PNG = "data:image/png;base64,cG5n";

/** Answers each address with a PNG. */
function stubFetch() {
  const fetched = vi.fn((_url: string) =>
    Promise.resolve(new Response(new Blob(["png"], { type: "image/png" }))),
  );
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

function copyOf(html: string): Element {
  const copy = document.createElement("html");
  copy.innerHTML = `<body>${html}</body>`;
  return copy;
}

/** Has the page be without the images with "slow" in their address: each loads when told to. */
function stubPageImages() {
  const waiting: HTMLImageElement[] = [];
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    if (!this.src.includes("slow")) return true;
    waiting.push(this);
    return false;
  });
  return waiting;
}

const srcOf = (copy: Element, id: string) =>
  copy.querySelector<HTMLImageElement>(`#${id}`)?.getAttribute("src");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("embedImages", () => {
  it("writes images and backgrounds in, asking for each file once", async () => {
    const fetched = stubFetch();
    const copy = copyOf(
      `<img id="photo" src="https://shop.test/a.png" srcset="https://shop.test/b.png 2x" loading="lazy">
       <div id="box" style='background-image: url("https://shop.test/a.png")'></div>`,
    );
    const { behind } = await embedImages(copy, []);
    expect(srcOf(copy, "photo")).toBe(PNG);
    expect(copy.querySelector("#photo")?.hasAttribute("srcset")).toBe(false);
    expect(copy.querySelector<HTMLElement>("#box")?.style.backgroundImage).toContain(PNG);
    expect(fetched).toHaveBeenCalledOnce();
    // Safari draws neither in time by itself.
    expect(copy.querySelector("#photo")?.getAttribute("decoding")).toBe("sync");
    expect(behind).toContain(PNG);
  });

  it("waits on the page for what it's still loading, never asking apart for what hangs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const waiting = stubPageImages();
    const fetched = stubFetch();
    const slow = (name: string, inside: string) =>
      `<div style='background-image: url("https://shop.test/slow-${name}.png")'>${inside}</div>`;
    const copy = copyOf(
      slow("outer", slow("inner", `<img id="photo" src="https://shop.test/a.png">`)) +
        `<img id="late" src="https://shop.test/slow-late.png">`,
    );
    const embedded = embedImages(copy, []);
    waiting.find(({ src }) => src.includes("late"))?.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(1_500);
    await embedded;
    expect(fetched.mock.calls.map(([url]) => url)).toEqual([
      "https://shop.test/a.png",
      "https://shop.test/slow-late.png",
    ]);
    expect(["photo", "late"].map((id) => srcOf(copy, id))).toEqual([PNG, PNG]);
    expect(copy.innerHTML).not.toContain("slow");
    vi.useRealTimers();
  });

  it("asks again, in a later capture, for a file that didn't come", async () => {
    const copy = () => copyOf(`<img id="photo" src="https://shop.test/late.png">`);
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const first = copy();
    await embedImages(first, []);
    expect(srcOf(first, "photo")).toBe(BLANK);
    stubFetch();
    const second = copy();
    await embedImages(second, []);
    expect(srcOf(second, "photo")).toBe(PNG);
  });

  it("leaves an image's place blank when the answer is an error or a page", async () => {
    const answers = [
      new Response("Not here", { status: 404 }),
      new Response(new Blob(["<p>Log in</p>"], { type: "text/html" })),
    ];
    vi.stubGlobal("fetch", () => Promise.resolve(answers.shift()));
    const copy = copyOf(
      `<img id="gone" src="https://shop.test/a.png"><img id="wall" src="https://shop.test/b.png">`,
    );
    await embedImages(copy, []);
    expect(["gone", "wall"].map((id) => srcOf(copy, id))).toEqual([BLANK, BLANK]);
  });

  it("gives a video that hasn't played its poster", async () => {
    stubFetch();
    const copy = copyOf(`<img id="film" src="${BLANK}">`);
    await embedImages(copy, ["https://shop.test/poster.png"]);
    expect(srcOf(copy, "film")).toBe(PNG);
  });
});

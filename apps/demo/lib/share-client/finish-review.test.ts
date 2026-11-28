import { afterEach, describe, expect, it, vi } from "vitest";
import { namesInMemory, VIEW } from "@/test/share-fixture";
import { createClientStore } from "./client-store";
import { finishReview, newSignOffId } from "./finish-review";
import { signOffSchema } from "../share/schemas";
import { linkSignOffs } from "./own-sign-off";

const TOKEN = "t".repeat(43);
const ID = "00000000-0000-4000-8000-000000000001";
const ANA = { name: "Ana", at: 9, commentCount: 2, openCount: 1 };

afterEach(() => vi.unstubAllGlobals());

function setup(answers: Array<() => Response>) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    sent.push({ url, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    const answer = answers.shift();
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("offline"));
  });
  const kept = new Map<string, string>();
  const signOffs = linkSignOffs(TOKEN, () => ({
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
  }));
  const store = createClientStore(VIEW, { authorName: null, names: namesInMemory(), signOffs });
  return { store, sent };
}

const finish = (store: ReturnType<typeof setup>["store"], note = "") =>
  finishReview(TOKEN, store, { id: ID, name: " Ana ", note });

describe("newSignOffId", () => {
  it("makes a new uuid the server takes, also without randomUUID", () => {
    const first = newSignOffId();
    expect(first).not.toBe(newSignOffId());
    expect(signOffSchema.safeParse({ id: first, name: "Ana" }).success).toBe(true);
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const fallback = newSignOffId();
    expect(fallback).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(signOffSchema.safeParse({ id: fallback, name: "Ana" }).success).toBe(true);
  });
});

describe("finishReview", () => {
  it("sends the press's id, the name trimmed and a note only when there's one", async () => {
    const { store, sent } = setup([
      () => Response.json(ANA, { status: 201 }),
      () => Response.json(ANA, { status: 200 }),
    ]);
    expect(await finish(store)).toEqual({ kind: "finished" });
    expect(await finish(store, " Thanks ")).toEqual({ kind: "finished" });
    expect(sent).toEqual([
      { url: `/api/s/${TOKEN}/sign-off`, body: { id: ID, name: "Ana" } },
      { url: `/api/s/${TOKEN}/sign-off`, body: { id: ID, name: "Ana", note: "Thanks" } },
    ]);
    expect(store.getSnapshot()).toMatchObject({ ownSignOffAt: 9, view: { signOff: ANA } });
  });

  it("shows who finished first on a 409, never as this browser's", async () => {
    const { store } = setup([
      () => Response.json({ error: "signed-off", signOff: ANA }, { status: 409 }),
    ]);
    expect(await finish(store)).toEqual({ kind: "taken", name: "Ana" });
    expect(store.getSnapshot()).toMatchObject({ ownSignOffAt: null, view: { signOff: ANA } });
  });

  it("reads the link again when a 409 names nobody", async () => {
    const { store, sent } = setup([
      () => Response.json({ error: "signed-off", signOff: null }, { status: 409 }),
      () => Response.json({ ...VIEW, signOff: ANA }),
    ]);
    expect(await finish(store)).toEqual({ kind: "taken", name: "Ana" });
    expect(sent.map((call) => call.url)).toEqual([`/api/s/${TOKEN}/sign-off`, `/api/s/${TOKEN}`]);
  });

  it.each([
    [0, "Squint couldn't reach the server, so the review isn't finished yet."],
    [500, "The review isn't finished yet. Try again in a moment."],
    [429, "Too many tries in a short time. Wait a minute, then try again."],
  ])("explains a %i, leaving the review open", async (status, words) => {
    const { store } = setup(status === 0 ? [] : [() => Response.json({ error: "x" }, { status })]);
    const outcome = await finish(store);
    expect(outcome).toMatchObject({ kind: "failed" });
    expect(outcome.kind === "failed" && outcome.message).toContain(words);
    expect(store.getSnapshot().view.signOff).toBeNull();
  });

  it("hands over to the password screen, or to the link's end", async () => {
    const locked = setup([() => Response.json({ error: "password-required" }, { status: 401 })]);
    expect(await finish(locked.store)).toEqual({ kind: "left" });
    expect(locked.store.getSnapshot().locked).toBe(true);
    const gone = setup([() => Response.json({ error: "not-found" }, { status: 404 })]);
    expect(await finish(gone.store)).toEqual({ kind: "left" });
    expect(gone.store.getSnapshot().gone).toBe(true);
  });
});

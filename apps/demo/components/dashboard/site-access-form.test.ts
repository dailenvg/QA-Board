import { describe, expect, it } from "vitest";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import {
  EMPTY_VALUES,
  blurError,
  changeOf,
  firstInvalid,
  modesOf,
  saveErrors,
  type FieldValues,
  type SectionModes,
} from "./site-access-form";

const ERRORS = SITE_ACCESS_COPY.errors;
const SECRET = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const EMPTY: SectionModes = { vercel: "empty", basic: "empty", header: "empty" };
const values = (patch: Partial<FieldValues>): FieldValues => ({ ...EMPTY_VALUES, ...patch });

describe("the site access dialog's form", () => {
  it("opens a row for each saved kind and inputs for the rest", () => {
    expect(modesOf([{ kind: "basic", updatedAt: 0, updatedBy: null, readable: false }])).toEqual({
      vercel: "empty",
      basic: "saved",
      header: "empty",
    });
  });

  it("says nothing on blur for a section left empty, and the problem once it's partly filled", () => {
    expect(blurError("username", EMPTY, EMPTY_VALUES)).toBeNull();
    expect(blurError("password", EMPTY, values({ username: "ana" }))).toBe(ERRORS.passwordMissing);
    expect(blurError("secret", EMPTY, values({ secret: "abc" }))).toBe(ERRORS.secretInvalid);
    expect(blurError("headerName", EMPTY, values({ headerName: "Cookie" }))).toBe(
      ERRORS.headerNameDenied("Cookie"),
    );
    expect(
      blurError("headerValue", EMPTY, values({ headerName: "X-A", headerValue: "a\nb" })),
    ).toBe(ERRORS.headerValueInvalid);
  });

  it("refuses Authorization beside a username and password, saved or typed", () => {
    const typed = values({ username: "a", password: "b", headerName: "Authorization" });
    expect(blurError("headerName", EMPTY, typed)).toBe(ERRORS.authorization);
    const saved: SectionModes = { ...EMPTY, basic: "saved" };
    expect(blurError("headerName", saved, values({ headerName: "authorization" }))).toBe(
      ERRORS.authorization,
    );
    const cleared: SectionModes = { ...EMPTY, basic: "cleared" };
    expect(blurError("headerName", cleared, values({ headerName: "Authorization" }))).toBeNull();
  });

  it("finds every error a Save would meet, the first field first", () => {
    const errors = saveErrors(EMPTY, values({ username: "ana", headerValue: "v" }));
    expect(errors).toEqual({
      password: ERRORS.passwordMissing,
      headerName: ERRORS.headerNameMissing,
    });
    expect(firstInvalid(errors)).toBe("password");
    expect(firstInvalid({})).toBeNull();
  });

  it("sends what's typed, holds a Clear until Save, and keeps the rest", () => {
    const modes: SectionModes = { vercel: "cleared", basic: "saved", header: "replace" };
    expect(changeOf(modes, values({ headerName: " X-A ", headerValue: "v" }))).toEqual({
      vercel: { clear: true },
      header: { set: { name: "X-A", value: "v" } },
    });
    expect(changeOf(EMPTY, values({ secret: ` ${SECRET} ` }))).toEqual({
      vercel: { set: { secret: SECRET } },
    });
  });

  it("changes nothing when nothing's typed or cleared (an empty Replace keeps what's saved)", () => {
    expect(changeOf({ ...EMPTY, vercel: "replace" }, EMPTY_VALUES)).toBeNull();
    // Undo puts a cleared section back to saved, so its Clear is never sent.
    expect(changeOf({ ...EMPTY, vercel: "saved" }, EMPTY_VALUES)).toBeNull();
  });
});

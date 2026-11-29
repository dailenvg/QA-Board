import { afterEach, describe, expect, it, vi } from "vitest";
import { resendKeyedBatchSender, type OutgoingEmail } from "./resend";

/**
 * The keyed batch sender against a stubbed `fetch`: nothing here reaches
 * Resend. Its outcome is typed, never thrown, so the send policy can tell a
 * refusal from a request that may have gone through.
 */

const ENV = { RESEND_API_KEY: "re_test_not_real", EMAIL_FROM: "Squint <hello@squint.test>" };

const EMAIL: OutgoingEmail = {
  to: "ana@acme.test",
  subject: "Cleo commented on Home",
  text: "Hi",
  html: "<p>Hi</p>",
  from: '"Acme via Squint" <hello@squint.test>',
  headers: { "X-Entity-Ref-ID": "abc" },
};

const KEY = { idempotencyKey: "00000000-0000-4000-8000-000000000001" };

function stubFetch(answer: (init: RequestInit) => Promise<Response>) {
  const fetch = vi.fn((_url: string, init: RequestInit) => answer(init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resendKeyedBatchSender", () => {
  it("sends the emails with their headers under the idempotency key", async () => {
    const fetch = stubFetch(() =>
      Promise.resolve(Response.json({ data: [{ id: "email-1" }] }, { status: 200 })),
    );
    expect(await resendKeyedBatchSender(ENV)([EMAIL], KEY)).toEqual({ kind: "sent" });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toMatch(/\/emails\/batch$/);
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(KEY.idempotencyKey);
    expect(JSON.parse(init?.body as string)).toEqual([
      {
        from: EMAIL.from,
        to: EMAIL.to,
        subject: EMAIL.subject,
        text: EMAIL.text,
        html: EMAIL.html,
        headers: EMAIL.headers,
      },
    ]);
  });

  it("answers Resend's error name when it refuses", async () => {
    stubFetch(() =>
      Promise.resolve(
        Response.json(
          { name: "daily_quota_exceeded", message: "Quota", statusCode: 429 },
          { status: 429 },
        ),
      ),
    );
    expect(await resendKeyedBatchSender(ENV)([EMAIL], KEY)).toEqual({
      kind: "refused",
      name: "daily_quota_exceeded",
    });
  });

  it("gives up on a request that doesn't answer in time, as possibly sent", async () => {
    stubFetch(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason as Error));
        }),
    );
    expect(await resendKeyedBatchSender(ENV, 20)([EMAIL], KEY)).toEqual({
      kind: "unanswered",
      reason: "timeout",
    });
  });

  it("treats a fetch that fails as Resend's own application error", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect(await resendKeyedBatchSender(ENV)([EMAIL], KEY)).toEqual({
      kind: "refused",
      name: "application_error",
    });
  });

  it("refuses without Resend settings, sending nothing", async () => {
    const fetch = stubFetch(() => Promise.reject(new Error("never")));
    expect(await resendKeyedBatchSender({})([EMAIL], KEY)).toEqual({
      kind: "refused",
      name: "missing_api_key",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

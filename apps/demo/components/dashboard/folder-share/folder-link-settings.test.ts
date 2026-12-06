import { beforeEach, describe, expect, it, vi } from "vitest";
import { folderLinkSettings } from "./folder-link-settings";

/**
 * The folder link's settings from the dialog (4b-4 PR 7): what each sends, what a saved answer
 * changes, and what a refusal says.
 */

const mocks = vi.hoisted(() => ({ requestDirect: vi.fn() }));

vi.mock("@/lib/store/store", () => ({ requestDirect: mocks.requestDirect }));

const CONTEXT = { ownerName: "Dana", workspaceName: "Acme" };

function settings() {
  const onSaved = vi.fn();
  const onGone = vi.fn();
  return {
    onSaved,
    onGone,
    ...folderLinkSettings({ folderId: "f 1", context: CONTEXT, onSaved, onGone }),
  };
}

beforeEach(() => mocks.requestDirect.mockReset());

describe("a folder link's client name", () => {
  it("sends it cleaned, and takes the server's answer", async () => {
    mocks.requestDirect.mockResolvedValue({ ok: true, value: { clientName: "Bravo" } });
    const { saveClientName, onSaved } = settings();
    expect(await saveClientName("  Bravo  ")).toEqual({ ok: true, value: undefined });
    expect(mocks.requestDirect).toHaveBeenCalledWith(
      "PATCH",
      "/folders/f%201/share-link/settings",
      {
        clientName: "Bravo",
      },
    );
    expect(onSaved).toHaveBeenCalledWith({ clientName: "Bravo" });
  });

  it("clears it when blank", async () => {
    mocks.requestDirect.mockResolvedValue({ ok: true, value: { clientName: null } });
    const { saveClientName, onSaved } = settings();
    await saveClientName("   ");
    expect(mocks.requestDirect.mock.calls[0]?.[2]).toEqual({ clientName: null });
    expect(onSaved).toHaveBeenCalledWith({ clientName: null });
  });

  it("leaves the field's own line for a failure, names who to ask when refused, and rereads a gone link", async () => {
    const { saveClientName, onSaved, onGone } = settings();
    mocks.requestDirect.mockResolvedValueOnce({ ok: false, status: 0, body: null });
    expect(await saveClientName("Bravo")).toEqual({ ok: false, error: "" });
    mocks.requestDirect.mockResolvedValueOnce({
      ok: false,
      status: 403,
      body: { error: "not-allowed", permission: "links.manage" },
    });
    expect(await saveClientName("Bravo")).toEqual({
      ok: false,
      error: "You can no longer change this link. Ask Dana if you need to.",
    });
    mocks.requestDirect.mockResolvedValueOnce({ ok: false, status: 404, body: null });
    await saveClientName("Bravo");
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("a folder link's password", () => {
  it("sends it, or null to remove it, and takes when it was set", async () => {
    const { savePassword, onSaved } = settings();
    mocks.requestDirect.mockResolvedValueOnce({
      ok: true,
      value: { hasPassword: true, passwordSetAt: 5 },
    });
    expect(await savePassword("folder words")).toEqual({ ok: true, value: undefined });
    expect(mocks.requestDirect).toHaveBeenCalledWith("PUT", "/folders/f%201/share-link/password", {
      password: "folder words",
    });
    expect(onSaved).toHaveBeenLastCalledWith({ passwordSetAt: 5 });
    mocks.requestDirect.mockResolvedValueOnce({
      ok: true,
      value: { hasPassword: false, passwordSetAt: null },
    });
    await savePassword(null);
    expect(mocks.requestDirect.mock.calls[1]?.[2]).toEqual({ password: null });
    expect(onSaved).toHaveBeenLastCalledWith({ passwordSetAt: null });
  });

  it("says why it didn't save or wasn't removed, as a review link's does", async () => {
    const { savePassword, onGone } = settings();
    mocks.requestDirect.mockResolvedValueOnce({ ok: false, status: 400, body: null });
    expect(await savePassword("short")).toEqual({ ok: false, error: "Use 8 to 128 characters." });
    mocks.requestDirect.mockResolvedValueOnce({ ok: false, status: 0, body: null });
    expect(await savePassword(null)).toEqual({
      ok: false,
      error: "The password wasn't removed. Check your connection and try again.",
    });
    mocks.requestDirect.mockResolvedValueOnce({ ok: false, status: 404, body: null });
    await savePassword("folder words");
    expect(onGone).toHaveBeenCalledTimes(1);
  });
});

describe("a folder link's invitations", () => {
  it("sends the addresses, and takes the link's new count", async () => {
    mocks.requestDirect.mockResolvedValue({ ok: true, value: { sent: 2, invitedCount: 5 } });
    const { sendInvites, onSaved } = settings();
    expect(await sendInvites(["ana@bravo.test", "leo@bravo.test"])).toEqual({
      ok: true,
      sent: 2,
      invitedCount: 5,
    });
    expect(mocks.requestDirect).toHaveBeenCalledWith("POST", "/folders/f%201/share-link/invites", {
      addresses: ["ana@bravo.test", "leo@bravo.test"],
    });
    expect(onSaved).toHaveBeenCalledWith({ invitedCount: 5 });
  });

  it("answers a refusal as the project dialog's, and rereads a gone link", async () => {
    const { sendInvites, onSaved, onGone } = settings();
    mocks.requestDirect.mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: "members-only",
      body: { error: "members-only", addresses: ["ana@bravo.test"] },
    });
    expect(await sendInvites(["ana@bravo.test"])).toEqual({
      ok: false,
      reason: "members-only",
      addresses: ["ana@bravo.test"],
    });
    mocks.requestDirect.mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: "not-allowed",
      body: { error: "not-allowed", permission: "links.manage" },
    });
    expect(await sendInvites(["ana@bravo.test"])).toMatchObject({
      ok: false,
      reason: "not-allowed",
      message: expect.stringContaining("Ask Dana") as unknown,
    });
    expect(onGone).not.toHaveBeenCalled();
    mocks.requestDirect.mockResolvedValueOnce({
      ok: false,
      status: 404,
      error: "not-found",
      body: { error: "not-found" },
    });
    expect(await sendInvites(["ana@bravo.test"])).toEqual({ ok: false, reason: "gone" });
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

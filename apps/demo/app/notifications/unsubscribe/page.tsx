import type { Metadata } from "next";
import { UnsubscribeConfirm, type UnsubscribeStart } from "@/components/account/UnsubscribeConfirm";
import { describeError } from "@/lib/auth/http";
import { database } from "@/lib/db/database";
import type { UnsubscribeKind } from "@/lib/notify/choices";
import { readUnsubscribeLink } from "@/lib/notify/unsubscribe";
import { verifyUnsubscribeToken } from "@/lib/notify/unsubscribe-token";
import { single, type SearchParams } from "@/lib/search-params";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false },
};

interface UnsubscribePageProps {
  searchParams: Promise<SearchParams>;
}

/**
 * What the link names, read only: its kind of emails from the token itself, then the workspace;
 * `unavailable` (logged by kind) when reading it fails.
 */
async function readStart(token: string): Promise<UnsubscribeStart> {
  let emails: UnsubscribeKind = "guest_activity";
  try {
    const claim = verifyUnsubscribeToken(token);
    if (!claim) return { kind: "invalid" };
    emails = claim.kind;
    const pending = database();
    if (!pending) return { kind: "unavailable", emails };
    const link = await readUnsubscribeLink(await pending, token);
    return link
      ? { kind: "ask", workspaceName: link.workspaceName, emails: link.kind }
      : { kind: "invalid" };
  } catch (error) {
    console.error(`squint notify: unsubscribe page read failed (${describeError(error)})`);
    return { kind: "unavailable", emails };
  }
}

/**
 * The page an email's Unsubscribe link opens (and where
 * `GET /api/notify/unsubscribe` sends a click on the header's link). Opening
 * it only reads: mail scanners open links too, so the change waits for the
 * page's button. Public: it's opened from an inbox, often signed out.
 */
export default async function UnsubscribePage({ searchParams }: UnsubscribePageProps) {
  const token = single((await searchParams).t) ?? "";
  return <UnsubscribeConfirm token={token} start={await readStart(token)} />;
}

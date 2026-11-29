import type { Metadata } from "next";
import { UnsubscribeConfirm, type UnsubscribeStart } from "@/components/account/UnsubscribeConfirm";
import { describeError } from "@/lib/auth/http";
import { database } from "@/lib/db/database";
import { readUnsubscribeLink } from "@/lib/notify/unsubscribe";
import { single, type SearchParams } from "@/lib/search-params";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false },
};

interface UnsubscribePageProps {
  searchParams: Promise<SearchParams>;
}

/** What the link names, read only; `unavailable` (logged by kind) when reading it fails. */
async function readStart(token: string): Promise<UnsubscribeStart> {
  const pending = database();
  if (!pending) return { kind: "unavailable" };
  try {
    const link = await readUnsubscribeLink(await pending, token);
    return link ? { kind: "ask", workspaceName: link.workspaceName } : { kind: "invalid" };
  } catch (error) {
    console.error(`squint notify: unsubscribe page read failed (${describeError(error)})`);
    return { kind: "unavailable" };
  }
}

/**
 * The page a client activity email's Unsubscribe link opens (and where
 * `GET /api/notify/unsubscribe` sends a click on the header's link). Opening
 * it only reads: mail scanners open links too, so the change waits for the
 * page's button. Public: it's opened from an inbox, often signed out.
 */
export default async function UnsubscribePage({ searchParams }: UnsubscribePageProps) {
  const token = single((await searchParams).t) ?? "";
  return <UnsubscribeConfirm token={token} start={await readStart(token)} />;
}

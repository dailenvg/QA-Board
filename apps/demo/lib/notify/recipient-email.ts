import { authOrigin } from "../auth/auth-url";
import type { EmailEnv } from "../email/resend";
import { unsubscribeApiHref, unsubscribePageHref } from "../routes";
import type { NotifyEmail, RecipientLinks } from "./email";
import type { FrozenEmail } from "./flush";
import type { Recipient } from "./settings";
import { unsubscribeToken, type UnsubscribeKind } from "./unsubscribe-token";

/** The one-click value RFC 8058 has a mail provider post to `List-Unsubscribe`. */
export const ONE_CLICK_POST = "List-Unsubscribe=One-Click";

/** What a send freezes for one recipient besides the email itself. */
export interface Envelope {
  workspaceId: string;
  /** The workspace's From (`from-header.ts`); null for `EMAIL_FROM` as it is. */
  from: string | null;
  /** The setting its unsubscribe link turns off (D35): client activity emails unless it says. */
  unsubscribes?: UnsubscribeKind;
}

/**
 * `recipient`'s own copy of an email (D46), a batch's, a digest's or a team
 * email's: `render` gets their unsubscribe page for the footer, and the email
 * gets `List-Unsubscribe` (the one-click endpoint) and
 * `List-Unsubscribe-Post` headers, all by their token for this workspace and
 * the envelope's kind of email. Rendered as the send is claimed, so it's
 * frozen with it.
 */
export function recipientEmail(
  render: (links: RecipientLinks) => NotifyEmail,
  envelope: Envelope,
  recipient: Recipient,
  env: EmailEnv,
): FrozenEmail {
  const origin = authOrigin(env);
  const token = unsubscribeToken(
    {
      userId: recipient.userId,
      workspaceId: envelope.workspaceId,
      kind: envelope.unsubscribes ?? "guest_activity",
    },
    env.AUTH_SECRET,
  );
  const absolute = (path: string) => new URL(path, origin).toString();
  const email = render({ unsubscribeHref: absolute(unsubscribePageHref(token)) });
  return {
    userId: recipient.userId,
    to: recipient.email,
    ...email,
    ...(envelope.from ? { from: envelope.from } : {}),
    headers: {
      "List-Unsubscribe": `<${absolute(unsubscribeApiHref(token))}>`,
      "List-Unsubscribe-Post": ONE_CLICK_POST,
    },
  };
}

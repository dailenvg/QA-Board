import { z } from "zod";
import type { PinPosition } from "../account/audit";
import { MEMBER_SWITCHES, type MemberSwitch } from "../auth/permissions";
import { SITE_ACCESS_KINDS, type SiteAccessKind } from "../live/site-access-schema";
import {
  EXTENSIONS,
  REVIEW_WINDOWS,
  type Extension,
  type ReviewWindowChoice,
} from "../share/review-window";
import { PROJECT_STAGES } from "../store/stage";
import type { ProjectStage } from "../store/types";

/**
 * What the admin panel shows of an audit entry's `meta`: only what
 * `AuditEntry` (`lib/account/audit.ts`) documents as safe to keep, and less.
 * Field names; a review link's new window, or how much it was extended by; a
 * project's new stage (null for none); that a membership came from an
 * invite; a member's switches before and after; how many people an
 * invitation went to (never the keyed HMACs themselves); whether a project
 * sent to ClickUp was assigned (never its ClickUp ids); where a moved pin
 * went from and to (never which comment); and which kinds of site access were
 * saved or removed (never a value). Anything else in `meta` is dropped,
 * whatever it holds.
 */
export interface AuditDetails {
  fields: string[];
  reviewWindow?: ReviewWindowChoice;
  extendBy?: Extension;
  stage?: ProjectStage | null;
  viaInvite?: true;
  switches?: { before: MemberSwitch[]; after: MemberSwitch[] };
  recipients?: number;
  assigned?: boolean;
  moved?: { from: PinPosition; to: PinPosition };
  siteAccess?: SiteAccessKind[];
}

/**
 * A field's name: a short identifier as the app writes them, snake_case
 * (`delete_after`), camelCase (`brandColor`) or hyphenated
 * (`archive-expired`). Never a space, an @, a dot or anything long, so a
 * value someone typed can't pass for one.
 */
const FIELD_NAME = /^[a-z][A-Za-z0-9_-]{0,39}$/;

const switchList = z.array(z.enum(MEMBER_SWITCHES as [MemberSwitch, ...MemberSwitch[]]));

/** A pin's place as `comment.moved` records it: percentages of its surface. */
const pinPosition = z.object({
  x: z.number().finite().min(0).max(100),
  y: z.number().finite().min(0).max(100),
});

/** Each key read on its own, so one odd value never hides the others. */
const metaSchema = z.object({
  fields: z.array(z.unknown()).optional().catch(undefined),
  reviewWindow: z.enum(REVIEW_WINDOWS).optional().catch(undefined),
  extendBy: z.enum(EXTENSIONS).optional().catch(undefined),
  stage: z.enum(PROJECT_STAGES).nullable().optional().catch(undefined),
  source: z.literal("invite").optional().catch(undefined),
  before: switchList.optional().catch(undefined),
  after: switchList.optional().catch(undefined),
  recipients: z.array(z.unknown()).optional().catch(undefined),
  assigned: z.number().optional().catch(undefined),
  from: pinPosition.optional().catch(undefined),
  to: pinPosition.optional().catch(undefined),
  kinds: z.array(z.enum(SITE_ACCESS_KINDS)).min(1).optional().catch(undefined),
});

export function auditDetails(meta: unknown): AuditDetails {
  const parsed = metaSchema.safeParse(meta);
  if (!parsed.success) return { fields: [] };
  const {
    fields,
    reviewWindow,
    extendBy,
    stage,
    source,
    before,
    after,
    recipients,
    assigned,
    from,
    to,
    kinds,
  } = parsed.data;
  return {
    fields: (fields ?? []).filter(
      (field): field is string => typeof field === "string" && FIELD_NAME.test(field),
    ),
    ...(reviewWindow ? { reviewWindow } : {}),
    ...(extendBy ? { extendBy } : {}),
    ...(stage !== undefined ? { stage } : {}),
    ...(source === "invite" ? { viaInvite: true } : {}),
    ...(before && after ? { switches: { before, after } } : {}),
    ...(recipients ? { recipients: recipients.length } : {}),
    ...(assigned !== undefined ? { assigned: assigned > 0 } : {}),
    ...(from && to ? { moved: { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } } } : {}),
    ...(kinds ? { siteAccess: SITE_ACCESS_KINDS.filter((kind) => kinds.includes(kind)) } : {}),
  };
}

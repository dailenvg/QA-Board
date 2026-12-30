"use client";

import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BlobSourceContext } from "@/lib/blob-store/blob-source";
import { reviewCommentHref } from "@/lib/comment-link";
import { createClientBackend, reactingWhile } from "@/lib/share-client/client-backend";
import {
  createClientStore,
  linkTakesReactions,
  toViewerData,
} from "@/lib/share-client/client-store";
import type { DraftStorage } from "@/lib/share-client/draft-storage";
import { linkEditKeys } from "@/lib/share-client/edit-keys";
import { finishReview } from "@/lib/share-client/finish-review";
import { linkSignOffs } from "@/lib/share-client/own-sign-off";
import { linkNameMemory } from "@/lib/share-client/reviewer-name";
import { createServerBlobs } from "@/lib/share-client/server-blobs";
import { useClientRefresh } from "@/lib/share-client/use-client-refresh";
import { useReviewWindow } from "@/lib/share-client/use-review-window";
import { shareIconSrc } from "@/lib/routes";
import type { ClientBrand, ClientComment, ClientView, LockedShare } from "@/lib/share/types";
import { cleanName } from "@/lib/store/actions";
import { useNow } from "@/lib/use-now";
import { ViewerBackendContext } from "@/lib/viewer-backend/backend";
import { Icon } from "../ui/Icon";
import { useIsClient } from "@/lib/use-is-client";
import { CommentPeopleContext, type Authored, type CommentPeople } from "../viewer/comment-people";
import { ViewerSkeleton } from "../viewer/ViewerSkeleton";
import { REPLY_CLOSED_NOTE } from "../viewer/reply-rights";
import { ViewerView } from "../viewer/ViewerView";
import { accentStyle } from "./brand-accent";
import { BrandLockup } from "./BrandLockup";
import { finishedBy, finishedCopy, finishedGuideLine } from "./finished-copy";
import { FinishReviewButton } from "./FinishReviewButton";
import { FolderListLink } from "./FolderListLink";
import { invitationLine } from "./invitation-copy";
import { ReviewCountdown } from "./ReviewCountdown";
import { ReviewGuideTrigger } from "./ReviewGuideTrigger";
import { ShareUnavailable } from "./ShareUnavailable";

interface SharedReviewProps {
  token: string;
  initial: ClientView;
  /** The reviewer's name remembered for this link (its cookie), so the page renders with it. */
  authorName: string | null;
  /** Where an unsent comment is kept for this link, across reloads and the password screen. */
  draftStorage: DraftStorage;
  /** The link asked for its password again: the password screen takes the review's place. */
  onLocked: (locked: LockedShare) => void;
}

/**
 * While the review is open: the phone note (under the comments sheet's
 * header) and the notice. A workspace's link opens the notice with its
 * invitation and names its company as the one who moderates; an anonymous
 * link says "the project owner".
 */
function clientCopy(brand: ClientBrand, project: string, client: string | null) {
  if (!brand.custom) {
    return {
      note: "You can add comments and edit your own until they're resolved. Only the project owner can resolve or delete them.",
      notice:
        "You can browse this project, add comments and edit your own until they're resolved. Only the project owner can resolve or delete them.",
    };
  }
  return {
    note: `You can add comments and edit your own until they're resolved. Only ${brand.name} can resolve or delete them.`,
    notice: `${invitationLine(brand.name, project, client)} Only ${brand.name} can resolve or delete comments.`,
  };
}

/** The notice's icon, by where the review stands. */
const NOTICE_ICON = {
  finished: "finish",
  paused: "pause",
  closed: "clock",
  open: "message",
} as const;

/** On a review link, the server marks the team's comments (and replies). */
const markedTeam = (post: Authored) => post.team === true;

/**
 * The link's people: the team's comments carry the company's badge (its icon
 * at the brand's version, or its default badge without a logo), and say "on
 * the {Company} team" to screen readers.
 * An anonymous link has no company, so no badge.
 */
function sharedPeople(token: string, brand: ClientBrand): CommentPeople {
  return brand.custom
    ? {
        badge: { logoSrc: brand.hasLogo ? shareIconSrc(token, brand.iconVersion) : null },
        teamCompany: brand.name,
        isTeam: markedTeam,
      }
    : { badge: null, teamCompany: null, isTeam: markedTeam };
}

/** The earlier of two moments (epoch ms), ignoring missing ones; null when neither is set. */
function earliest(a: number | null, b: number | null): number | null {
  const set = [a, b].filter((at): at is number => at !== null && Number.isFinite(at));
  return set.length ? Math.min(...set) : null;
}

/** Once the review window is over: the Comment mode's reason, the phone note and the notice. */
const CLOSED = {
  reason: "The review window has closed, so new comments can't be added.",
  note: "The review window has closed. You can still read every comment.",
  notice:
    "The review window has closed, so new comments can't be added. You can still browse this project and read every comment.",
} as const;

/** The link's client comments, any status, and how many are still open: what a Finish counts. */
function clientCounts(comments: readonly ClientComment[]) {
  const clients = comments.filter((comment) => !comment.team);
  return {
    count: clients.length,
    open: clients.filter((comment) => comment.status === "active").length,
  };
}

/** While the team has paused comments: the same three, naming the company that paused them. */
const pausedCopy = (company: string) =>
  ({
    reason: "Comments are paused, so new ones can't be added.",
    note: "Comments are paused. You can still read every comment.",
    notice: `${company} has paused comments for now, so new ones can't be added. You can still browse this project and read every comment.`,
  }) as const;

/**
 * A client's view of a shared project: the same viewer, reading from and
 * writing to the share's server, without moderation controls or any link
 * into a workspace, under the brand of the company that shared it. Nothing is saved to this browser's Squint workspace.
 * Comments are taken until the review window closes, or while the team
 * hasn't paused them, until a guest finishes the review; otherwise it's
 * read-only. A workspace's link offers Finish review.
 */
export function SharedReview({
  token,
  initial,
  authorName,
  draftStorage,
  onLocked,
}: SharedReviewProps) {
  const [store] = useState(() =>
    createClientStore(initial, {
      authorName,
      names: linkNameMemory(token),
      editKeys: linkEditKeys(token),
      signOffs: linkSignOffs(token),
    }),
  );
  const [blobs] = useState(() => createServerBlobs(token));
  const linkBackend = useMemo(
    () => createClientBackend({ token, store, blobs }),
    [token, store, blobs],
  );
  // Client-only: an unsent draft is restored from this tab's sessionStorage on first render.
  const isClient = useIsClient();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const { data, project } = useMemo(() => toViewerData(state), [state]);
  useClientRefresh(token, store);
  useEffect(() => store.carryOverAuthorName(), [store]);
  // This browser's own comments (it holds their edit keys) are known only here, after hydration.
  useEffect(() => store.loadOwnComments(), [store]);
  // So is whether this browser finished the review ("You finished").
  useEffect(() => store.loadOwnSignOff(), [store]);
  const now = useNow();
  const { locked } = state;
  const lockedBrand = state.view.brand;
  const lockedProjectName = state.view.project.name;
  const clientName = state.view.clientName;
  useEffect(() => {
    if (locked) onLocked({ brand: lockedBrand, projectName: lockedProjectName, clientName });
  }, [locked, lockedBrand, lockedProjectName, clientName, onLocked]);
  const { reviewEndsAt, reviewWindowHours, reviewExtended, expiresAt, brand } = state.view;
  const people = useMemo(() => sharedPeople(token, brand), [token, brand]);
  const openCopy = clientCopy(brand, state.view.project.name, clientName);
  // A project deleted before its review window ends can't take comments past deletion, so the
  // countdown ends then too: it never promises more time than the deletion notice allows.
  const review = useReviewWindow(earliest(reviewEndsAt, expiresAt), state.reviewClosed);
  // Finished wins over paused, and paused over a closed window (`closure`'s order): each is a
  // decision someone made, and the countdown means nothing then.
  const finished = finishedBy(state.view.signOff ?? null, state.ownSignOffAt, state.signedOff);
  const paused = state.view.commentsPaused || state.commentsPaused;
  const closedCopy = finished
    ? finishedCopy(finished, brand.name, now)
    : paused
      ? pausedCopy(brand.name)
      : review.closed
        ? CLOSED
        : null;
  const extendedUntil = reviewExtended ? reviewEndsAt : null;
  const reviewState = finished ? "finished" : paused ? "paused" : review.closed ? "closed" : "open";
  const counts = clientCounts(state.view.comments);
  // Reactions follow comments: read-only bars once the link stops taking them (U6).
  const reactionsOpen = linkTakesReactions(state, review.closed);
  const backend = useMemo(
    () => reactingWhile(linkBackend, reactionsOpen),
    [linkBackend, reactionsOpen],
  );

  if (state.gone) return <ShareUnavailable paused={state.paused} />;
  if (!isClient) return <ViewerSkeleton />;
  return (
    <BlobSourceContext value={blobs}>
      <ViewerBackendContext value={backend}>
        <CommentPeopleContext value={people}>
          {/* Layout-free: only carries the company's accent color down to the top bar's rule. */}
          <div className="contents" style={accentStyle(brand.color)}>
            <ViewerView
              data={data}
              project={project}
              // Every shared link's project has the same id here, so each link keeps its own.
              modeScope={`share:${token}`}
              commentHref={(commentId) => reviewCommentHref(token, commentId)}
              guestLive={state.view.live}
              leading={
                <>
                  {state.view.folder ? (
                    <FolderListLink token={token} folder={state.view.folder.name} />
                  ) : null}
                  <BrandLockup token={token} brand={brand} compact />
                </>
              }
              accentRule={brand.color !== null}
              actions={
                <>
                  {/* A link without a deadline has no countdown, unless it's closed, paused or
                      finished. */}
                  <ReviewCountdown
                    left={review.left}
                    closed={review.closed}
                    paused={paused}
                    finished={finished}
                  />
                  {/* Only a workspace's link: an anonymous one has no team to tell. */}
                  <AnimatePresence initial={false} mode="popLayout">
                    {brand.custom && !finished ? (
                      <FinishReviewButton
                        key="finish-review"
                        posting={state.posting > 0}
                        authorName={state.authorName}
                        company={brand.name}
                        counts={counts}
                        hasDraft={() => Boolean(draftStorage.load()?.body.trim())}
                        onFinish={(input) => {
                          const name = cleanName(input.name);
                          if (name !== state.authorName) store.setAuthorName(name);
                          return finishReview(token, store, { ...input, name });
                        }}
                      />
                    ) : null}
                  </AnimatePresence>
                  <ReviewGuideTrigger
                    reviewClosed={closedCopy !== null}
                    token={token}
                    brand={brand}
                    project={state.view.project.name}
                    client={clientName}
                    reviewWindowHours={reviewWindowHours}
                    review={{
                      extendedUntil,
                      paused,
                      finished: finished ? finishedGuideLine(finished, now) : null,
                    }}
                  />
                </>
              }
              panelNote={closedCopy?.note ?? openCopy.note}
              draftStorage={draftStorage}
              commentLocked={closedCopy?.reason}
              replyLocked={
                finished
                  ? REPLY_CLOSED_NOTE.signedOff
                  : paused
                    ? REPLY_CLOSED_NOTE.commentsPaused
                    : undefined
              }
              expiresAt={expiresAt ?? undefined}
              panelNotice={
                <p
                  data-testid="client-notice"
                  data-review={reviewState}
                  className="mx-3 flex items-start gap-2 rounded-tile bg-card px-4 py-3 text-meta text-muted"
                >
                  <Icon
                    name={NOTICE_ICON[reviewState]}
                    className="mt-0.5 size-4 shrink-0 text-ink-2"
                  />
                  {/* A real flex item, so it can shrink and break a very long company or project name. */}
                  <span className="min-w-0 wrap-break-word">
                    {closedCopy?.notice ?? openCopy.notice}
                  </span>
                </p>
              }
            />
          </div>
        </CommentPeopleContext>
      </ViewerBackendContext>
    </BlobSourceContext>
  );
}

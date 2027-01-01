// Composer extensions for Tutor:
// 1. `/tutor` slash completion — works on brand-new sessions and existing sessions.
// 2. One Tutor chip under the composer whenever a lesson is active in the session.

import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { MenuBookIcon, useLinks, useMessages, usePageSlot, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type TextSourceProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useRef } from "react";
import { type LessonId, LessonKind } from "../../contract.ts";
import { messages } from "../../messages.ts";
import { LESSON_READ, StartAsked, TutorPane } from "./plan-pane.tsx";
import styles from "./tutor.module.css";

const SLASH_NAME = "tutor";

function matchScore(query: string, candidate: string): number {
	const q = query.trim().toLowerCase();
	if (q.length === 0) return 1;
	if (candidate === q) return 3;
	if (candidate.startsWith(q)) return 2;
	if (candidate.includes(q)) return 1;
	return 0;
}

/** `/tutor` slash command suggestion: inserts a starter prompt to begin a Tutor lesson on any session (including draft new sessions). */
export function TutorSlashSource({ query, report }: TextSourceProps): ReactNode {
	const { t } = useMessages(messages);
	const hint = t("slashHint");
	const insert = t("slashInsert");

	useEffect(() => {
		const score = matchScore(query, SLASH_NAME);
		const items =
			score > 0
				? [
						{
							key: SLASH_NAME,
							label: SLASH_NAME,
							hint,
							score,
							insert,
						},
					]
				: [];
		report({ query, items, done: true });
	}, [query, report, hint, insert]);

	return null;
}

/** The Tutor chip below the composer while a lesson is active in this session. */
export function TutorLessonLine({ where: { session }, insert, focus }: ComposerButtonProps): ReactNode {
	return session === undefined ? null : <SessionLessonLine focus={focus} insert={insert} session={session} />;
}

function SessionLessonLine({
	session,
	insert,
	focus,
}: { readonly session: SessionId } & Pick<ComposerButtonProps, "insert" | "focus">): ReactNode {
	const { t } = useMessages(messages);
	const [asked] = usePageSlot(StartAsked, session);
	const seen = useRef(asked);
	// The Tutor pane's "Start a lesson in chat": the starter words here, the caret after them.
	useEffect(() => {
		if (asked === seen.current) return;
		seen.current = asked;
		insert(t("slashInsert"));
		focus();
	}, [asked, insert, focus, t]);

	const listed = useThings(session, { kind: LessonKind });
	const ownRow = listed.kind === "ready" ? listed.rows.findLast(({ from }) => from === null) : undefined;
	const lessonId = ownRow === undefined ? undefined : idOf(LessonKind, ownRow);

	return lessonId === undefined ? null : <ActiveLessonLine lessonId={lessonId} session={session} />;
}

function ActiveLessonLine({
	session,
	lessonId,
}: {
	readonly session: SessionId;
	readonly lessonId: LessonId;
}): ReactNode {
	const { t } = useMessages(messages);
	const hold = useThing(LessonKind, session, lessonId, LESSON_READ);
	const side = useSessionSide();
	const links = useLinks();

	if (hold.kind !== "ready") return null;

	const { lesson } = hold.held.data;
	const phaseText =
		lesson.phase === "teaching"
			? t("phaseTeaching")
			: lesson.phase === "planning"
				? t("phasePlanning")
				: t("phaseProbing");

	const open = () => {
		if (side !== undefined) {
			side.open(TutorPane, undefined);
		} else {
			links.open({ kind: "thing", workspace: session, thing: lessonId });
		}
	};

	// One chip in the row under the composer; the pane and its tab show the rest. Shown while the pane is open too:
	// nothing here can tell.
	return (
		<button
			aria-label={t("openPlanLabel")}
			className={styles.chip}
			data-tutor-status-line=""
			onClick={open}
			type="button"
		>
			<MenuBookIcon />
			{phaseText}
			{lesson.activeCheck ? ` · ${t("openCheckBadge")}` : null}
		</button>
	);
}

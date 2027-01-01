// The plan card (requestForm for PlanReviewRequest), in chat and under the Tutor pane's map: a summary of the live
// plan, a note, Start lesson and Send changes. PlanReviewResult (entryRenderer for PlanReviewEntry) keeps its outcome.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Chip, Field, Notice, Stack, TextArea } from "@earendil-works/elanor-react";
import { checkValue, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, type RequestFormProps, useMessages, usePageSlot, useThing } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import {
	LessonKind,
	type LessonState,
	type PlanReviewAnswer,
	type PlanReviewInput,
	PlanReviewOutcome,
} from "../../contract.ts";
import { messages } from "../../messages.ts";
import { tutorPlugin } from "../../plugin.ts";
import { derivePlanView } from "../plan-dag.ts";
import styles from "./tutor.module.css";

const tutorWeb = plugin(tutorPlugin.name);

/** The note, by request: the chat card and the pane's copy of it write the same one. */
export const PlanNoteSlot = tutorWeb.pageSlot<string>("plan-note", { initial: "" });

export function PlanReviewCard(props: RequestFormProps<PlanReviewInput, PlanReviewAnswer>): ReactNode {
	const { request, input, canAnswer, refreshing, pending, failed } = props;
	const { t } = useMessages(messages);
	const [note, setNote] = usePageSlot(PlanNoteSlot, request);
	const hold = useThing(LessonKind, (props.session ?? props.workspace) as WorkspaceId, input.lessonId, ["lesson"]);

	// Settled cards show in the PlanReviewEntry right below in the transcript.
	if (!canAnswer && !refreshing) return null;

	const lesson = hold.kind === "ready" ? hold.held.data.lesson : undefined;
	const trimmed = note.trim();
	const send = (start: boolean) => void props.answer({ start, ...(trimmed ? { note: trimmed } : {}) });

	return (
		<Stack align="stretch" className={styles.form} data-tutor-plan-card="" gap="medium">
			{lesson ? <PlanSummary lesson={lesson} /> : null}
			<Field.Root>
				<Field.Label>{t("planNoteLabel")}</Field.Label>
				<TextArea
					data-tutor-plan-note=""
					disabled={pending}
					onChange={(event) => setNote(event.currentTarget.value)}
					placeholder={t("planNotePlaceholder")}
					value={note}
				/>
			</Field.Root>
			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("submitFailed")}</Notice.Title>
				</Notice.Root>
			) : null}
			<div className={styles.actions}>
				<span className={styles.muted}>{t("planMarkHint")}</span>
				<div className={styles.actionGroup}>
					<Button
						data-tutor-plan-changes=""
						disabled={!canAnswer || pending || trimmed.length === 0}
						hierarchy="secondary"
						onClick={() => send(false)}
					>
						{t("planSendChanges")}
					</Button>
					<Button
						data-tutor-plan-start=""
						disabled={!canAnswer || pending}
						hierarchy="primary"
						onClick={() => send(true)}
						pending={pending}
					>
						{t("planStart")}
					</Button>
				</div>
			</div>
		</Stack>
	);
}

/** "6 steps · 1 known · 1 not needed", and where teaching starts. */
function PlanSummary({ lesson }: { readonly lesson: LessonState }): ReactNode {
	const { t } = useMessages(messages);
	if (lesson.plan === undefined) return null;
	const derived = derivePlanView(lesson.plan, lesson.visits, lesson.activeCheck?.nodeId, lesson.known);
	const count = (status: string) => derived.filter((n) => n.status === status).length;
	const first = derived.find((n) => n.status === "upcoming");
	const parts = [
		t("planSteps", derived.length),
		...(count("known") > 0 ? [t("planKnown", count("known"))] : []),
		...(count("not_needed") > 0 ? [t("planNotNeeded", count("not_needed"))] : []),
	];
	return (
		<div className={styles.selectableBody} data-selectable="" data-tutor-plan-summary="">
			<div className={styles.prompt}>{parts.join(" · ")}</div>
			{first ? <div className={styles.muted}>{t("planStartsAt", first.label)}</div> : null}
		</div>
	);
}

export function PlanReviewResult({ entry }: EntryRendererProps<PlanReviewOutcome>): ReactNode {
	const { t } = useMessages(messages);
	if (checkValue(PlanReviewOutcome, entry.data) !== undefined) return null;
	const { outcome, note, known } = entry.data;
	const label =
		outcome === "started" ? t("planStarted") : outcome === "changes" ? t("planChangesSent") : t("planClosed");
	return (
		<div className={styles.card} data-tutor-plan-result={outcome}>
			<div className={styles.badges}>
				<Chip.Root density="compact" semantic={outcome === "started" ? "positive" : "neutral"} variant="soft">
					<Chip.Label>{label}</Chip.Label>
				</Chip.Root>
				{known.length > 0 ? <span className={styles.muted}>{t("planKnown", known.length)}</span> : null}
			</div>
			{note ? (
				<div className={`${styles.quote} ${styles.selectableBody}`} data-selectable="">
					<Markdown text={note} />
				</div>
			) : null}
		</div>
	);
}

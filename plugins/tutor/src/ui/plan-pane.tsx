// Tutor Plan side pane & Lesson Thing view: handles all 4 Hold states cleanly, renders EmptyState / Probing /
// Planning / the live map as a flat list in teaching order with Know it marks and the plan card under it, and lets the
// learner start a lesson or toggle Multiple Choice vs Free Recall.

import { Button, Chip, Collapsible, EmptyState, Heading, SegmentedControl } from "@earendil-works/elanor-react";
import { idOf, type RequestId, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type Command,
	ErrorLine,
	type Hold,
	MenuBookIcon,
	NotAvailable,
	plugin,
	type ThingViewProps,
	useAction,
	useCommand,
	useMessages,
	usePageSlot,
	useRequest,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps, SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import { type LessonId, LessonKind, type LessonState, type QuizMechanic } from "../../contract.ts";
import { messages } from "../../messages.ts";
import { tutorPlugin } from "../../plugin.ts";
import { derivePlanView, type PlanNodeStatus } from "../plan-dag.ts";
import styles from "./tutor.module.css";

const tutorWeb = plugin(tutorPlugin.name);

export const TutorPane = tutorWeb.sidePart<undefined>("plan");

/** Presses of the pane's "Start a lesson in chat", by session: the session's composer answers each with the starter. */
export const StartAsked = tutorWeb.pageSlot<number>("start-asked", { initial: 0 });

export const OpenTutorCommand: Command = {
	id: tutorPlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: MenuBookIcon,
};

export const LESSON_READ = ["name", "lesson"] as const;

type LessonContract = (typeof LessonKind)["contract"];
type LessonHold = Hold<LessonContract, typeof LESSON_READ>;

export function TutorCommands({ open }: SideCommandsProps<undefined>): ReactNode {
	useCommand(OpenTutorCommand, () => {
		open(undefined);
	});
	return null;
}

/** Session side pane: finds the session's LessonKind (or offers Start lesson). */
export function TutorSidePane({ session }: SidePartProps<undefined>): ReactNode {
	const { t } = useMessages(messages);
	const listed = useThings(session, { kind: LessonKind });

	if (listed.kind === "loading") {
		return (
			<div className={styles.pane} data-tutor-pane="loading">
				<div className={styles.loadingLine}>{t("loadingLesson")}</div>
			</div>
		);
	}
	if (listed.kind === "unavailable") {
		return (
			<div className={styles.pane} data-tutor-pane="unavailable">
				<NotAvailable />
			</div>
		);
	}
	if (listed.kind === "failed") {
		return (
			<div className={styles.pane} data-tutor-pane="failed">
				<ErrorLine text={listed.error} />
			</div>
		);
	}

	const ownRow = listed.rows.findLast(({ from }) => from === null);
	const ownId = ownRow === undefined ? undefined : idOf(LessonKind, ownRow);
	if (ownId === undefined) {
		return <StartLessonPane session={session} />;
	}

	return <LessonPaneById lessonId={ownId} workspace={session} />;
}

/** Direct Thing view for a LessonKind opened in its own pane. */
export function LessonThingView({ workspace, thing }: ThingViewProps<typeof LessonKind>): ReactNode {
	return <LessonPaneById lessonId={thing} workspace={workspace} />;
}

function StartLessonPane({ session }: { readonly session: SessionId }): ReactNode {
	const { t } = useMessages(messages);
	const [asked, setAsked] = usePageSlot(StartAsked, session);

	return (
		<div className={styles.pane} data-tutor-pane="empty">
			<div className={styles.paneHeader}>
				<div className={styles.headerRow}>
					<Heading level={2} size={5} variant="app">
						{t("paneTitle")}
					</Heading>
					<Chip.Root density="compact" semantic="neutral" variant="soft">
						<Chip.Label>{t("phaseIdle")}</Chip.Label>
					</Chip.Root>
				</div>
			</div>

			<EmptyState.Root>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Title level={3}>{t("emptyTitle")}</EmptyState.Title>
						<EmptyState.Description>{t("emptyDescription")}</EmptyState.Description>
					</EmptyState.Copy>
					<EmptyState.Actions>
						{/* The composer's Tutor part puts the starter words there: the agent starts it with a topic. */}
						<Button data-tutor-start-lesson="" hierarchy="primary" onClick={() => setAsked(asked + 1)}>
							{t("startInChat")}
						</Button>
					</EmptyState.Actions>
				</EmptyState.Body>
			</EmptyState.Root>
		</div>
	);
}

function LessonPaneById({
	workspace,
	lessonId,
}: {
	readonly workspace: WorkspaceId;
	readonly lessonId: LessonId;
}): ReactNode {
	const hold = useThing(LessonKind, workspace, lessonId, LESSON_READ);
	return <LessonHoldView hold={hold} />;
}

/** Pure Hold renderer exported for direct page-test coverage of all 4 Hold states. */
export function LessonHoldView({ hold }: { readonly hold: LessonHold }): ReactNode {
	const { t } = useMessages(messages);

	if (hold.kind === "loading") {
		return (
			<div className={styles.pane} data-tutor-pane="loading">
				<div className={styles.loadingLine}>{t("loadingLesson")}</div>
			</div>
		);
	}
	if (hold.kind === "unavailable") {
		return (
			<div className={styles.pane} data-tutor-pane="unavailable">
				<NotAvailable />
			</div>
		);
	}
	if (hold.kind === "failed") {
		return (
			<div className={styles.pane} data-tutor-pane="failed">
				<ErrorLine text={hold.error} />
			</div>
		);
	}

	const { name, lesson } = hold.held.data;
	const canEdit = hold.held.can.edit;

	return <LessonBody canEdit={canEdit} lesson={lesson} title={name} />;
}

function statusKey(
	status: PlanNodeStatus,
): "nodeCurrent" | "nodeVisited" | "nodeKnown" | "nodeNotNeeded" | "nodeUpcoming" {
	switch (status) {
		case "current":
			return "nodeCurrent";
		case "visited":
			return "nodeVisited";
		case "known":
			return "nodeKnown";
		case "not_needed":
			return "nodeNotNeeded";
		case "upcoming":
			return "nodeUpcoming";
	}
}

/** The plan card's own form under the map: the same request, answered from either place. */
function PaneReviewForm({ request }: { readonly request: RequestId }): ReactNode {
	const state = useRequest(request);
	return <div className={styles.paneCard}>{state.renderForm()}</div>;
}

function phaseChipMeta(phase: LessonState["phase"]): {
	readonly key: "phaseTeaching" | "phasePlanning" | "phaseProbing";
	readonly semantic: "positive" | "neutral";
} {
	if (phase === "teaching") return { key: "phaseTeaching", semantic: "positive" };
	if (phase === "planning") return { key: "phasePlanning", semantic: "neutral" };
	return { key: "phaseProbing", semantic: "neutral" };
}

type LessonEdit = {
	readonly setMechanic: (args: { mechanic: QuizMechanic }, ctx: never) => Promise<LessonState>;
	readonly markKnown?: (args: { nodeId: string; known: boolean }, ctx: never) => Promise<LessonState>;
};

function LessonBody({
	title,
	lesson,
	canEdit,
}: {
	readonly title: string;
	readonly lesson: LessonState;
	readonly canEdit: LessonEdit | undefined;
}): ReactNode {
	const { t } = useMessages(messages);
	const mechanicAction = useAction();
	const markAction = useAction();
	const phaseMeta = phaseChipMeta(lesson.phase);

	const onMechanicChange = (next: readonly QuizMechanic[]) => {
		const picked = next[0];
		if (!picked || picked === lesson.mechanic || !canEdit) return;
		void mechanicAction.run((ctx) => canEdit.setMechanic({ mechanic: picked }, ctx as never));
	};
	const markKnown = canEdit?.markKnown;
	const onMark = (nodeId: string, known: boolean) => {
		if (markKnown === undefined) return;
		void markAction.run((ctx) => markKnown({ nodeId, known }, ctx as never));
	};

	const derived = lesson.plan
		? derivePlanView(lesson.plan, lesson.visits, lesson.activeCheck?.nodeId, lesson.known)
		: undefined;
	const numberOf = new Map(derived?.map((node, index) => [node.id, index + 1]));
	const startId = lesson.phase === "planning" ? derived?.find((n) => n.status === "upcoming")?.id : undefined;
	const probeCount = lesson.checks.filter((c) => c.role === "probe").length;

	return (
		<div className={styles.pane} data-tutor-pane={lesson.phase}>
			<div className={styles.paneHeader}>
				<div className={styles.headerRow}>
					<Heading level={2} size={5} variant="app">
						{title || t("paneTitle")}
					</Heading>
					<Chip.Root density="compact" semantic={phaseMeta.semantic} variant="soft">
						<Chip.Label>{t(phaseMeta.key)}</Chip.Label>
					</Chip.Root>
				</div>
				{lesson.goal ? (
					<span className={`${styles.muted} ${styles.selectableBody}`} data-selectable="">
						{t("goalPrefix")}: {lesson.goal}
					</span>
				) : null}
			</div>

			{lesson.plan?.rationale ? (
				<div className={`${styles.rationale} ${styles.selectableBody}`} data-selectable="" data-tutor-rationale="">
					<strong>{t("planWhy")}:</strong> {lesson.plan.rationale}
				</div>
			) : null}

			{derived !== undefined ? (
				<div className={styles.dag} data-tutor-dag="">
					{derived.map((node, index) => {
						const needs = node.parents.map((id) => numberOf.get(id)).filter((n) => n !== undefined);
						// Planning: any step but the goal. Teaching: only steps not being taught or taught.
						const markable =
							markKnown !== undefined &&
							!node.isGoal &&
							node.status !== "not_needed" &&
							(lesson.phase === "planning" || node.status === "upcoming" || node.status === "known");
						return (
							<div className={styles.dagNode} data-status={node.status} data-tutor-node={node.id} key={node.id}>
								<span aria-hidden="true" className={styles.dagDot}>
									{node.status === "visited" ? "✓" : node.status === "current" ? "●" : index + 1}
								</span>
								<div className={styles.dagContent}>
									<div className={`${styles.dagTitle} ${styles.selectableBody}`}>{node.label}</div>
									<div className={styles.dagMeta}>
										<span>{t(statusKey(node.status))}</span>
										{node.id === startId ? <span data-tutor-start-here="">· {t("startHere")}</span> : null}
										{needs.length > 0 ? <span>· {t("needsSteps", needs.join(", "))}</span> : null}
										{node.checkCount > 0 ? <span>· {t("checksCount", node.checkCount)}</span> : null}
										{node.hasOpenCheck ? <span>· {t("openCheckBadge")}</span> : null}
										{node.isGoal ? <span>· {t("nodeGoal")}</span> : null}
									</div>
								</div>
								{markable ? (
									<Button
										data-tutor-know-it={node.id}
										density="compact"
										disabled={markAction.pending}
										hierarchy="tertiary"
										onClick={() => onMark(node.id, node.status !== "known")}
									>
										{node.status === "known" ? t("unmarkKnown") : t("knowIt")}
									</Button>
								) : null}
							</div>
						);
					})}
				</div>
			) : (
				<span className={styles.muted} data-tutor-substate="">
					{lesson.phase === "planning"
						? t("planningLine")
						: lesson.goal === ""
							? t("pinningGoal")
							: t("probingLine", probeCount)}
				</span>
			)}

			{markAction.error ? <ErrorLine text={t("markFailed")} /> : null}

			{lesson.phase === "planning" && lesson.planReview?.request !== undefined ? (
				<PaneReviewForm request={lesson.planReview.request} />
			) : null}

			{lesson.assessment ? (
				<Collapsible.Root defaultOpen={derived === undefined || lesson.phase === "planning"}>
					<Collapsible.Trigger>
						{t("assessmentHeading")} ({t("probesCount", lesson.assessment.probeCount)})
					</Collapsible.Trigger>
					<Collapsible.Panel className={styles.collapsiblePanel}>
						<div className={`${styles.assessmentBox} ${styles.selectableBody}`} data-selectable="">
							<div className={styles.muted}>
								<strong>{t("assessmentHolds")}:</strong> {lesson.assessment.holds}
							</div>
							<div className={styles.muted}>
								<strong>{t("assessmentRanOut")}:</strong> {lesson.assessment.ranOut}
							</div>
							{lesson.assessment.toVerify ? (
								<div className={styles.muted}>
									<strong>{t("assessmentToVerify")}:</strong> {lesson.assessment.toVerify}
								</div>
							) : null}
						</div>
					</Collapsible.Panel>
				</Collapsible.Root>
			) : null}

			{mechanicAction.error ? <ErrorLine text={mechanicAction.error} /> : null}

			<div className={styles.paneFooter}>
				<span className={styles.muted}>{t("mechanicLabel")}</span>
				<SegmentedControl.Root
					aria-label={t("mechanicLabel")}
					density="compact"
					disabled={!canEdit || mechanicAction.pending}
					multiple={false}
					onValueChange={(value) => onMechanicChange(value as readonly QuizMechanic[])}
					value={[lesson.mechanic]}
				>
					<SegmentedControl.Item data-tutor-mechanic="mc" value="mc">
						{t("mechanicMc")}
					</SegmentedControl.Item>
					<SegmentedControl.Item data-tutor-mechanic="recall" value="recall">
						{t("mechanicRecall")}
					</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>
		</div>
	);
}

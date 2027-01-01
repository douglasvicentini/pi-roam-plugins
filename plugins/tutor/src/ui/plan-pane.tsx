// Tutor Plan side pane & Lesson Thing view: handles all 4 Hold states cleanly,
// renders EmptyState / Probing / Planning / live semantic-token Dependency DAG,
// lets the learner start a lesson or toggle Multiple Choice vs Free Recall.

import { Button, Chip, Collapsible, EmptyState, Heading, SegmentedControl } from "@earendil-works/elanor-react";
import { idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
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
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps, SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { CSSProperties, ReactNode } from "react";
import { type LessonId, LessonKind, type LessonState, type QuizMechanic } from "../../contract.ts";
import { messages } from "../../messages.ts";
import { tutorPlugin } from "../../plugin.ts";
import { derivePlanView } from "../plan-dag.ts";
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

function phaseChipMeta(phase: LessonState["phase"]): {
	readonly key: "phaseTeaching" | "phasePlanning" | "phaseProbing";
	readonly semantic: "positive" | "neutral";
} {
	if (phase === "teaching") return { key: "phaseTeaching", semantic: "positive" };
	if (phase === "planning") return { key: "phasePlanning", semantic: "neutral" };
	return { key: "phaseProbing", semantic: "neutral" };
}

function LessonBody({
	title,
	lesson,
	canEdit,
}: {
	readonly title: string;
	readonly lesson: LessonState;
	readonly canEdit:
		| { readonly setMechanic: (args: { mechanic: QuizMechanic }, ctx: never) => Promise<LessonState> }
		| undefined;
}): ReactNode {
	const { t } = useMessages(messages);
	const mechanicAction = useAction();
	const phaseMeta = phaseChipMeta(lesson.phase);

	const onMechanicChange = (next: readonly QuizMechanic[]) => {
		const picked = next[0];
		if (!picked || picked === lesson.mechanic || !canEdit) return;
		void mechanicAction.run((ctx) => canEdit.setMechanic({ mechanic: picked }, ctx as never));
	};

	const derived = lesson.plan ? derivePlanView(lesson.plan, lesson.visits, lesson.activeCheck?.nodeId) : undefined;
	const labelOf = new Map(derived?.map((node) => [node.id, node.label]));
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

			{derived !== undefined ? (
				<div className={styles.dag} data-tutor-dag="">
					{derived.map((node, index) => {
						// A connector only from the row above when it is this node's one parent; other prerequisites are named.
						const linked = node.parents.length === 1 && node.parents[0] === derived[index - 1]?.id;
						const after =
							node.parents.length > 0 && !linked ? node.parents.map((id) => labelOf.get(id) ?? id) : [];
						return (
							<div key={node.id} style={{ "--tutor-depth": node.depth } as CSSProperties}>
								{linked ? <div aria-hidden="true" className={styles.dagEdge} data-tutor-edge="" /> : null}
								<div className={styles.dagNode} data-tutor-node={node.id} data-status={node.status}>
									<span aria-hidden="true" className={styles.dagDot}>
										{node.status === "visited" ? "✓" : node.status === "current" ? "●" : index + 1}
									</span>
									<div className={styles.dagContent}>
										<div className={`${styles.dagTitle} ${styles.selectableBody}`}>{node.label}</div>
										{after.length > 0 ? (
											<div className={styles.dagAfter}>{t("afterParents", after.join(", "))}</div>
										) : null}
										<div className={styles.dagMeta}>
											<span>
												{node.status === "current"
													? t("nodeCurrent")
													: node.status === "visited"
														? t("nodeVisited")
														: t("nodeUpcoming")}
											</span>
											{node.checkCount > 0 ? <span>· {t("checksCount", node.checkCount)}</span> : null}
											{node.hasOpenCheck ? <span>· {t("openCheckBadge")}</span> : null}
											{node.isGoal ? <span>· {t("nodeGoal")}</span> : null}
										</div>
									</div>
								</div>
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

			{lesson.assessment ? (
				<Collapsible.Root defaultOpen={derived === undefined}>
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

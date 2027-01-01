// Phase-gated Tutor agent tools: lesson_start, set_goal, probe, recall, probe_done, plan_init, quiz, explain.

import { agentTool, arr, described, int, invalid, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type CodeModeTool,
	defineTool,
	getThingWith,
	type HarnessTool,
	makeAsAgents,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type CreateCheckInput,
	type LessonId,
	LessonKind,
	type LessonState,
	QuizMechanic,
	TutorToolsKind,
} from "../contract.ts";
import { type PendingPlanReview, WaitingPlanReview } from "./plan-review.ts";
import { type PendingCheck, WaitingCheck } from "./waiting.ts";

export const TUTOR_TOOLS_DESCRIPTION =
	"Tutor guided learning: start a diagnostic Probe → Plan → Teach lesson in this session.";

export const TUTOR_LESSON_DESCRIPTION =
	"Active Tutor lesson: phase-gated diagnostic probes, Mermaid dependency map planning, and graded teaching checks.";

// A script shows its arguments in its card, answer keys included: the model alone calls the check-posing tools, whose
// cards hide their arguments.
const CHECK_CALL = { direct: true, callers: ["model"] } as const;

const CHECK_RECEIPT = obj({ checkId: str(), note: str() });

async function poseCheck(
	lessonId: LessonId,
	input: CreateCheckInput,
	api: ToolExecutionApi,
	context: Parameters<typeof chord>[1],
) {
	const active = await chord(
		async (ctx) => (await getThingWith(LessonKind, lessonId, "edit", ctx)).createCheck(input, ctx),
		context,
	);

	const pending: PendingCheck = {
		input: {
			lessonId,
			checkId: active.checkId,
			kind: active.kind,
			role: active.role,
			question: active.question,
			...(active.options === undefined ? {} : { options: active.options }),
			...(active.nodeId === undefined ? {} : { nodeId: active.nodeId }),
			...(active.nodeLabel === undefined ? {} : { nodeLabel: active.nodeLabel }),
			conversation: conversationKey(api.conversationId),
		},
		callId: api.callId,
	};

	// The task raises the request (its card goes under this call) and waits for the answer.
	await api.commit(
		async (tx) =>
			tx.createTask(WaitingCheck, pending, {
				ownership: { kind: "conversation" },
				conversationId: api.conversationId,
				background: true,
			}),
		context,
	);
	return answered({
		checkId: active.checkId,
		note: "Check posed to the learner. End your turn now and wait for their answer.",
	});
}

/** Tool on TutorToolsKind: starts a new Tutor lesson in the current session (or returns the existing one). */
export function startLessonTool(
	sessionContext: () => {
		readonly here?: SessionObjects["here"];
		readonly lesson?: { readonly id: LessonId; readonly state: LessonState };
	},
): HarnessTool {
	return defineTool({
		name: agentTool(TutorToolsKind.name, "lesson_start"),
		scope: "main",
		// Offered to the model: starting a lesson needs no Code Mode look-up first.
		direct: true,
		description:
			"Starts a Tutor guided learning lesson in this session (entering the Probing phase). " +
			"Call when the person asks to learn or deeply understand a topic with Tutor. " +
			"If a lesson is already active in this session, returns it instead of creating a duplicate.",
		parameters: obj({
			topic: described(str({ min: 1, max: 120 }), "Short title for the lesson (e.g., 'Backpropagation')."),
			goal: opt(
				described(
					str({ max: 1000 }),
					"Concrete understanding goal if already known; can be refined during probing.",
				),
			),
			mechanic: opt(
				described(QuizMechanic, "Preferred check mode: 'mc' (multiple choice, default) or 'recall' (free recall)."),
			),
		}),
		structuredOutputSchema: obj({
			lesson: str(),
			phase: str(),
			mechanic: str(),
			alreadyActive: opt(str()),
		}),
		execute: async ({ topic, goal, mechanic }, _api, context) => {
			const { here, lesson: existing } = sessionContext();
			if (existing !== undefined) {
				return answered({
					lesson: existing.id,
					phase: existing.state.phase,
					mechanic: existing.state.mechanic,
					alreadyActive: "A Tutor lesson is already active in this session.",
				});
			}
			if (here === undefined) {
				throw invalid("args", "Session workspace is not ready yet.");
			}

			const lesson = await chord(
				(ctx) =>
					makeAsAgents(
						here,
						undefined,
						LessonKind,
						{
							name: topic.trim(),
							input: {
								...(goal === undefined ? {} : { goal }),
								...(mechanic === undefined ? {} : { mechanic }),
							},
						},
						ctx,
					),
				context,
			);

			return answered({
				lesson,
				phase: "probing",
				mechanic: mechanic ?? "mc",
			});
		},
	});
}

export function setGoalTool(lessonId: LessonId): CodeModeTool {
	return defineTool({
		name: agentTool(LessonKind.name, "set_goal"),
		scope: "main",
		description: "Sets or refines the concrete learning goal shown in the Tutor side pane.",
		parameters: obj({
			goal: described(str({ min: 1, max: 1000 }), "The refined, concrete target understanding."),
		}),
		structuredOutputSchema: obj({ goal: str() }),
		execute: async ({ goal }, _api, context) => {
			const next = await chord(
				async (ctx) => (await getThingWith(LessonKind, lessonId, "edit", ctx)).setGoal({ goal }, ctx),
				context,
			);
			return answered({ goal: next.goal });
		},
	});
}

export function probeTool(lessonId: LessonId): HarnessTool {
	return defineTool({
		name: agentTool(LessonKind.name, "probe"),
		scope: "main",
		...CHECK_CALL,
		description:
			"Poses a diagnostic multiple-choice probe during the Probing phase. Options are shuffled automatically " +
			"and the answer key + explanation stay hidden until the learner submits. End your turn after calling this.",
		parameters: obj({
			question: described(str({ min: 1, max: 8000 }), "Diagnostic question prompt (Markdown + LaTeX supported)."),
			options: described(
				arr(str({ min: 1, max: 2000 }), { min: 2, max: 6 }),
				"2–6 balanced bare claims (zero reasoning inside options; plausible misconceptions as distractors).",
			),
			explanation: described(
				str({ min: 1, max: 8000 }),
				"Why the correct option is right (reason it out before committing correctIndex; hidden until submit).",
			),
			correctIndex: described(
				int({ min: 0, max: 5 }),
				"0-based index of the correct option in the unshuffled options array.",
			),
		}),
		structuredOutputSchema: CHECK_RECEIPT,
		execute: async ({ question, options, explanation, correctIndex }, api, context) =>
			poseCheck(lessonId, { kind: "mc", role: "probe", question, options, explanation, correctIndex }, api, context),
	});
}

export function recallTool(lessonId: LessonId): HarnessTool {
	return defineTool({
		name: agentTool(LessonKind.name, "recall"),
		scope: "main",
		...CHECK_CALL,
		description:
			"Poses a diagnostic free-recall probe during the Probing phase. The learner explains in their own words " +
			"and your referenceAnswer stays hidden until they submit. End your turn after calling this.",
		parameters: obj({
			question: described(str({ min: 1, max: 8000 }), "Diagnostic prompt (Markdown + LaTeX supported)."),
			referenceAnswer: described(
				str({ min: 1, max: 8000 }),
				"Committed reference answer with full reasoning (hidden until learner submits).",
			),
		}),
		structuredOutputSchema: CHECK_RECEIPT,
		execute: async ({ question, referenceAnswer }, api, context) =>
			poseCheck(lessonId, { kind: "recall", role: "probe", question, referenceAnswer }, api, context),
	});
}

export function probeDoneTool(lessonId: LessonId): CodeModeTool {
	return defineTool({
		name: agentTool(LessonKind.name, "probe_done"),
		scope: "main",
		description:
			"Concludes the Probing phase ONCE when the goal is concrete and you have enough evidence to plan a minimal " +
			"dependency map. Refused while a check is still open. Moves the lesson into Planning.",
		parameters: obj({
			holds: described(
				str({ min: 1, max: 4000 }),
				"What the learner can reliably reason from (supported by probe evidence).",
			),
			ranOut: described(str({ min: 1, max: 4000 }), "Where their reasoning ran out or misconceptions surfaced."),
			toVerify: opt(
				described(
					str({ max: 4000 }),
					"Untested premises or uncertainties to check during teaching before building on them.",
				),
			),
		}),
		structuredOutputSchema: obj({
			phase: str(),
			probeCount: int(),
			next: str(),
		}),
		execute: async ({ holds, ranOut, toVerify }, _api, context) => {
			const next = await chord(
				async (ctx) =>
					(await getThingWith(LessonKind, lessonId, "edit", ctx)).recordProbeDone(
						{ holds, ranOut, ...(toVerify === undefined ? {} : { toVerify }) },
						ctx,
					),
				context,
			);
			return answered({
				phase: next.phase,
				probeCount: next.assessment?.probeCount ?? 0,
				next: "Probing concluded. Now write the minimal dependency map and a short rationale with plan_init: it raises the plan card, so end your turn after one sentence in chat.",
			});
		},
	});
}

export function planInitTool(lessonId: LessonId): HarnessTool {
	return defineTool({
		name: agentTool(LessonKind.name, "plan_init"),
		scope: "main",
		// Called directly: during Planning its plan card goes under this call.
		direct: true,
		description:
			"Writes or rewrites this lesson's live Mermaid dependency DAG (`graph TD`) and the short rationale shown " +
			"above it. Use permanent lowercase slugs (`a-z`, `0-9`, `-`, `_`) and `-->` prerequisite edges (no " +
			"subgraphs or styles). During Planning it raises the plan card: end your turn and wait for the learner. " +
			"Every later quiz/explain call must reference one of these exact nodeIds.",
		parameters: obj({
			mermaid: described(
				str({ min: 1, max: 20_000 }),
				"Mermaid graph block, e.g.:\ngraph TD\n  local-slope[Sensitivity as local slope] --> chain[Chaining sensitivities] --> goal[Backprop weight updates]",
			),
			rationale: described(
				str({ min: 1, max: 2000 }),
				"One or two sentences: why the path starts where it does and runs this way, from the probe evidence.",
			),
		}),
		structuredOutputSchema: obj({
			nodeIds: arr(str()),
			note: str(),
		}),
		execute: async ({ mermaid, rationale }, api, context) => {
			const { nodeIds, review } = await chord(
				async (ctx) =>
					(await getThingWith(LessonKind, lessonId, "edit", ctx)).savePlan({ mermaid, rationale }, ctx),
				context,
			);
			if (review?.raise === true) {
				const pending: PendingPlanReview = {
					input: { lessonId, reviewId: review.reviewId, conversation: conversationKey(api.conversationId) },
					callId: api.callId,
				};
				await api.commit(
					async (tx) =>
						tx.createTask(WaitingPlanReview, pending, {
							ownership: { kind: "conversation" },
							conversationId: api.conversationId,
							background: true,
						}),
					context,
				);
			}
			return answered({
				nodeIds,
				note:
					review === undefined
						? "Map updated. Mention the change in one line and go on teaching; reference these nodeIds exactly."
						: "The plan card shows this map. Write one sentence in chat, then end your turn and wait for the learner.",
			});
		},
	});
}

export function quizTool(lessonId: LessonId): HarnessTool {
	return defineTool({
		name: agentTool(LessonKind.name, "quiz"),
		scope: "main",
		...CHECK_CALL,
		description:
			"Poses a graded multiple-choice check during Teaching. Requires a valid nodeId from the current plan and " +
			"role ('predict' before explaining, arrives open; 'check' after explaining, arrives behind a reveal button). " +
			"End your turn immediately after calling this.",
		parameters: obj({
			nodeId: described(str({ min: 1, max: 64 }), "Exact node slug from the current lesson plan."),
			role: described(
				oneOf("predict", "check"),
				"'predict' before explaining (Socratic, opens immediately) or 'check' after explaining (starts collapsed).",
			),
			question: described(str({ min: 1, max: 8000 }), "Question prompt (Markdown + LaTeX supported)."),
			options: described(
				arr(str({ min: 1, max: 2000 }), { min: 2, max: 6 }),
				"2–6 balanced bare claims (zero reasoning inside options; plausible misconceptions as distractors).",
			),
			explanation: described(str({ min: 1, max: 8000 }), "Why the correct option is right (hidden until submit)."),
			correctIndex: described(
				int({ min: 0, max: 5 }),
				"0-based index of the correct option in the unshuffled options array.",
			),
		}),
		structuredOutputSchema: CHECK_RECEIPT,
		execute: async ({ nodeId, role, question, options, explanation, correctIndex }, api, context) => {
			if (nodeId.trim().length === 0) throw invalid("args", "nodeId is required.");
			return poseCheck(
				lessonId,
				{ kind: "mc", role, nodeId, question, options, explanation, correctIndex },
				api,
				context,
			);
		},
	});
}

export function explainTool(lessonId: LessonId): HarnessTool {
	return defineTool({
		name: agentTool(LessonKind.name, "explain"),
		scope: "main",
		...CHECK_CALL,
		description:
			"Poses a free-recall check during Teaching. Requires a valid nodeId from the current plan and role " +
			"('predict' before explaining or 'check' after explaining). referenceAnswer stays hidden until submit. " +
			"End your turn immediately after calling this.",
		parameters: obj({
			nodeId: described(str({ min: 1, max: 64 }), "Exact node slug from the current lesson plan."),
			role: described(
				oneOf("predict", "check"),
				"'predict' before explaining (opens immediately) or 'check' after explaining (starts collapsed).",
			),
			question: described(
				str({ min: 1, max: 8000 }),
				"Prompt asking the learner to explain/predict in their own words.",
			),
			referenceAnswer: described(
				str({ min: 1, max: 8000 }),
				"Committed reference answer with full reasoning (hidden until learner submits).",
			),
		}),
		structuredOutputSchema: CHECK_RECEIPT,
		execute: async ({ nodeId, role, question, referenceAnswer }, api, context) => {
			if (nodeId.trim().length === 0) throw invalid("args", "nodeId is required.");
			return poseCheck(lessonId, { kind: "recall", role, nodeId, question, referenceAnswer }, api, context);
		},
	});
}

/** Returns the exact set of phase- and mechanic-gated tools for a lesson's current state. */
export function phaseToolsFor(lessonId: LessonId, lesson: LessonState): readonly HarnessTool[] {
	if (lesson.phase === "probing") {
		return [
			lesson.mechanic === "mc" ? probeTool(lessonId) : recallTool(lessonId),
			probeDoneTool(lessonId),
			setGoalTool(lessonId),
		];
	}

	if (lesson.phase === "planning") {
		// Teaching tools wait for the learner's Start on the plan card.
		return [planInitTool(lessonId), setGoalTool(lessonId)];
	}

	// teaching
	return [
		lesson.mechanic === "mc" ? quizTool(lessonId) : explainTool(lessonId),
		planInitTool(lessonId),
		setGoalTool(lessonId),
	];
}

export function isMainConversation(objects: SessionObjects, conversationId: ConversationId): boolean {
	const main = objects.agent.main?.value;
	if (main === undefined) return true;
	return main === conversationKey(conversationId);
}

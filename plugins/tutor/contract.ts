// Shared contracts for doug.tutor: LessonKind, TutorToolsKind, CheckRequest, PlanReviewRequest, and their entries.
// Data only: imported by server, worker, and web facets. Public schemas never carry hidden answer keys.

import {
	arr,
	bool,
	EpochMs,
	type IdOf,
	int,
	invalid,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type RequestId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { tutorPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const LessonPhase = oneOf("probing", "planning", "teaching");
export type LessonPhase = Static<typeof LessonPhase>;

export const QuizMechanic = oneOf("mc", "recall");
export type QuizMechanic = Static<typeof QuizMechanic>;

export const CheckKind = oneOf("mc", "recall");
export type CheckKind = Static<typeof CheckKind>;

export const CheckRole = oneOf("probe", "predict", "check");
export type CheckRole = Static<typeof CheckRole>;

export const CheckVerdict = oneOf("correct", "incorrect", "dont_know", "recall", "declined", "expired");
export type CheckVerdict = Static<typeof CheckVerdict>;

export const PlanNodeSchema = obj({
	id: str({ min: 1, max: 64 }),
	label: str({ min: 1, max: 200 }),
});

export const PlanEdgeSchema = obj({
	from: str({ min: 1, max: 64 }),
	to: str({ min: 1, max: 64 }),
});

export const PlanDagSchema = obj({
	mermaid: str({ min: 1, max: 20_000 }),
	nodes: arr(PlanNodeSchema, { min: 1, max: 50 }),
	edges: arr(PlanEdgeSchema, { max: 200 }),
	/** Why the path starts and runs as it does, shown above the map. */
	rationale: opt(str({ max: 2000 })),
});
export type PlanDagData = Static<typeof PlanDagSchema>;

export const PlanVisitSchema = obj({
	nodeId: str({ min: 1, max: 64 }),
	checkId: str({ min: 1, max: 120 }),
	role: oneOf("predict", "check"),
});
export type PlanVisitData = Static<typeof PlanVisitSchema>;

export const ProbeAssessment = obj({
	holds: str({ min: 1, max: 4000 }),
	ranOut: str({ min: 1, max: 4000 }),
	toVerify: str({ max: 4000 }),
	probeCount: int({ min: 0 }),
});
export type ProbeAssessment = Static<typeof ProbeAssessment>;

/** Public projection of an open check. Never carries correctIndex, explanation, or referenceAnswer. */
export const ActiveCheck = obj({
	checkId: str({ min: 1, max: 120 }),
	kind: CheckKind,
	role: CheckRole,
	question: str({ min: 1, max: 8000 }),
	options: opt(arr(str({ min: 1, max: 2000 }), { min: 2, max: 6 })),
	nodeId: opt(str({ min: 1, max: 64 })),
	nodeLabel: opt(str({ min: 1, max: 200 })),
	createdAt: EpochMs,
	/** The request its task raised for it, once raised: a check whose request is no longer open can be replaced. */
	request: opt(str<RequestId>({ min: 1 })),
});
export type ActiveCheck = Static<typeof ActiveCheck>;

/** Public record of a settled check (revealed after submission). Also used as CheckResultEntry data. */
export const SettledCheck = obj({
	checkId: str({ min: 1, max: 120 }),
	kind: CheckKind,
	role: CheckRole,
	question: str({ min: 1, max: 8000 }),
	nodeId: opt(str({ min: 1, max: 64 })),
	nodeLabel: opt(str({ min: 1, max: 200 })),
	options: opt(arr(str({ min: 1, max: 2000 }), { min: 2, max: 6 })),
	verdict: CheckVerdict,
	pickedIndex: opt(int({ min: 0, max: 5 })),
	pickedText: opt(str({ max: 2000 })),
	correctIndex: opt(int({ min: 0, max: 5 })),
	correctText: opt(str({ max: 2000 })),
	explanation: opt(str({ max: 8000 })),
	answerText: opt(str({ max: 8000 })),
	referenceAnswer: opt(str({ max: 8000 })),
	confidence: opt(int({ min: 0, max: 100 })),
	dontKnow: bool(),
	thinking: opt(str({ max: 8000 })),
	thinkingWhileReading: opt(str({ max: 8000 })),
	settledAt: EpochMs,
});
export type SettledCheck = Static<typeof SettledCheck>;

/** A settled check as the lesson keeps it: its full record is its transcript entry's (and the server's kept copy). */
export const CheckRecord = obj({
	checkId: str({ min: 1, max: 120 }),
	role: CheckRole,
	verdict: CheckVerdict,
	nodeId: opt(str({ min: 1, max: 64 })),
});
export type CheckRecord = Static<typeof CheckRecord>;

/** The plan card waiting for the learner: Planning ends only through its answer. */
export const PlanReview = obj({
	reviewId: str({ min: 1, max: 120 }),
	createdAt: EpochMs,
	/** The request its task raised, once raised. */
	request: opt(str<RequestId>({ min: 1 })),
});
export type PlanReview = Static<typeof PlanReview>;

export const LessonState = obj({
	phase: LessonPhase,
	mechanic: QuizMechanic,
	goal: str({ max: 1000 }),
	assessment: opt(ProbeAssessment),
	plan: opt(PlanDagSchema),
	/** Plan nodes the learner marked as already held: not taught, and what only they need is not needed. */
	known: arr(str({ min: 1, max: 64 }), { max: 50 }),
	planReview: opt(PlanReview),
	visits: arr(PlanVisitSchema, { max: 500 }),
	activeCheck: opt(ActiveCheck),
	checks: arr(CheckRecord, { max: 500 }),
});
export type LessonState = Static<typeof LessonState>;

export const EMPTY_LESSON: LessonState = {
	phase: "probing",
	mechanic: "mc",
	goal: "",
	known: [],
	visits: [],
	checks: [],
};

export const CreateCheckInput = obj({
	kind: CheckKind,
	role: CheckRole,
	question: str({ min: 1, max: 8000 }),
	nodeId: opt(str({ min: 1, max: 64 })),
	/** MC only: unshuffled option texts as authored by the model. */
	options: opt(arr(str({ min: 1, max: 2000 }), { min: 2, max: 6 })),
	/** MC only: index into the unshuffled options array. Stored server-private until submit. */
	correctIndex: opt(int({ min: 0, max: 5 })),
	/** MC only: why the correct option is right. Stored server-private until submit. */
	explanation: opt(str({ min: 1, max: 8000 })),
	/** Free recall only: committed reference answer. Stored server-private until submit. */
	referenceAnswer: opt(str({ min: 1, max: 8000 })),
});
export type CreateCheckInput = Static<typeof CreateCheckInput>;

export const CheckAnswer = obj({
	dontKnow: bool(),
	pickedIndex: opt(int({ min: 0, max: 5 })),
	answerText: opt(str({ max: 8000 })),
	confidence: opt(int({ min: 0, max: 100 })),
	thinking: opt(str({ max: 8000 })),
	thinkingWhileReading: opt(str({ max: 8000 })),
});
export type CheckAnswer = Static<typeof CheckAnswer>;

export const SubmitCheckInput = obj({
	checkId: str({ min: 1, max: 120 }),
	answer: CheckAnswer,
});
export type SubmitCheckInput = Static<typeof SubmitCheckInput>;

export const WithdrawCheckInput = obj({
	checkId: str({ min: 1, max: 120 }),
	status: oneOf("declined", "expired"),
});
export type WithdrawCheckInput = Static<typeof WithdrawCheckInput>;

export const PlanReviewAnswer = obj({
	/** Start teaching now; false sends the note back for a rewrite. */
	start: bool(),
	note: opt(str({ max: 4000 })),
});
export type PlanReviewAnswer = Static<typeof PlanReviewAnswer>;

export const SavePlanResult = obj({
	state: LessonState,
	nodeIds: arr(str()),
	/** During Planning, the plan card the new map waits on; `raise` when no card shows it yet. */
	review: opt(obj({ reviewId: str(), raise: bool() })),
});
export type SavePlanResult = Static<typeof SavePlanResult>;

export const LessonKind = tutorPlugin.thing("lesson", {
	version: 1,
	make: { atLeast: participant },
	input: obj({
		goal: opt(str({ max: 1000 })),
		mechanic: opt(QuizMechanic),
	}),
	state: {
		lesson: LessonState,
	},
	methods: {
		setMechanic: method(obj({ mechanic: QuizMechanic }), LessonState),
		setGoal: method(obj({ goal: str({ min: 1, max: 1000 }) }), LessonState),
		recordProbeDone: method(
			obj({
				holds: str({ min: 1, max: 4000 }),
				ranOut: str({ min: 1, max: 4000 }),
				toVerify: opt(str({ max: 4000 })),
			}),
			LessonState,
		),
		savePlan: method(
			obj({ mermaid: str({ min: 1, max: 20_000 }), rationale: str({ min: 1, max: 2000 }) }),
			SavePlanResult,
		),
		markKnown: method(obj({ nodeId: str({ min: 1, max: 64 }), known: bool() }), LessonState),
		attachPlanReview: method(
			obj({ reviewId: str({ min: 1, max: 120 }), request: str<RequestId>({ min: 1 }) }),
			nul(),
		),
		settlePlanReview: method(
			obj({ reviewId: str({ min: 1, max: 120 }), answer: opt(PlanReviewAnswer) }),
			LessonState,
		),
		createCheck: method(CreateCheckInput, ActiveCheck),
		attachRequest: method(obj({ checkId: str({ min: 1, max: 120 }), request: str<RequestId>({ min: 1 }) }), nul()),
		submitCheck: method(SubmitCheckInput, SettledCheck),
		withdrawCheck: method(WithdrawCheckInput, SettledCheck),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["lesson"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: [
				"read",
				"setMechanic",
				"setGoal",
				"recordProbeDone",
				"savePlan",
				"markKnown",
				"attachPlanReview",
				"settlePlanReview",
				"createCheck",
				"attachRequest",
				"submitCheck",
				"withdrawCheck",
			],
			atLeast: participant,
		},
	},
});

export type LessonId = IdOf<typeof LessonKind>;
export const LessonId = str<LessonId>();

export const LessonView = tutorPlugin.view("lesson");

/** Public input of a CheckRequest. Deliberately omits answer keys and explanations. */
export const CheckRequestInput = obj({
	lessonId: LessonId,
	checkId: str({ min: 1, max: 120 }),
	kind: CheckKind,
	role: CheckRole,
	question: str({ min: 1, max: 8000 }),
	options: opt(arr(str({ min: 1, max: 2000 }), { min: 2, max: 6 })),
	nodeId: opt(str({ min: 1, max: 64 })),
	nodeLabel: opt(str({ min: 1, max: 200 })),
	conversation: ConversationKey,
});
export type CheckRequestInput = Static<typeof CheckRequestInput>;

export function checkAnswerProblem(
	input: Pick<CheckRequestInput, "kind" | "options">,
	answer: CheckAnswer,
): string | undefined {
	if (answer.dontKnow) return undefined;
	if (input.kind === "mc") {
		const count = input.options?.length ?? 0;
		if (answer.pickedIndex === undefined || answer.pickedIndex < 0 || answer.pickedIndex >= count) {
			return "Pick one of the options or choose I don't know.";
		}
		if (answer.confidence === undefined || answer.confidence < 0 || answer.confidence > 100) {
			return "Confidence must be an integer between 0 and 100.";
		}
		return undefined;
	}
	if ((answer.answerText ?? "").trim().length === 0) {
		return "Write an explanation or choose I don't know.";
	}
	return undefined;
}

export const CheckRequest = tutorPlugin.request("check", {
	version: 1,
	input: CheckRequestInput,
	answer: CheckAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("requestTitle"),
	// The card's heading, above a teaching check's "Check your understanding": never the question itself.
	describe: ({ role, nodeLabel }) => {
		const prefix = role === "probe" ? "Probe" : role === "predict" ? "Predict" : "Check";
		return nodeLabel ? `${prefix} · ${nodeLabel}` : prefix;
	},
	validateAnswer: (input, answer) => {
		const problem = checkAnswerProblem(input, answer);
		if (problem !== undefined) throw invalid("args", problem);
	},
});

export const CheckResultEntry = tutorPlugin.entry<SettledCheck>("check-result");

export const PlanReviewInput = obj({
	lessonId: LessonId,
	reviewId: str({ min: 1, max: 120 }),
	conversation: ConversationKey,
});
export type PlanReviewInput = Static<typeof PlanReviewInput>;

export function planReviewProblem(answer: PlanReviewAnswer): string | undefined {
	if (answer.start || (answer.note ?? "").trim().length > 0) return undefined;
	return "Write what should change, or start the lesson.";
}

/** The plan card: its form reads the live plan from the lesson, so a rewrite shows on the same card. */
export const PlanReviewRequest = tutorPlugin.request("plan", {
	version: 1,
	input: PlanReviewInput,
	answer: PlanReviewAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("planRequestTitle"),
	describe: () => "Lesson plan",
	validateAnswer: (_input, answer) => {
		const problem = planReviewProblem(answer);
		if (problem !== undefined) throw invalid("args", problem);
	},
});

/** How the plan card settled, as the transcript keeps it. */
export const PlanReviewOutcome = obj({
	outcome: oneOf("started", "changes", "closed"),
	note: opt(str({ max: 4000 })),
	known: arr(str({ max: 200 })),
	notNeeded: arr(str({ max: 200 })),
});
export type PlanReviewOutcome = Static<typeof PlanReviewOutcome>;

export const PlanReviewEntry = tutorPlugin.entry<PlanReviewOutcome>("plan-review");

export const TOOL_SWITCHES = ["lesson_start"] as const;

export const TutorToolsKind = tutorPlugin.thing("tools", toolSwitches(TOOL_SWITCHES, "Tutor"));

// Durable background tasks that raise a Tutor request, wait for it to settle across restarts, settle it in the Lesson
// and admit an entry that wakes the agent: WaitingCheck for check cards (graded, revealed), and the shared skeleton.

import type { Context, JsonValue, RequestId } from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineTask,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type CheckAnswer,
	CheckRequest,
	type CheckRequestInput,
	CheckResultEntry,
	type LessonId,
	LessonKind,
	type SettledCheck,
} from "../contract.ts";
import { tutorPlugin } from "../plugin.ts";

export interface PendingCheck {
	readonly input: CheckRequestInput;
	readonly callId: string;
}

type State = { phase: "raise"; attempt: number } | { phase: "wait"; request: RequestId; attempt?: number };

const ATTEMPTS = 5;
const RETRY_MS = 2000;
const DONE = { status: "terminal", outcome: { status: "completed", result: null } } as const;

/** Formats a settled check as concise structured context for the teaching agent. */
export function formatSettledForAgent(settled: SettledCheck): string {
	const header = `[Tutor ${settled.role}${settled.nodeId ? ` · node:${settled.nodeId}` : ""}]`;

	if (settled.verdict === "declined" || settled.verdict === "expired") {
		return `${header} Check ${settled.verdict} by learner without an answer. Question: ${settled.question}`;
	}

	const lines: string[] = [header, `Question: ${settled.question}`];

	if (settled.dontKnow) {
		lines.push(`Verdict: I don't know (learner declined to guess — genuine gap, not a wrong guess).`);
	} else if (settled.kind === "mc") {
		lines.push(`Verdict: ${settled.verdict === "correct" ? "CORRECT" : "INCORRECT"}`);
		if (settled.pickedText !== undefined) lines.push(`Learner picked: ${settled.pickedText}`);
		if (settled.verdict === "incorrect" && settled.correctText !== undefined) {
			lines.push(`Correct option: ${settled.correctText}`);
		}
		if (settled.confidence !== undefined) lines.push(`Confidence: ${settled.confidence}%`);
	} else {
		lines.push(`Learner's free-recall answer: ${settled.answerText ?? ""}`);
		if (settled.referenceAnswer !== undefined) {
			lines.push(`Committed reference answer: ${settled.referenceAnswer}`);
		}
		if (settled.confidence !== undefined) lines.push(`Confidence: ${settled.confidence}%`);
	}

	if (settled.thinking) {
		lines.push(`Learner's thinking: ${settled.thinking}`);
	}
	if (settled.thinkingWhileReading) {
		lines.push(`Learner's notes while reading: ${settled.thinkingWhileReading}`);
	}

	return lines.join("\n");
}

/** How a request settled: its answer, or closed without one. */
export type Settlement<A> =
	| { readonly kind: "resolved"; readonly answer: A }
	| { readonly kind: "closed"; readonly status: "declined" | "expired" };

function settlementFrom<A>(signal: RequestSettledValue | undefined): Settlement<A> {
	if (signal?.status === "resolved") {
		return { kind: "resolved", answer: signal.result as A };
	}
	return { kind: "closed", status: signal?.status === "expired" ? "expired" : "declined" };
}

/** What a settled request tells the agent: the words it reads, and the entry the transcript shows. */
export interface Admission {
	readonly content: string;
	readonly entry: { readonly kind: string; readonly data: JsonValue };
}

type Lesson = Awaited<ReturnType<typeof lessonWith>>;

/** What a waiting task does with its request, in its lesson. */
interface WaitingSpec<P extends { readonly callId: string }, I> {
	readonly name: string;
	readonly type: Parameters<typeof raiseAsAgents<I>>[0];
	readonly input: (pending: P) => I & JsonValue;
	readonly lessonId: (pending: P) => LessonId;
	/** Records the raised request in the lesson, so it can tell an open request from one gone. */
	readonly attach: (lesson: Lesson, pending: P, request: RequestId, ctx: Ctx) => Promise<unknown>;
	/** Settles the request in the lesson (safe to repeat) and says what the agent is told. */
	readonly settle: (lesson: Lesson, pending: P, settlement: Settlement<JsonValue>, ctx: Ctx) => Promise<Admission>;
}

type Ctx = Parameters<Parameters<typeof chord>[0]>[0];

function lessonWith(lessonId: LessonId, ctx: Ctx) {
	return getThingWith(LessonKind, lessonId, "edit", ctx);
}

/**
 * A background task that raises `spec.type` under the tool call that made it (the card goes there), waits for its
 * settlement, settles it in the lesson and admits what the agent is told. When it gives up, it settles the request
 * as expired, so the lesson is never left waiting on it.
 */
export function waitingTask<P extends { readonly callId: string }, I>(spec: WaitingSpec<P, I>) {
	const expire = async (pending: P, context: Context): Promise<void> => {
		try {
			await chord(
				async (ctx) =>
					spec.settle(
						await lessonWith(spec.lessonId(pending), ctx),
						pending,
						{ kind: "closed", status: "expired" },
						ctx,
					),
				context,
			);
		} catch {
			// Best effort: the lesson also replaces a request that is no longer open.
		}
	};

	return defineTask<P, State, null>({
		name: spec.name,
		version: 1,
		initial: () => ({ phase: "raise", attempt: 1 }),
		phases: {
			raise: async (task, runtime, context) => {
				let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
				try {
					// The same call raises the same request again: a retry or a restart finds the one raised.
					receipt = await raiseAsAgents(
						spec.type,
						// The card's heading names it; no line under it.
						{ input: spec.input(task.input), why: "" },
						withRequestInvocation(
							{ taskId: runtime.taskId, conversationId: runtime.conversationId, callId: task.input.callId },
							context,
						),
					);
					await chord(
						async (ctx) =>
							spec.attach(await lessonWith(spec.lessonId(task.input), ctx), task.input, receipt.request, ctx),
						context,
					);
				} catch (error) {
					runtime.signal.throwIfAborted();
					const { attempt } = task.state.checkpoint;
					if (attempt >= ATTEMPTS) {
						await expire(task.input, context);
						throw error;
					}
					await runtime.sleepUntil(runtime.now() + RETRY_MS, { phase: "raise", attempt: attempt + 1 }, context);
					return;
				}

				const { request, status } = receipt;
				// Closed with no wake to come (its session archived meanwhile): it goes, never waited on for good.
				if (status !== "open" && status !== "resolved") {
					await expire(task.input, context);
					await runtime.commit(() => DONE, context);
					return;
				}

				await runtime.commit(
					() => ({
						status: "sleeping",
						signals: [RequestSettled.key(request)],
						checkpoint: { phase: "wait", request },
					}),
					context,
				);
			},

			wait: async (task, runtime, context) => {
				const { request, attempt = 1 } = task.state.checkpoint;
				const signal = await runtime.readSignal(RequestSettled, request, context);
				const settlement = settlementFrom<JsonValue>(signal?.kind === "value" ? signal.value : undefined);

				let admission: Admission;
				try {
					admission = await chord(
						async (ctx) =>
							spec.settle(await lessonWith(spec.lessonId(task.input), ctx), task.input, settlement, ctx),
						context,
					);
				} catch (error) {
					runtime.signal.throwIfAborted();
					if (attempt < ATTEMPTS) {
						await runtime.sleepUntil(
							runtime.now() + RETRY_MS,
							{ phase: "wait", request, attempt: attempt + 1 },
							context,
						);
						return;
					}
					await expire(task.input, context);
					throw error;
				}

				const conversation = await runtime.conversation(runtime.conversationId, context);

				await runtime.commit(async (tx) => {
					await conversation?.admit(tx, {
						type: "input",
						whenBusy: "steer",
						onAbort: "keep",
						content: admission.content,
						entry: admission.entry,
					});
					return DONE;
				}, context);
			},
		},
		abort: async (task, runtime, context) => {
			await expire(task.input, context);
			return runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
		},
	});
}

export const WaitingCheck = waitingTask<PendingCheck, CheckRequestInput>({
	name: tutorPlugin.id("waiting-check"),
	type: CheckRequest,
	input: (pending) => pending.input,
	lessonId: (pending) => pending.input.lessonId,
	attach: (lesson, pending, request, ctx) => lesson.attachRequest({ checkId: pending.input.checkId, request }, ctx),
	settle: async (lesson, pending, settlement, ctx) => {
		const { checkId } = pending.input;
		const settled =
			settlement.kind === "resolved"
				? await lesson.submitCheck({ checkId, answer: settlement.answer as CheckAnswer }, ctx)
				: await lesson.withdrawCheck({ checkId, status: settlement.status }, ctx);
		return { content: formatSettledForAgent(settled), entry: { kind: CheckResultEntry.kind, data: settled } };
	},
});

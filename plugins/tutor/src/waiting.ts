// Durable background task that raises a CheckRequest, waits for settlement across restarts,
// grades/reveals via the Lesson server, and admits a CheckResultEntry to wake the agent.

import type { Context, RequestId } from "@earendil-works/pi-roam/v1";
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

function settledAnswerFrom(
	signal: RequestSettledValue | undefined,
):
	| { readonly kind: "resolved"; readonly answer: CheckAnswer }
	| { readonly kind: "closed"; readonly status: "declined" | "expired" } {
	if (signal?.status === "resolved") {
		return { kind: "resolved", answer: signal.result as CheckAnswer };
	}
	return { kind: "closed", status: signal?.status === "expired" ? "expired" : "declined" };
}

export const WaitingCheck = defineTask<PendingCheck, State, null>({
	name: tutorPlugin.id("waiting-check"),
	version: 1,
	initial: () => ({ phase: "raise", attempt: 1 }),
	phases: {
		raise: async (task, runtime, context) => {
			const { input, callId } = task.input;
			let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
			try {
				// The same call raises the same request again: a retry or a restart finds the one raised.
				receipt = await raiseAsAgents(
					CheckRequest,
					// The card's heading names the step; no line under it.
					{ input, why: "" },
					withRequestInvocation(
						{ taskId: runtime.taskId, conversationId: runtime.conversationId, callId },
						context,
					),
				);
				await chord(
					async (ctx) =>
						(await lessonOf(task.input, ctx)).attachRequest(
							{ checkId: input.checkId, request: receipt.request },
							ctx,
						),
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
			// Closed with no wake to come (its session archived meanwhile): the check goes, never waited on for good.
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
			const outcome = settledAnswerFrom(signal?.kind === "value" ? signal.value : undefined);

			let settled: SettledCheck;
			try {
				settled = await chord(async (ctx) => {
					const lesson = await lessonOf(task.input, ctx);
					if (outcome.kind === "resolved") {
						return lesson.submitCheck({ checkId: task.input.input.checkId, answer: outcome.answer }, ctx);
					}
					return lesson.withdrawCheck({ checkId: task.input.input.checkId, status: outcome.status }, ctx);
				}, context);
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
					content: formatSettledForAgent(settled),
					entry: { kind: CheckResultEntry.kind, data: settled },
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

/** The check's lesson, as the session's agents edit it. */
function lessonOf({ input }: PendingCheck, ctx: Parameters<Parameters<typeof chord>[0]>[0]) {
	return getThingWith(LessonKind, input.lessonId, "edit", ctx);
}

/** Withdraws the check as expired when its task gives up, so the lesson can pose the next one. */
async function expire(pending: PendingCheck, context: Context): Promise<void> {
	try {
		await chord(
			async (ctx) =>
				(await lessonOf(pending, ctx)).withdrawCheck({ checkId: pending.input.checkId, status: "expired" }, ctx),
			context,
		);
	} catch {
		// Best effort: createCheck also replaces a check whose request is no longer open.
	}
}

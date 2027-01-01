// The plan card's background task: raises a PlanReviewRequest once plan_init writes the map during Planning, and on
// its answer starts the lesson or sends the learner's note back, waking the agent with a PlanReviewEntry.

import {
	type LessonState,
	type PlanReviewAnswer,
	PlanReviewEntry,
	type PlanReviewInput,
	type PlanReviewOutcome,
	PlanReviewRequest,
} from "../contract.ts";
import { tutorPlugin } from "../plugin.ts";
import { derivePlanView } from "./plan-dag.ts";
import { waitingTask } from "./waiting.ts";

export interface PendingPlanReview {
	readonly input: PlanReviewInput;
	readonly callId: string;
}

/** How the card settled in `state`: the outcome, the note, and the steps not to teach. */
export function planReviewOutcome(state: LessonState, answer: PlanReviewAnswer | undefined): PlanReviewOutcome {
	const derived = state.plan === undefined ? [] : derivePlanView(state.plan, state.visits, undefined, state.known);
	const named = (status: "known" | "not_needed") =>
		derived.filter((n) => n.status === status).map((n) => `${n.label} (${n.id})`);
	const note = answer?.note?.trim();
	return {
		outcome: answer === undefined ? "closed" : answer.start ? "started" : "changes",
		...(note ? { note } : {}),
		known: named("known"),
		notNeeded: named("not_needed"),
	};
}

/** The settled card as the agent reads it. */
export function formatPlanReviewForAgent(outcome: PlanReviewOutcome): string {
	const lines = ["[Tutor plan]"];
	if (outcome.outcome === "closed") {
		lines.push(
			"The learner closed the plan card without answering. Ask in chat whether to start or what to change; " +
				"plan_init raises the card again.",
		);
		return lines.join(" ");
	}
	lines.push(outcome.outcome === "started" ? "The learner started the lesson." : "The learner asked for changes.");
	if (outcome.note) lines.push(`Their note: ${outcome.note}`);
	if (outcome.known.length > 0) lines.push(`Known (don't teach): ${outcome.known.join(", ")}.`);
	if (outcome.notNeeded.length > 0) lines.push(`Not needed (don't teach): ${outcome.notNeeded.join(", ")}.`);
	lines.push(
		outcome.outcome === "started"
			? "Teach the first upcoming step now."
			: "Rewrite the map with plan_init (set_goal first if the goal narrows); it raises a new plan card.",
	);
	return lines.join("\n");
}

export const WaitingPlanReview = waitingTask<PendingPlanReview, PlanReviewInput>({
	name: tutorPlugin.id("waiting-plan"),
	type: PlanReviewRequest,
	input: (pending) => pending.input,
	lessonId: (pending) => pending.input.lessonId,
	attach: (lesson, pending, request, ctx) =>
		lesson.attachPlanReview({ reviewId: pending.input.reviewId, request }, ctx),
	settle: async (lesson, pending, settlement, ctx) => {
		const answer = settlement.kind === "resolved" ? (settlement.answer as PlanReviewAnswer) : undefined;
		const state = await lesson.settlePlanReview(
			{ reviewId: pending.input.reviewId, ...(answer === undefined ? {} : { answer }) },
			ctx,
		);
		const outcome = planReviewOutcome(state, answer);
		return { content: formatPlanReviewForAgent(outcome), entry: { kind: PlanReviewEntry.kind, data: outcome } };
	},
});

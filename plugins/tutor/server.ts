// Tutor server facet: persists LessonKind state, server-private check commitments, grading, and tool switches.

import { randomUUID } from "node:crypto";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { type Ctx, defineFacet, epochNow, forbidden, invalid, until } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { RequestOutcomeOf, serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import {
	type ActiveCheck,
	type CheckAnswer,
	type CheckRecord,
	CheckRequest,
	type CreateCheckInput,
	checkAnswerProblem,
	EMPTY_LESSON,
	LessonKind,
	LessonState,
	PlanReviewRequest,
	planReviewProblem,
	type SettledCheck,
	TOOL_SWITCHES,
	TutorToolsKind,
} from "./contract.ts";
import { tutorPlugin } from "./plugin.ts";
import { type CommitmentRecord, CommitmentsStore, serveCommitments } from "./src/commitments-store.ts";
import { derivePlanView, parseMermaidPlan } from "./src/plan-dag.ts";
import { displayIndexOf, originalIndexOf, shuffleOptions } from "./src/shuffle.ts";

const LessonVal = tutorPlugin.thingValue(LessonKind, "state", {
	version: 3,
	schema: LessonState,
	empty: EMPTY_LESSON,
	migrate: migrateLesson,
});

/**
 * A lesson stored at version `from`, as version 3 reads it. Version 1 kept every settled check whole; version 2 keeps
 * what the lesson reads of each; version 3 adds known marks and the plan card.
 */
export function migrateLesson(old: unknown, from: number): LessonState {
	const lesson = old as Omit<LessonState, "known">;
	const checks = from < 2 ? (lesson.checks as unknown as readonly SettledCheck[]).map(checkRecord) : lesson.checks;
	return { ...lesson, checks, known: [] };
}

const Switches = tutorPlugin.thingValue(TutorToolsKind, "switches", switchesValue(TOOL_SWITCHES));

const CHECKS_MAX = 500;

/** How long a check may wait for its task to raise its request (the task retries for about 10 s) before it is stale. */
const UNRAISED_MS = 60_000;

export default defineFacet((host, facet) => {
	serveCommitments(host);
	serveRequestTypes(facet, [CheckRequest, PlanReviewRequest]);
	serveToolSwitches(host, TutorToolsKind, TOOL_SWITCHES, Switches);

	thingServer(host, LessonKind, {
		values: [LessonVal],
		making: async ({ thing, input }, ctx) => {
			await LessonVal.start(
				thing,
				{
					phase: "probing",
					mechanic: input.mechanic ?? "mc",
					goal: (input.goal ?? "").trim(),
					known: [],
					visits: [],
					checks: [],
				},
				ctx,
			);
		},
		implement: ({ thing, caller, self }) => {
			const val = LessonVal.at(self, thing);
			const commitments = self.get(CommitmentsStore, {});

			const keptSettled = async (checkId: string, ctx: Ctx): Promise<SettledCheck> => {
				const { settled } = await commitments.kept({ lesson: thing, checkId }, ctx);
				if (settled === undefined)
					throw invalid("args", `Check "${checkId}" was settled before its record was kept.`);
				return settled;
			};

			/** Whether a request raised by a task is (or may still be) open: not yet raised counts for a while. */
			const stillOpen = async (
				pending: { readonly request?: RequestId; readonly createdAt: number },
				ctx: Ctx,
			): Promise<boolean> => {
				if (pending.request === undefined) return epochNow() - pending.createdAt < UNRAISED_MS;
				const { outcome } = await ctx.get(RequestOutcomeOf, { request: pending.request });
				return (await until(outcome, () => true, ctx)).kind === "open";
			};

			/** `active`, settled as expired, when its request is no longer open (or never came): it may be replaced. */
			const staleCheck = async (active: ActiveCheck | undefined, ctx: Ctx): Promise<SettledCheck | undefined> => {
				if (active === undefined || (await stillOpen(active, ctx))) return undefined;
				return settle(active, { verdict: "expired", dontKnow: false });
			};

			const requireAgent = () => {
				if (caller.kind !== "agent") {
					throw forbidden("Only a session's agents can perform this lesson transition.");
				}
			};

			return {
				lesson: () => val.value,

				setMechanic: async ({ mechanic }, ctx) => {
					await val.update((state) => ({ ...state, mechanic }), ctx);
					return val.value.value;
				},

				setGoal: async ({ goal }, ctx) => {
					const trimmed = goal.trim();
					if (trimmed.length === 0) throw invalid("args", "Goal must not be blank.");
					await val.update((state) => ({ ...state, goal: trimmed }), ctx);
					return val.value.value;
				},

				recordProbeDone: async ({ holds, ranOut, toVerify }, ctx) => {
					requireAgent();
					probeDoneGate(val.value.value);
					await val.update((state) => {
						// Checked again in the write: a check posed meanwhile keeps probing open.
						probeDoneGate(state);
						return {
							...state,
							phase: "planning",
							assessment: {
								holds: holds.trim(),
								ranOut: ranOut.trim(),
								toVerify: (toVerify ?? "").trim(),
								probeCount: state.checks.filter((c) => c.role === "probe").length,
							},
						};
					}, ctx);
					return val.value.value;
				},

				savePlan: async ({ mermaid, rationale }, ctx) => {
					requireAgent();
					const current = val.value.value;
					if (current.phase === "probing") {
						throw invalid("args", "Conclude probing with probe_done before writing the lesson plan.");
					}
					const parsed = parseMermaidPlan(mermaid);
					if (!parsed.ok) {
						throw invalid("args", parsed.problems.join("\n"));
					}
					const plan = {
						mermaid: parsed.plan.mermaid,
						nodes: [...parsed.plan.nodes],
						edges: [...parsed.plan.edges],
						rationale: rationale.trim(),
					};
					// An open card reads the live plan, so a rewrite keeps it; a card gone without an answer is replaced.
					const open =
						current.phase === "planning" &&
						current.planReview !== undefined &&
						(await stillOpen(current.planReview, ctx));
					const review =
						current.phase !== "planning"
							? undefined
							: open && current.planReview !== undefined
								? { reviewId: current.planReview.reviewId, raise: false }
								: { reviewId: `plan_${randomUUID().replace(/-/g, "").slice(0, 16)}`, raise: true };
					const createdAt = epochNow();
					await val.update((state) => {
						const goals = new Set(goalIds(plan));
						const ids = new Set(plan.nodes.map((n) => n.id));
						const { planReview: _, ...rest } = state;
						return {
							...rest,
							plan,
							// Marks follow their slugs through a rewrite; a goal is never known.
							known: state.known.filter((id) => ids.has(id) && !goals.has(id)),
							...(review === undefined
								? {}
								: {
										planReview:
											!review.raise && state.planReview !== undefined
												? state.planReview
												: { reviewId: review.reviewId, createdAt },
									}),
						};
					}, ctx);
					return {
						state: val.value.value,
						nodeIds: plan.nodes.map((n) => n.id),
						...(review === undefined ? {} : { review }),
					};
				},

				markKnown: async ({ nodeId, known }, ctx) => {
					await val.update((state) => {
						markGate(state, nodeId, known);
						const marks = new Set(state.known);
						if (known) marks.add(nodeId);
						else marks.delete(nodeId);
						return { ...state, known: (state.plan?.nodes ?? []).map((n) => n.id).filter((id) => marks.has(id)) };
					}, ctx);
					return val.value.value;
				},

				attachPlanReview: async ({ reviewId, request }, ctx) => {
					requireAgent();
					await val.update(
						(state) =>
							state.planReview?.reviewId === reviewId
								? { ...state, planReview: { ...state.planReview, request } }
								: state,
						ctx,
					);
					return null;
				},

				settlePlanReview: async ({ reviewId, answer }, ctx) => {
					requireAgent();
					if (answer !== undefined) {
						const problem = planReviewProblem(answer);
						if (problem !== undefined) throw invalid("args", problem);
					}
					await val.update((state) => {
						// A retried settle finds its card already gone: the first one stands.
						if (state.planReview?.reviewId !== reviewId) return state;
						const { planReview: _, ...rest } = state;
						return { ...rest, phase: answer?.start === true ? "teaching" : state.phase };
					}, ctx);
					return val.value.value;
				},

				createCheck: async (input, ctx) => {
					requireAgent();
					const current = val.value.value;
					const stale = await staleCheck(current.activeCheck, ctx);
					checkGate(stale === undefined ? current : settledInto(current, stale, false), input);

					const checkId = `chk_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
					const question = input.question.trim();
					if (question.length === 0) throw invalid("args", "Question must not be blank.");

					let shuffledOptions: string[] | undefined;
					let order: number[] = [];
					let correctIndex = -1;
					let explanation = "";
					let referenceAnswer = "";

					if (input.kind === "mc") {
						const opts = input.options?.map((o) => o.trim()).filter((o) => o.length > 0);
						if (!opts || opts.length < 2 || opts.length > 6) {
							throw invalid("args", "Multiple-choice checks require 2 to 6 non-empty options.");
						}
						if (
							input.correctIndex === undefined ||
							!Number.isInteger(input.correctIndex) ||
							input.correctIndex < 0 ||
							input.correctIndex >= opts.length
						) {
							throw invalid("args", `correctIndex must be an integer from 0 to ${opts.length - 1}.`);
						}
						const exp = (input.explanation ?? "").trim();
						if (exp.length === 0) {
							throw invalid("args", "Multiple-choice checks require a non-empty explanation.");
						}
						const result = shuffleOptions(opts, checkId);
						shuffledOptions = [...result.shuffled];
						order = [...result.order];
						correctIndex = input.correctIndex;
						explanation = exp;
					} else {
						const ref = (input.referenceAnswer ?? "").trim();
						if (ref.length === 0) {
							throw invalid("args", "Free-recall checks require a committed referenceAnswer.");
						}
						referenceAnswer = ref;
					}

					await commitments.save(
						{
							lesson: thing,
							checkId,
							kind: input.kind,
							correctIndex,
							explanation,
							referenceAnswer,
							order,
						},
						ctx,
					);

					if (stale !== undefined) await commitments.keep({ lesson: thing, settled: stale }, ctx);
					const createdAt = epochNow();
					let active: ActiveCheck | undefined;
					await val.update((now) => {
						const state =
							stale !== undefined && now.activeCheck?.checkId === stale.checkId
								? settledInto(now, stale, false)
								: now;
						// Checked again in the write: parallel calls see each other's check here, not before.
						active = {
							checkId,
							kind: input.kind,
							role: input.role,
							question,
							...(shuffledOptions === undefined ? {} : { options: shuffledOptions }),
							...checkGate(state, input),
							createdAt,
						};
						return {
							...state,
							// Teaching a node the learner marked known takes the mark back: it is being repaired.
							known: state.known.filter((id) => id !== active?.nodeId),
							activeCheck: active,
						};
					}, ctx);
					if (active === undefined) throw invalid("args", "The check was not posed.");
					if (stale !== undefined) await commitments.remove({ lesson: thing, checkId: stale.checkId }, ctx);
					return active;
				},

				attachRequest: async ({ checkId, request }, ctx) => {
					requireAgent();
					await val.update(
						(state) =>
							state.activeCheck?.checkId === checkId
								? { ...state, activeCheck: { ...state.activeCheck, request } }
								: state,
						ctx,
					);
					return null;
				},

				submitCheck: async ({ checkId, answer }, ctx) => {
					const current = val.value.value;
					if (current.checks.some((c) => c.checkId === checkId)) return keptSettled(checkId, ctx);

					const active = openCheck(current, checkId);
					const problem = checkAnswerProblem(
						{
							kind: active.kind,
							...(active.options === undefined ? {} : { options: active.options }),
						},
						answer,
					);
					if (problem !== undefined) {
						throw invalid("args", problem);
					}

					// The key goes only once the lesson holds the grade: a retry after a failed write grades again with it.
					const { record } = await commitments.get({ lesson: thing, checkId }, ctx);
					const settled = graded(active, answer, record);
					await commitments.keep({ lesson: thing, settled }, ctx);
					await val.update((state) => settledInto(state, settled, true), ctx);
					await commitments.remove({ lesson: thing, checkId }, ctx);
					return settled;
				},

				withdrawCheck: async ({ checkId, status }, ctx) => {
					const current = val.value.value;
					if (current.checks.some((c) => c.checkId === checkId)) return keptSettled(checkId, ctx);

					const active = openCheck(current, checkId);
					await commitments.remove({ lesson: thing, checkId }, ctx);
					const settled = settle(active, { verdict: status, dontKnow: false });
					await commitments.keep({ lesson: thing, settled }, ctx);
					await val.update((state) => settledInto(state, settled, false), ctx);
					return settled;
				},
			};
		},
	});
});

/** `state`'s open check if it is `checkId`; else refused. */
function openCheck(state: LessonState, checkId: string): ActiveCheck {
	const active = state.activeCheck;
	if (active === undefined || active.checkId !== checkId) {
		throw invalid("args", `Check "${checkId}" is not currently open.`);
	}
	return active;
}

/** The settled record of `active`: its public fields, then how it settled (`extra`). */
function settle(
	active: ActiveCheck,
	extra: Omit<
		SettledCheck,
		"checkId" | "kind" | "role" | "question" | "nodeId" | "nodeLabel" | "options" | "settledAt"
	>,
): SettledCheck {
	return {
		checkId: active.checkId,
		kind: active.kind,
		role: active.role,
		question: active.question,
		...(active.nodeId === undefined ? {} : { nodeId: active.nodeId }),
		...(active.nodeLabel === undefined ? {} : { nodeLabel: active.nodeLabel }),
		...(active.options === undefined ? {} : { options: active.options }),
		...extra,
		settledAt: epochNow(),
	};
}

/** `active` graded against its commitment `record`, with the learner's `answer` and notes. */
function graded(active: ActiveCheck, answer: CheckAnswer, record: CommitmentRecord | undefined): SettledCheck {
	const thinking = answer.thinking?.trim();
	const thinkingWhileReading = answer.thinkingWhileReading?.trim();
	const notes = {
		...(thinking ? { thinking } : {}),
		...(thinkingWhileReading ? { thinkingWhileReading } : {}),
	};

	if (active.kind === "recall") {
		const answerText = answer.answerText?.trim();
		return settle(active, {
			verdict: answer.dontKnow ? "dont_know" : "recall",
			dontKnow: answer.dontKnow,
			...(answer.dontKnow || !answerText ? {} : { answerText }),
			...(record?.referenceAnswer ? { referenceAnswer: record.referenceAnswer } : {}),
			...(answer.confidence === undefined || answer.dontKnow ? {} : { confidence: answer.confidence }),
			...notes,
		});
	}

	const options = active.options ?? [];
	const correctIndex =
		record !== undefined && record.correctIndex >= 0 ? displayIndexOf(record.order, record.correctIndex) : -1;
	const correctText = options[correctIndex];
	const key = {
		...(correctIndex >= 0 ? { correctIndex } : {}),
		...(correctText === undefined ? {} : { correctText }),
		...(record?.explanation ? { explanation: record.explanation } : {}),
	};
	if (answer.dontKnow) {
		return settle(active, { verdict: "dont_know", dontKnow: true, ...key, ...notes });
	}
	const pickedIndex = answer.pickedIndex ?? 0;
	const pickedText = options[pickedIndex];
	const correct = record !== undefined && originalIndexOf(record.order, pickedIndex) === record.correctIndex;
	return settle(active, {
		verdict: correct ? "correct" : "incorrect",
		dontKnow: false,
		pickedIndex,
		...(pickedText === undefined ? {} : { pickedText }),
		...key,
		...(answer.confidence === undefined ? {} : { confidence: answer.confidence }),
		...notes,
	});
}

/** `state` with its open check settled as `settled`, a visit of its node recorded when `visit`. */
function settledInto(state: LessonState, settled: SettledCheck, visit: boolean): LessonState {
	// A parallel submit or withdraw settled it first: that one stands.
	if (state.checks.some((c) => c.checkId === settled.checkId)) return state;
	openCheck(state, settled.checkId);
	const { activeCheck: _, ...rest } = state;
	const visits =
		visit && settled.nodeId !== undefined && settled.role !== "probe"
			? [...state.visits, { nodeId: settled.nodeId, checkId: settled.checkId, role: settled.role }]
			: state.visits;
	return { ...rest, visits, checks: [...state.checks, checkRecord(settled)] };
}

/** What the lesson keeps of a settled check. */
function checkRecord({ checkId, role, verdict, nodeId }: SettledCheck): CheckRecord {
	return { checkId, role, verdict, ...(nodeId === undefined ? {} : { nodeId }) };
}

/** Refuses probe_done unless `state` is probing with no check open. */
function probeDoneGate(state: LessonState): void {
	if (state.phase !== "probing") {
		throw invalid("args", "Probing has already concluded; probe_done fires only once.");
	}
	if (state.activeCheck !== undefined) {
		throw invalid("args", "A check is still open — wait for the learner to answer it before concluding the probe.");
	}
}

/** The plan's goals: the nodes nothing depends on. */
function goalIds(plan: NonNullable<LessonState["plan"]>): string[] {
	const parents = new Set(plan.edges.map((e) => e.from));
	return plan.nodes.filter((n) => !parents.has(n.id)).map((n) => n.id);
}

/**
 * Refuses a known mark `state` can't take: no plan, an unknown node or a goal; during Teaching, a node already being
 * taught or taught. Unmarking a known node is always allowed.
 */
function markGate(state: LessonState, nodeId: string, known: boolean): void {
	const plan = state.plan;
	if (plan === undefined) throw invalid("args", "There is no lesson map yet.");
	if (!plan.nodes.some((n) => n.id === nodeId)) throw invalid("args", `Unknown nodeId "${nodeId}".`);
	if (!known) return;
	if (goalIds(plan).includes(nodeId)) throw invalid("args", "The goal can't be marked as known.");
	if (state.phase !== "teaching") return;
	const node = derivePlanView(plan, state.visits, state.activeCheck?.nodeId, state.known).find((n) => n.id === nodeId);
	if (node?.status === "current" || node?.status === "visited") {
		throw invalid("args", "Only steps not taught yet can be marked as known.");
	}
}

/** Refuses a check `state` can't take now (one open, too many, the wrong phase or node); else where it sits. */
function checkGate(
	state: LessonState,
	input: Pick<CreateCheckInput, "role" | "nodeId">,
): { nodeId?: string; nodeLabel?: string } {
	if (state.activeCheck !== undefined) {
		throw invalid(
			"args",
			"A check is already open. Wait for the learner to answer or skip it before posing another.",
		);
	}
	if (state.checks.length >= CHECKS_MAX) {
		throw invalid("args", `Reached the maximum of ${CHECKS_MAX} checks in one lesson.`);
	}
	if (state.phase === "probing") {
		if (input.role !== "probe") throw invalid("args", "During probing, only probe checks are allowed.");
		return {};
	}
	if (input.role === "probe") {
		throw invalid("args", "Probing has ended; use quiz or explain with a plan nodeId.");
	}
	if (state.plan === undefined) {
		throw invalid("args", "Write the lesson map with plan_init before posing teaching checks.");
	}
	if (state.phase === "planning") {
		throw invalid("args", "The learner hasn't started the lesson yet: wait for their answer on the plan card.");
	}
	const targetId = input.nodeId?.trim();
	const validIds = state.plan.nodes.map((n) => n.id).join(", ");
	if (!targetId) throw invalid("args", `nodeId is required. Valid nodeIds: ${validIds}`);
	const node = state.plan.nodes.find((n) => n.id === targetId);
	if (node === undefined) {
		throw invalid("args", `Unknown nodeId "${targetId}". Valid nodeIds in current plan: ${validIds}`);
	}
	return { nodeId: node.id, nodeLabel: node.label };
}

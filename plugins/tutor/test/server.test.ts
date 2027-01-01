// Server tests for LessonKind: phase transitions, one-open-check gate, nodeId validation,
// server-private answer commitment & grading, and no pre-submit leak in public state.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type RequestId, type SessionId } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused } from "@earendil-works/pi-roam/v1/testing";
import { LessonKind } from "../contract.ts";
import { tutorPlugin } from "../plugin.ts";
import tutorServer, { migrateLesson } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FAKE_SESSION = "01900000-0000-7000-8000-000000000001" as SessionId;

let k: KindServer<typeof LessonKind>;
beforeEach(async () => {
	k = await kindServer({ name: tutorPlugin.name, root: ROOT, server: tutorServer }, LessonKind, context);
});
afterEach(() => k.close());

async function setupLesson() {
	const learner = await k.person("Ada");
	const lesson = await k.thingIn(k.pi, "Backpropagation", { goal: "Derive MLP weight updates" });
	await k.role(k.pi, lesson, { kind: "person", person: learner.person }, "participant");
	await k.role(k.pi, lesson, { kind: "agent", session: FAKE_SESSION }, "editor");
	const agentCaller = { kind: "worker" as const, session: FAKE_SESSION };
	return { learner, lesson, agentCaller };
}

it("keeps answer keys out of public state until submit and grades shuffled MC server-side", async () => {
	const { learner, lesson, agentCaller } = await setupLesson();

	const options = ["Passes through unchanged", "Becomes zero", "Reverses sign", "Scales with loss"];
	const secretExplanation = "Local derivative multiplies upstream signal; zero gates it off.";

	const active = await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		const check = await ref.createCheck!(
			{
				kind: "mc",
				role: "probe",
				question: "What happens when g'(x) = 0?",
				options,
				correctIndex: 1,
				explanation: secretExplanation,
			},
			ctx,
		);
		// Second open check is refused while one is open.
		await refused(
			ref.createCheck!(
				{
					kind: "mc",
					role: "probe",
					question: "Second question",
					options: ["A", "B"],
					correctIndex: 0,
					explanation: "Because A.",
				},
				ctx,
			),
			"invalid",
		);
		// probe_done is refused while a check is open.
		await refused(ref.recordProbeDone!({ holds: "derivatives", ranOut: "chain rule" }, ctx), "invalid");
		return check;
	});

	// Public state seen by the learner contains ZERO secret fields before submission.
	await k.holding(learner, k.pi, lesson, async (ref) => {
		const state = ref.lesson!.value;
		const serialized = JSON.stringify(state);
		assert.equal(serialized.includes(secretExplanation), false);
		assert.equal("correctIndex" in (state.activeCheck ?? {}), false);
		assert.equal("explanation" in (state.activeCheck ?? {}), false);
		assert.equal(state.activeCheck?.checkId, active.checkId);
	});

	// Find which display index holds "Becomes zero" and submit it.
	const displayIdx = active.options?.indexOf("Becomes zero") ?? -1;
	assert.ok(displayIdx >= 0);

	const settled = await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) =>
		ref.submitCheck!(
			{
				checkId: active.checkId,
				answer: {
					dontKnow: false,
					pickedIndex: displayIdx,
					confidence: 80,
					thinking: "Zero factor kills the product.",
				},
			},
			ctx,
		),
	);

	assert.equal(settled.verdict, "correct");
	assert.equal(settled.correctText, "Becomes zero");
	assert.equal(settled.explanation, secretExplanation);
	assert.equal(settled.confidence, 80);
	assert.equal(settled.thinking, "Zero factor kills the product.");

	// Public state now has activeCheck cleared and settled check recorded.
	await k.holding(learner, k.pi, lesson, async (ref) => {
		const state = ref.lesson!.value;
		assert.equal(state.activeCheck, undefined);
		assert.deepEqual(state.checks, [{ checkId: active.checkId, role: "probe", verdict: "correct" }]);
	});
});

it("enforces probing -> planning -> teaching phase transitions and nodeId validation", async () => {
	const { learner, lesson, agentCaller } = await setupLesson();

	// Learner cannot run agent-only transitions, but can switch mechanic.
	await k.holding(learner, k.pi, lesson, async (ref, ctx) => {
		await refused(ref.recordProbeDone!({ holds: "x", ranOut: "y" }, ctx), "forbidden");
		const switched = await ref.setMechanic!({ mechanic: "recall" }, ctx);
		assert.equal(switched.mechanic, "recall");
	});

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		// Cannot savePlan during probing.
		await refused(ref.savePlan!({ mermaid: "graph TD\n  a[A] --> b[B]", rationale: "Why." }, ctx), "invalid");

		const planned = await ref.recordProbeDone!(
			{ holds: "1D derivatives", ranOut: "multi-branch gradient sums", toVerify: "batched Jacobians" },
			ctx,
		);
		assert.equal(planned.phase, "planning");
		assert.equal(planned.assessment?.holds, "1D derivatives");

		// Invalid cyclic plan rejected.
		await refused(ref.savePlan!({ mermaid: "graph TD\n  a[A] --> b[B] --> a", rationale: "Why." }, ctx), "invalid");

		// Valid plan saved.
		const saved = await ref.savePlan!(
			{
				mermaid: "graph TD\n  slope[Local slope] --> chain[Chain rule] --> sums[Branch sums]",
				rationale: "Starts from slopes you already hold.",
			},
			ctx,
		);
		assert.deepEqual(saved.nodeIds, ["slope", "chain", "sums"]);
		assert.equal(saved.review?.raise, true);

		// Teaching waits for the learner's Start on the plan card.
		const teach = {
			kind: "recall" as const,
			role: "predict" as const,
			nodeId: "sums",
			question: "How do two branch gradients combine?",
			referenceAnswer: "They sum by the multivariable chain rule.",
		};
		await refused(ref.createCheck!(teach, ctx), "invalid");
		const started = await ref.settlePlanReview!({ reviewId: saved.review!.reviewId, answer: { start: true } }, ctx);
		assert.equal(started.phase, "teaching");
		assert.equal(started.planReview, undefined);

		// Unknown nodeId rejected with valid node list.
		await refused(
			ref.createCheck!(
				{
					kind: "recall",
					role: "check",
					nodeId: "nonexistent",
					question: "Explain sums.",
					referenceAnswer: "Gradients from branches add.",
				},
				ctx,
			),
			"invalid",
		);

		// A teaching check hides its referenceAnswer.
		const recallActive = await ref.createCheck!(teach, ctx);
		assert.equal(JSON.stringify(ref.lesson!.value).includes("multivariable chain rule"), false);

		// "I don't know" records honest gap and reveals reference answer + records visit.
		const settled = await ref.submitCheck!({ checkId: recallActive.checkId, answer: { dontKnow: true } }, ctx);
		assert.equal(settled.verdict, "dont_know");
		assert.equal(settled.dontKnow, true);
		assert.equal(settled.referenceAnswer, "They sum by the multivariable chain rule.");
		assert.deepEqual(ref.lesson!.value.visits, [{ nodeId: "sums", checkId: recallActive.checkId, role: "predict" }]);
	});
});

it("unlocks the open check gate on withdrawCheck", async () => {
	const { lesson, agentCaller } = await setupLesson();

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		const active = await ref.createCheck!(
			{
				kind: "mc",
				role: "probe",
				question: "Q1?",
				options: ["Yes", "No"],
				correctIndex: 0,
				explanation: "Yes because...",
			},
			ctx,
		);
		const withdrawn = await ref.withdrawCheck!({ checkId: active.checkId, status: "declined" }, ctx);
		assert.equal(withdrawn.verdict, "declined");
		assert.equal(ref.lesson!.value.activeCheck, undefined);

		// Now another check can be posed cleanly.
		const next = await ref.createCheck!(
			{
				kind: "mc",
				role: "probe",
				question: "Q2?",
				options: ["A", "B"],
				correctIndex: 1,
				explanation: "B because...",
			},
			ctx,
		);
		assert.equal(next.question, "Q2?");
	});
});

it("opens one check when two are posed at once", async () => {
	const { lesson, agentCaller } = await setupLesson();

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		const pose = (question: string) =>
			ref.createCheck!(
				{ kind: "mc", role: "probe", question, options: ["A", "B"], correctIndex: 0, explanation: "A." },
				ctx,
			);
		const posed = await Promise.allSettled([pose("Q1?"), pose("Q2?")]);
		assert.equal(posed.filter((p) => p.status === "fulfilled").length, 1);
		const opened = posed.find((p) => p.status === "fulfilled");
		assert.equal(ref.lesson!.value.activeCheck?.checkId, opened?.status === "fulfilled" ? opened.value.checkId : "");
	});
});

it("replaces an open check whose request is gone", async () => {
	const { lesson, agentCaller } = await setupLesson();

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		const probe = {
			kind: "mc" as const,
			role: "probe" as const,
			options: ["A", "B"],
			correctIndex: 0,
			explanation: "A.",
		};
		const first = await ref.createCheck!({ ...probe, question: "Q1?" }, ctx);
		await ref.attachRequest!(
			{ checkId: first.checkId, request: "01900000-0000-7000-8000-0000000000ff" as RequestId },
			ctx,
		);

		const next = await ref.createCheck!({ ...probe, question: "Q2?" }, ctx);
		assert.equal(ref.lesson!.value.activeCheck?.checkId, next.checkId);
		assert.deepEqual(ref.lesson!.value.checks, [{ checkId: first.checkId, role: "probe", verdict: "expired" }]);
		// The first check's task, still running, is answered what the replacement recorded.
		const late = await ref.withdrawCheck!({ checkId: first.checkId, status: "declined" }, ctx);
		assert.equal(late.verdict, "expired");
	});
});

it("answers a retried submit with the verdict and explanation it first gave", async () => {
	const { lesson, agentCaller } = await setupLesson();

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		const active = await ref.createCheck!(
			{
				kind: "mc",
				role: "probe",
				question: "Q?",
				options: ["Right", "Wrong"],
				correctIndex: 0,
				explanation: "Why.",
			},
			ctx,
		);
		const right = active.options?.indexOf("Right") ?? -1;
		const answer = { dontKnow: false, pickedIndex: right, confidence: 70 };
		const first = await ref.submitCheck!({ checkId: active.checkId, answer }, ctx);
		// A task retrying after its first answer was lost submits the same check again.
		const retried = await ref.submitCheck!({ checkId: active.checkId, answer }, ctx);
		assert.equal(first.verdict, "correct");
		assert.equal(retried.verdict, "correct");
		assert.equal(retried.explanation, "Why.");
		assert.equal(retried.settledAt, first.settledAt);
	});
});

it("applies known marks: never on the goal or a taught step, kept through a rewrite, taken back by a check", async () => {
	const { learner, lesson, agentCaller } = await setupLesson();
	const mermaid =
		"graph TD\n  slope[Local slope] --> chain[Chain rule] --> sums[Branch sums]\n  shapes[Shapes] --> sums";

	const reviewId = await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		await ref.recordProbeDone!({ holds: "derivatives", ranOut: "chains" }, ctx);
		return (await ref.savePlan!({ mermaid, rationale: "Why." }, ctx)).review!.reviewId;
	});

	await k.holding(learner, k.pi, lesson, async (ref, ctx) => {
		await refused(ref.markKnown!({ nodeId: "sums", known: true }, ctx), "invalid");
		await ref.markKnown!({ nodeId: "chain", known: true }, ctx);
		assert.deepEqual((await ref.markKnown!({ nodeId: "slope", known: true }, ctx)).known, ["slope", "chain"]);
	});

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		// A rewrite drops marks on nodes that went and keeps the open card.
		const rewritten = await ref.savePlan!(
			{
				mermaid: "graph TD\n  chain[Chain rule] --> sums[Branch sums]\n  shapes[Shapes] --> sums",
				rationale: "Shorter.",
			},
			ctx,
		);
		assert.deepEqual(rewritten.state.known, ["chain"]);
		assert.deepEqual(rewritten.review, { reviewId, raise: false });
		await ref.settlePlanReview!({ reviewId, answer: { start: true } }, ctx);

		const active = await ref.createCheck!(
			{ kind: "recall", role: "check", nodeId: "shapes", question: "Shapes?", referenceAnswer: "Rows by columns." },
			ctx,
		);
		await ref.submitCheck!({ checkId: active.checkId, answer: { dontKnow: true } }, ctx);
	});

	await k.holding(learner, k.pi, lesson, async (ref, ctx) => {
		// During teaching a taught step can't be marked.
		await refused(ref.markKnown!({ nodeId: "shapes", known: true }, ctx), "invalid");
	});

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		// Repair: teaching a known node takes its mark back.
		await ref.createCheck!(
			{ kind: "recall", role: "check", nodeId: "chain", question: "Chain?", referenceAnswer: "Multiply." },
			ctx,
		);
		assert.deepEqual(ref.lesson!.value.known, []);
	});
});

it("keeps a lesson in Planning when the learner sends changes", async () => {
	const { lesson, agentCaller } = await setupLesson();

	await k.holding(agentCaller, k.pi, lesson, async (ref, ctx) => {
		await ref.recordProbeDone!({ holds: "derivatives", ranOut: "chains" }, ctx);
		const { review } = await ref.savePlan!({ mermaid: "graph TD\n  a[A] --> b[B]", rationale: "Why." }, ctx);
		await refused(ref.settlePlanReview!({ reviewId: review!.reviewId, answer: { start: false } }, ctx), "invalid");
		const state = await ref.settlePlanReview!(
			{ reviewId: review!.reviewId, answer: { start: false, note: "Only B." } },
			ctx,
		);
		assert.equal(state.phase, "planning");
		assert.equal(state.planReview, undefined);
		// The rewrite after it raises a new card.
		const next = await ref.savePlan!({ mermaid: "graph TD\n  b[B]", rationale: "Only B." }, ctx);
		assert.equal(next.review?.raise, true);
	});
});

it("reads a version 2 lesson with no known marks", () => {
	const v2 = {
		phase: "teaching",
		mechanic: "mc",
		goal: "G",
		visits: [],
		checks: [{ checkId: "c", role: "probe", verdict: "correct" }],
	};
	assert.deepEqual(migrateLesson(v2, 2), { ...v2, known: [] });
});

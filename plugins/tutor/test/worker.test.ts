// Worker unit tests: phase- and mechanic-gated toolsets, dynamic pedagogical prompt sections,
// and agent-facing formatting of settled check results.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow } from "@earendil-works/pi-roam/v1";
import type { LessonId, LessonState, SettledCheck } from "../contract.ts";
import { phaseToolsFor } from "../src/lesson-tools.ts";
import { renderLessonState, renderTutorDoctrine } from "../src/prompts.ts";
import { formatSettledForAgent } from "../src/waiting.ts";

const LESSON_ID = "01900000-0000-7000-8000-0000000000aa" as LessonId;

function baseState(overrides: Partial<LessonState> = {}): LessonState {
	return {
		phase: "probing",
		mechanic: "mc",
		goal: "Derive backpropagation",
		visits: [],
		checks: [],
		...overrides,
	};
}

describe("phaseToolsFor", () => {
	it("exposes probe + probe_done in probing (MC) and recall + probe_done in probing (Recall)", () => {
		const mcNames = phaseToolsFor(LESSON_ID, baseState({ phase: "probing", mechanic: "mc" })).map((t) => t.name);
		assert.deepEqual(mcNames, [
			"doug__tutor__lesson__probe",
			"doug__tutor__lesson__probe_done",
			"doug__tutor__lesson__set_goal",
		]);

		const recallNames = phaseToolsFor(LESSON_ID, baseState({ phase: "probing", mechanic: "recall" })).map(
			(t) => t.name,
		);
		assert.deepEqual(recallNames, [
			"doug__tutor__lesson__recall",
			"doug__tutor__lesson__probe_done",
			"doug__tutor__lesson__set_goal",
		]);
	});

	it("exposes only plan_init before plan exists, then adds quiz/explain once plan is saved", () => {
		const beforePlan = phaseToolsFor(LESSON_ID, baseState({ phase: "planning", mechanic: "mc" })).map((t) => t.name);
		assert.deepEqual(beforePlan, ["doug__tutor__lesson__plan_init", "doug__tutor__lesson__set_goal"]);

		const afterPlan = phaseToolsFor(
			LESSON_ID,
			baseState({
				phase: "planning",
				mechanic: "mc",
				plan: {
					mermaid: "graph TD\n  a[A] --> b[B]",
					nodes: [
						{ id: "a", label: "A" },
						{ id: "b", label: "B" },
					],
					edges: [{ from: "a", to: "b" }],
				},
			}),
		).map((t) => t.name);
		assert.deepEqual(afterPlan, [
			"doug__tutor__lesson__plan_init",
			"doug__tutor__lesson__set_goal",
			"doug__tutor__lesson__quiz",
		]);
	});

	it("switches quiz <-> explain in teaching based on mechanic", () => {
		const teachMc = phaseToolsFor(LESSON_ID, baseState({ phase: "teaching", mechanic: "mc" })).map((t) => t.name);
		assert.ok(teachMc.includes("doug__tutor__lesson__quiz"));
		assert.ok(!teachMc.includes("doug__tutor__lesson__explain"));
		assert.ok(!teachMc.includes("doug__tutor__lesson__probe_done"));

		const teachRecall = phaseToolsFor(LESSON_ID, baseState({ phase: "teaching", mechanic: "recall" })).map(
			(t) => t.name,
		);
		assert.ok(teachRecall.includes("doug__tutor__lesson__explain"));
		assert.ok(!teachRecall.includes("doug__tutor__lesson__quiz"));
	});
});

describe("Tutor prompt sections", () => {
	const plan = {
		mermaid: "graph TD\n  slope[Local slope] --> chain[Chain rule]",
		nodes: [
			{ id: "slope", label: "Local slope" },
			{ id: "chain", label: "Chain rule" },
		],
		edges: [{ from: "slope", to: "chain" }],
	};

	it("keeps the doctrine unchanged as checks come and go, and puts the live map in the state", () => {
		const before = baseState({ phase: "teaching", plan });
		const after = baseState({
			phase: "teaching",
			plan,
			goal: "Derive weight updates",
			visits: [{ nodeId: "slope", checkId: "c1", role: "check" }],
			checks: [{ checkId: "c1", role: "check", verdict: "correct", nodeId: "slope" }],
		});
		assert.equal(renderTutorDoctrine(after), renderTutorDoctrine(before));
		assert.match(renderTutorDoctrine(before), /Phase 3: Teaching/);

		const state = renderLessonState({
			...after,
			assessment: { holds: "1D derivatives", ranOut: "branch sums", toVerify: "batched shapes", probeCount: 3 },
		});
		assert.match(state, /To verify during teaching:\*\* batched shapes/);
		assert.match(state, /Valid nodeIds for every check call: slope, chain/);
		assert.match(state, /slope \[current\]/);
	});

	it("renders distinct phase guidance", () => {
		assert.match(renderTutorDoctrine(baseState({ phase: "probing" })), /doug__tutor__lesson__probe_done/);
		const planning = baseState({
			phase: "planning",
			assessment: { holds: "derivatives", ranOut: "chain rule", toVerify: "", probeCount: 2 },
		});
		assert.match(renderTutorDoctrine(planning), /plan_init/);
		assert.match(renderLessonState(planning), /derivatives/);
	});
});

describe("formatSettledForAgent", () => {
	it("includes verdict, confidence, thinking, and while-reading channels distinctly", () => {
		const settled: SettledCheck = {
			checkId: "chk_1",
			kind: "mc",
			role: "check",
			nodeId: "local-gradients",
			nodeLabel: "Local gradients",
			question: "What happens when $g'(x) = 0$?",
			verdict: "incorrect",
			pickedIndex: 0,
			pickedText: "Passes through unchanged",
			correctIndex: 1,
			correctText: "Becomes zero",
			explanation: "Multiplication by zero gates it.",
			confidence: 85,
			dontKnow: false,
			thinking: "I thought f'(g(x)) still kept the gradient alive.",
			thinkingWhileReading: "The notation dy/dg felt abstract.",
			settledAt: epochNow(),
		};

		const text = formatSettledForAgent(settled);
		assert.match(text, /node:local-gradients/);
		assert.match(text, /Verdict: INCORRECT/);
		assert.match(text, /Confidence: 85%/);
		assert.match(text, /Learner's thinking: I thought f'\(g\(x\)\)/);
		assert.match(text, /Learner's notes while reading: The notation dy\/dg/);
	});
});

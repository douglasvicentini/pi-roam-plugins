// Page tests for CheckCard, GradedCheckCard, and LessonHoldView / LessonThingView:
// verifies MC & Free Recall submission, "I don't know", collapsed reveal on teaching check steps,
// pageSlot draft survival across remount, all 4 Hold states, live DAG status badges, and mechanic toggle.

import assert from "node:assert/strict";
import { it } from "node:test";
import { epochNow, type RequestId, type SessionId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { Hold, RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import {
	type CheckAnswer,
	type CheckRequestInput,
	type LessonId,
	LessonKind,
	LessonView,
	type SettledCheck,
} from "../contract.ts";
import { CheckCard } from "../src/ui/check-card.tsx";
import { TutorSlashSource } from "../src/ui/composer-parts.tsx";
import { GradedCheckCard } from "../src/ui/graded-card.tsx";
import { type LESSON_READ, LessonHoldView } from "../src/ui/plan-pane.tsx";

const SESSION_ID = "01900000-0000-7000-8000-000000000010" as SessionId;
const LESSON_ID = "01900000-0000-7000-8000-000000000020" as LessonId;
const CONVERSATION = "main" as ConversationKey;

function makeRequestProps(
	input: Partial<CheckRequestInput> & Pick<CheckRequestInput, "kind" | "role" | "question">,
	onAnswer: (answer: CheckAnswer) => void,
	requestId = "01900000-0000-7000-8000-000000000099" as RequestId,
): RequestFormProps<CheckRequestInput, CheckAnswer> {
	return {
		request: requestId,
		input: {
			lessonId: LESSON_ID,
			checkId: "chk_test",
			conversation: CONVERSATION,
			...input,
		},
		compact: true,
		status: "open",
		mine: undefined,
		session: SESSION_ID,
		canAnswer: true,
		refreshing: false,
		pending: false,
		failed: false,
		progress: undefined,
		answer: async (ans: CheckAnswer) => {
			onAnswer(ans);
		},
		decline: async () => {},
		setDraft: () => {},
	} as unknown as RequestFormProps<CheckRequestInput, CheckAnswer>;
}

it("renders teaching check collapsed behind 'Check your understanding', submits MC with confidence and thinking", async () => {
	const page = await componentPage({ as: "participant" });
	let submitted: CheckAnswer | undefined;

	const props = makeRequestProps(
		{
			kind: "mc",
			role: "check",
			nodeId: "local-gradients",
			nodeLabel: "Local gradients",
			question: "What happens when $g'(x) = 0$?",
			options: ["Passes unchanged", "Becomes zero", "Reverses sign"],
		},
		(ans) => {
			submitted = ans;
		},
		"01900000-0000-7000-8000-000000000101" as RequestId,
	);

	page.render(<CheckCard {...props} />);

	// Teaching `check` starts collapsed so the learner finishes reading first.
	await waitFor(() => assert.ok(document.querySelector("[data-tutor-check-collapsed]")));
	assert.equal(document.querySelector("[data-tutor-check-card]"), null);

	await page.user.click(await page.screen.findByRole("button", { name: "Check your understanding" }));

	// Now open: shows question, options, confidence slider, and zero answer keys; the options take the focus.
	assert.ok(document.querySelector('[data-tutor-check-card="mc"]'));
	await waitFor(() => assert.equal(document.activeElement?.getAttribute("role"), "radio"));
	assert.equal((document.body.textContent ?? "").includes("explanation"), false);

	// Submitting without picking shows validation error.
	await page.user.click(await page.screen.findByRole("button", { name: "Submit answer" }));
	assert.equal(submitted, undefined);
	assert.match(document.body.textContent ?? "", /Choose an option/);

	// Pick option 1 ("Becomes zero"), adjust confidence, type thinking, submit.
	const opt1 = document.querySelector<HTMLElement>('[data-tutor-option="1"]');
	assert.ok(opt1);
	await page.user.click(opt1);

	const slider = document.querySelector<HTMLInputElement>("[data-tutor-confidence]");
	assert.ok(slider);
	fireEvent.change(slider, { target: { value: "80" } });

	const thinkingBox = document.querySelector<HTMLTextAreaElement>("[data-tutor-thinking]");
	assert.ok(thinkingBox);
	await page.user.type(thinkingBox, "Zero multiplies upstream gradient.");

	// ⌘/Ctrl+Enter submits from any field in the card.
	await page.user.keyboard("{Control>}{Enter}{/Control}");

	const result = submitted as CheckAnswer | undefined;
	assert.ok(result);
	assert.equal(result.dontKnow, false);
	assert.equal(result.pickedIndex, 1);
	assert.equal(result.confidence, 80);
	assert.equal(result.thinking, "Zero multiplies upstream gradient.");
});

it("preserves CheckCard draft in pageSlot across remount and supports Free Recall + I don't know", async () => {
	const page = await componentPage({ as: "participant" });
	let submitted: CheckAnswer | undefined;
	const reqId = "01900000-0000-7000-8000-000000000102" as RequestId;

	const props = makeRequestProps(
		{
			kind: "recall",
			role: "predict",
			nodeId: "branch-sums",
			nodeLabel: "Branching sums",
			question: "How do incoming gradients combine at a branch?",
		},
		(ans) => {
			submitted = ans;
		},
		reqId,
	);

	// Predictions open immediately without a reveal gate.
	page.render(<CheckCard {...props} />);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-check-card="recall"]')));

	const recallBox = document.querySelector<HTMLTextAreaElement>("[data-tutor-recall]");
	assert.ok(recallBox);
	await page.user.type(recallBox, "They add together");

	// Remount (simulating a client plugin apply) and verify draft survives in pageSlot.
	page.render(<div />);
	await waitFor(() => assert.equal(document.querySelector("[data-tutor-recall]"), null));
	page.render(<CheckCard {...props} />);
	await waitFor(() => {
		const afterRemount = document.querySelector<HTMLTextAreaElement>("[data-tutor-recall]");
		assert.equal(afterRemount?.value, "They add together");
	});

	// Clicking "I don't know" submits honest gap directly.
	await page.user.click(await page.screen.findByRole("button", { name: "I don't know" }));
	const recallResult = submitted as CheckAnswer | undefined;
	assert.equal(recallResult?.dontKnow, true);
});

it("renders GradedCheckCard with verdict, recorded thinking, and revealed Why explanation", async () => {
	const page = await componentPage({ as: "participant" });
	const settled: SettledCheck = {
		checkId: "chk_graded",
		kind: "mc",
		role: "check",
		nodeId: "local-gradients",
		nodeLabel: "Local gradients",
		question: "What happens when $g'(x) = 0$?",
		verdict: "incorrect",
		pickedIndex: 0,
		pickedText: "Passes unchanged",
		correctIndex: 1,
		correctText: "Becomes zero",
		explanation: "A zero local derivative gates every upstream signal to zero.",
		confidence: 90,
		dontKnow: false,
		thinking: "I guessed upstream still flowed.",
		settledAt: epochNow(),
	};

	const fakeEntry = {
		id: 1 as never,
		kind: "doug.tutor.check-result",
		data: settled,
		timestamp: Date.now(),
	} as never;
	page.render(
		<GradedCheckCard committed={fakeEntry} conversation={CONVERSATION} entry={fakeEntry} session={SESSION_ID} />,
	);

	const card = await waitFor(() => {
		const found = document.querySelector("[data-tutor-graded='incorrect']");
		assert.ok(found);
		return found;
	});
	assert.match(card.textContent ?? "", /Incorrect/);
	assert.match(card.textContent ?? "", /90%/);
	assert.match(card.textContent ?? "", /Becomes zero/);
	assert.match(card.textContent ?? "", /I guessed upstream still flowed\./);
	assert.match(card.textContent ?? "", /gates every upstream signal to zero/);
});

it("renders all 4 Hold states distinctly in LessonHoldView without repurposing WorkingMark", async () => {
	const page = await componentPage({ as: "participant" });
	type LessonHold = Hold<(typeof LessonKind)["contract"], typeof LESSON_READ>;

	// 1. loading
	page.render(<LessonHoldView hold={{ kind: "loading" } as LessonHold} />);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-pane="loading"]')));
	assert.match(document.body.textContent ?? "", /Loading lesson/);

	// 2. unavailable
	page.render(<LessonHoldView hold={{ kind: "unavailable", why: "no-access" } as LessonHold} />);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-pane="unavailable"]')));

	// 3. failed
	page.render(<LessonHoldView hold={{ kind: "failed", error: "Store offline" } as LessonHold} />);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-pane="failed"]')));
	assert.match(document.body.textContent ?? "", /Store offline/);

	// 4. ready (teaching with live DAG)
	let toggledTo: string | undefined;
	const readyHold: LessonHold = {
		kind: "ready",
		held: {
			thing: LESSON_ID as ThingId,
			workspace: SESSION_ID as WorkspaceId,
			data: {
				name: "Backpropagation",
				lesson: {
					phase: "teaching",
					mechanic: "mc",
					goal: "Derive MLP weight updates",
					plan: {
						mermaid: "graph TD\n  slope[Local slope] --> chain[Chain rule] --> goal[Weight updates]",
						nodes: [
							{ id: "slope", label: "Local slope" },
							{ id: "chain", label: "Chain rule" },
							{ id: "goal", label: "Weight updates" },
						],
						edges: [
							{ from: "slope", to: "chain" },
							{ from: "chain", to: "goal" },
						],
					},
					visits: [
						{ nodeId: "slope", checkId: "c1", role: "check" },
						{ nodeId: "chain", checkId: "c2", role: "predict" },
					],
					checks: [],
				},
			},
			can: {
				edit: {
					setMechanic: async ({ mechanic }: { mechanic: "mc" | "recall" }) => {
						toggledTo = mechanic;
						return readyHold.kind === "ready" ? readyHold.held.data.lesson : ({} as never);
					},
				},
			},
		},
	} as unknown as LessonHold;

	page.render(<LessonHoldView hold={readyHold} />);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-pane="teaching"]')));
	assert.equal(document.querySelector('[data-tutor-node="slope"]')?.getAttribute("data-status"), "visited");
	assert.equal(document.querySelector('[data-tutor-node="chain"]')?.getAttribute("data-status"), "current");
	assert.equal(document.querySelector('[data-tutor-node="goal"]')?.getAttribute("data-status"), "upcoming");
	assert.equal(document.querySelectorAll("[data-tutor-edge]").length, 2, "a chain keeps its connectors");

	// Toggle mechanic to Free recall.
	await page.user.click(await page.screen.findByRole("button", { name: "Free recall" }));
	await waitFor(() => assert.equal(toggledTo, "recall"));
});

it("draws a branching plan without connectors between independent foundations", async () => {
	const page = await componentPage({ as: "participant" });
	type LessonHold = Hold<(typeof LessonKind)["contract"], typeof LESSON_READ>;
	const hold = {
		kind: "ready",
		held: {
			thing: LESSON_ID as ThingId,
			workspace: SESSION_ID as WorkspaceId,
			data: {
				name: "Backpropagation",
				lesson: {
					phase: "teaching",
					mechanic: "mc",
					goal: "",
					plan: {
						mermaid: "graph TD\n  f1[Slopes] --> mid[Chain rule]\n  f2[Sums] --> mid",
						nodes: [
							{ id: "f1", label: "Slopes" },
							{ id: "f2", label: "Sums" },
							{ id: "mid", label: "Chain rule" },
						],
						edges: [
							{ from: "f1", to: "mid" },
							{ from: "f2", to: "mid" },
						],
					},
					visits: [],
					checks: [],
				},
			},
			can: {},
		},
	} as unknown as LessonHold;

	page.render(<LessonHoldView hold={hold} />);
	const mid = await waitFor(() => {
		const found = document.querySelector('[data-tutor-node="mid"]');
		assert.ok(found);
		return found;
	});
	assert.match(mid.textContent ?? "", /after: Slopes, Sums/);
	assert.equal(document.querySelectorAll("[data-tutor-edge]").length, 0);
});

it("opens a real LessonKind Thing view via componentPage and switches mechanic live", async () => {
	const page = await componentPage({ as: "participant" });
	const lesson = await page.make(LessonKind, {
		name: "Transformers",
		input: { goal: "Understand scaled dot-product attention" },
	});
	page.show(lesson, LessonView);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-pane="probing"]')));
	assert.match(document.body.textContent ?? "", /Transformers/);
	assert.match(document.body.textContent ?? "", /Probing · 0 probes/);

	await page.user.click(await page.screen.findByRole("button", { name: "Free recall" }));
	await waitFor(() =>
		assert.equal(document.querySelector('[data-tutor-mechanic="recall"]')?.getAttribute("aria-pressed"), "true"),
	);
});

it("suggests /tutor in the composer even on a brand-new draft session", async () => {
	const page = await componentPage({ as: "participant" });
	let reported: { items: readonly { label: string; insert: string }[] } | undefined;

	page.render(
		<TutorSlashSource
			query="tu"
			report={(answer) => {
				reported = answer as typeof reported;
			}}
			scope={"composer" as never}
			where={{ workspace: SESSION_ID as WorkspaceId }}
		/>,
	);

	await waitFor(() => {
		assert.equal(reported?.items.length, 1);
		assert.equal(reported?.items[0]?.label, "tutor");
		assert.equal(reported?.items[0]?.insert, "Start a Tutor lesson on ");
	});
});

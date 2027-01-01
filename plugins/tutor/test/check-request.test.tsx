// The check as the host frames it (its request heading above CheckCard, the Inbox's answering sheet, which draws the
// same heading as the transcript's card): a teaching check stays behind "Check your understanding", nothing of its
// question in the heading. The transcript's card itself needs its committed entry, which only a running worker writes.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { Hold } from "@earendil-works/pi-roam/v1/web";
import { RequestSheet, useRequest } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import type { LessonId, LessonKind } from "../contract.ts";
import { type LESSON_READ, LessonHoldView } from "../src/ui/plan-pane.tsx";
import { askedCheck, askedPlanReview } from "./check-request.node.ts";

const QUESTION = "What happens to the upstream gradient when the local derivative is zero?";

it("keeps a teaching check's question out of its card until the learner opens it", async () => {
	const page = await componentPage({ as: "participant" });
	const { request } = await askedCheck(page.person, page.team, {
		lessonId: "01900000-0000-7000-8000-000000000020" as LessonId,
		checkId: "chk_card",
		kind: "mc",
		role: "check",
		question: QUESTION,
		options: ["Passes through", "Becomes zero"],
		nodeId: "local-gradients",
		nodeLabel: "Local gradients",
	});

	page.render(<CheckSheet request={request} />);
	await waitFor(() => assert.ok(document.querySelector("[data-tutor-check-collapsed]")));
	await page.loaded();
	const text = document.body.textContent ?? "";
	assert.match(text, /Check · Local gradients/);
	assert.equal(text.includes("upstream gradient"), false, "no words of the question before it is opened");

	await page.user.click(await page.screen.findByRole("button", { name: "Check your understanding" }));
	const card = await waitFor(() => {
		const open = document.querySelector('[data-tutor-check-card="mc"]');
		assert.ok(open);
		return open;
	});
	assert.match(card.textContent ?? "", /upstream gradient/);
});

it("shows the plan card's own form under the map while the card is open", async () => {
	const page = await componentPage({ as: "participant" });
	const lessonId = "01900000-0000-7000-8000-000000000021" as LessonId;
	const { session, request } = await askedPlanReview(page.person, page.team, { lessonId, reviewId: "plan_pane" });
	const hold = {
		kind: "ready",
		held: {
			thing: lessonId,
			workspace: session,
			data: {
				name: "Backpropagation",
				lesson: {
					phase: "planning",
					mechanic: "mc",
					goal: "",
					plan: {
						mermaid: "graph TD\n  a[A] --> b[B]",
						nodes: [
							{ id: "a", label: "A" },
							{ id: "b", label: "B" },
						],
						edges: [{ from: "a", to: "b" }],
					},
					known: [],
					planReview: { reviewId: "plan_pane", createdAt: 0, request },
					visits: [],
					checks: [],
				},
			},
			can: {},
		},
	} as unknown as Hold<(typeof LessonKind)["contract"], typeof LESSON_READ>;

	page.render(<LessonHoldView hold={hold} />);
	await waitFor(() => assert.ok(document.querySelector('[data-tutor-pane="planning"] [data-tutor-plan-card]')));
	assert.ok(await page.screen.findByRole("button", { name: "Start lesson" }));
});

function CheckSheet({ request }: { readonly request: RequestId }) {
	return <RequestSheet state={useRequest(request)} />;
}

// The check as the host frames it (its request heading above CheckCard, the Inbox's answering sheet, which draws the
// same heading as the transcript's card): a teaching check stays behind "Check your understanding", nothing of its
// question in the heading. The transcript's card itself needs its committed entry, which only a running worker writes.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { RequestSheet, useRequest } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import type { LessonId } from "../contract.ts";
import { askedCheck } from "./check-request.node.ts";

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

function CheckSheet({ request }: { readonly request: RequestId }) {
	return <RequestSheet state={useRequest(request)} />;
}

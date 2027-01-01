// What came of each learning sent to Nebula, as the Daybook session's agent answers it: one line each, by number; one
// it says nothing of failed, and what failed or was asked too long ago is sent again.
import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { isNebulaDue, NEBULA_WAIT_MS, type Result } from "../contract.ts";
import { nebulaMessage, nebulaResults } from "../src/nebula.ts";

const LEARNINGS: Result[] = [
	{
		id: "nonroot",
		text: "billing needs runAsUser 65532.",
		target: "nebula",
		outcome: "waiting",
		detail: "Nebula",
	},
	{ id: "lazy", text: "Vault rotates keys lazily.", target: "nebula", outcome: "waiting", detail: "Nebula" },
	{ id: "quiet", text: "Something it says nothing of.", target: "nebula", outcome: "waiting", detail: "Nebula" },
];

it("asks for each learning by number, and takes what came of each from the answer, failing one it skipped", () => {
	assert.match(
		nebulaMessage("2026-12-31", LEARNINGS),
		/<daybook-nebula day="2026-12-31">\n1\. billing needs runAsUser 65532\.\n2\./,
	);

	const answer = [
		"Done. Here is what happened:",
		"RESULT 1 | SENT | payments-kb · security",
		"RESULT 2 | SKIPPED | keys-kb already has it in key-hierarchy",
		"RESULT 9 | SENT | no such learning",
	].join("\n");

	assert.deepEqual(nebulaResults(answer, LEARNINGS), [
		{ id: "nonroot", outcome: "sent", detail: "Nebula · payments-kb · security" },
		{ id: "lazy", outcome: "sent", detail: "Already in Nebula · keys-kb already has it in key-hierarchy" },
		{ id: "quiet", outcome: "failed", detail: "The Daybook session didn't say what came of it." },
	]);
	// An answer that isn't the one asked for yet says nothing of any.
	assert.deepEqual(nebulaResults("Looking at the knowledge bases first.", LEARNINGS), []);
});

it("sends again what failed or was asked too long ago, never what is being sent", () => {
	const [learning] = LEARNINGS;
	assert.ok(learning);
	const sending = { ...learning, detail: "The Daybook session is submitting it", sending: epochOf(0) };

	assert.equal(isNebulaDue(learning, 0), true);
	assert.equal(isNebulaDue(sending, NEBULA_WAIT_MS - 1), false);
	assert.equal(isNebulaDue(sending, NEBULA_WAIT_MS), true);
	assert.equal(isNebulaDue({ ...learning, outcome: "failed", detail: "No answer" }, 0), true);
	assert.equal(isNebulaDue({ ...learning, outcome: "sent" }, 0), false);
	assert.equal(isNebulaDue({ ...learning, target: "journal", outcome: "failed" }, 0), false);
});

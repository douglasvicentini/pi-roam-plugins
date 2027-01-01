// What came of each learning sent to Nebula, as the Daybook session's agent answers it: one line each, by number.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Result } from "../contract.ts";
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

it("asks for each learning by number, and takes what came of each from the answer", () => {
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
	]);
});

// What a Day's sessions said, for its harvest: the agent's final answers of the Day, read only for a person who may
// read the session.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, epochNow, epochOf, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	owner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Digests } from "../contract.ts";
import { answersBetween } from "../src/digests.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let h: TestHarness;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER], bases: "installed" }, context);
	h = await testHarness(t, { plugins: [ROOT], settings: "agent thing" }, context);
});

afterEach(async () => {
	try {
		await h.close(context);
	} finally {
		await t.close(context);
	}
});

// The server reads no entries of the test harness's worker, so what a reader gets is read below from pages; the refusal
// is here.
it("reads nothing of a session for a person who may not read it", async () => {
	const ben = await person(t, { name: "Ben", in: [] }, context);

	// Not let in is no failure: nothing read, nothing unread.
	assert.deepEqual(await digestsFor(ben), { digests: [], unread: 0 });
	await digestsFor(await owner(t, context));
});

async function digestsFor(who: PagePerson) {
	return (await t.client(who, context)).root(
		async (ctx) =>
			(await ctx.get(Digests, {})).of(
				{ sessions: [h.session as SessionId], since: epochOf(0), until: epochNow() },
				ctx,
			),
		context,
	);
}

// A busy session: each turn an input, many tool steps, then the answer; read back to the Day's start however many pages.
it("reads a busy session's answers back to the Day's start, each with who asked", async () => {
	const ANA = { kind: "person", person: "ana", name: "Ana" } as const;
	const entries: unknown[] = [];
	const add = (kind: string, model: object | undefined, data?: object) => {
		entries.push({
			id: entries.length + 1,
			conversationId: 1,
			kind,
			...(model === undefined ? {} : { model: [model] }),
			...(data === undefined ? {} : { data }),
		});
	};
	const turn = (at: number, said: string) => {
		add("pi.harness.input", { role: "user", content: "ask", timestamp: at }, { author: ANA });
		for (let step = 0; step < 150; step += 1) {
			add("pi.assistant", { role: "assistant", content: [], stopReason: "toolUse", timestamp: at + 1 });
		}
		add("pi.assistant", {
			role: "assistant",
			content: [{ type: "text", text: said }],
			stopReason: "stop",
			timestamp: at + 2,
		});
	};
	turn(1_000, "Yesterday's answer.");
	turn(5_000, "The morning's answer.");
	turn(9_000, "The evening's answer.");
	let reads = 0;

	const answers = await answersBetween(
		async (maxEntry) => {
			reads += 1;
			const below = entries.filter((entry) => (entry as { id: number }).id <= (maxEntry ?? Infinity));
			// As `AgentConversation.entries` gives a descending page: the newest, oldest first.
			return { items: below.slice(-100), more: below.length > 100 };
		},
		4_000,
		10_000,
	);

	assert.deepEqual(
		answers.map(({ text, author }) => [text, author?.kind === "person" ? author.name : null]),
		[
			["The morning's answer.", "Ana"],
			["The evening's answer.", "Ana"],
		],
	);
	assert.ok(reads < 6, `read ${String(reads)} pages, further back than the Day`);
});

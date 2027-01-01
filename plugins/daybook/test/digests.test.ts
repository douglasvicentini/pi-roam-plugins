// What a Day's sessions said, for its harvest: read only for a person who may read the session.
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

// The test harness's worker serves no `SessionControl`, so what a reader gets is checked live; the refusal is here.
it("reads nothing of a session for a person who may not read it", async () => {
	const ben = await person(t, { name: "Ben", in: [] }, context);

	assert.deepEqual(await digestsFor(ben), []);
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

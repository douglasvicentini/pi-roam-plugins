// The agents' view of the Day: today's goals of the machine's owner, in a session the owner is in; a goal they say
// looks done is only suggested, and in a session the owner isn't in they read and suggest nothing.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type Ctx, BACKGROUND_CONTEXT as context, type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { AgentDay, DayOf, DEFAULT_SETTINGS } from "../contract.ts";
import { dateAt } from "../src/dates.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let h: TestHarness;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER], bases: "installed" }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
	const ana = await owner(t, context);
	const date = dateAt(new Date(), DEFAULT_SETTINGS.dayStartsAt);
	await (await t.client(ana, context)).root(async (ctx) => {
		const day = await ctx.get(DayOf, { date });
		const source = {
			kind: "pr",
			url: "https://github.example.com/acme/billing/pull/925",
			title: "non-root",
		} as const;
		await day.add({ goal: { id: "billing", text: "Merge billing #925", why: "CI red", source }, swapOut: null }, ctx);
	}, context);
});

afterEach(async () => {
	try {
		await h.close(context);
	} finally {
		await t.close(context);
	}
});

it("reads the owner's goals and suggests one done, never doing it", async () => {
	const day = await asAgents(h.session as SessionId, async (agentDay, ctx) => agentDay.read({}, ctx));
	assert.deepEqual(
		day?.goals.map(({ id, source }) => [id, source?.kind]),
		[["billing", "pr"]],
	);

	assert.equal(
		await asAgents(h.session as SessionId, async (agentDay, ctx) =>
			agentDay.suggest({ id: "billing", because: "Merged after CI went green." }, ctx),
		),
		true,
	);
	const after = await asAgents(h.session as SessionId, async (agentDay, ctx) => agentDay.read({}, ctx));
	assert.deepEqual(after?.goals[0]?.state.kind, "suggested");
});

it("reads and suggests nothing in a session the owner isn't in", async () => {
	const elsewhere = sessionOf("not-a-session-of-the-owner" as never);

	assert.equal(await asAgents(elsewhere, async (agentDay, ctx) => agentDay.read({}, ctx)), null);
	assert.equal(
		await asAgents(elsewhere, async (agentDay, ctx) => agentDay.suggest({ id: "billing", because: "x" }, ctx)),
		false,
	);
});

async function asAgents<T>(
	session: SessionId,
	act: (agentDay: Awaited<ReturnType<typeof held>>, ctx: Ctx) => Promise<T>,
): Promise<T> {
	return t.host.root(async (ctx) => act(await held(ctx), ctx), context, { principal: { kind: "worker", session } });
}

async function held(ctx: Ctx) {
	return ctx.get(AgentDay, {});
}

// The morning draft in a session: its model gets what waits on the person as numbered data and drafts at most three
// goals, each of a follow-up it was given.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, withTicks } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, type Message } from "@earendil-works/pi-roam/v1/worker";
import { Drafter, type FollowUp } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const FOLLOW_UPS: FollowUp[] = [
	{
		key: "pr:925",
		group: "github",
		title: "acme/billing #925: enforce non-root",
		detail: "Yours · checks failing",
		weight: 90,
		source: { kind: "pr", url: "https://github.example.com/acme/billing/pull/925", title: "enforce non-root" },
	},
	{
		key: "desk:sam",
		group: "desk",
		title: "Ask Sam who owns the staging db",
		detail: "Came back today",
		weight: 65,
		source: { kind: "desk", id: "sam" },
	},
];

let t: TestServer;
let h: TestHarness;
let asked: string;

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

it("drafts goals of the follow-ups it was given, once each, and nothing of what it made up", async () => {
	answer(
		[
			"GOAL 1 | Get billing #925 green and merged | Its checks have failed since Tuesday.",
			"GOAL 1 | Merge #925 again | Twice.",
			"GOAL 7 | Something made up | No such follow-up.",
			"GOAL 2 | Ask Sam who owns staging | It came back today.",
		].join("\n"),
	);

	assert.deepEqual(await draft(), {
		goals: [
			{ key: "pr:925", text: "Get billing #925 green and merged", why: "Its checks have failed since Tuesday." },
			{ key: "desk:sam", text: "Ask Sam who owns staging", why: "It came back today." },
		],
	});
	assert.match(asked, /1\. \[github\] acme\/billing #925: enforce non-root \(Yours · checks failing\)/);
	assert.match(asked, /<today>2026-12-31<\/today>/);
});

it("drafts nothing from an answer that isn't goals", async () => {
	answer("You should look at your pull requests.");
	assert.deepEqual(await draft(), { goals: [] });
});

it("names the day and proposes learnings of the sessions it was given, each with where it goes", async () => {
	answer(
		[
			'TITLE: "The Thursday the billing job finally ran as nobody."',
			"KEEP 1 | MEMORY | billing needs runAsUser 65532 as well as runAsNonRoot.",
			"KEEP 2 | NEBULA | Vault rotates keys lazily on first read.",
			"KEEP 9 | JOURNAL | A session it was never given.",
			"KEEP 1 | SOMEWHERE | Not a place.",
		].join("\n"),
	);
	const sessions = [
		{
			session: "s-billing" as SessionId,
			name: "Checkout non-root",
			place: "Payments › Checkout",
			digest: "[Agent] Fixed it.",
		},
		{
			session: "s-keys" as SessionId,
			name: "Key rotation",
			place: "Payments › Keys",
			digest: "[Agent] Lazy re-wrap.",
		},
	];

	assert.deepEqual(await harvest(sessions), {
		title: "The Thursday the billing job finally ran as nobody",
		items: [
			{
				session: "s-billing",
				target: "memory",
				text: "billing needs runAsUser 65532 as well as runAsNonRoot.",
			},
			{ session: "s-keys", target: "nebula", text: "Vault rotates keys lazily on first read." },
		],
	});
	assert.match(
		asked,
		/<session number="2" name="Key rotation" place="Payments › Keys">\n\[Agent\] Lazy re-wrap\.\n<\/session>/,
	);
});

async function harvest(sessions: { session: SessionId; name: string; place: string; digest: string }[]) {
	const principal = await owner(t, context);

	return h.host.root(
		async (ctx) => {
			const drafter = withTicks(await ctx.get(Drafter, { session: h.session as SessionId }), "send");
			assert.ok(drafter);

			return drafter.harvest({ date: "2026-12-31", goals: [], sessions }, ctx);
		},
		context,
		{ principal },
	);
}

function answer(text: string): void {
	h.respond([
		({ messages }: { readonly messages: readonly Message[] }) => {
			asked = JSON.stringify(messages).replaceAll("\\n", "\n").replaceAll('\\"', '"');

			return fauxAssistantMessage([fauxText(text)]);
		},
	]);
}

async function draft() {
	const principal = await owner(t, context);

	return h.host.root(
		async (ctx) => {
			const drafter = withTicks(await ctx.get(Drafter, { session: h.session as SessionId }), "send");
			assert.ok(drafter);

			return drafter.draft({ date: "2026-12-31", followUps: FOLLOW_UPS }, ctx);
		},
		context,
		{ principal },
	);
}

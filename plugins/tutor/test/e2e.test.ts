// Tutor on a real server with real session workers (`testServer`) and the test model: a lesson started by a direct
// call, and a check's whole round (the card raised, the learner's answer graded, the agent told in a CheckResultEntry).

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import {
	CheckResultEntry,
	type LessonId,
	LessonKind,
	PlanReviewEntry,
	type PlanReviewOutcome,
	type SettledCheck,
} from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let owner: PagePerson;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});

afterEach(async () => {
	await t?.close(context);
});

it("starts a lesson when the model calls lesson_start directly", async () => {
	const session = await sessionAnswering([
		callAnswer("doug__tutor__tools__lesson_start", { topic: "Gates" }),
		"Started.",
	]);
	await send(session, "Started.");
	const lessons = await as(owner, async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: session, kind: LessonKind.name, from: "" });
		return (await until(list.list, () => true, ctx)).rows.map((row) => row.name);
	});
	assert.deepEqual(lessons, ["Gates"]);
});

it("grades the learner's answer to a probe and tells the agent in a check result", async () => {
	const probe = {
		question: "What does a zero local derivative do to the upstream gradient?",
		options: ["Passes it through", "Zeroes it"],
		correctIndex: 1,
		explanation: "The chain rule multiplies by it.",
	};
	const session = await sessionAnswering([callAnswer("doug__tutor__lesson__probe", probe), "Asked.", "Graded."]);
	const lesson = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		return (await makeThing(things, LessonKind, { workspace: session, name: "Backprop", input: {}, by }, ctx)).thing;
	});

	await send(session, "Asked.");
	const request = await asked();
	const options = await as(owner, async (ctx) => (await lessonOf(session, lesson, ctx)).activeCheck?.options ?? []);
	const pickedIndex = options.indexOf("Zeroes it");
	assert.ok(pickedIndex >= 0);
	await as(owner, async (ctx) =>
		(await ctx.get(Request, { request })).answer!({ answer: { dontKnow: false, pickedIndex, confidence: 80 } }, ctx),
	);

	const view = await answerIn(session, "Graded.");
	const result = view.entries.find((entry) => entry.kind === CheckResultEntry.kind);
	const settled = result?.data as SettledCheck | undefined;
	assert.equal(settled?.verdict, "correct");
	assert.equal(settled?.explanation, probe.explanation);
	const state = await as(owner, async (ctx) => lessonOf(session, lesson, ctx));
	assert.equal(state.activeCheck, undefined);
	assert.deepEqual(
		state.checks.map((check) => check.verdict),
		["correct"],
	);
});

it("waits on the plan card: changes keep Planning with the note, Start moves to Teaching and wakes the agent", async () => {
	const plan = (rationale: string) =>
		callAnswer("doug__tutor__lesson__plan_init", {
			mermaid: "graph TD\n  slope[Local slope] --> chain[Chain rule]",
			rationale,
		});
	const session = await sessionAnswering([
		callAnswer("codemode", {
			code: 'return await tools.doug__tutor__lesson__probe_done({ holds: "slopes", ranOut: "chains" })',
		}),
		plan("From slopes."),
		"Planned.",
		plan("Narrower."),
		"Replanned.",
		"Teaching.",
	]);
	const lesson = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		return (await makeThing(things, LessonKind, { workspace: session, name: "Backprop", input: {}, by }, ctx)).thing;
	});
	const answerCard = async (answer: { start: boolean; note?: string }) => {
		const request = await asked();
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer }, ctx));
	};

	await send(session, "Planned.");
	await answerCard({ start: false, note: "Skip the basics." });
	const replanned = await answerIn(session, "Replanned.");
	const changes = replanned.entries.find((entry) => entry.kind === PlanReviewEntry.kind)?.data as
		| PlanReviewOutcome
		| undefined;
	assert.deepEqual(changes, { outcome: "changes", note: "Skip the basics.", known: [], notNeeded: [] });
	assert.equal((await as(owner, (ctx) => lessonOf(session, lesson, ctx))).phase, "planning");

	await answerCard({ start: true });
	await answerIn(session, "Teaching.");
	const state = await as(owner, (ctx) => lessonOf(session, lesson, ctx));
	assert.equal(state.phase, "teaching");
	assert.equal(state.plan?.rationale, "Narrower.");
});

/** A session right below Pi whose model answers `script` in turn. */
async function sessionAnswering(script: readonly string[]): Promise<SessionId> {
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi, name: "Lesson", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	});
}

/** Sends the owner's input to `session` and waits until the agent answers `last`. */
async function send(session: SessionId, last: string): Promise<ConversationView> {
	await as(owner, async (ctx) => {
		const feed = await mainOf(session, ctx);
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return answerIn(session, last);
}

/** Waits until `session`'s main conversation holds the agent's answer `last`; its window then. */
function answerIn(session: SessionId, last: string): Promise<ConversationView> {
	return as(owner, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const done = (view: unknown) =>
			(view as ConversationView | null)?.entries.some((entry) => textOf(entry) === last) ?? false;
		return (await until(read.view, done, within(`the answer "${last}"`, ctx))) as ConversationView;
	});
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** The lesson's state, as the owner reads it. */
async function lessonOf(session: SessionId, lesson: LessonId, ctx: Ctx<PiRoamPrincipal>) {
	const ref = withTicks(await ctx.get(LessonKind.contract, { workspace: session, thing: lesson }), "read")!;
	return until(ref.lesson, () => true, ctx);
}

/** The check the owner is asked to answer: waits for it in their Inbox. */
function asked() {
	return as(owner, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) return row.request;
				await until(inbox.revision, (now) => now !== revision, within("the check's request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

/** An answer's text: its message's text parts, joined. */
function textOf(entry: EntryRecord): string | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

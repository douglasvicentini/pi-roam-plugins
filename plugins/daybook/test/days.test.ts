// A person's Days on the server: at most three goals, a fourth only by swapping an open one out, and a journal.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type Ctx, BACKGROUND_CONTEXT as context, epochOf, until } from "@earendil-works/pi-roam/v1";
import { owner, type PagePerson, person, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { DayOf, DRAFT_MS } from "../contract.ts";
import { mayDraft, mayHarvest } from "../src/days.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DATE = "2026-12-31";

let t: TestServer;
let ana: PagePerson;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT], bases: "installed" }, context);
	ana = await owner(t, context);
});

afterEach(async () => t.close(context));

it("holds three goals, and takes a fourth only for an open one swapped out", async () => {
	await add(ana, "billing", "review", "mockups");
	await assert.rejects(add(ana, "registrations"), /at most 3 goals: swap one out/);

	await as(ana, async (day, ctx) => day.tick({ id: "review", done: true }, ctx));
	await assert.rejects(swap(ana, "registrations", "review"), /a done goal stays/);

	await swap(ana, "registrations", "mockups");
	assert.deepEqual(await goals(ana), ["billing", "review", "registrations"]);
});

it("ticks a goal done and open again, and adds the same goal once", async () => {
	await add(ana, "billing");
	await add(ana, "billing");
	await as(ana, async (day, ctx) => day.tick({ id: "billing", done: true }, ctx));
	assert.equal((await read(ana)).goals[0]?.state.kind, "done");

	await as(ana, async (day, ctx) => day.tick({ id: "billing", done: false }, ctx));
	assert.deepEqual(
		(await read(ana)).goals.map(({ id, state }) => [id, state.kind]),
		[["billing", "open"]],
	);
});

it("keeps journal lines once each, in order", async () => {
	await as(ana, async (day, ctx) => day.write({ id: "a", text: "Reviewed checkout #1490" }, ctx));
	await as(ana, async (day, ctx) => day.write({ id: "b", text: "Vault rotates keys lazily" }, ctx));
	await as(ana, async (day, ctx) => day.write({ id: "a", text: "Again" }, ctx));

	assert.deepEqual(
		(await read(ana)).journal.map(({ text }) => text),
		["Reviewed checkout #1490", "Vault rotates keys lazily"],
	);
});

it("is its person's own, a Day per date", async () => {
	const ben = await person(t, { name: "Ben", in: [] }, context);
	await add(ana, "billing");

	assert.deepEqual(await goals(ben), []);
	assert.deepEqual(await goals(ana, "2027-01-01"), []);
	assert.deepEqual(await goals(ana), ["billing"]);
});

it("drafts a Day once on its first open, and again only when asked", async () => {
	assert.equal(await as(ana, async (day, ctx) => day.startDraft({ again: false }, ctx)), true);
	// Another page opening the same Day meanwhile, and after the draft came, drafts nothing.
	assert.equal(await as(ana, async (day, ctx) => day.startDraft({ again: false }, ctx)), false);
	const goals = ["billing", "review", "sam"].map((id) => ({ id, text: id, why: `why ${id}`, source: null }));
	await as(ana, async (day, ctx) => day.putDraft({ goals }, ctx));
	assert.equal(await as(ana, async (day, ctx) => day.startDraft({ again: false }, ctx)), false);

	await add(ana, "mine", "other");
	await as(ana, async (day, ctx) => day.takeDraft({ ids: ["billing", "sam"] }, ctx));
	const read = await as(ana, async ({ day }, ctx) => until(day, () => true, ctx));
	assert.deepEqual(
		read.goals.map(({ id }) => id),
		["mine", "other", "billing"],
	);
	assert.equal(read.draft?.kind, "taken");

	assert.equal(await as(ana, async (day, ctx) => day.startDraft({ again: true }, ctx)), true);
});

it("drafts and harvests again what a page that closed left, once it has taken too long, never while it comes", () => {
	const drafting = { kind: "drafting", at: epochOf(0) } as const;
	const harvesting = { kind: "harvesting", at: epochOf(0) } as const;

	assert.equal(mayDraft(drafting, false, DRAFT_MS - 1), false);
	assert.equal(mayDraft(drafting, true, DRAFT_MS - 1), false);
	assert.equal(mayDraft(drafting, false, DRAFT_MS), true);
	assert.equal(mayHarvest(harvesting, false, DRAFT_MS - 1), false);
	assert.equal(mayHarvest(harvesting, false, DRAFT_MS), true);
	assert.equal(mayHarvest({ kind: "kept", at: epochOf(0), results: [] }, true, DRAFT_MS), false);
});

it("takes what came of a learning sent to Nebula only from the sending it is waiting on", async () => {
	const waiting = {
		id: "lazy",
		text: "keys rotate lazily.",
		target: "nebula",
		outcome: "waiting",
		detail: "Nebula",
	} as const;
	const outcome = async () => {
		const { harvest } = await read(ana);

		return harvest?.kind === "kept" ? harvest.results.map(({ outcome: each }) => each) : [];
	};
	await as(ana, async (day, ctx) => day.close({ title: "T", results: [{ ...waiting, sending: epochOf(2) }] }, ctx));

	// An older sending's follow, timing out.

	await as(ana, async (day, ctx) =>
		day.sent({ id: "lazy", outcome: "failed", detail: "No answer", sending: epochOf(1) }, ctx),
	);
	assert.deepEqual(await outcome(), ["waiting"]);

	await as(ana, async (day, ctx) =>
		day.sent({ id: "lazy", outcome: "sent", detail: "Nebula · keys-kb", sending: epochOf(2) }, ctx),
	);
	assert.deepEqual(await outcome(), ["sent"]);
});

it("suggests an open goal done, never makes it done, and takes no suggestion again after Not yet", async () => {
	await add(ana, "billing", "review");
	await as(ana, async (day, ctx) => day.tick({ id: "review", done: true }, ctx));
	await as(ana, async (day, ctx) => day.suggest({ id: "billing", because: "Merged Thu 13:58." }, ctx));
	await as(ana, async (day, ctx) => day.suggest({ id: "review", because: "You reviewed it." }, ctx));
	assert.deepEqual(await states(ana), ["suggested", "done"]);

	await as(ana, async (day, ctx) => day.notYet({ id: "billing" }, ctx));
	await as(ana, async (day, ctx) => day.suggest({ id: "billing", because: "Merged Thu 13:58." }, ctx));
	assert.deepEqual(await states(ana), ["open", "done"]);
	await as(ana, async (day, ctx) => day.suggest({ id: "billing", because: "Closed Thu 14:02." }, ctx));
	assert.deepEqual(await states(ana), ["suggested", "done"]);
});

async function states(who: PagePerson) {
	return (await read(who)).goals.map(({ state }) => state.kind);
}

async function as<T>(
	who: PagePerson,
	act: (day: Awaited<ReturnType<typeof held>>, ctx: Ctx) => Promise<T>,
	date = DATE,
): Promise<T> {
	return (await t.client(who, context)).root(async (ctx) => act(await held(ctx, date), ctx), context);
}

async function held(ctx: Ctx, date: string) {
	return ctx.get(DayOf, { date });
}

async function add(who: PagePerson, ...ids: readonly string[]): Promise<void> {
	for (const id of ids) {
		await as(who, async (day, ctx) => day.add({ goal: { id, text: id, why: "", source: null }, swapOut: null }, ctx));
	}
}

async function swap(who: PagePerson, id: string, out: string): Promise<null> {
	return as(who, async (day, ctx) => day.add({ goal: { id, text: id, why: "", source: null }, swapOut: out }, ctx));
}

async function read(who: PagePerson, date = DATE) {
	return as(who, async ({ day }, ctx) => until(day, () => true, ctx), date);
}

async function goals(who: PagePerson, date = DATE) {
	return (await read(who, date)).goals.map(({ id }) => id);
}

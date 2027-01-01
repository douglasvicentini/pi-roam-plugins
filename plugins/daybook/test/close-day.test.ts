// Closing a Day keeps a learning in its workstream memory through Profiles and Workstreams' own memory, rewritten with
// `base` so an edit made meanwhile stays, and the journal ones as journal lines. Needs that plugin's folder beside
// this repository's checkout (skipped without it).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type IdOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, type PagePerson, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { DayOf, type Learning } from "../contract.ts";
import { closeDay } from "../src/keeping.ts";
import { MemoryKind } from "../src/places/contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PLACES = process.env["PLACES_PLUGIN"] ?? join(homedir(), "workspace/pi-roam-plugins/plugins/places");
const SKIP = existsSync(PLACES) ? false : `no Profiles and Workstreams plugin at ${PLACES}`;
const DATE = "2026-12-31";

let t: TestServer;
let ana: PagePerson;

beforeEach(async () => {
	if (SKIP !== false) {
		return;
	}

	t = await testServer({ plugins: [ROOT, PLACES], bases: "installed" }, context);
	ana = await owner(t, context);
});

afterEach(async () => {
	if (SKIP === false) {
		await t.close(context);
	}
});

it(
	"keeps a learning in its workstream memory beside an edit made meanwhile, and a journal one in the journal, once",
	{ skip: SKIP },
	async () => {
		const by = { kind: "person", person: ana.person } as const;
		const { pi, thing } = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const at = await things.pi({}, ctx);
			const made = await makeThing(things, MemoryKind, { workspace: at, name: "Memory", input: {}, by }, ctx);

			return { pi: at, thing: made.thing as IdOf<typeof MemoryKind> };
		}, context);

		const text = await (await t.client(ana, context)).root(async (ctx) => {
			const memory = withTicks(await ctx.get(MemoryKind.contract, { workspace: pi, thing }), "edit");
			assert.ok(memory);
			// What the agents of the workstream wrote before the day closed.
			await memory.set({ text: "Checkout uses same-repository PRs only.\n" }, ctx);

			const day = await ctx.get(DayOf, { date: DATE });
			await day.add(
				{ goal: { id: "rotation", text: "Finish key rotation", why: "", source: null }, swapOut: null },
				ctx,
			);
			await day.startHarvest({ again: false }, ctx);
			const items: Learning[] = [
				{
					id: "lazy",
					text: "Vault rotates keys lazily on the first read after a rotation.",
					target: "memory",
					session: null,
					sessionName: "Key rotation",
					memory: { thing, workstream: pi, name: "Keys" },
				},
				{
					id: "review",
					text: "Reviewed checkout #1490.",
					target: "journal",
					session: null,
					sessionName: "",
					memory: null,
				},
			];
			await day.putHarvest({ title: "The day the keys turned", items, unread: 0 }, ctx);
			const held = await until(day.day, () => true, ctx);
			const closing = {
				day: held,
				title: "The day the keys turned",
				kept: items,
				carry: new Map(),
				send: day,
				desk: undefined,
			};
			await closeDay(closing, ctx);
			// Another tab still showing the harvest closes it too: nothing is kept twice.
			await closeDay(closing, ctx);

			const closed = await until(day.day, (now) => now.closedAt !== null, ctx);
			assert.equal(closed.title, "The day the keys turned");
			assert.deepEqual(
				closed.harvest?.kind === "kept" ? closed.harvest.results.map(({ id, outcome }) => [id, outcome]) : [],
				[
					["lazy", "kept"],
					["review", "kept"],
				],
			);
			assert.deepEqual(
				closed.journal.map(({ text: line }) => line),
				["Reviewed checkout #1490."],
			);

			return until(memory.text, () => true, ctx);
		}, context);

		assert.match(text, /Checkout uses same-repository PRs only\./);
		assert.equal(
			text.match(/- Vault rotates keys lazily on the first read after a rotation\. \(Daybook, 2026-12-31\)/g)
				?.length,
			1,
		);
	},
);

it("takes an edit made after the memory was read as well as the learning", { skip: SKIP }, async () => {
	const by = { kind: "person", person: ana.person } as const;
	const { pi, thing } = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const at = await things.pi({}, ctx);
		const made = await makeThing(things, MemoryKind, { workspace: at, name: "Memory", input: {}, by }, ctx);

		return { pi: at, thing: made.thing as IdOf<typeof MemoryKind> };
	}, context);

	const text = await (await t.client(ana, context)).root(async (ctx) => {
		const memory = withTicks(await ctx.get(MemoryKind.contract, { workspace: pi, thing }), "edit");
		assert.ok(memory);
		const base = await until(memory.text, () => true, ctx);
		await memory.set({ text: `${base}Another agent wrote this meanwhile.\n` }, ctx);
		// What closing a Day writes: its learning after the text it read, with that text as `base`.
		await memory.set({ text: `${base}- A learning (Daybook, ${DATE})\n`, base }, ctx);

		return until(memory.text, () => true, ctx);
	}, context);

	assert.match(text, /Another agent wrote this meanwhile\./);
	assert.match(text, /- A learning \(Daybook, 2026-12-31\)/);
});

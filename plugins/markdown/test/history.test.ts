// A document's history: a whole edit and a restore each add a revision with who made it, the older ones kept; a
// stretch of people typing together is one revision, ended by a whole edit.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type DocumentId, DocumentKind } from "../contract.ts";
import { markdownPlugin } from "../plugin.ts";
import documentServer from "../server.ts";
import { HistoryStore } from "../src/history-store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof DocumentKind>;
beforeEach(async () => {
	k = await kindServer({ name: markdownPlugin.name, root: ROOT, server: documentServer }, DocumentKind, context);
});
afterEach(() => k.close());

it("adds a revision per edit and restore, by who made it, keeping the older ones", async () => {
	const ann = await k.person("Ann");
	const document = await k.thingIn(k.pi, "Plan", { markdown: "# Plan\n" });
	await k.role(k.pi, document, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, document, async (ref, ctx) => {
		await ref.edit!({ edits: [{ old: "# Plan\n", new: "# Plan\n\n- one\n" }] }, ctx);
		const edited = await until(ref.revisions!, (rows) => rows.length === 2, within("the edit's revision", ctx));
		assert.deepEqual(
			edited.map(({ n, kind, name }) => ({ n, kind, name })),
			[
				{ n: 2, kind: "edit", name: "Ann" },
				{ n: 1, kind: "edit", name: "" },
			],
		);
		await ref.restore!({ n: 1 }, ctx);
		const restored = await until(ref.revisions!, (rows) => rows.length === 3, within("the restore", ctx));
		assert.equal(restored[0]?.kind, "restore");
		assert.equal(restored[0]?.from, 1);
		assert.equal((await ref.readText!({}, ctx)).markdown, "# Plan\n");
		assert.equal((await ref.readRevision!({ n: 2 }, ctx)).text, "# Plan\n\n- one\n");
	});
});

it("names the agent that made a document on its first revision", async () => {
	const session = ids.session("writer");
	const workspace = await k.workspace(session);
	const document = (await k.things.make(
		{
			kind: DocumentKind.name,
			workspace,
			name: "Plan",
			input: { markdown: "# Plan\n" },
			by: { kind: "agent", session },
		},
		context,
	)) as DocumentId;
	await k.host.root(async (root) => {
		const { revision } = await (await root.get(HistoryStore, {})).read({ document, n: 1 }, root);
		assert.deepEqual(revision?.by, { kind: "agent", session });
	}, context);
});

it("lets a Viewer read the history, not restore", async () => {
	const bob = await k.person("Bob");
	const document = await k.thingIn(k.pi, "Notes", { markdown: "hi" });
	await k.role(k.pi, document, { kind: "person", person: bob.person }, "viewer");
	await k.holding(bob, k.pi, document, async (ref, ctx) => {
		assert.equal(ref.restore, undefined);
		assert.equal((await ref.readRevision!({ n: 1 }, ctx)).text, "hi");
	});
});

it("keeps people's typing together as one revision, named for all of them, until a whole edit", async () => {
	const document = await k.thingIn(k.pi, "Notes", { markdown: "" });
	const ann = { by: { kind: "person", person: (await k.person("Ann")).person }, name: "Ann" } as const;
	const bob = { by: { kind: "person", person: (await k.person("Bob")).person }, name: "Bob" } as const;
	await k.host.root(async (root) => {
		const history = await root.get(HistoryStore, {});
		// Every revision from the first, as `<name>:<text>`.
		const texts = async () => {
			const read: string[] = [];
			for (let n = 1; ; n++) {
				const { revision } = await history.read({ document, n }, root);
				if (revision === undefined) return read;
				read.push(`${revision.name}:${revision.text}`);
			}
		};
		// Ann types, types on, and Bob joins her at once: one stretch, no revision yet.
		await history.typed({ document, author: ann, text: "" }, root);
		await history.typed({ document, author: ann, text: "a" }, root);
		await history.typed({ document, author: bob, text: "ab" }, root);
		assert.deepEqual(await texts(), [":"]);
		// A whole edit ends it: its text is one revision of both.
		await history.settle({ document, text: "abc" }, root);
		assert.deepEqual(await texts(), [":", "Ann, Bob:abc"]);
	}, context);
});

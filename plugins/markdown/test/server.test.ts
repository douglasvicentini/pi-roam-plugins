// The document kind on the server: a writer's whole-text and replacement edits read back; a Viewer reads, can't write;
// a text past 2 MiB is refused with nothing written.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused } from "@earendil-works/pi-roam/v1/testing";
import { DOCUMENT_BYTES_MAX, DocumentKind } from "../contract.ts";
import { markdownPlugin } from "../plugin.ts";
import documentServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof DocumentKind>;
beforeEach(async () => {
	k = await kindServer({ name: markdownPlugin.name, root: ROOT, server: documentServer }, DocumentKind, context);
});
afterEach(() => k.close());

async function writer() {
	const ann = await k.person("Ann");
	const document = await k.thingIn(k.pi, "Plan", { markdown: "# Plan\n\n- one\n" });
	await k.role(k.pi, document, { kind: "person", person: ann.person }, "participant");
	return { ann, document };
}

it("reads the first text, then replacements and a whole write", async () => {
	const { ann, document } = await writer();
	await k.holding(ann, k.pi, document, async (ref, ctx) => {
		assert.equal((await ref.readText!({}, ctx)).markdown, "# Plan\n\n- one\n");
		await ref.edit!({ edits: [{ old: "- one\n", new: "- one\n- two\n" }] }, ctx);
		assert.equal((await ref.readText!({}, ctx)).markdown, "# Plan\n\n- one\n- two\n");
		await ref.writeText!({ markdown: "# Done\n" }, ctx);
		assert.equal((await ref.readText!({}, ctx)).markdown, "# Done\n");
	});
});

it("refuses a text past 2 MiB of UTF-8, saying so", async () => {
	const { ann, document } = await writer();
	await k.holding(ann, k.pi, document, async (ref, ctx) => {
		// Two bytes a character: under the schema's code-unit bound, over the byte bound.
		const large = "é".repeat(DOCUMENT_BYTES_MAX / 2 + 1);
		await refused(ref.writeText!({ markdown: large }, ctx), "invalid", "tooLarge");
		assert.equal((await ref.readText!({}, ctx)).markdown, "# Plan\n\n- one\n");
	});
});

it("lets a Viewer read, not write", async () => {
	const bob = await k.person("Bob");
	const document = await k.thingIn(k.pi, "Notes", { markdown: "hi" });
	await k.role(k.pi, document, { kind: "person", person: bob.person }, "viewer");
	await k.holding(bob, k.pi, document, async (ref, ctx) => {
		assert.equal(ref.writeText, undefined);
		assert.equal(ref.edit, undefined);
		assert.equal((await ref.readText!({}, ctx)).markdown, "hi");
	});
});

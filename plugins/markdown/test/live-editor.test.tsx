// Our own CodeMirror over the shared text: two editors of one document (two people's pages, each its own session)
// follow each other's typing, and a server edit (what an agent's edit is) reaches both.
import assert from "node:assert/strict";
import { it } from "node:test";
import { markdown } from "@codemirror/lang-markdown";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ErrorLine, useAction, useCollabText, useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { type DocumentId, DocumentKind, DocumentText } from "../contract.ts";
import { LiveEditor } from "../src/live-editor.tsx";

const EXTENSIONS = [markdown()];

type At = { readonly workspace: WorkspaceId; readonly document: DocumentId };

function Editor({ workspace, document, label }: At & { readonly label: string }) {
	const held = useThing(DocumentKind, workspace, document, []);
	const can = held.kind === "ready" ? held.held.can : undefined;
	const text = useCollabText(DocumentText, can?.read, can?.write);
	if (text.kind !== "open") return null;
	return <LiveEditor extensions={EXTENSIONS} label={label} text={text} />;
}

/** A server edit, as an agent's goes: `edit` on the document, applied by its server. */
function ServerEdit({ workspace, document }: At) {
	const held = useThing(DocumentKind, workspace, document, []);
	const write = held.kind === "ready" ? held.held.can.write : undefined;
	const action = useAction(write);
	if (write === undefined) return null;
	return (
		<>
			<ErrorLine text={action.error} />
			<button
				onClick={() =>
					action.run((ctx) => write.edit({ edits: [{ old: "# Plan now", new: "# Plan now\n\n- agent" }] }, ctx))
				}
				type="button"
			>
				Server edit
			</button>
		</>
	);
}

/** The editor's host, its content inside its shadow root (where a press lands: the page's hit test sees the host). */
function editorOf(label: string): { readonly host: HTMLElement; readonly content: HTMLElement } {
	for (const host of document.querySelectorAll<HTMLElement>("[data-markdown-editor]")) {
		const content = host.shadowRoot?.querySelector<HTMLElement>(`[aria-label="${label}"]`);
		if (content) return { host, content };
	}
	throw new Error(`no editor ${label}`);
}

/** The editor's text, line by line, without others' carets' names. */
function textOf(label: string): string {
	return [...editorOf(label).content.querySelectorAll(".cm-line")]
		.map((line) => {
			const copy = line.cloneNode(true) as HTMLElement;
			for (const caret of copy.querySelectorAll("[data-text-caret]")) caret.remove();
			return copy.textContent;
		})
		.join("\n");
}

/** The carets of others the editor shows, by name. */
const caretsOf = (label: string) =>
	[...editorOf(label).content.querySelectorAll<HTMLElement>("[data-text-caret]")].map(
		(caret) => caret.dataset.textCaret,
	);

it("merges two editors' typing and a server edit", async () => {
	const page = await componentPage({ as: "participant" });
	const document = await page.make(DocumentKind, { name: "Plan", input: { markdown: "# Plan\n" } });
	const place = await page.things.placeOf(document);
	assert.ok(place !== undefined);
	const at = { workspace: place.workspace, document };
	page.render(
		<>
			<Editor {...at} label="A" />
			<Editor {...at} label="B" />
			<ServerEdit {...at} />
		</>,
	);
	await waitFor(() => assert.equal(textOf("A"), "# Plan\n"));
	await waitFor(() => assert.equal(textOf("B"), "# Plan\n"));
	// Type at the end of A.
	await page.loaded();
	await page.user.click(editorOf("A").host);
	await page.user.keyboard("{ArrowUp}{End} now");
	await waitFor(() => assert.equal(textOf("B"), "# Plan now\n"));
	// A's caret shows in B with its person's name.
	await waitFor(() => assert.deepEqual(caretsOf("B"), ["Anna"]));
	await page.user.click(await page.screen.findByRole("button", { name: "Server edit" }));
	await waitFor(() => assert.equal(textOf("A"), "# Plan now\n\n- agent\n"));
	await waitFor(() => assert.equal(textOf("B"), "# Plan now\n\n- agent\n"));
});

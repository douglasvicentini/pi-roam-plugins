// The document view's panels: a comment on selected words becomes a thread beside the text; the outline moves the
// caret to a heading; the history compares a revision with the text now; Find opens the editor's search.
import assert from "node:assert/strict";
import { it } from "node:test";
import { EditorView } from "@codemirror/view";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { DocumentKind, DocumentView } from "../contract.ts";

const TEXT = "# Plan\n\nShip the thing.\n\n## Risks\n\nNone yet.\n";

function editor(): { readonly host: HTMLElement; readonly view: EditorView } {
	const host = document.querySelector<HTMLElement>("[data-markdown-editor]");
	const content = host?.shadowRoot?.querySelector<HTMLElement>(".cm-content");
	const view = content ? EditorView.findFromDOM(content) : null;
	if (!host || !view) throw new Error("no editor yet");
	return { host, view };
}

async function opened(as: "participant" = "participant") {
	const page = await componentPage({ as });
	const thing = await page.make(DocumentKind, { name: "Plan", input: { markdown: TEXT } });
	page.show(thing, DocumentView);
	await waitFor(() => assert.equal(editor().view.state.doc.toString(), TEXT));
	await page.loaded();
	return page;
}

it("makes a thread of a comment on selected words", async () => {
	const page = await opened();
	const { view } = editor();
	const from = TEXT.indexOf("thing");
	view.dispatch({ selection: { anchor: from, head: from + "thing".length } });
	await page.user.click(await page.screen.findByRole("button", { name: "Comment" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "Your comment" }), "Which thing?");
	await page.user.click(await page.screen.findByRole("button", { name: "Add" }));
	const card = await waitFor(() => {
		const found = document.querySelector<HTMLElement>("[data-markdown-thread]");
		assert.ok(found);
		return found;
	});
	assert.match(card.textContent ?? "", /thing/);
	assert.match(card.textContent ?? "", /Which thing\?/);
	assert.match(card.textContent ?? "", /not sent/);
	// Its words are marked in the text.
	await waitFor(() => assert.ok(editor().host.shadowRoot?.querySelector("[data-thread]")));
});

it("moves the caret to a heading picked in the outline", async () => {
	const page = await opened();
	await page.user.click(await page.screen.findByRole("button", { name: "Outline" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Risks" }));
	await waitFor(() => assert.equal(editor().view.state.selection.main.head, TEXT.indexOf("## Risks")));
	await waitFor(() =>
		assert.equal(document.querySelector("[data-markdown-heading][aria-current]")?.textContent, "Risks"),
	);
});

it("compares a revision with the text now", async () => {
	const page = await opened();
	const { view } = editor();
	view.dispatch({ changes: { from: TEXT.length, insert: "\nA new line.\n" } });
	await page.user.click(await page.screen.findByRole("button", { name: "History" }));
	await page.user.click(
		await waitFor(() => {
			const found = document.querySelector<HTMLElement>("[data-markdown-revision]");
			assert.ok(found);
			return found;
		}),
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Compare with now" }));
	await waitFor(() =>
		assert.match(document.querySelector("[data-markdown-diff]")?.textContent ?? "", /\+ A new line\./),
	);
});

it("opens the editor's find panel", async () => {
	const page = await opened();
	await page.user.click(await page.screen.findByRole("button", { name: "Find" }));
	await waitFor(() => assert.ok(editor().host.shadowRoot?.querySelector(".cm-search")));
});

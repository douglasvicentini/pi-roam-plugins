// The document's view: a live preview its writer types in (a heading shows as one, a task as a checkbox that toggles
// the text), read-only for a Viewer.
import assert from "node:assert/strict";
import { it } from "node:test";
import { EditorView } from "@codemirror/view";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { DocumentKind, DocumentView } from "../contract.ts";

/** The view's editor: its host (where a press lands) and its content in the shadow root. */
function editor(): { readonly host: HTMLElement; readonly content: HTMLElement } {
	const host = document.querySelector<HTMLElement>("[data-markdown-editor]");
	const content = host?.shadowRoot?.querySelector<HTMLElement>(".cm-content");
	if (!host || !content) throw new Error("no editor yet");
	return { host, content };
}

it("previews a writer's heading and task, and toggles the task in the text", async () => {
	const page = await componentPage({ as: "participant" });
	const document_ = await page.make(DocumentKind, { name: "Plan", input: { markdown: "intro\n" } });
	page.show(document_, DocumentView);
	await waitFor(() => assert.match(editor().content.textContent ?? "", /intro/));
	await page.loaded();
	await page.user.click(editor().host);
	await page.user.keyboard("{ArrowDown}# Goals{Enter}{Enter}- [[ ] ship **it**{Enter}{Enter}end");
	// Off the cursor's lines, the marks go: the heading's line is styled as one, the task is a checkbox.
	await waitFor(() => assert.ok(editor().content.querySelector(".cm-md-h1-line"), "a heading line"));
	const box = await waitFor(() => {
		const found = editor().content.querySelector<HTMLInputElement>("[data-md-checkbox]");
		assert.ok(found, "a checkbox");
		return found;
	});
	assert.equal(box.checked, false);
	// A task's emphasis hides its marks too.
	await waitFor(() => assert.doesNotMatch(editor().content.textContent ?? "", /\*\*it\*\*/));
	box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
	await waitFor(() => assert.match(editor().content.textContent ?? "", /\[x\]|ship it/));
	await waitFor(() =>
		assert.equal(editor().content.querySelector<HTMLInputElement>("[data-md-checkbox]")?.checked, true),
	);
});

it("lets a Viewer read, not type", async () => {
	const page = await componentPage({ as: "viewer" });
	const document_ = await page.make(DocumentKind, { name: "Plan", input: { markdown: "# Plan\n" } });
	page.show(document_, DocumentView);
	await waitFor(() => assert.equal(editor().content.getAttribute("aria-readonly"), "true"));
});

it("keeps a folded section folded on its heading while text is inserted above it", async () => {
	const page = await componentPage({ as: "participant" });
	const text = "intro\n\n## A\n\ntext a\n\n## B\n\ntext b\n";
	const document_ = await page.make(DocumentKind, { name: "Plan", input: { markdown: text } });
	page.show(document_, DocumentView);
	await waitFor(() => assert.equal(editor().content.querySelectorAll(".cm-md-heading-fold").length, 2));
	await page.loaded();
	const visible = () =>
		[...editor().content.querySelectorAll<HTMLElement>(".cm-line")]
			.filter((line) => getComputedStyle(line).display !== "none")
			.map((line) => line.textContent);
	editor().content.querySelectorAll<HTMLElement>(".cm-md-heading-fold")[1]!.click();
	await waitFor(() => assert.ok(!visible().includes("text b"), "B's section folded"));
	// An edit above both headings (another's, as an agent's arrives).
	const view = EditorView.findFromDOM(editor().content)!;
	view.dispatch({ changes: { from: 0, insert: "## New\n\nmore\n\n" } });
	// The preview draws itself anew, as it does when the caret moves (the edit alone only maps what it drew).
	view.dispatch({ selection: { anchor: "## New\n\nmo".length } });
	await waitFor(() => {
		const lines = visible();
		assert.ok(lines.includes("text a"), "A's section still shows");
		assert.ok(!lines.includes("text b"), "B's section still folded");
	});
});

// Comment threads on the live text: a thread quotes the words its anchor names, read by the server from the text; a
// reply lands on the thread; a thread whose words were deleted says so to the agent, with the words it began on.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useAction, useCollabText, useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { type DocumentId, DocumentKind, DocumentText, type SentThread } from "../contract.ts";

type At = { readonly workspace: WorkspaceId; readonly document: DocumentId };

/** Comments on the first word through the page's own session, replies, deletes the word, and shows what the agent reads. */
function Probe({ workspace, document }: At) {
	const held = useThing(DocumentKind, workspace, document, ["threads"]);
	const can = held.kind === "ready" ? held.held.can : undefined;
	const text = useCollabText(DocumentText, can?.read, can?.write);
	const action = useAction(can?.read);
	const [read, setRead] = useState<readonly SentThread[]>();
	if (text.kind !== "open" || can?.read === undefined || can.write === undefined || held.kind !== "ready") return null;
	const { read: reader, write } = can;
	const first = held.held.data.threads[0];
	return (
		<>
			<button
				onClick={() =>
					action.run((ctx) => reader.comment({ anchor: text.session.anchor(2, 6), text: "Why plan?" }, ctx))
				}
				type="button"
			>
				Comment
			</button>
			{first === undefined ? null : (
				<>
					<p data-quote="">{first.quote}</p>
					<p data-comments="">{first.comments.map((c) => c.text).join("|")}</p>
					<button
						onClick={() => action.run((ctx) => reader.reply({ thread: first.id, text: "Because." }, ctx))}
						type="button"
					>
						Reply
					</button>
				</>
			)}
			<button onClick={() => action.run((ctx) => write.writeText({ markdown: "# \n" }, ctx))} type="button">
				Delete
			</button>
			<button
				onClick={() => action.run(async (ctx) => setRead((await reader.readThreads({}, ctx)).threads))}
				type="button"
			>
				Read
			</button>
			{read === undefined ? null : <pre data-read="">{JSON.stringify(read)}</pre>}
		</>
	);
}

it("quotes the text, takes replies, and says when the words were deleted", async () => {
	const page = await componentPage({ as: "participant" });
	const document = await page.make(DocumentKind, { name: "Plan", input: { markdown: "# Plan\n" } });
	const place = await page.things.placeOf(document);
	assert.ok(place !== undefined);
	page.render(<Probe document={document} workspace={place.workspace} />);
	await page.user.click(await page.screen.findByRole("button", { name: "Comment" }));
	await waitFor(() => assert.equal(document_("[data-quote]"), "Plan"));
	await page.user.click(await page.screen.findByRole("button", { name: "Reply" }));
	await waitFor(() => assert.equal(document_("[data-comments]"), "Why plan?|Because."));
	await page.user.click(await page.screen.findByRole("button", { name: "Delete" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Read" }));
	await waitFor(() => {
		const [thread] = JSON.parse(document_("[data-read]") ?? "[]") as SentThread[];
		assert.equal(thread?.deleted, true);
		assert.equal(thread?.quote, "Plan", "the words it began on");
		assert.deepEqual(
			thread?.comments.map(({ text, fresh }) => ({ text, fresh })),
			[
				{ text: "Why plan?", fresh: true },
				{ text: "Because.", fresh: true },
			],
		);
	});
});

function document_(selector: string): string | undefined {
	return globalThis.document.querySelector(selector)?.textContent ?? undefined;
}

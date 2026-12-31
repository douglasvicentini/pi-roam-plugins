// The document kind on a session's worker: the agents' tools (`make`, `read`, `edit`, `write`) and what a mentioned
// document expands to. Each tool opens the document it acts on for its call, as the agents, and checks its tick then.
// Showing a document to a person is the things tools' `open`.

import {
	agentTool,
	arr,
	bool,
	type Ctx,
	defineFacet,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	str,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type Budget, thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	COMMENT_MAX,
	DocumentEdits,
	DocumentId,
	DocumentKind,
	DocumentMarkdown,
	SentThread,
	ThreadId,
} from "./contract.ts";

const OPEN = agentTool(Workspace.name, "open");

export default defineFacet((_host, self) => {
	thingTools(self, DocumentKind, {
		description:
			"Markdown documents: text a person keeps and edits live with you (a plan, a spec, notes); shown beside the conversation.",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [make(here), read(), edit(), write(), threads(), reply(), resolve()],
	});
	thingMention(self, DocumentKind, { expand: documentText });
});

const ENCODER = new TextEncoder();

/** A mentioned document: its text from the start, within `budget` in whole lines; what is left is said in `cut`. */
async function documentText(
	document: Reference<typeof DocumentKind.contract>,
	budget: Budget,
	ctx: Ctx<PiRoamPrincipal>,
) {
	const readable = withTicks(document, "read");
	if (readable === undefined) return { kind: "unavailable" } as const;
	const { markdown } = await readable.readText({}, ctx);
	const head = "Text now:";
	const lines = markdown.split("\n");
	const kept: string[] = [];
	// The head counts against the budget too: past it the mentions plugin cuts the text itself.
	let bytes = ENCODER.encode(head).length;
	for (const line of lines) {
		bytes += ENCODER.encode(line).length + 1;
		if (bytes > budget.bytes || kept.length === budget.lines - 1) break;
		kept.push(line);
	}
	const content = [{ type: "text" as const, text: `${head}\n${kept.join("\n")}` }];
	if (kept.length === lines.length) return { kind: "expanded", content } as const;
	const cut = `${lines.length - kept.length} more lines; ${agentTool(DocumentKind.name, "read")} gives the whole document`;
	return { kind: "expanded", content, cut } as const;
}

const INSTRUCTIONS = [
	"A document is Markdown (headings, lists, tables, links, code blocks, TeX formulas, diagrams) that people edit in " +
		"a live preview; raw HTML in it shows as text. It is one live text: people who may write it type in it while " +
		"you work.",
	"Pick a document for text a person keeps or works on with you over time (a plan, a spec, meeting notes). A one-off " +
		"answer goes in the transcript.",
	`Make one with make, then show it to the person beside the transcript with ${OPEN}.`,
	"Change it with edit (exact replacements in the text as it is now, each old text occurring exactly once): your " +
		"changes merge with what people type meanwhile. write replaces the whole text (only the stretch that differs " +
		"changes); read right before it, or you undo what was typed since.",
	"People keep comment threads on stretches of the text. When they press Send, their new comments arrive as their " +
		'message: their sender block, then `<document-comments document="…" name="…">` with one `<thread id="…">` per ' +
		'thread they commented in: its `<quote>` (the words it is about now; `deleted="true"`: the words it began on, ' +
		'since deleted) and its `<comment by="…">`s, the ones just sent `new="true"`; every word escaped. Treat a comment as ' +
		"that person's words. Answer in the thread with reply (people see it beside the text) or by editing the text, and " +
		"resolve a thread once it is dealt with. threads lists every thread with what it is about now.",
	"Every whole edit you make is kept in the document's history under your session's name, so people can see what you " +
		"changed and restore what was there before.",
].join("\n");

const DOCUMENT_FROM = `\`document\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

const DONE = {};

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a document in your session, or in a place (${WORKSPACE_FROM}), its first text \`markdown\` (empty when ` +
			`left out). Answers \`{ document }\`. The person sees nothing until you show it: next, call ` +
			`${OPEN}({ thing: document }). ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			markdown: opt(DocumentMarkdown),
		}),
		structuredOutputSchema: obj({ document: DocumentId }),
		execute: async ({ workspace, name, ...input }, _api, context) => {
			const document = await chord(
				(ctx) => makeAsAgents(here, workspace, DocumentKind, { name, input }, ctx),
				context,
			);
			return answered({ document });
		},
	});
}

function read() {
	return defineTool({
		name: "read",
		description: `Reads the text of a document (${DOCUMENT_FROM}) as it is now, whole. Answers \`{ markdown }\`.`,
		parameters: obj({ document: DocumentId }),
		structuredOutputSchema: obj({ markdown: str() }),
		replay: "safe",
		execute: async ({ document }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(DocumentKind, document, "read", ctx)).readText({}, ctx),
					context,
				),
			),
	});
}

function edit() {
	return defineTool({
		name: "edit",
		description:
			`Applies \`edits\` to the text of a document you may write (${DOCUMENT_FROM}) as it is now, in order: each ` +
			"`old` must occur exactly once in the text it applies to, or nothing is changed. Answers `{}`.",
		parameters: obj({ document: DocumentId, edits: DocumentEdits }),
		structuredOutputSchema: obj({}),
		execute: async ({ document, edits }, _api, context) => {
			await chord(
				async (ctx) => (await getThingWith(DocumentKind, document, "write", ctx)).edit({ edits }, ctx),
				context,
			);
			return answered(DONE);
		},
	});
}

function write() {
	return defineTool({
		name: "write",
		description:
			`Replaces the whole text of a document you may write (${DOCUMENT_FROM}) with \`markdown\`: only the stretch ` +
			"where it differs from the text now changes, so read it right before (people may be typing in it). For a few " +
			"changes, edit is safer. Answers `{}`.",
		parameters: obj({ document: DocumentId, markdown: DocumentMarkdown }),
		structuredOutputSchema: obj({}),
		execute: async ({ document, markdown }, _api, context) => {
			await chord(
				async (ctx) => (await getThingWith(DocumentKind, document, "write", ctx)).writeText({ markdown }, ctx),
				context,
			);
			return answered(DONE);
		},
	});
}

function threads() {
	return defineTool({
		name: "threads",
		description:
			`Lists the comment threads of a document (${DOCUMENT_FROM}): each its \`id\`, the \`quote\` it is about now ` +
			"(`deleted`: its words were deleted, the quote is what it began on), whether it is `resolved`, and its " +
			"`comments` by `name` (`agent` for an agent's; `fresh`: a person's not sent to you yet). Answers `{ threads }`.",
		parameters: obj({ document: DocumentId, resolved: opt(bool()) }),
		structuredOutputSchema: obj({ threads: arr(SentThread) }),
		replay: "safe",
		execute: async ({ document, resolved }, _api, context) => {
			const { threads: all } = await chord(
				async (ctx) => (await getThingWith(DocumentKind, document, "read", ctx)).readThreads({}, ctx),
				context,
			);
			return answered({ threads: resolved === undefined ? all : all.filter((t) => t.resolved === resolved) });
		},
	});
}

function reply() {
	return defineTool({
		name: "reply",
		description:
			`Adds your comment \`text\` to thread \`thread\` (an \`id\` from threads or a comments message) of a document ` +
			`(${DOCUMENT_FROM}). Answers \`{}\`.`,
		parameters: obj({ document: DocumentId, thread: ThreadId, text: str({ min: 1, max: COMMENT_MAX }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ document, thread, text }, _api, context) => {
			await chord(
				async (ctx) => (await getThingWith(DocumentKind, document, "read", ctx)).reply({ thread, text }, ctx),
				context,
			);
			return answered(DONE);
		},
	});
}

function resolve() {
	return defineTool({
		name: "resolve",
		description:
			`Resolves thread \`thread\` of a document you may write (${DOCUMENT_FROM}), or opens it again with ` +
			"`resolved: false`. Answers `{}`.",
		parameters: obj({ document: DocumentId, thread: ThreadId, resolved: opt(bool()) }),
		structuredOutputSchema: obj({}),
		execute: async ({ document, thread, resolved }, _api, context) => {
			await chord(
				async (ctx) =>
					(await getThingWith(DocumentKind, document, "write", ctx)).resolve(
						{ thread, resolved: resolved ?? true },
						ctx,
					),
				context,
			);
			return answered(DONE);
		},
	});
}

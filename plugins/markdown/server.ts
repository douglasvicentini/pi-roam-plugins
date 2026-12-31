// The document kind on the server: its live text (kept by the base: persisted as it changes, retired with the
// document), the agents' whole-text and replacement writes over it, its history (`src/history-store.ts`) and its
// comment threads (`src/threads-store.ts`, sent to the agent by `src/sends.ts`).

import {
	type Ctx,
	callerKeyOf,
	defineFacet,
	invalid,
	type PiRoamPrincipal,
	type Source,
} from "@earendil-works/pi-roam/v1";
import { Gives, ServerRuntime, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import {
	type Author,
	cut,
	DOCUMENT_BYTES_MAX,
	type DocumentId,
	DocumentKind,
	DocumentText,
	QUOTE_MAX,
	REVISIONS_SHOWN,
	THREADS_SHOWN,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { markdownPlugin } from "./plugin.ts";
import { HistoryStore, serveHistory } from "./src/history-store.ts";
import { quotesOf, sent, sentThread } from "./src/sends.ts";
import { joined, serveThreads, ThreadsStore, threadIdNow } from "./src/threads-store.ts";

/** Typing is bounded in UTF-16 code units; a server edit is checked in UTF-8 bytes before anything is written. */
const Text = markdownPlugin.textServer(DocumentKind, DocumentText, {
	maxLength: DOCUMENT_BYTES_MAX,
	check: checkSize,
});

/** How often one caller's typing is noted in the store at most: the idle rule needs no finer clock. */
const TYPED_EVERY_MS = 10_000;

export default defineFacet((host) => {
	serveHistory(host);
	serveThreads(host);
	// Who typed last in each document and when it was noted: the store is asked again only when that changes or
	// `TYPED_EVERY_MS` has passed, so typing writes a row at most that often.
	const noted = new Map<DocumentId, { readonly person: string; readonly at: number }>();
	thingServer(host, DocumentKind, {
		texts: [Text],
		implement: ({ thing, workspace, caller, self }) => {
			const text = Text.at(self, thing, caller);
			const history = self.get(HistoryStore, {});
			const store = self.get(ThreadsStore, {});
			const threads = self.derive(
				[
					self.liveQuery(store.heads.ofDocument, { document: thing }, { first: THREADS_SHOWN }),
					self.liveQuery(store.comments.ofDocument, { document: thing }, { first: THREADS_SHOWN * 50 }),
				],
				([heads, comments]) => joined(heads.rows, comments.rows),
			);
			// What the caller gets where they see the document (where it lives, its name) and that place's kind: for
			// `send`.
			const given = self.get(Gives, { workspace, callerKey: callerKeyOf(caller) }).answers;
			const place = self.get(WorkspaceKindOf, { workspace }).kind;
			const runtime = self.registry(ServerRuntime);
			const revisions = self.derive(
				[self.liveQuery(history.revisions.ofDocument, { document: thing }, { first: REVISIONS_SHOWN })],
				([{ rows }]) => rows,
			);
			/** The open stretch of typing settled into its revision and ended: a whole edit comes. */
			const settle = async (ctx: Ctx<PiRoamPrincipal>) => {
				const { text: now } = await text.read(ctx);
				await history.settle({ document: thing, text: now }, ctx);
			};
			/** A whole edit by the caller: the typing before it settled first, so its revision shows only its change. */
			const edited = async (
				ctx: Ctx<PiRoamPrincipal>,
				write: () => Promise<{ readonly text: string }>,
				from?: number,
			) => {
				await settle(ctx);
				noted.delete(thing);
				const written = await write();
				await history.record(
					{
						document: thing,
						text: written.text,
						kind: from === undefined ? "edit" : "restore",
						author: authorOf(ctx.principal),
						...(from === undefined ? {} : { from }),
					},
					ctx,
				);
			};
			return {
				...text.members,
				textEdit: async (args, ctx) => {
					const now = Date.now();
					const last = noted.get(thing);
					const principal = ctx.principal;
					if (
						principal?.kind === "person" &&
						(last?.person !== principal.person || now - last.at > TYPED_EVERY_MS)
					) {
						noted.set(thing, { person: principal.person, at: now });
						// The history follows the typing; its failure never refuses the typing (it is noted again next time).
						try {
							const { text: before } = await text.read(ctx);
							await history.typed({ document: thing, author: authorOf(principal), text: before }, ctx);
						} catch {
							noted.delete(thing);
						}
					}
					return text.members.textEdit(args, ctx);
				},
				revisions: () => revisions,
				threads: () => threads,
				comment: async ({ anchor, text: words }, ctx) => {
					const [quoted] = await text.quote([anchor], ctx);
					if (quoted === undefined || quoted.kind === "deleted") throw nothingThere();
					const thread = threadIdNow();
					const author = authorOf(ctx.principal);
					await store.start(
						{
							document: thing,
							thread,
							anchor,
							quote: cut(quoted.text, QUOTE_MAX),
							author,
							text: words,
							sent: sentAsWritten(author),
						},
						ctx,
					);
					return { thread };
				},
				readThreads: async (_args, ctx) => {
					const { threads: all } = await store.all({ document: thing }, ctx);
					const quotes = await quotesOf({ quote: (anchors, c) => text.quote(anchors, c) }, all, ctx);
					return {
						threads: all.map((thread, index) =>
							sentThread(thread, quotes[index]!, (comment) => !comment.sent && comment.by.kind === "person"),
						),
					};
				},
				reply: async ({ thread, text: words }, ctx) => {
					const author = authorOf(ctx.principal);
					await store.reply({ document: thing, thread, author, text: words, sent: sentAsWritten(author) }, ctx);
					return null;
				},
				resolve: async ({ thread, resolved }, ctx) => {
					await store.resolve({ document: thing, thread, resolved }, ctx);
					return null;
				},
				reanchor: async ({ thread, anchor }, ctx) => {
					// Only where the thread's words are: a reader moves a thread across a fold, never onto other words.
					const head = await store.head({ document: thing, thread }, ctx);
					const [quoted] = await text.quote([anchor], ctx);
					if (quoted?.kind !== "text" || cut(quoted.text, QUOTE_MAX) !== head.quote) throw otherWords();
					await store.reanchor({ document: thing, thread, anchor }, ctx);
					return null;
				},
				send: ({ requestId }, ctx) =>
					sent(
						{
							host: runtime.value.host,
							workspace,
							document: thing,
							quote: (anchors, c) => text.quote(anchors, c),
							threads: async (c) => (await store.all({ document: thing }, c)).threads,
							markSent: (comments, c) => store.markSent({ document: thing, comments }, c),
							given,
							place,
						},
						requestId,
						ctx,
					),
				readText: async (_args, ctx) => ({ markdown: (await text.read(ctx)).text }),
				writeText: async ({ markdown }, ctx) => {
					await edited(ctx, () => text.setText(markdown, ctx));
					return null;
				},
				edit: async ({ edits }, ctx) => {
					await edited(ctx, () => text.replace(edits, ctx));
					return null;
				},
				readRevision: async ({ n }, ctx) => {
					const { revision } = await history.read({ document: thing, n }, ctx);
					if (revision === undefined) throw noRevision(n);
					return revision;
				},
				restore: async ({ n }, ctx) => {
					const { revision } = await history.read({ document: thing, n }, ctx);
					if (revision === undefined) throw noRevision(n);
					await edited(ctx, () => text.setText(revision.text, ctx), n);
					return null;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			const markdown = input.markdown ?? "";
			await Text.start(thing, markdown, ctx);
			const history = await ctx.get(HistoryStore, {});
			await history.record(
				{ document: thing, text: markdown, kind: "edit", author: makerOf(by, ctx.principal) },
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			noted.delete(thing);
			await (await ctx.get(HistoryStore, {})).clear({ document: thing }, ctx);
			await (await ctx.get(ThreadsStore, {})).clear({ document: thing }, ctx);
		},
	});
});

/** Who `principal` is in a revision: a person by name; an agent's session, named by the page. */
function authorOf(principal: PiRoamPrincipal | undefined): Author {
	if (principal?.kind === "person") return { by: { kind: "person", person: principal.person }, name: principal.name };
	if (principal?.kind === "worker") return { by: { kind: "agent", session: principal.session }, name: "" };
	return { by: { kind: "server" }, name: "" };
}

/**
 * Who made a document, for its first revision: the make's maker (an agent's make runs as the server, so its principal
 * is no answer), a person named as their sign-in names them when they make it themselves.
 */
function makerOf(by: Source, principal: PiRoamPrincipal | undefined): Author {
	if (by.kind === "agent") return { by: { kind: "agent", session: by.session }, name: "" };
	if (by.kind === "person") {
		const name = principal?.kind === "person" && principal.person === by.person ? principal.name : "";
		return { by: { kind: "person", person: by.person }, name };
	}
	return authorOf(principal);
}

/** A person's comments wait for their Send; an agent's (or the server's) need none. */
function sentAsWritten(author: Author): boolean {
	return author.by.kind !== "person";
}

function otherWords() {
	return invalid("args", "markdown: that stretch has other words than the thread's", {
		message: messages.message("lost"),
	});
}

function nothingThere() {
	return invalid("args", "markdown: every character of that stretch was deleted", {
		message: messages.message("deleted"),
	});
}

function noRevision(n: number) {
	return invalid("args", `markdown: no revision ${n}`, { message: messages.message("noRevision") });
}

function checkSize(text: string): void {
	const bytes = Buffer.byteLength(text, "utf8");
	if (bytes <= DOCUMENT_BYTES_MAX) return;
	const mib = (bytes / (1024 * 1024)).toFixed(1);
	throw invalid("args", `markdown: the document is ${mib} MiB (${bytes} bytes of UTF-8); at most 2 MiB`, {
		message: messages.message("tooLarge"),
	});
}

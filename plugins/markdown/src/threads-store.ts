// Every document's comment threads (`ThreadsStore`), keyed by the document's id: each thread's anchor in the live text,
// the words it was about when it began, whether it is resolved, and its comments. A person's comments wait for their
// Send (`sent`); an agent's are sent as they are written.
//
// It checks no caller: the things layer admits them.

import {
	and,
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	TextAnchor,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { Author, COMMENT_MAX, DocumentId, THREADS_SHOWN, ThreadId, ThreadRow } from "../contract.ts";
import { messages } from "../messages.ts";
import { markdownPlugin } from "../plugin.ts";

const CommentText = str({ min: 1, max: COMMENT_MAX });

/** A thread's own row, its comments apart. */
const ThreadHead = obj({ id: ThreadId, anchor: TextAnchor, quote: str(), resolved: bool(), at: EpochMs });
type ThreadHead = Static<typeof ThreadHead>;

/** A comment as stored, with its thread. */
const StoredComment = obj({
	thread: ThreadId,
	n: int({ min: 1 }),
	author: Author,
	text: str(),
	at: EpochMs,
	sent: bool(),
});
type StoredComment = Static<typeof StoredComment>;

const CommentKey = obj({ thread: ThreadId, n: int({ min: 1 }) });

export const ThreadsStore = markdownPlugin.local("threads", {
	version: 1,
	params: {},
	members: {
		heads: queries(ThreadHead, { ofDocument: obj({ document: DocumentId }) }),
		comments: queries(StoredComment, { ofDocument: obj({ document: DocumentId }) }),
		/** Starts thread `thread` on `anchor` (its words now `quote`) with its first comment. */
		start: method(
			obj({
				document: DocumentId,
				thread: ThreadId,
				anchor: TextAnchor,
				quote: str(),
				author: Author,
				text: CommentText,
				sent: bool(),
			}),
		),
		/** Adds a comment to a thread (a resolved one stays resolved); refused for a thread the document doesn't have. */
		reply: method(obj({ document: DocumentId, thread: ThreadId, author: Author, text: CommentText, sent: bool() })),
		resolve: method(obj({ document: DocumentId, thread: ThreadId, resolved: bool() })),
		reanchor: method(obj({ document: DocumentId, thread: ThreadId, anchor: TextAnchor })),
		/** Thread `thread`'s own row; refused for a thread the document doesn't have. */
		head: method(obj({ document: DocumentId, thread: ThreadId }), ThreadHead),
		/** Every thread of `document`, whole, the oldest first. */
		all: method(obj({ document: DocumentId }), obj({ threads: arr(ThreadRow) })),
		/** Marks comments sent. */
		markSent: method(obj({ document: DocumentId, comments: arr(CommentKey) })),
		/** Drops a document's threads. Safe to repeat. */
		clear: method(obj({ document: DocumentId }), nul()),
	},
});

const Threads = markdownPlugin.table("threads", {
	version: 1,
	columns: {
		document: DocumentId,
		id: str(),
		anchor: json(TextAnchor, { version: 1 }),
		quote: str(),
		resolved: bool(),
		at: EpochMs,
	},
	key: ["document", "id"],
});

const Comments = markdownPlugin.table("comments", {
	version: 1,
	columns: {
		document: DocumentId,
		thread: str(),
		n: int(),
		author: json(Author, { version: 1 }),
		text: str(),
		at: EpochMs,
		sent: bool(),
	},
	key: ["document", "thread", "n"],
});

export function serveThreads(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ThreadsStore, (_params, self) => {
		const threads = self.table(Threads);
		const comments = self.table(Comments);
		const headOf = async (tx: Tx, document: DocumentId, thread: string) => {
			const head = await tx.get(threads, { document, id: thread });
			if (head === undefined) throw noThread(thread);
			return head;
		};
		const nextN = async (tx: Tx, document: DocumentId, thread: string) =>
			((await tx.page(comments, newestCommentFirst(document, thread), 1)).items[0]?.n ?? 0) + 1;
		return {
			heads: self.queries(
				threads,
				{
					map: ({ id, anchor, quote, resolved, at }) => ({ id, anchor, quote, resolved, at }),
					reads: ["id", "anchor", "quote", "resolved", "at"],
				},
				{ ofDocument: ({ document }: { document: DocumentId }) => newestThreads(document) },
			),
			comments: self.queries(
				comments,
				{
					map: ({ thread, n, author, text, at, sent }) => ({ thread, n, author, text, at, sent }),
					reads: ["thread", "n", "author", "text", "at", "sent"],
				},
				{ ofDocument: ({ document }: { document: DocumentId }) => newestComments(document) },
			),
			start: ({ document, thread, anchor, quote, author, text, sent }, ctx) =>
				self.tx(async (tx) => {
					const at = epochNow();
					tx.put(threads, { document, id: thread, anchor, quote, resolved: false, at });
					tx.put(comments, { document, thread, n: 1, author, text, at, sent });
					return null;
				}, ctx),
			reply: ({ document, thread, author, text, sent }, ctx) =>
				self.tx(async (tx) => {
					// Refused for a thread the document doesn't have.
					await headOf(tx, document, thread);
					const n = await nextN(tx, document, thread);
					tx.put(comments, { document, thread, n, author, text, at: epochNow(), sent });
					return null;
				}, ctx),
			resolve: ({ document, thread, resolved }, ctx) =>
				self.tx(async (tx) => {
					const head = await headOf(tx, document, thread);
					if (head.resolved !== resolved) tx.put(threads, { ...head, resolved });
					return null;
				}, ctx),
			reanchor: ({ document, thread, anchor }, ctx) =>
				self.tx(async (tx) => {
					const head = await headOf(tx, document, thread);
					tx.put(threads, { ...head, anchor });
					return null;
				}, ctx),
			head: ({ document, thread }, ctx) =>
				self.tx(async (tx) => {
					const { id, anchor, quote, resolved, at } = await headOf(tx, document, thread);
					return { id, anchor, quote, resolved, at };
				}, ctx),
			all: ({ document }, ctx) =>
				self.tx(async (tx) => {
					const heads = (await tx.page(threads, newestThreads(document), THREADS_SHOWN)).items;
					const all = (await tx.page(comments, newestComments(document), COMMENTS_READ)).items;
					return { threads: joined(heads, all) };
				}, ctx),
			markSent: ({ document, comments: keys }, ctx) =>
				self.tx(async (tx) => {
					for (const { thread, n } of keys) {
						const row = await tx.get(comments, { document, thread, n });
						if (row !== undefined && !row.sent) tx.put(comments, { ...row, sent: true });
					}
					return null;
				}, ctx),
			clear: ({ document }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(threads, (row) => eq(row.document, document));
					tx.deleteWhere(comments, (row) => eq(row.document, document));
					return null;
				}, ctx),
		};
	});
}

/** How many comments a read takes, those of the newest threads first: far above what a document's threads hold. */
export const COMMENTS_READ = THREADS_SHOWN * 50;

/**
 * Threads' heads and their comments as the kind shows them: the threads the oldest first, each with its comments the
 * oldest first (`heads` and `all` may come in any order).
 */
export function joined(heads: readonly ThreadHead[], all: readonly StoredComment[]): ThreadRow[] {
	const byThread = new Map<string, ThreadRow["comments"]>();
	for (const { thread, n, author, text, at, sent } of all) {
		const list = byThread.get(thread) ?? [];
		list.push({ n, by: author.by, name: author.name, text, at, sent });
		byThread.set(thread, list);
	}
	for (const list of byThread.values()) list.sort((a, b) => a.n - b.n);
	return [...heads]
		.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
		.map(({ id, anchor, quote, resolved, at }) => ({
			id,
			anchor,
			quote,
			resolved,
			at,
			comments: byThread.get(id) ?? [],
		}));
}

/** A document's threads, the newest first: their ids sort by when they began (`threadIdNow`). */
export function newestThreads(document: DocumentId) {
	return query(Threads)
		.where((row) => eq(row.document, document))
		.orderBy((row) => row.id, "desc");
}

/** A document's comments, those of the newest threads first. */
export function newestComments(document: DocumentId) {
	return query(Comments)
		.where((row) => eq(row.document, document))
		.orderBy((row) => row.thread, "desc");
}

/** A new thread's id: its time first, so the key orders threads as they began, then randomness. */
export function threadIdNow(): string {
	return `${Date.now().toString(36).padStart(9, "0")}-${crypto.randomUUID().slice(0, 8)}`;
}

function newestCommentFirst(document: DocumentId, thread: string) {
	return query(Comments)
		.where((row) => and(eq(row.document, document), eq(row.thread, thread)))
		.orderBy((row) => row.n, "desc");
}

function noThread(thread: string) {
	return invalid("args", `markdown: no thread ${thread}`, { message: messages.message("noThread") });
}

// The document kind (`doug.markdown.document`): Markdown that people and agents write together, one live text everyone
// edits at once. Data only: every facet imports it.

import {
	arr,
	bool,
	Caller,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	TextAnchor,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { markdownPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/**
 * The largest document, in UTF-8 bytes: far above what a person or a model writes, and a stop for a runaway or a
 * pasted file before it fills the store and an agent's context.
 */
export const DOCUMENT_BYTES_MAX = 2 * 1024 * 1024;

/** A document's Markdown. The schema bounds UTF-16 code units loosely; the server's check counts the bytes. */
export const DocumentMarkdown = str({ max: DOCUMENT_BYTES_MAX });

/** An exact replacement in the text now: `old` occurs in it exactly once. */
export const DocumentEdit = obj({
	old: str({ min: 1, max: DOCUMENT_BYTES_MAX }),
	new: str({ max: DOCUMENT_BYTES_MAX }),
});

export const EDITS_MAX = 100;

export const DocumentEdits = arr(DocumentEdit, { min: 1, max: EDITS_MAX });

/** The document's shared text: its members `text`, `textOpen`, `textEdit`, `textSelect`, `textCursors`. */
export const DocumentText = markdownPlugin.text("text");

/** Who wrote a revision or a comment: their caller and their name then (`""` for an agent: the page names its session). */
export const Author = obj({ by: Caller, name: str() });
export type Author = Static<typeof Author>;

/** `text` cut to `max` UTF-16 code units, marked `…`, never between a surrogate pair's halves. */
export function cut(text: string, max: number): string {
	if (text.length <= max) return text;
	const code = text.charCodeAt(max - 1);
	return `${text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max)}…`;
}

/** A revision's number in its document: 1 for the first, never reused. */
export const RevisionN = int({ min: 1 });

/** What made a revision: a stretch of a person's typing, a whole edit (an agent's), or a restore of an older one. */
export const RevisionKind = oneOf("typing", "edit", "restore");
export type RevisionKind = Static<typeof RevisionKind>;

/**
 * A revision as the history lists it: who made it (`name` is a person's name then, `""` for an agent: the page names
 * the agent's session), when, and for a restore the revision it brought back.
 */
const revisionFields = {
	n: RevisionN,
	kind: RevisionKind,
	by: Caller,
	name: str(),
	at: EpochMs,
	from: opt(RevisionN),
};
export const RevisionRow = obj(revisionFields);
export type RevisionRow = Static<typeof RevisionRow>;

/** A revision with its text. */
export const RevisionRead = obj({ ...revisionFields, text: str() });
export type RevisionRead = Static<typeof RevisionRead>;

/** How many revisions the history shows: the newest. */
export const REVISIONS_SHOWN = 100;

/** A comment thread's id in its document. */
export const ThreadId = str({ min: 1, max: 64 });

/** The longest comment, in characters. */
export const COMMENT_MAX = 4_000;

/** The longest stretch of the document a thread quotes, in UTF-16 code units: past it the quote is cut (`…`). */
export const QUOTE_MAX = 2_000;

/** How many threads a document shows: the newest. */
export const THREADS_SHOWN = 200;

/**
 * A comment in a thread: who wrote it (`name` is a person's name then, `""` for an agent), what it says, and whether it
 * has gone to the agent (a person's comments wait for their Send; an agent's never wait).
 */
export const ThreadComment = obj({
	n: int({ min: 1 }),
	by: Caller,
	name: str(),
	text: str(),
	at: EpochMs,
	sent: bool(),
});
export type ThreadComment = Static<typeof ThreadComment>;

/**
 * A comment thread on a stretch of the text: its anchor (it moves with the edits around it and inside it), the words it
 * was about when it began (read by the server from the text, so a comment can't put words in the document's mouth), and
 * its comments, the oldest first.
 */
export const ThreadRow = obj({
	id: ThreadId,
	anchor: TextAnchor,
	quote: str(),
	resolved: bool(),
	at: EpochMs,
	comments: arr(ThreadComment),
});
export type ThreadRow = Static<typeof ThreadRow>;

/** What a person sends: an id the page chose (a retried send with the same id is placed once). */
export const SendArgs = obj({ requestId: str({ min: 1, max: 160 }) });

/**
 * A thread as the agent reads it: the text it is about now (or, `deleted`, the words it began on), whether it is
 * resolved, and its comments by name (`agent` for an agent's), `fresh` for a person's not sent yet.
 */
export const SentThread = obj({
	id: ThreadId,
	quote: str(),
	deleted: opt(oneOf(true)),
	resolved: bool(),
	comments: arr(obj({ name: str(), text: str(), fresh: bool() })),
});
export type SentThread = Static<typeof SentThread>;

/** A person's comments sent to the agent, as the transcript draws them. */
export type DocumentCommentsData = {
	readonly document: DocumentId;
	readonly name: string;
	// Mutable: an entry's data is a `JsonValue`, whose arrays are.
	readonly threads: SentThread[];
};

export const DocumentComments = markdownPlugin.entry<DocumentCommentsData>("comments");

/** The kind's one view: the token other plugins name it by. */
export const DocumentView = markdownPlugin.view("document");

export const DocumentKind = markdownPlugin.thing("document", {
	version: 1,
	make: { atLeast: editor },
	state: {
		...DocumentText.state,
		/** The newest revisions (`REVISIONS_SHOWN`), the newest first. */
		revisions: arr(RevisionRow),
		/** The newest comment threads (`THREADS_SHOWN`), the oldest first. */
		threads: arr(ThreadRow),
	},
	methods: {
		/** Revision `n` whole; refused for one the history doesn't have (any more). */
		readRevision: method(obj({ n: RevisionN }), RevisionRead),
		/** Starts a thread on the stretch `anchor` names now, with its first comment; answers its id. */
		comment: method(obj({ anchor: TextAnchor, text: str({ min: 1, max: COMMENT_MAX }) }), obj({ thread: ThreadId })),
		/** Adds a comment to a thread. */
		reply: method(obj({ thread: ThreadId, text: str({ min: 1, max: COMMENT_MAX }) }), nul()),
		/** Resolves a thread, or opens it again. */
		resolve: method(obj({ thread: ThreadId, resolved: bool() }), nul()),
		/** Keeps a thread's anchor as the text names it now (after a fold the page found it again). */
		reanchor: method(obj({ thread: ThreadId, anchor: TextAnchor }), nul()),
		/** Every thread with what it is about now, as the agent reads them. */
		readThreads: method(obj({}), obj({ threads: arr(SentThread) })),
		/** Delivers the calling person's comments not sent yet to the main agent of the session the document lives in. */
		send: method(SendArgs, nul()),
		/** Makes the text revision `n`'s again, as a new revision: nothing of the history goes. */
		restore: method(obj({ n: RevisionN }), nul()),
		/** Applies `edits` in order to the text now, merged with whoever types; all or nothing. */
		edit: method(obj({ edits: DocumentEdits }), nul()),
		/** The text now, whole. */
		readText: method(obj({}), obj({ markdown: str() })),
		/** A whole new text, applied as the one stretch that differs, merged with whoever types. */
		writeText: method(obj({ markdown: DocumentMarkdown }), nul()),
		...DocumentText.methods,
	},
	events: { ...DocumentText.events },
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"readText",
				"revisions",
				"readRevision",
				"threads",
				"readThreads",
				"comment",
				"reply",
				"reanchor",
				"send",
				...DocumentText.reads,
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "writeText", "edit", "restore", "resolve", ...DocumentText.writes],
			atLeast: participant,
		},
	},
	/** The first text (empty when left out). */
	input: obj({ markdown: opt(DocumentMarkdown) }),
});

export type DocumentId = IdOf<typeof DocumentKind>;

export const DocumentId = str<DocumentId>();

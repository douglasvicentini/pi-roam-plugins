// A person's comments on a document, on the server (`DocumentKind.send`): their comments not sent yet, with the threads
// they are in, delivered to the main agent of the session the document lives in, as that person's input. Who sent them
// is the call's principal, never anything the request says; what each thread is about is read from the live text at
// the send. Placed as the server through the sessions plugin's `SessionControl`, as the built-in Markdown documents'
// comments are.

import {
	type Ctx,
	forbidden,
	type Host,
	invalid,
	isChordError,
	type KindName,
	type PiRoamPrincipal,
	sessionOf,
	type TextAnchor,
	type TextQuote,
	until,
	type Watchable,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SAID_MAX, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	cut,
	DocumentComments,
	type DocumentCommentsData,
	type DocumentId,
	QUOTE_MAX,
	type SentThread,
	type ThreadRow,
} from "../contract.ts";
import { messages } from "../messages.ts";

export type SendTarget = {
	/** The server's host: the send is delivered as the server, which alone `SessionControl` admits. */
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly workspace: WorkspaceId;
	readonly document: DocumentId;
	/** What each anchor names in the text now. */
	readonly quote: (anchors: readonly TextAnchor[], ctx: Ctx<PiRoamPrincipal>) => Promise<TextQuote[]>;
	/** The document's threads now. */
	readonly threads: (ctx: Ctx<PiRoamPrincipal>) => Promise<readonly ThreadRow[]>;
	/** Marks the sent comments, once the input is placed. */
	readonly markSent: (keys: { thread: string; n: number }[], ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>;
	/** What the caller gets where they see the document (`Gives`' answers): whether it lives there, and its name. */
	readonly given: Watchable<Readonly<Record<string, { readonly depth: number; readonly name: string }>>>;
	/** The workspace kind of where they see it (`WorkspaceKindOf`): whether that is a session. */
	readonly place: Watchable<KindName | null>;
};

/**
 * Delivers the calling person's comments not sent yet on document `document` to the main agent of the session it lives
 * in. Refused for anyone but a person, for a document living in no session, for a person who may not send to that
 * session's agents (also once Send goes before the input is placed), with nothing to send, and for comments the model
 * would read past the input's bound.
 */
export async function sent(target: SendTarget, requestId: string, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { host, workspace, document, given, place } = target;
	const principal = ctx.principal;
	if (principal?.kind !== "person") throw forbidden("markdown: only a person sends comments");
	const answers = await until(given, () => true, ctx);
	const answer = Object.hasOwn(answers, document) ? answers[document] : undefined;
	if (answer?.depth !== 0 || (await until(place, () => true, ctx)) !== SessionWorkspace.name) throw livesInNoSession();
	const mine = (await target.threads(ctx)).filter(({ comments }) =>
		comments.some(({ by, sent }) => !sent && by.kind === "person" && by.person === principal.person),
	);
	if (mine.length === 0)
		throw invalid("args", "markdown: nothing to send", { message: messages.message("nothingToSend") });
	const session = sessionOf(workspace);
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	const lost = new AbortController();
	const watching = new AbortController();
	const stop = (why: "send" | "session") => () => {
		if (!watching.signal.aborted) lost.abort(why);
	};
	try {
		const sends = (now: { readonly ticks: readonly string[] } | null) => now?.ticks.includes("send") === true;
		if (!sends(await until(access.answer, (now) => now !== undefined, ctx))) throw mayNotSend();
		void until(access.answer, (now) => !sends(now), withAbortSignal(watching.signal, ctx)).then(
			stop("send"),
			stop("send"),
		);
		void until(given, (now) => now[document]?.depth !== 0, withAbortSignal(watching.signal, ctx)).then(
			stop("session"),
			stop("session"),
		);
		const quotes = await quotesOf(target, mine, ctx);
		const isMine = (by: ThreadRow["comments"][number]["by"]) =>
			by.kind === "person" && by.person === principal.person;
		const data: DocumentCommentsData = {
			document,
			name: answer.name,
			threads: mine.map((thread, index) => sentThread(thread, quotes[index]!, (c) => !c.sent && isMine(c.by))),
		};
		const text = commentsText(data);
		const length = [...text].length;
		if (length > SAID_MAX) {
			throw invalid("args", `markdown: the comments read as ${length} characters; at most ${SAID_MAX}`, {
				message: messages.message("tooLong"),
			});
		}
		await host.root(
			async (root) =>
				(await root.get(SessionControl, { session })).send(
					{
						text,
						author: { kind: "person", person: principal.person, name: principal.name },
						entry: { kind: DocumentComments.kind, data },
						requestId: `${document}:${requestId}`,
						whenBusy: "followUp",
					},
					root,
				),
			withAbortSignal(lost.signal, ctx),
		);
		const keys = mine.flatMap(({ id, comments }) =>
			comments.filter((c) => !c.sent && isMine(c.by)).map(({ n }) => ({ thread: id, n })),
		);
		await target.markSent(keys, ctx);
	} catch (error) {
		if (lost.signal.reason === "send") throw mayNotSend();
		if (lost.signal.reason === "session") throw livesInNoSession();
		throw error;
	} finally {
		watching.abort();
		access.release();
	}
	return null;
}

/**
 * What each thread names in the text now, in order: one read for all; a thread whose anchor the text's lineage left
 * (a fold no page carried it across) keeps the words it began on.
 */
export async function quotesOf(
	{ quote }: Pick<SendTarget, "quote">,
	threads: readonly ThreadRow[],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<TextQuote[]> {
	try {
		return await quote(
			threads.map(({ anchor }) => anchor),
			ctx,
		);
	} catch (error) {
		if (!isTextMoved(error)) throw error;
		// One anchor of an older lineage refuses the whole read: each alone, the moved ones keeping their words.
		return Promise.all(
			threads.map(async (thread) => {
				try {
					return (await quote([thread.anchor], ctx))[0]!;
				} catch (alone) {
					if (!isTextMoved(alone)) throw alone;
					return { kind: "text", from: -1, to: -1, text: thread.quote } as const;
				}
			}),
		);
	}
}

/** `thread` as an input carries it, the comments `fresh` marks as new. */
export function sentThread(
	thread: ThreadRow,
	quote: TextQuote,
	fresh: (comment: ThreadRow["comments"][number]) => boolean,
): SentThread {
	return {
		id: thread.id,
		...(quote.kind === "deleted"
			? { quote: thread.quote, deleted: true as const }
			: { quote: cut(quote.text, QUOTE_MAX) }),
		resolved: thread.resolved,
		comments: thread.comments.map((comment) => ({
			name: comment.by.kind === "person" ? comment.name : comment.by.kind,
			text: comment.text,
			fresh: fresh(comment),
		})),
	};
}

function livesInNoSession() {
	return invalid("args", "markdown: this document lives in no session seen here", {
		message: messages.message("noSession"),
	});
}

function mayNotSend() {
	return forbidden("markdown: you may not send to this session's agent", { message: messages.message("mayNotSend") });
}

/** Whether `error` is the text's refusal of an anchor of a lineage it has left (`textMoved`). */
export function isTextMoved(error: unknown): boolean {
	if (!isChordError(error) || error.code !== "invalid") return false;
	const details = error.details as { readonly message?: { readonly key?: string } } | undefined;
	return details?.message?.key === "textMoved";
}

/**
 * What the model reads: one element naming the document, a thread each with the words it is about (or that they were
 * deleted) and its comments, the new ones marked; every word escaped.
 */
export function commentsText({ document, name, threads }: DocumentCommentsData): string {
	const blocks = threads.map(({ id, quote, deleted, resolved, comments }) => {
		const attributes = [`id="${escaped(id)}"`, deleted ? `deleted="true"` : "", resolved ? `resolved="true"` : ""]
			.filter(Boolean)
			.join(" ");
		const lines = comments.map(
			({ name: by, text, fresh }) =>
				`<comment by="${escaped(by)}"${fresh ? ` new="true"` : ""}>${escaped(text)}</comment>`,
		);
		return `<thread ${attributes}>\n<quote>${escaped(quote)}</quote>\n${lines.join("\n")}\n</thread>`;
	});
	return `<document-comments document="${escaped(document)}" name="${escaped(name)}">\n${blocks.join("\n")}\n</document-comments>`;
}

function escaped(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

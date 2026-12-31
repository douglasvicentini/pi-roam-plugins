// The comment threads beside the text: a comment being written on the selected words, then the open threads in the
// order their words come in the text (those whose words were deleted or can't be found after them), then the resolved
// ones folded away. Each thread shows its words, its comments by name, a reply box, and Resolve for a writer. Send
// delivers the person's comments not sent yet to the agent of the session the document lives in.

import { Button, Text, TextArea } from "@earendil-works/elanor-react";
import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { COMMENT_MAX, cut, type DocumentId, type ThreadComment } from "../contract.ts";
import { messages } from "../messages.ts";
import type { DocumentHeld } from "./document-screen.tsx";
import type { TextSession } from "./live-editor.tsx";
import { useCallerNames } from "./names.ts";
import type { Placed } from "./placed-threads.ts";
import type { DraftComment } from "./slots.ts";
import styles from "./view.module.css";

type Read = NonNullable<DocumentHeld["can"]["read"]>;

export function CommentsPanel({
	document,
	held,
	session,
	placed,
	draft,
	onDraft,
	active,
	onActive,
}: {
	readonly document: DocumentId;
	readonly held: DocumentHeld;
	readonly session: TextSession;
	readonly placed: readonly Placed[];
	readonly draft: DraftComment | null;
	readonly onDraft: (next: DraftComment | null) => void;
	readonly active: string | undefined;
	readonly onActive: (thread: string, from?: number) => void;
}) {
	const { t } = useMessages(messages);
	const me = useMe();
	const read = held.can.read;
	const send = useAction(read);
	const [showResolved, setShowResolved] = useState(false);
	const ordered = useMemo(() => order(placed), [placed]);
	const callerName = useCallerNames(placed.flatMap(({ thread }) => thread.comments.map(({ by }) => by)));
	const names = (comment: ThreadComment) => callerName(comment.by, comment.name);
	if (read === undefined) return null;
	const mine = (comment: ThreadComment) =>
		me?.kind === "person" && comment.by.kind === "person" && comment.by.person === me.person;
	const unsent = placed.reduce((n, { thread }) => n + thread.comments.filter((c) => !c.sent && mine(c)).length, 0);
	const open = ordered.filter(({ thread }) => !thread.resolved);
	const resolved = ordered.filter(({ thread }) => thread.resolved);
	return (
		<section aria-label={t("comments")} className={styles.threads} data-markdown-threads={placed.length}>
			{draft === null ? null : (
				<NewComment draft={draft} key={document} onDraft={onDraft} read={read} session={session} />
			)}
			{open.length === 0 && draft === null ? <Text className={styles.faded}>{t("noComments")}</Text> : null}
			{open.map((each) => (
				<ThreadCard
					active={each.thread.id === active}
					key={each.thread.id}
					mine={mine}
					names={names}
					onActive={onActive}
					placed={each}
					read={read}
					write={held.can.write}
				/>
			))}
			{resolved.length === 0 ? null : (
				<Button
					className={styles.quiet}
					density="compact"
					hierarchy="tertiary"
					onClick={() => setShowResolved((now) => !now)}
				>
					{t("resolvedCount", resolved.length)}
				</Button>
			)}
			{showResolved
				? resolved.map((each) => (
						<ThreadCard
							active={each.thread.id === active}
							key={each.thread.id}
							mine={mine}
							names={names}
							onActive={onActive}
							placed={each}
							read={read}
							write={held.can.write}
						/>
					))
				: null}
			{unsent === 0 ? null : (
				<div className={styles.sendRow}>
					<Text className={styles.faded}>{t("unsent", unsent)}</Text>
					<Button
						data-markdown-send=""
						density="compact"
						disabled={send.pending}
						onClick={() => void send.run((ctx) => sendComments(read, session, ctx))}
					>
						{t("send")}
					</Button>
				</div>
			)}
			<ErrorLine text={send.error} />
		</section>
	);
}

/** Sends once the person's own typing is the owner's: what their comments quote is read from the owner's text. */
async function sendComments(read: Read, session: TextSession, ctx: Context) {
	await session.flush();
	return read.send({ requestId: uuidv7() }, ctx);
}

/** The open threads in the text's order, the ones not found after them; the resolved ones last, the same way. */
function order(placed: readonly Placed[]): Placed[] {
	const at = ({ place }: Placed) => (place.kind === "range" ? place.from : Number.MAX_SAFE_INTEGER);
	return [...placed].sort((a, b) => Number(a.thread.resolved) - Number(b.thread.resolved) || at(a) - at(b));
}

function NewComment({
	draft,
	onDraft,
	read,
	session,
}: {
	readonly draft: DraftComment;
	readonly onDraft: (next: DraftComment | null) => void;
	readonly read: Read;
	readonly session: TextSession;
}) {
	const { t } = useMessages(messages);
	const action = useAction(read);
	const blank = draft.text.trim() === "";
	const add = async () => {
		const done = await action.run(async (ctx) => {
			// The anchor names only characters the owner has once the person's own typing is its.
			await session.flush();
			const range = session.rangeOf(draft.anchor);
			const anchor = range.kind === "range" ? range.anchor : draft.anchor;
			return read.comment({ anchor, text: draft.text.trim() }, ctx);
		});
		if (done.kind === "done") onDraft(null);
	};
	return (
		<div className={styles.card} data-markdown-new-comment="">
			<Text className={styles.quote}>{excerpt(draft.quote)}</Text>
			<TextArea
				aria-label={t("commentLabel")}
				autoFocus
				maxLength={COMMENT_MAX}
				onValueChange={(value: string) => onDraft({ ...draft, text: value })}
				placeholder={t("commentLabel")}
				value={draft.text}
			/>
			<div className={styles.actions}>
				<Button className={styles.quiet} density="compact" hierarchy="tertiary" onClick={() => onDraft(null)}>
					{t("cancel")}
				</Button>
				<Button
					data-markdown-add=""
					density="compact"
					disabled={blank || action.pending}
					onClick={() => void add()}
				>
					{t("add")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

function ThreadCard({
	placed: { thread, place },
	active,
	onActive,
	read,
	write,
	mine,
	names,
}: {
	readonly placed: Placed;
	readonly active: boolean;
	readonly onActive: (thread: string, from?: number) => void;
	readonly read: Read;
	readonly write: DocumentHeld["can"]["write"];
	readonly mine: (comment: ThreadComment) => boolean;
	readonly names: (comment: ThreadComment) => string;
}) {
	const { t } = useMessages(messages);
	const action = useAction(read);
	const resolving = useAction(write);
	const [reply, setReply] = useState("");
	const submit = async () => {
		const done = await action.run((ctx) => read.reply({ thread: thread.id, text: reply.trim() }, ctx));
		if (done.kind === "done") setReply("");
	};
	return (
		<article
			className={styles.card}
			data-active={active ? "" : undefined}
			data-markdown-thread={thread.id}
			data-resolved={thread.resolved ? "" : undefined}
		>
			<button
				className={styles.quoteButton}
				onClick={() => onActive(thread.id, place.kind === "range" ? place.from : undefined)}
				type="button"
			>
				<Text className={styles.quote}>{excerpt(thread.quote)}</Text>
				{place.kind === "deleted" ? <Text className={styles.faded}>{t("deleted")}</Text> : null}
				{place.kind === "lost" ? <Text className={styles.faded}>{t("lost")}</Text> : null}
			</button>
			<ol className={styles.comments}>
				{thread.comments.map((comment) => (
					<li className={styles.comment} key={comment.n}>
						<Text className={styles.author}>
							{names(comment)}
							{!comment.sent && mine(comment) ? <span className={styles.badge}>{t("notSent")}</span> : null}
						</Text>
						<Text className={styles.commentText}>{comment.text}</Text>
					</li>
				))}
			</ol>
			<TextArea
				aria-label={t("replyLabel")}
				maxLength={COMMENT_MAX}
				onValueChange={(value: string) => setReply(value)}
				placeholder={t("replyLabel")}
				value={reply}
			/>
			<div className={styles.actions}>
				{write === undefined ? null : (
					<Button
						className={styles.quiet}
						density="compact"
						disabled={resolving.pending}
						hierarchy="tertiary"
						onClick={() =>
							void resolving.run((ctx) => write.resolve({ thread: thread.id, resolved: !thread.resolved }, ctx))
						}
					>
						{thread.resolved ? t("reopen") : t("resolve")}
					</Button>
				)}
				<Button density="compact" disabled={reply.trim() === "" || action.pending} onClick={() => void submit()}>
					{t("reply")}
				</Button>
			</div>
			<ErrorLine text={action.error ?? resolving.error} />
		</article>
	);
}

/** A start of `words` for a card. */
export function excerpt(words: string): string {
	return cut(words, 160);
}

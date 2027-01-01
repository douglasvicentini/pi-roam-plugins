// Serves `Digests`: what a person's sessions said on a Day, for its harvest. Only sessions the person may read, read as
// the server: the main conversation's final answers (never tool output), from its newest entries when they reach the
// Day's start, else its entries page by page back to it however busy it was; each cut to its newest `DIGEST_MAX`
// characters.
import {
	AssistantEntry,
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	epochOf,
	type FacetHost,
	type PiRoamPrincipal,
	ResetEntry,
	type SessionId,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type InputAuthor, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	ANSWER_ENTRIES_MAX,
	ROOT_MAIN,
	SessionControl,
	type SessionSummary,
} from "@earendil-works/pi-roam/v1/sessions";
import { DIGEST_MAX, type Digest, Digests } from "../contract.ts";

/** Entries read at a time, and the most pages of them a session is read back (a long day's busy session). */
const PAGE = 100;
const PAGES_MAX = 30;

/** How many sessions are read at once. */
const AT_ONCE = 4;

export function serveDigests(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Digests,
		(_params, _principal, { person }, self) => {
			const runtime = self.registry(ServerRuntime);
			const callerKey = callerKeyOf({ kind: "person", person });

			const digestOf = async (session: SessionId, since: number, upTo: number, ctx: Ctx): Promise<Digest[]> => {
				const access = await until((await ctx.get(SessionAccess, { session, callerKey })).answer, () => true, ctx);

				if (access === null || !access.ticks.includes("read")) {
					return [];
				}

				const answers = await answersOf(session, since, upTo, ctx);
				const text = answers
					// Each is the agent's answer; its author is whoever sent the input it answered.
					.map(
						({ author, text }) =>
							`[${author?.kind === "person" ? `Agent, asked by ${author.name || "the person"}` : "Agent"}] ${text.trim()}`,
					)
					.join("\n\n");

				return text === ""
					? []
					: [{ session, text: text.length > DIGEST_MAX ? `…${text.slice(-DIGEST_MAX)}` : text }];
			};

			return {
				of: async ({ sessions, since, until: upTo }, ctx) =>
					// Read as the server, once the person's own Read is checked.
					runtime.value.host.root(async (root) => {
						const digests: Digest[][] = [];
						let unread = 0;

						// A few at a time: each read wakes its session's worker.
						for (let at = 0; at < sessions.length; at += AT_ONCE) {
							const some = sessions.slice(at, at + AT_ONCE);
							digests.push(
								...(await Promise.all(
									some.map(async (session) =>
										digestOf(session, since, upTo, root).catch(() => {
											unread += 1;

											return [];
										}),
									),
								)),
							);
						}

						return { digests: digests.flat(), unread };
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("for people only")),
		},
	);
}

/** One of Durable's entries, as `AgentConversation.entries` reads them. */
type EntryRecord = NonNullable<Parameters<typeof AssistantEntry.is>[0]>;
type EntryId = EntryRecord["id"];

/**
 * The final answers of `session`'s main conversation between `since` and `upTo`: from the newest entries
 * (`SessionControl.answer`, the words alone) when they reach back before `since`, else read back page by page.
 */
async function answersOf(session: SessionId, since: number, upTo: number, ctx: Ctx): Promise<readonly Answer[]> {
	const newest = (
		await (await ctx.get(SessionControl, { session })).answer({ entries: ANSWER_ENTRIES_MAX }, ctx)
	).answers.filter(({ at, text }) => at <= upTo && text.trim() !== "");

	if (newest.some(({ at }) => at < since)) {
		return newest.filter(({ at }) => at >= since);
	}

	const activity = (await ctx.get(Workspace, { workspace: session })).activity;
	const summary = activity === undefined ? null : (await until(activity, () => true, ctx)).summary;
	// Cast: the things layer checks a session's summary against its kind's, `SessionSummary`.
	const main = (summary as SessionSummary | null)?.main ?? ROOT_MAIN;
	const conversation = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read");

	return conversation === undefined
		? []
		: answersBetween(
				async (maxEntry) =>
					conversation.entries(
						{ order: "descending", limit: PAGE, ...(maxEntry === undefined ? {} : { maxEntry }) },
						ctx,
					),
				since,
				upTo,
			);
}

export interface Answer {
	readonly text: string;
	readonly at: number;
	author: InputAuthor | null;
}

/**
 * The final answers written between `since` and `upTo`, oldest first, each with the author of the input it followed:
 * read a page at a time from the newest (`read` below `maxEntry`; a page comes oldest first, as
 * `AgentConversation.entries` gives it) until the entries are older than `since` and every answer has its input.
 */
export async function answersBetween(
	read: (maxEntry: EntryId | undefined) => Promise<{ readonly items: readonly unknown[]; readonly more: boolean }>,
	since: number,
	upTo: number,
): Promise<Answer[]> {
	const found: Answer[] = [];
	let waiting: Answer[] = [];
	let maxEntry: EntryId | undefined;

	for (let page = 0; page < PAGES_MAX; page += 1) {
		// Cast: the entries are Durable's, through the contract's `unknown`.
		const { items, more } = (await read(maxEntry)) as { items: readonly EntryRecord[]; more: boolean };

		for (const entry of [...items].reverse()) {
			const answer = finalAnswer(entry);

			if (isInput(entry)) {
				for (const each of waiting) {
					each.author = inputAuthor(entry) ?? null;
				}

				waiting = [];
			} else if (answer !== undefined && answer.at >= since && answer.at <= upTo) {
				found.push(answer);
				waiting.push(answer);
			}

			const at = entry.model?.[0]?.timestamp;

			if (at !== undefined && at < since && waiting.length === 0) {
				return found.reverse();
			}
		}

		const oldest = items[0];

		if (!more || oldest === undefined) {
			break;
		}

		maxEntry = (oldest.id - 1) as EntryId;
	}

	return found.reverse();
}

/** An input the harness placed, or any other user message of the model's, as `SessionControl.answer` reads them. */
function isInput(entry: EntryRecord): boolean {
	return inputAuthor(entry) !== undefined || (!ResetEntry.is(entry) && entry.model?.[0]?.role === "user");
}

/** An assistant message that ended its run with words, as `SessionControl.answer` reads one. */
function finalAnswer(entry: EntryRecord): Answer | undefined {
	const message = entry.model?.[0];

	if (!AssistantEntry.is(entry) || message?.role !== "assistant" || message.stopReason !== "stop") {
		return undefined;
	}

	const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

	return text.trim() === "" ? undefined : { text, at: epochOf(message.timestamp), author: null };
}

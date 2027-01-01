// What waits on the person, gathered on the page from where it is: GitHub (through `Pulls`), the sessions they
// touched since yesterday, their Inbox (Plan's steps that wait on them come there too) and their Desk. Each source
// shows as it answers; one that fails or is off says so instead of being left out.
import {
	BACKGROUND_CONTEXT,
	type EpochMs,
	PI_WORKSPACE,
	RequestInbox,
	RolePlaces,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useHost } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import {
	DAY_STARTS_AT,
	DaybookSession,
	type FollowUp,
	type FollowUpGroup,
	type Pull,
	Pulls,
	type PullsRead,
} from "../contract.ts";
import { Desk, type Kept } from "./adhd/contract.ts";
import { dayStart } from "./dates.ts";
import { useDate } from "./day-here.ts";

const DAY_MS = 24 * 3_600_000;
const SESSIONS_SHOWN = 8;
// The page's most: a request past it would look answered to `Suggesting`.
const INBOX_SHOWN = 100;

/** How one source stands. */
export type SourceRead =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "off"; readonly why: "notOwner" | "noDesk" }
	| { readonly kind: "ready" };

export interface Gathered {
	readonly group: FollowUpGroup;
	readonly read: SourceRead;
	/** The heaviest first. */
	readonly items: readonly FollowUp[];
	/** A GitHub host that failed, by its name and what `gh` said; only in the GitHub group. */
	readonly failed: readonly { readonly host: string; readonly error: string }[];
}

/** Everything that waits on the person, by source. */
export function useFollowUps(): readonly Gathered[] {
	const date = useDate();
	const since = dayStart(date, DAY_STARTS_AT) - DAY_MS;

	return [usePullsGathered(), useSessionsGathered(since), useInboxGathered(), useDeskGathered(date)];
}

function usePullsGathered(): Gathered {
	const hold = useHeld(Pulls, {}, PULLS);

	if (hold.kind !== "ready") {
		return gathered("github", hold.kind === "loading" ? LOADING : { kind: "failed", error: errorOf(hold) });
	}

	return pullsGathered(hold.held.data.pulls);
}

const PULLS = ["pulls"] as const;
const LOADING = { kind: "loading" } as const;

/** What GitHub said, as follow-ups. */
export function pullsGathered(read: PullsRead): Gathered {
	switch (read.kind) {
		case "loading":
			return gathered("github", LOADING);
		case "notOwner":
			return gathered("github", { kind: "off", why: "notOwner" });
		case "failed":
			return gathered("github", { kind: "failed", error: read.error });
		case "hosts": {
			const items = read.hosts.flatMap(({ read: host }) =>
				host.kind === "ready" ? [...host.mine.map(mine), ...host.asked.map(asked)] : [],
			);
			const failed = read.hosts.flatMap(({ host, read: answer }) =>
				answer.kind === "failed" ? [{ host, error: answer.error }] : [],
			);
			const isLoading = read.hosts.some(({ read: answer }) => answer.kind === "loading");

			return { ...gathered("github", isLoading ? LOADING : { kind: "ready" }, items), failed };
		}
	}
}

function mine(pull: Pull): FollowUp {
	const [state, weight] = pull.isDraft
		? (["draft", 20] as const)
		: pull.checks === "failing"
			? (["checks failing", 90] as const)
			: pull.review === "changes"
				? (["changes requested", 85] as const)
				: pull.review === "approved"
					? (["approved, ready to merge", 60] as const)
					: (["waiting for review", 30] as const);

	return pullFollowUp(pull, `Yours · ${state} · ${pull.host}`, weight);
}

function asked(pull: Pull): FollowUp {
	return pullFollowUp(pull, `Review requested · ${pull.host}`, 70);
}

function pullFollowUp(pull: Pull, detail: string, weight: number): FollowUp {
	return {
		key: `pr:${pull.url}`.slice(0, 100),
		group: "github",
		title: `${pull.repo} #${String(pull.number)}: ${pull.title}`.slice(0, 1000),
		detail,
		weight,
		source: { kind: "pr", url: pull.url, title: pull.title },
	};
}

const SESSIONS = {
	under: PI_WORKSPACE,
	kind: SessionWorkspace.name,
	containers: false,
	makes: "",
	activity: true,
};
const LIST = ["list"] as const;

const SESSION = ["session"] as const;

/** The person's Daybook session, once made; `null` before, and while it isn't known. */
function useDaybookSession(): string | null {
	const hold = useHeld(DaybookSession, {}, SESSION);

	return hold.kind === "ready" ? hold.held.data.session : null;
}

function useSessionsGathered(since: number): Gathered {
	const hold = useHeld(RolePlaces, SESSIONS, LIST);
	const daybook = useDaybookSession();

	if (hold.kind !== "ready") {
		return gathered("sessions", hold.kind === "loading" ? LOADING : { kind: "failed", error: errorOf(hold) });
	}

	return sessionsGathered(
		hold.held.data.list.rows.filter(({ workspace }) => workspace !== daybook),
		since,
	);
}

interface SessionRow {
	readonly workspace: string;
	readonly name: string;
	readonly path: readonly { readonly name: string }[];
	readonly activity?: { readonly touchedAt: EpochMs; readonly attention: string } | undefined;
}

/** The sessions touched since `since` that aren't working now, as follow-ups: a failed one first. */
export function sessionsGathered(rows: readonly SessionRow[], since: number): Gathered {
	const items = rows
		.flatMap((row) => {
			const { activity } = row;

			if (activity === undefined || activity.touchedAt < since || activity.attention === "working") {
				return [];
			}

			const isFailed = activity.attention === "failed";
			const place = row.path.at(-2)?.name ?? "";
			const at = new Date(activity.touchedAt).toLocaleString(undefined, {
				weekday: "short",
				hour: "2-digit",
				minute: "2-digit",
			});

			return [
				{
					touchedAt: activity.touchedAt,
					item: {
						key: `session:${row.workspace}`.slice(0, 100),
						group: "sessions",
						title: row.name.slice(0, 1000) || "Untitled session",
						detail: [isFailed ? `Failed ${at}` : `Last ${at}`, place].filter((part) => part !== "").join(" · "),
						weight: isFailed ? 75 : 40,
						source: { kind: "session", session: row.workspace as SessionId, name: row.name.slice(0, 1000) },
					} satisfies FollowUp,
				},
			];
		})
		.sort((a, b) => b.touchedAt - a.touchedAt)
		.slice(0, SESSIONS_SHOWN)
		.map(({ item }) => item);

	return gathered("sessions", { kind: "ready" }, items);
}

const REVISION = ["revision"] as const;

interface InboxRow {
	readonly request: string;
	readonly title?: unknown;
	readonly description: string;
	readonly why: string;
	readonly place: string;
}

/** What waits for the person's answer in the Inbox, as it answers. */
export function useInboxGathered(): Gathered {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const [rows, setRows] = useState<{
		readonly revision: string;
		readonly read: SourceRead;
		readonly rows: readonly InboxRow[];
	}>();
	const revision = hold.kind === "ready" ? hold.held.data.revision : undefined;
	const host = useHost();

	// The Inbox has no live list, only a revision that changes with it: read its page again at each one.
	useEffect(() => {
		if (revision === undefined) {
			return;
		}

		let isCurrent = true;
		host
			.root(
				async (ctx) => (await ctx.get(RequestInbox, {})).actionablePage({ limit: INBOX_SHOWN }, ctx),
				BACKGROUND_CONTEXT,
			)
			.then(
				(answer) => {
					if (isCurrent) {
						setRows({ revision, read: { kind: "ready" }, rows: answer.rows });
					}
				},
				(error: unknown) => {
					if (isCurrent) {
						setRows({ revision, read: { kind: "failed", error: String(error) }, rows: [] });
					}
				},
			);

		return () => {
			isCurrent = false;
		};
	}, [revision, host]);

	if (hold.kind !== "ready") {
		return gathered("inbox", hold.kind === "loading" ? LOADING : { kind: "failed", error: errorOf(hold) });
	}

	return rows === undefined ? gathered("inbox", LOADING) : inboxGathered(rows.rows, rows.read);
}

/** What waits for the person's answer, as follow-ups. */
export function inboxGathered(rows: readonly InboxRow[], read: SourceRead = { kind: "ready" }): Gathered {
	const items = rows.map((row): FollowUp => {
		const title = (typeof row.title === "string" && row.title !== "" ? row.title : row.description || row.why).slice(
			0,
			1000,
		);

		return {
			key: `request:${row.request}`.slice(0, 100),
			group: "inbox",
			title: title || "A request",
			detail: [row.why === title ? "" : row.why, row.place]
				.filter((part) => part !== "")
				.join(" · ")
				.slice(0, 1000),
			weight: 80,
			source: { kind: "request", request: row.request, title },
		};
	});

	return gathered("inbox", read, items);
}

const KEPT = ["kept"] as const;

function useDeskGathered(date: string): Gathered {
	const hold = useHeld(Desk, {}, KEPT);

	switch (hold.kind) {
		case "loading":
			return gathered("desk", LOADING);
		case "unavailable":
			return gathered("desk", { kind: "off", why: "noDesk" });
		case "failed":
			return gathered("desk", { kind: "failed", error: hold.error });
		case "ready":
			return deskGathered(hold.held.data.kept, date);
	}
}

/** The Desk's open todos here today, as follow-ups: those that came back today first. */
export function deskGathered(kept: readonly Kept[], date: string): Gathered {
	const items = kept.flatMap((each): FollowUp[] => {
		if (each.drawer !== "todo" || each.doneAt !== null || (each.day !== null && each.day > date)) {
			return [];
		}

		const isBack = each.day === date;
		const text = each.parts
			.map((part) => (typeof part === "string" ? part : ""))
			.join(" ")
			.trim();

		return [
			{
				key: `desk:${each.id}`.slice(0, 100),
				group: "desk",
				title: (text || "A todo").slice(0, 1000),
				detail: isBack ? "Came back today" : each.now ? "Now on your Desk" : "Todo on your Desk",
				weight: isBack || each.now ? 65 : 35,
				source: { kind: "desk", id: each.id },
			},
		];
	});

	return gathered("desk", { kind: "ready" }, items);
}

function gathered(group: FollowUpGroup, read: SourceRead, items: readonly FollowUp[] = []): Gathered {
	return { group, read, items: [...items].sort((a, b) => b.weight - a.weight), failed: [] };
}

function errorOf(
	hold:
		| { readonly kind: "unavailable"; readonly why: string | undefined }
		| { readonly kind: "failed"; readonly error: string },
): string {
	return hold.kind === "failed" ? hold.error : (hold.why ?? "unavailable");
}
